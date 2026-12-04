import { AppState, NativeModules, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Call, SelfRTC } from '@selfrtc/client';
import { markAnsweredNatively } from './callService';
import { callkitUuid, declineWithTicket, parseCallPush, type CallPush } from './push';

// Structural types, so apps that skip a library don't need its typings.

/** `import RNCallKeep from 'react-native-callkeep'` */
export interface CallKeepLike {
  setup(options: object): Promise<boolean | void>;
  setAvailable?(active: boolean): void;
  addEventListener(type: string, handler: (payload: any) => void): unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
  displayIncomingCall(uuid: string, handle: string, name?: string, handleType?: string, hasVideo?: boolean): void;
  answerIncomingCall?(uuid: string): void;
  reportEndCallWithUUID(uuid: string, reason: number): void;
  endCall(uuid: string): void;
  setCurrentCallActive?(uuid: string): void;
  setMutedCall?(uuid: string, muted: boolean): void;
  backToForeground?(): void;
  getInitialEvents?(): Promise<Array<{ name: string; data: any }>>; // eslint-disable-line @typescript-eslint/no-explicit-any
  clearInitialEvents?(): void;
}

/** What SelfRTC needs from Firebase Messaging (see `firebaseMessaging`). */
export interface FirebaseMessagingAdapter {
  getToken(): Promise<string>;
  onTokenRefresh(listener: (token: string) => void): () => void;
  onMessage(listener: (message: { data?: Record<string, unknown> }) => void): () => void;
  setBackgroundMessageHandler(handler: (message: { data?: Record<string, unknown> }) => Promise<void>): void;
  requestPermission?(): Promise<unknown>;
}

/**
 * Pass the module itself: `require('@react-native-firebase/messaging')` or
 * `import * as messaging from '@react-native-firebase/messaging'`. Both the modular API
 * (v22+, `getMessaging()`) and the older namespaced API (`messaging()`) are supported.
 */
export type FirebaseMessagingLike = object | (() => FirebaseMessagingAdapter);

