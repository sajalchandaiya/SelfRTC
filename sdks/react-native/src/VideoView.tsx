import { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { MediaStream, RTCView } from 'react-native-webrtc';
import type { LocalTrack, RemoteTrack } from '@selfrtc/client';

export interface VideoViewProps {
  /** A camera / screen track from a participant. Renders an empty view when missing. */
  track?: LocalTrack | RemoteTrack | null;
  /** Mirror the picture (use for your own front camera). */
  mirror?: boolean;
  objectFit?: 'cover' | 'contain';
  /** Android: draw order when videos overlap (0 = bottom). Give the small self view 1. */
  zOrder?: number;
  style?: StyleProp<ViewStyle>;
}

// RTCView renders a stream by URL. Creating a MediaStream registers it natively *asynchronously*;
// an RTCView that looks the URL up before that finishes stays black for good. So each track gets
// one cached stream, and the view is mounted only once the stream has had time to register.
const REGISTER_MS = 250;
const streams = new WeakMap<object, { url: string; readyAt: number }>();

function streamFor(track: LocalTrack | RemoteTrack): { url: string; readyAt: number } {
  const key = track.mediaStreamTrack as unknown as object;
  let entry = streams.get(key);
  if (!entry) {
    const url = new MediaStream([track.mediaStreamTrack as never]).toURL();
    entry = { url, readyAt: Date.now() + REGISTER_MS };
    streams.set(key, entry);
  }
  return entry;
}

/** Renders a SelfRTC video track (wraps react-native-webrtc's RTCView). */
export function VideoView({ track, mirror, objectFit = 'cover', zOrder, style }: VideoViewProps) {
  const entry = track ? streamFor(track) : null;
  const [, setTick] = useState(0);
  const wait = entry ? entry.readyAt - Date.now() : 0;
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setTick((x) => x + 1), wait);
    return () => clearTimeout(t);
  }, [entry?.url, wait]);
  if (!entry || wait > 0) return <View style={style} />;
  return <RTCView streamURL={entry.url} mirror={mirror} objectFit={objectFit} zOrder={zOrder} style={style} />;
}
