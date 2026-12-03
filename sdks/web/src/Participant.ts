import { createLocalTracks, createScreenTracks, type LocalTrack, type RemoteTrack } from './tracks.js';

export class RemoteParticipant {
  /** Tracks keyed by producerId. */
  readonly tracks = new Map<string, RemoteTrack>();

  constructor(
    readonly peerId: string,
    readonly identity: string,
    public displayName: string,
  ) {}
}

export class LocalParticipant {
  readonly tracks = new Map<string, LocalTrack>();
  peerId = '';

  constructor(
    readonly identity: string,
    public displayName: string,
    private readonly room: {
      publish(track: LocalTrack): Promise<void>;
      unpublish(track: LocalTrack): Promise<void>;
      setTrackMuted(track: LocalTrack, muted: boolean): Promise<void>;
    },
  ) {}

  findTrack(source: LocalTrack['source']): LocalTrack | undefined {
    return [...this.tracks.values()].find((t) => t.source === source);
  }

  async setMicrophoneEnabled(enabled: boolean): Promise<void> {
    await this.setSourceEnabled('microphone', enabled);
  }

  async setCameraEnabled(enabled: boolean): Promise<void> {
    await this.setSourceEnabled('camera', enabled);
  }

  get isMicrophoneEnabled(): boolean {
    const t = this.findTrack('microphone');
    return !!t && !t.muted;
  }

  get isCameraEnabled(): boolean {
    const t = this.findTrack('camera');
    return !!t && !t.muted;
  }

  get isScreenShareEnabled(): boolean {
    return !!this.findTrack('screen');
  }

  /** True when this browser can share its screen (desktop browsers; not iOS/Android). */
  static get canShareScreen(): boolean {
    return typeof navigator !== 'undefined' && !!navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';
  }

  /**
   * Start/stop sharing the screen (opens the browser's picker). Sharing also stops when the user
   * clicks the browser's own "Stop sharing" button. Rejects if the user cancels the picker.
   */
  async setScreenShareEnabled(enabled: boolean, opts: { audio?: boolean } = {}): Promise<void> {
    if (!enabled) {
      for (const t of [...this.tracks.values()]) if (t.source === 'screen' || t.source === 'screen_audio') await this.room.unpublish(t);
      return;
    }
    if (this.isScreenShareEnabled) return;
    const tracks = await createScreenTracks(opts.audio ?? false);
    // Optimise for legible text rather than smooth motion.
    for (const t of tracks) if (t.kind === 'video' && 'contentHint' in t.mediaStreamTrack) t.mediaStreamTrack.contentHint = 'detail';
    for (const t of tracks) await this.room.publish(t);
  }

  private async setSourceEnabled(source: 'microphone' | 'camera', enabled: boolean): Promise<void> {
    const existing = this.findTrack(source);
    if (existing) {
      await this.room.setTrackMuted(existing, !enabled);
      return;
    }
    if (!enabled) return;
    const [track] = await createLocalTracks(source === 'microphone' ? { audio: true } : { video: true });
    if (track) await this.room.publish(track);
  }
}