/* eslint-disable @typescript-eslint/no-explicit-any */
export function firebaseMessaging(mod: FirebaseMessagingLike): FirebaseMessagingAdapter {
  const m = mod as any;
  if (typeof m.getMessaging === 'function') {
    const inst = m.getMessaging();
    return {
      getToken: () => m.getToken(inst),
      onTokenRefresh: (l) => m.onTokenRefresh(inst, l),
      onMessage: (l) => m.onMessage(inst, l),
      setBackgroundMessageHandler: (h) => m.setBackgroundMessageHandler(inst, h),
      requestPermission: typeof m.requestPermission === 'function' ? () => m.requestPermission(inst) : undefined,
    };
  }
  const factory = typeof m === 'function' ? m : m.default;
  if (typeof factory !== 'function') throw new TypeError('Not @react-native-firebase/messaging');
  return factory();
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** `import VoipPushNotification from 'react-native-voip-push-notification'` (iOS) */
export interface VoipPushLike {
  addEventListener(type: string, handler: (payload: any) => void): void; // eslint-disable-line @typescript-eslint/no-explicit-any
  removeEventListener(type: string): void;
  onVoipNotificationCompleted(uuid: string): void;
}

/** `import { RTCAudioSession } from 'react-native-webrtc'` (iOS: lets CallKit own the audio session). */
export interface RTCAudioSessionLike {
  audioSessionDidActivate(): void;
  audioSessionDidDeactivate(): void;
}

export interface NativeCallingOptions {
  callKeep: CallKeepLike;
  /** Android (and iOS if you use Firebase there): FCM token + data messages. */
  messaging?: FirebaseMessagingLike;
  /** iOS: VoIP push token and payloads (PushKit). */
  voipPush?: VoipPushLike;
  /** iOS: pass `RTCAudioSession` from react-native-webrtc so audio works for calls answered in CallKit. */
  rtcAudioSession?: RTCAudioSessionLike;
  /** Shown by the system call screen. */
  appName: string;
}

const END = { FAILED: 1, REMOTE_ENDED: 2, UNANSWERED: 3, ANSWERED_ELSEWHERE: 4, DECLINED_ELSEWHERE: 5, MISSED: 6 };
const PENDING_KEY = 'selfrtc.pendingCallAction';
const PUSH_PREFIX = 'selfrtc.push.';

// One set of native listeners per JS runtime; they act on whichever client is current.
let current: { client: SelfRTC; opts: NativeCallingOptions } | null = null;
let setupPromise: Promise<unknown> | null = null;
let pending: { callId: string; action: 'accept'; at: number } | null = null;
const uuidToCallId = new Map<string, string>();
const shownNatively = new Set<string>(); // callIds on the system call screen
const answeredNatively = new Set<string>();

function remember(push: CallPush): void {
  uuidToCallId.set(callkitUuid(push.callId), push.callId);
  void AsyncStorage.setItem(PUSH_PREFIX + push.callId, JSON.stringify(push)).catch(() => {});
}

async function loadPush(callId: string): Promise<CallPush | null> {
  try {
    const raw = await AsyncStorage.getItem(PUSH_PREFIX + callId);
    return raw ? (JSON.parse(raw) as CallPush) : null;
  } catch {
    return null;
  }
}

function callIdFor(uuid: string): string {
  return uuidToCallId.get(uuid.toLowerCase()) ?? uuid.toLowerCase();
}

/**
 * Whether this device has a system call screen. Android 13+ devices may ship without Telecom
 * (tablets, Chromebooks, emulators); calling CallKeep there crashes React Native, so it is skipped
 * and calls ring in the app only.
 */
export function supportsSystemCallScreen(): boolean {
  if (Platform.OS !== 'android') return Platform.OS === 'ios';
  const mod = NativeModules.SelfRTCNative as { hasTelecom?: () => boolean } | undefined;
  try {
    return mod?.hasTelecom ? mod.hasTelecom() : true;
  } catch {
    return true;
  }
}

function ensureCallKeep(callKeep: CallKeepLike, appName: string, audio?: RTCAudioSessionLike): Promise<unknown> {
  if (setupPromise) return setupPromise;
  if (!supportsSystemCallScreen()) {
    console.warn('[selfrtc] no system call screen on this device (Telecom missing): calls ring in the app only');
    setupPromise = Promise.resolve(false);
    return setupPromise;
  }
  callKeep.addEventListener('answerCall', ({ callUUID }: { callUUID: string }) => void onAnswer(callKeep, callUUID));
  callKeep.addEventListener('endCall', ({ callUUID }: { callUUID: string }) => void onEnd(callUUID));
  callKeep.addEventListener('didPerformSetMutedCallAction', ({ muted, callUUID }: { muted: boolean; callUUID: string }) => {
    const call = current?.client.calls.get(callIdFor(callUUID));
    void call?.room?.localParticipant.setMicrophoneEnabled(!muted).catch(() => {});
  });
  callKeep.addEventListener('didDisplayIncomingCall', ({ payload }: { payload?: Record<string, unknown> }) => {
    const push = parseCallPush(payload);
    if (push) {
      remember(push);
      shownNatively.add(push.callId);
    }
  });
  if (audio) {
    callKeep.addEventListener('didActivateAudioSession', () => audio.audioSessionDidActivate());
    callKeep.addEventListener('didDeactivateAudioSession', () => audio.audioSessionDidDeactivate());
  }
  setupPromise = Promise.resolve(
    callKeep.setup({
      ios: { appName, supportsVideo: true, maximumCallGroups: '1', maximumCallsPerCallGroup: '1', includesCallsInRecents: false },
      android: {
        alertTitle: 'Allow calls',
        alertDescription: `${appName} uses your phone's calling screen for incoming calls`,
        cancelButton: 'Not now',
        okButton: 'OK',
        additionalPermissions: [],
        foregroundService: {
          channelId: 'selfrtc-calls',
          channelName: 'Calls',
          notificationTitle: `${appName}: call in progress`,
          // Start as a phone call only: Android 14+ forbids starting a microphone service from the background.
          foregroundServiceType: 4, // ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
        },
      },
    }),
  )
    .then(async () => {
      callKeep.setAvailable?.(true);
      // Actions taken before JS was running (answered on the lock screen of a killed app).
      const events = (await callKeep.getInitialEvents?.().catch(() => [])) ?? [];
      for (const e of events) {
        if (e.name === 'RNCallKeepDidDisplayIncomingCall') {
          const push = parseCallPush(e.data?.payload);
          if (push) {
            remember(push);
            shownNatively.add(push.callId);
          }
        } else if (e.name === 'RNCallKeepPerformAnswerCallAction') void onAnswer(callKeep, e.data.callUUID);
        else if (e.name === 'RNCallKeepPerformEndCallAction') void onEnd(e.data.callUUID);
      }
      callKeep.clearInitialEvents?.();
    })
    .catch((err) => console.warn('[selfrtc] callkeep setup failed:', err));
  return setupPromise;
}

async function onAnswer(callKeep: CallKeepLike, uuid: string): Promise<void> {
  const callId = callIdFor(uuid);
  answeredNatively.add(callId);
  markAnsweredNatively(callId);
  if (Platform.OS === 'android') callKeep.backToForeground?.();
  if (current) {
    const { client } = current;
    client.calls.handleCallAction(callId, 'accept');
    if (client.calls.state === 'disconnected') await client.connect().catch(() => {});
  } else {
    // App UI not up yet (killed app answered from the system screen): act once it is.
    pending = { callId, action: 'accept', at: Date.now() };
    await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(pending)).catch(() => {});
  }
}

