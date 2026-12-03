import { CallClient } from './calls/CallClient.js';
import { Room, type JoinRoomOptions } from './Room.js';
import { createLocalTracks, createScreenTracks } from './tracks.js';
import { mountCallUI, type CallUIOptions } from './ui/CallOverlay.js';

export interface SelfRTCOptions {
  /** Your SelfRTC server, e.g. "https://rtc.example.com". */
  serverUrl: string;
  /**
   * Returns a *session* token for the signed-in user (a token without a room, minted by your backend).
   * Required for calling. Called again whenever the SDK reconnects.
   */
  tokenProvider?: () => Promise<string>;
  /** Shown to the people you call. */
  displayName?: string;
  /** Show a browser notification for incoming calls while the tab is in the background (default true). */
  notifications?: boolean;
  /**
   * Ring even when no tab is open, via standard Web Push (default true). Requires serving
   * `@selfrtc/client/selfrtc-sw.js` from your site (default path "/selfrtc-sw.js").
   */
  webPush?: boolean;
  serviceWorkerUrl?: string;
  /** React Native / native apps only. Default "web". */
  platform?: 'web' | 'android' | 'ios';
  /** React Native / native apps only: stable id of this install. Default: localStorage. */
  deviceId?: () => string | Promise<string>;
}

/** Entry point of the Web SDK. */
export class SelfRTC {
  /** Calling: `client.calls.invite(...)`, `client.calls.on('incoming', ...)`. */
  readonly calls: CallClient;

  constructor(private readonly opts: SelfRTCOptions) {
    if (!opts.serverUrl) throw new Error('serverUrl is required');
    this.calls = new CallClient(opts.serverUrl, opts.tokenProvider, {
      displayName: opts.displayName,
      notifications: opts.notifications !== false,
      webPush: opts.webPush,
      serviceWorkerUrl: opts.serviceWorkerUrl,
      platform: opts.platform,
      deviceId: opts.deviceId,
    });
  }

  /** Connects to the call service (needed to receive and place calls). */
  connect(): Promise<void> {
    return this.calls.connect();
  }

  disconnect(): void {
    this.calls.disconnect();
  }

  /** Call from a button tap: asks notification permission and enables ringing in the background. */
  enableNotifications(): Promise<NotificationPermission | 'unsupported'> {
    return this.calls.enableNotifications();
  }

  /** Sign out on this device (stops push notifications for this user here). */
  logout(): Promise<void> {
    return this.calls.logout();
  }

  /** Adds the built-in incoming / outgoing / in-call screens. Returns an unmount function. */
  mountCallUI(options?: CallUIOptions): () => void {
    return mountCallUI(this.calls, options);
  }

  /** Joins a room directly with a room token (no calling layer). */
  joinRoom(options: JoinRoomOptions): Promise<Room> {
    return Room.join(this.opts.serverUrl, options);
  }

  static createLocalTracks = createLocalTracks;
  static createScreenTracks = createScreenTracks;
}
