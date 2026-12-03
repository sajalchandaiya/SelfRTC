import type { MediaKind, TrackSource } from '@openrtc/protocol';

abstract class BaseTrack {
  private elements = new Set<HTMLMediaElement>();

  constructor(
    readonly kind: MediaKind,
    readonly source: TrackSource,
    readonly mediaStreamTrack: MediaStreamTrack,
  ) {}

  /** Renders the track. Creates a <video>/<audio> element if none is given. */
  attach(element?: HTMLMediaElement): HTMLMediaElement {
    const el = element ?? document.createElement(this.kind === 'video' ? 'video' : 'audio');
    el.autoplay = true;
    if (el instanceof HTMLVideoElement) el.playsInline = true;
    el.srcObject = new MediaStream([this.mediaStreamTrack]);
    this.elements.add(el);
    el.play().catch(() => {
      /* autoplay may need a user gesture; the element will start on interaction */
    });
    return el;
  }

  detach(): HTMLMediaElement[] {
    const els = [...this.elements];
    for (const el of els) el.srcObject = null;
    this.elements.clear();
    return els;
  }
}

/** A camera/microphone/screen track captured on this device. */
export class LocalTrack extends BaseTrack {
  /** Set while published. */
  producerId?: string;
  muted = false;

  override attach(element?: HTMLMediaElement): HTMLMediaElement {
    const el = super.attach(element);
    el.muted = true; // never play our own audio back
    return el;
  }

  stop(): void {
    this.mediaStreamTrack.stop();
    this.detach();
  }
}

/** A track received from another participant. */
export class RemoteTrack extends BaseTrack {
  muted: boolean;

  constructor(
    kind: MediaKind,
    source: TrackSource,
    mediaStreamTrack: MediaStreamTrack,
    readonly producerId: string,
    readonly consumerId: string,
    muted: boolean,
  ) {
    super(kind, source, mediaStreamTrack);
    this.muted = muted;
  }
}

export interface CreateLocalTracksOptions {
  audio?: boolean | MediaTrackConstraints;
  video?: boolean | MediaTrackConstraints;
}

const DEFAULT_VIDEO: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
const DEFAULT_AUDIO: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

/** Asks for camera/microphone permission and returns ready-to-publish tracks. */
export async function createLocalTracks(opts: CreateLocalTracksOptions = { audio: true, video: true }): Promise<LocalTrack[]> {
  const constraints: MediaStreamConstraints = {
    audio: opts.audio === true ? DEFAULT_AUDIO : opts.audio || false,
    video: opts.video === true ? DEFAULT_VIDEO : opts.video || false,
  };
  if (!constraints.audio && !constraints.video) return [];
  const stream = await navigator.mediaDevices.getUserMedia(constraints);
  return stream.getTracks().map((t) => new LocalTrack(t.kind as MediaKind, t.kind === 'audio' ? 'microphone' : 'camera', t));
}

/** Screen share (browser picker). */
export async function createScreenTracks(withAudio = false): Promise<LocalTrack[]> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: withAudio });
  return stream.getTracks().map((t) => new LocalTrack(t.kind as MediaKind, t.kind === 'audio' ? 'screen_audio' : 'screen', t));
}
