import { PROTOCOL_VERSION, type CallInfo, type ClientConfig, type EventFrame, type SessionEventMap, type RejectReason } from '@selfrtc/protocol';
import { Emitter } from '../Emitter.js';
import { SelfRTCError } from '../errors.js';
import { Room } from '../Room.js';
import { SignalingClient } from '../SignalingClient.js';
import { createLocalTracks } from '../tracks.js';
import { Call, type CallEndedReason } from './Call.js';

export type CallClientEvents = {
  /** Someone is calling you. Call `call.accept()` or `call.reject()`. */
  incoming: (call: Call) => void;
  /** Any call (incoming or outgoing) started; useful for UI layers. */
  callStarted: (call: Call) => void;
  connectionStateChanged: (state: SessionState) => void;
};

export type SessionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface InviteOptions {
  to: string | string[];
  video?: boolean;
  metadata?: Record<string, string>;
}

const DEVICE_ID_KEY = 'selfrtc.deviceId';

/** Random UUID v4. Works where `crypto.randomUUID` is missing (React Native, older browsers). */
export function randomId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (typeof c?.getRandomValues === 'function') c.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function browserDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = randomId();
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return randomId();
  }
}

/** Options for running the calling layer outside a browser (React Native). */
export interface CallPlatformOptions {
  /** Reported to the server; decides which push channel rings this device. Default "web". */
  platform?: 'web' | 'android' | 'ios';
  /** Stable id of this app install. Default: kept in localStorage. */
  deviceId?: () => string | Promise<string>;
}

/** Push tokens of this device: FCM (Android, iOS alerts) and APNs VoIP (iOS CallKit). */
export interface PushTokens {
  pushToken?: string | null;
  voipToken?: string | null;
}

/**
 * Session socket + call orchestration. Accessed as `client.calls`.
 * Keeps the session connected (auto-reconnect with backoff, fresh token each time).
 */