async function onEnd(uuid: string): Promise<void> {
  const callId = callIdFor(uuid);
  shownNatively.delete(callId);
  const call = current?.client.calls.get(callId);
  if (call) {
    if (call.status !== 'ended') await call.end().catch(() => {});
    return;
  }
  // Declined on the system screen before the app had a session: use the push ticket.
  const push = await loadPush(callId);
  if (push && push.type === 'call.incoming' && !answeredNatively.has(callId)) await declineWithTicket(push);
}

/** Shows / ends the system call screen for a push. Works in any JS context (including headless). */
export async function handleCallPush(data: Record<string, unknown> | null | undefined, opts: Pick<NativeCallingOptions, 'callKeep' | 'appName'>): Promise<boolean> {
  const push = parseCallPush(data);
  if (!push) return false;
  remember(push);
  if (!supportsSystemCallScreen()) return true;
  await ensureCallKeep(opts.callKeep, opts.appName);
  const uuid = callkitUuid(push.callId);
  if (push.type === 'call.incoming') {
    const live = !push.ringUntil || push.ringUntil > Date.now();
    const known = current?.client.calls.get(push.callId);
    if (live && !shownNatively.has(push.callId) && (!known || known.status === 'ringing')) {
      shownNatively.add(push.callId);
      opts.callKeep.displayIncomingCall(uuid, push.callerIdentity || push.callerName, push.callerName, 'generic', push.video);
    }
  } else {
    // End it even if this JS runtime didn't show it (the headless task that did may be gone);
    // ending an unknown call is a no-op.
    shownNatively.delete(push.callId);
    opts.callKeep.reportEndCallWithUUID(uuid, push.type === 'call.missed' ? END.MISSED : push.type === 'call.handledElsewhere' ? END.ANSWERED_ELSEWHERE : END.REMOTE_ENDED);
  }
  return true;
}

/**
 * Android: rings while the app is in the background or killed. Call this in index.js, before
 * AppRegistry.registerComponent, so it also runs in Firebase's headless task.
 */
export function registerBackgroundCallHandler(opts: { messaging: FirebaseMessagingLike; callKeep: CallKeepLike; appName: string }): void {
  firebaseMessaging(opts.messaging).setBackgroundMessageHandler(async (message) => {
    await handleCallPush(message.data, opts);
  });
}

/**
 * Connects SelfRTC to the system call screen (CallKit on iOS, ConnectionService on Android) and
 * to push, so calls ring while the app is in the background, killed or the phone is locked.
 * Call after creating the client; returns a cleanup function.
 */
export function setupNativeCalling(client: SelfRTC, opts: NativeCallingOptions): () => void {
  current = { client, opts };
  const offs: Array<() => void> = [];
  void ensureCallKeep(opts.callKeep, opts.appName, opts.rtcAudioSession);

  // Pending action from a lock-screen answer that happened before this client existed.
  void (async () => {
    let p = pending;
    if (!p) {
      const raw = await AsyncStorage.getItem(PENDING_KEY).catch(() => null);
      p = raw ? JSON.parse(raw) : null;
    }
    pending = null;
    await AsyncStorage.removeItem(PENDING_KEY).catch(() => {});
    if (p && Date.now() - p.at < 60_000 && current?.client === client) {
      client.calls.handleCallAction(p.callId, p.action);
      if (client.calls.state === 'disconnected') await client.connect().catch(() => {});
    }
  })();

  const native = supportsSystemCallScreen();
  // Calls that arrive over the open connection while the app is in the background.
  if (native) offs.push(
    client.calls.on('incoming', (call) => {
      if (AppState.currentState === 'active' || shownNatively.has(call.id)) return;
      shownNatively.add(call.id);
      uuidToCallId.set(callkitUuid(call.id), call.id);
      opts.callKeep.displayIncomingCall(callkitUuid(call.id), call.info.caller.identity, call.remoteUser.displayName, 'generic', call.video);
    }),
  );
  // Keep the system call screen in step with the SelfRTC call.
  if (native) offs.push(client.calls.on('callStarted', (call) => syncNative(call, opts.callKeep)));

  // After (re)connecting: end system call screens for calls the server no longer rings, e.g.
  // cancelled while the app was suspended (iOS gets no push for that, and CallKit has no timeout).
  if (native) offs.push(
    client.calls.on('connectionStateChanged', (state) => {
      if (state !== 'connected') return;
      // The server's call list is applied right after this event.
      setTimeout(() => {
        for (const callId of [...shownNatively]) {
          const call = client.calls.get(callId);
          if (call && call.status !== 'ended') continue;
          shownNatively.delete(callId);
          opts.callKeep.reportEndCallWithUUID(callkitUuid(callId), answeredNatively.has(callId) ? END.REMOTE_ENDED : END.MISSED);
        }
      }, 0);
    }),
  );

  // In the background the OS suspends the app, but the server would treat its socket as live until
  // the heartbeat notices (up to ~30 s) and skip the push, so a call in that window wouldn't ring.
  // With push set up, disconnect when backgrounded (unless in a call) and reconnect on return.
  let hasPushToken = false;
  let pausedInBackground = false;
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'background' && hasPushToken && client.calls.active.length === 0 && client.calls.state !== 'disconnected') {
      pausedInBackground = true;
      client.calls.disconnect();
    } else if (next === 'active' && pausedInBackground) {
      pausedInBackground = false;
      if (client.calls.state === 'disconnected') void client.connect().catch(() => {});
    }
  });
  offs.push(() => appState.remove());
  // Calls ring through FCM on Android and through VoIP push (not FCM) on iOS.
  const noteToken = (kind: 'fcm' | 'voip', t: string | null | undefined) => {
    if (t && kind === (Platform.OS === 'ios' ? 'voip' : 'fcm')) hasPushToken = true;
  };

  let m: FirebaseMessagingAdapter | undefined;
  try {
    m = opts.messaging ? firebaseMessaging(opts.messaging) : undefined;
  } catch (err) {
    console.warn('[selfrtc] Firebase messaging unavailable:', err);
  }
  if (m) {
    void (async () => {
      try {
        await m!.requestPermission?.();
        const token = await m!.getToken();
        await client.calls.setPushTokens({ pushToken: token });
        noteToken('fcm', token);
      } catch (err) {
        console.warn('[selfrtc] FCM token unavailable (is Firebase configured?):', err);
      }
    })();
    try {
      offs.push(
        m.onTokenRefresh((t) => {
          noteToken('fcm', t);
          void client.calls.setPushTokens({ pushToken: t }).catch(() => {});
        }),
      );
      offs.push(m.onMessage((msg) => void handleCallPush(msg.data, opts)));
    } catch {
      /* Firebase not configured */
    }
  }

  if (opts.voipPush && Platform.OS === 'ios') {
    const v = opts.voipPush;
    const onToken = (token: string) => {
      noteToken('voip', token);
      void client.calls.setPushTokens({ voipToken: token }).catch(() => {});
    };
    const onPush = (payload: Record<string, unknown>) => {
      // CallKit was already shown natively (ios/SelfRTCPushKit.m); remember the ticket.
      const push = parseCallPush(payload);
      if (!push) return;
      remember(push);
      if (push.type === 'call.incoming') shownNatively.add(push.callId);
      v.onVoipNotificationCompleted(callkitUuid(push.callId));
      if (client.calls.state === 'disconnected') void client.connect().catch(() => {});
    };
    v.addEventListener('register', onToken);
    v.addEventListener('notification', onPush);
    v.addEventListener('didLoadWithEvents', (events: Array<{ name: string; data: any }>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      for (const e of events ?? []) {
        if (e.name === 'RNVoipPushRemoteNotificationsRegisteredEvent') onToken(e.data);
        else if (e.name === 'RNVoipPushRemoteNotificationReceivedEvent') onPush(e.data);
      }
    });
    offs.push(() => ['register', 'notification', 'didLoadWithEvents'].forEach((t) => v.removeEventListener(t)));
  }

  return () => {
    offs.forEach((off) => off());
    if (current?.client === client) current = null;
  };
}

function syncNative(call: Call, callKeep: CallKeepLike): void {
  const uuid = callkitUuid(call.id);
  call.on('statusChanged', (status) => {
    if (!shownNatively.has(call.id)) return;
    if ((status === 'connecting' || status === 'active') && call.direction === 'incoming') {
      // Accepted in the app while the system screen was ringing too.
      if (!answeredNatively.has(call.id)) {
        answeredNatively.add(call.id);
        callKeep.answerIncomingCall?.(uuid);
      }
      if (status === 'active') callKeep.setCurrentCallActive?.(uuid);
    }
    if (status === 'ended') {
      shownNatively.delete(call.id);
      const r = call.endReason;
      callKeep.reportEndCallWithUUID(
        uuid,
        r === 'handled_elsewhere' ? END.ANSWERED_ELSEWHERE : r === 'cancelled' || r === 'no_answer' ? END.MISSED : r === 'failed' ? END.FAILED : END.REMOTE_ENDED,
      );
    }
  });
}