export class CallClient extends Emitter<CallClientEvents> {
  state: SessionState = 'disconnected';
  identity?: string;
  private signaling?: SignalingClient;
  private calls = new Map<string, Call>();
  private wantConnected = false;
  private retry = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private readonly serverUrl: string,
    private readonly tokenProvider: (() => Promise<string>) | undefined,
    private readonly opts: {
      displayName?: string;
      notifications?: boolean;
      webPush?: boolean;
      serviceWorkerUrl?: string;
    } & CallPlatformOptions,
  ) {
    super();
    // Opened from a call notification (service worker): ?selfrtcCall=<id>&selfrtcAction=accept|show
    if (typeof location !== 'undefined') {
      const url = new URL(location.href);
      const callId = url.searchParams.get('selfrtcCall');
      if (callId) {
        this.deepLink = { callId, accept: url.searchParams.get('selfrtcAction') === 'accept' };
        url.searchParams.delete('selfrtcCall');
        url.searchParams.delete('selfrtcAction');
        history.replaceState(history.state, '', url.href);
      }
      // Decline tapped on a notification shown while this page was open.
      navigator.serviceWorker?.addEventListener('message', (e: MessageEvent) => {
        const msg = e.data as { selfrtc?: string; callId?: string } | undefined;
        if (msg?.selfrtc === 'decline' && msg.callId) void this.calls.get(msg.callId)?.reject();
      });
    }
  }

  private deepLink?: { callId: string; accept: boolean };
  private lastToken?: string;
  private pushTokens: PushTokens = {};

  private get platform(): 'web' | 'android' | 'ios' {
    return this.opts.platform ?? 'web';
  }

  /**
   * Native apps: hand the server this device's push tokens (FCM and/or APNs VoIP).
   * Safe to call any time; they are sent now if connected and on every reconnect.
   */
  async setPushTokens(tokens: PushTokens): Promise<void> {
    this.pushTokens = { ...this.pushTokens, ...tokens };
    if (this.state === 'connected') await this.request('device.update', tokens);
  }

  /**
   * Act on a call the user answered or opened from a notification / native call screen.
   * If the call is already known it is accepted now; otherwise as soon as the session
   * (re)connects and the server reports it.
   */
  handleCallAction(callId: string, action: 'accept' | 'show'): void {
    const call = this.calls.get(callId);
    if (call) {
      if (action === 'accept' && call.status === 'ringing' && call.direction === 'incoming') void call.accept().catch(() => {});
      return;
    }
    this.deepLink = { callId, accept: action === 'accept' };
  }

  /** Looks up a known call by id. */
  get(callId: string): Call | undefined {
    return this.calls.get(callId);
  }

  /** Active (not ended) calls. */
  get active(): Call[] {
    return [...this.calls.values()].filter((c) => c.status !== 'ended');
  }

  async connect(): Promise<void> {
    if (!this.tokenProvider) throw new Error('SelfRTC: pass tokenProvider to use calling');
    this.wantConnected = true;
    if (this.opts.notifications && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission().catch(() => {});
    }
    if (this.signaling) return;
    if (this.opening) return this.opening;
    clearTimeout(this.retryTimer);
    this.opening = this.open().finally(() => {
      this.opening = undefined;
    });
    await this.opening;
  }

  private opening?: Promise<void>;
  /** Bumped by disconnect(): a connection attempt from an older generation is discarded. */
  private gen = 0;

  disconnect(): void {
    this.wantConnected = false;
    this.gen++;
    clearTimeout(this.retryTimer);
    this.signaling?.close();
    this.signaling = undefined;
    this.setState('disconnected');
  }

  private async open(): Promise<void> {
    this.setState(this.retry > 0 ? 'reconnecting' : 'connecting');
    const gen = this.gen;
    const signaling = new SignalingClient();
    const token = await this.tokenProvider!();
    if (gen !== this.gen) return; // disconnected meanwhile
    this.lastToken = token;
    await signaling.connect(this.serverUrl, token);
    if (gen !== this.gen) {
      signaling.close();
      return;
    }
    signaling.on('event', (f) => this.onEvent(f));
    signaling.on('close', () => {
      if (this.signaling !== signaling) return;
      this.signaling = undefined;
      if (this.wantConnected) this.scheduleReconnect();
      else this.setState('disconnected');
    });
    const hello = await signaling.request('session.hello', {
      protocolVersion: PROTOCOL_VERSION,
      deviceId: this.opts.deviceId ? await this.opts.deviceId() : browserDeviceId(),
      platform: this.platform,
      displayName: this.opts.displayName,
      ...(this.pushTokens.pushToken ? { pushToken: this.pushTokens.pushToken } : {}),
      ...(this.pushTokens.voipToken ? { voipToken: this.pushTokens.voipToken } : {}),
    });
    if (gen !== this.gen) {
      signaling.close();
      return;
    }
    this.signaling = signaling;
    this.identity = hello.identity;
    this.retry = 0;
    this.setState('connected');
    this.reconcile(hello.calls);
    if (this.platform === 'web' && this.opts.webPush !== false) void this.setupWebPush().catch((err) => console.warn('[selfrtc] web push unavailable:', err));
  }

  /** Subscribes this browser to Web Push so calls ring even with no tab open. */
  private async setupWebPush(): Promise<void> {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || typeof PushManager === 'undefined') return;
    if (typeof Notification === 'undefined') return;
    const res = await fetch(new URL('/v1/client-config', this.serverUrl), { headers: { authorization: `Bearer ${this.lastToken}` } });
    if (!res.ok) return;
    const config = (await res.json()) as ClientConfig;
    const vapidKey = config.webPush?.vapidPublicKey;
    if (!vapidKey) return;
    if (Notification.permission === 'default') await Notification.requestPermission();
    if (Notification.permission !== 'granted') return;

    const swUrl = new URL(this.opts.serviceWorkerUrl ?? '/selfrtc-sw.js', location.href);
    swUrl.searchParams.set('open', location.pathname);
    await navigator.serviceWorker.register(swUrl.href);
    const reg = await navigator.serviceWorker.ready;
    const key = urlBase64ToBytes(vapidKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await this.request('device.update', { pushToken: JSON.stringify(sub) });
  }

  /** Signs out on this device: stops push notifications and disconnects. */
  async logout(): Promise<void> {
    await this.request('device.unregister', {}).catch(() => {});
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await (await reg?.pushManager.getSubscription())?.unsubscribe();
    } catch {
      /* ignore */
    }
    this.disconnect();
  }

  private scheduleReconnect(): void {
    this.setState('reconnecting');
    const delay = Math.min(30_000, 500 * 2 ** this.retry++) * (0.75 + Math.random() * 0.5);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      if (this.signaling || this.opening) return;
      this.opening = this.open().finally(() => {
        this.opening = undefined;
      });
      this.opening.catch(() => {
        if (this.wantConnected) this.scheduleReconnect();
      });
    }, delay);
  }

  private setState(state: SessionState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit('connectionStateChanged', state);
  }

  private request<M extends Parameters<SignalingClient['request']>[0]>(method: M, data: Parameters<SignalingClient['request']>[1] & object) {
    if (!this.signaling) return Promise.reject(new SelfRTCError('connection_closed', 'not connected to the call service'));
    return this.signaling.request(method, data as never);
  }

  // ───────────────────────────────────────── outgoing

  /** Starts a call. Joins the media room right away (publishing mic/camera) while it rings. */
  async invite(opts: InviteOptions): Promise<Call> {
    const to = Array.isArray(opts.to) ? opts.to : [opts.to];
    const video = opts.video ?? true;
    const { call: info, roomToken } = (await this.request('call.invite', { to, video, metadata: opts.metadata })) as {
      call: CallInfo;
      roomToken: string;
    };
    const call = this.track(new Call(info, 'outgoing', this.actions));
    this.emit('callStarted', call);
    if (info.state === 'ended') {
      call._end(info.endReason ?? 'failed');
      return call;
    }
    void this.joinMedia(call, roomToken).catch(() => {});
    return call;
  }

  // ───────────────────────────────────────── actions used by Call

  private actions = {
    accept: async (call: Call): Promise<Room> => {
      call._setStatus('connecting');
      try {
        const { roomToken, call: info } = (await this.request('call.accept', { callId: call.id })) as { call: CallInfo; roomToken: string };
        call.info = info;
        return await this.joinMedia(call, roomToken);
      } catch (err) {
        call._end('failed');
        throw err;
      }
    },
    reject: async (call: Call, reason: RejectReason = 'declined') => {
      call._end('rejected');
      await this.request('call.reject', { callId: call.id, reason }).catch(() => {});
    },
    // Tell the server first: leaving the media room first would look like the app crashed.
    cancel: async (call: Call) => {
      call._end('cancelled');
      await this.request('call.cancel', { callId: call.id }).catch(() => {});
      await call.room?.leave();
    },
    hangup: async (call: Call) => {
      call._end('hangup');
      await this.request('call.hangup', { callId: call.id }).catch(() => {});
      await call.room?.leave();
    },
    add: async (call: Call, identities: string[]) => {
      const to = identities.map((s) => s.trim()).filter(Boolean);
      if (to.length === 0) return;
      const { call: info } = (await this.request('call.add', { callId: call.id, to })) as { call: CallInfo };
      call.info = info;
      call._emit('updated', info);
    },
  };

  private async joinMedia(call: Call, roomToken: string): Promise<Room> {
    const room = await Room.join(this.serverUrl, { token: roomToken, displayName: this.opts.displayName });
    if (call.status === 'ended') {
      await room.leave();
      return room;
    }
    call.room = room;
    call._emit('roomJoined', room);
    if (call.direction === 'incoming') call._setStatus('active');
    room.on('participantLeft', () => {
      // 1:1: other side vanished without hanging up (crash / network) → end.
      if (call.status === 'active' && room.participants.size === 0 && !call.isGroup) void call.hangup();
    });
    room.on('disconnected', (reason) => {
      if (reason !== 'left' && call.status !== 'ended') void call.hangup();
    });
    const tracks = await createLocalTracks({ audio: true, video: call.video }).catch(async () =>
      // Camera may be missing/denied: fall back to audio only.
      createLocalTracks({ audio: true, video: false }),
    );
    // Status may have changed while we were waiting for the camera.
    if ((call.status as string) === 'ended') tracks.forEach((t) => t.stop());
    else await room.publish(tracks);
    return room;
  }

  // ───────────────────────────────────────── server events

  private track(call: Call): Call {
    this.calls.set(call.id, call);
    call.on('ended', () => setTimeout(() => this.calls.delete(call.id), 1000));
    return call;
  }

  private reconcile(serverCalls: CallInfo[]): void {
    const live = new Set(serverCalls.map((c) => c.callId));
    // Calls we think are ringing but the server forgot (ended while we were offline).
    for (const call of this.active) {
      if (!live.has(call.id) && call.status === 'ringing') call._end('cancelled');
    }
    for (const info of serverCalls) if (!this.calls.has(info.callId)) this.onIncoming(info);
  }

  private onIncoming(info: CallInfo): void {
    const me = info.callees.find((c) => c.identity === this.identity);
    if (!me || !['pending', 'ringing'].includes(me.state) || info.state === 'ended') return;
    const call = this.track(new Call(info, 'incoming', this.actions));
    void this.request('call.ringing', { callId: info.callId }).catch(() => {});
    this.emit('incoming', call);
    this.emit('callStarted', call);
    if (this.deepLink?.callId === info.callId) {
      const { accept } = this.deepLink;
      this.deepLink = undefined;
      if (accept) void call.accept().catch(() => {});
      return;
    }
    this.maybeNotify(call);
  }

  private onEvent(frame: EventFrame): void {
    const data = frame.data as SessionEventMap[keyof SessionEventMap];
    const info = (data as { call?: CallInfo }).call;
    if (!info) return;
    if (frame.event === 'call.incoming') return this.onIncoming(info);
    const call = this.calls.get(info.callId);
    if (!call) return;
    call.info = info;
    switch (frame.event) {
      case 'call.ringing': {
        const by = (data as SessionEventMap['call.ringing']).by;
        call.ringingAt.add(by);
        call._emit('ringing', by);
        break;
      }
      case 'call.accepted':
        call._setStatus('active');
        call._emit('accepted', (data as SessionEventMap['call.accepted']).by);
        break;
      case 'call.rejected': {
        const d = data as SessionEventMap['call.rejected'];
        call._emit('rejected', d.by, d.reason);
        break;
      }
      case 'call.handledElsewhere':
        if (call.status === 'ringing') call._end('handled_elsewhere');
        break;
      case 'call.ended': {
        const reason = (data as SessionEventMap['call.ended']).reason as CallEndedReason;
        call._end(reason);
        void call.room?.leave();
        break;
      }
    }
    if (call.status !== 'ended') call._emit('updated', info);
  }

  /**
   * Notification while the page is alive but hidden (other tab, screen off before the browser froze the page).
   * Uses the service worker when available: Android Chrome forbids `new Notification()` in pages.
   */
  private maybeNotify(call: Call): void {
    if (!this.opts.notifications || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (typeof document !== 'undefined' && !document.hidden) return;
    const title = `Incoming ${call.video ? 'video' : 'voice'} call`;
    const tag = `selfrtc-call-${call.id}`;
    const body = `${call.info.caller.displayName} is calling`;
    const viaPage = () => {
      try {
        const n = new Notification(title, { body, tag, requireInteraction: true });
        n.onclick = () => {
          window.focus();
          n.close();
        };
        call.on('ended', () => n.close());
      } catch {
        /* not allowed on this browser without a service worker */
      }
    };
    const reg = typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker.getRegistration() : Promise.resolve(undefined);
    void reg
      .then(async (r) => {
        if (!r) return viaPage();
        await r.showNotification(title, {
          body,
          tag,
          requireInteraction: true,
          // Same shape as a push payload so the worker's Accept/Decline handlers work.
          data: { type: 'call.incoming', callId: call.id, callerName: call.info.caller.displayName, video: String(call.video) },
          actions: [
            { action: 'accept', title: 'Accept' },
            { action: 'decline', title: 'Decline' },
          ],
        } as NotificationOptions);
        call.on('statusChanged', async () => {
          if (call.status === 'ringing') return;
          for (const n of await r.getNotifications({ tag })) n.close();
        });
      })
      .catch(viaPage);
  }

  /**
   * Ask for notification permission and subscribe to push. Call this from a button tap:
   * iOS (and increasingly other browsers) only show the permission prompt during a user gesture.
   * Returns the resulting permission.
   */
  async enableNotifications(): Promise<NotificationPermission | 'unsupported'> {
    if (typeof Notification === 'undefined') return 'unsupported';
    // Must be the first await so it stays inside the user gesture.
    const permission = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
    if (permission === 'granted' && this.state === 'connected') await this.setupWebPush();
    return permission;
  }

  /** What a UI should tell the user about background ringing on this browser. */
  get notificationSupport(): 'ready' | 'needs-permission' | 'denied' | 'needs-https' | 'needs-home-screen' | 'unsupported' {
    if (typeof window === 'undefined' || typeof Notification === 'undefined') {
      const ios = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent);
      const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
      return ios && !standalone ? 'needs-home-screen' : 'unsupported';
    }
    if (!window.isSecureContext || !('serviceWorker' in navigator)) return 'needs-https';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission === 'default') return 'needs-permission';
    return 'ready';
  }
}

function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}
