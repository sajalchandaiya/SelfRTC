import { NativeModules, Platform } from 'react-native';
import type { Call, SelfRTC } from '@selfrtc/client';

type NativeCallService = {
  startCallService?: (video: boolean) => Promise<boolean>;
  stopCallService?: () => void;
};

/** Calls answered on the system call screen: CallKeep's own foreground service covers those. */
const ownedBySystemScreen = new Set<string>();

export function markAnsweredNatively(callId: string): void {
  ownedBySystemScreen.add(callId);
}

/**
 * Android: runs a "call in progress" foreground service (microphone, + camera for video) while a
 * call has media, so input keeps flowing when the app is backgrounded or the phone is locked.
 * Installed by `createSelfRTC`; returns a cleanup function.
 */
export function trackCallService(client: SelfRTC): () => void {
  if (Platform.OS !== 'android') return () => {};
  const mod = NativeModules.SelfRTCNative as NativeCallService | undefined;
  if (!mod?.startCallService) return () => {};
  const withMedia = new Set<string>();
  let running = false;

  const start = (call: Call) => {
    if (withMedia.has(call.id)) return;
    withMedia.add(call.id);
    if (running || ownedBySystemScreen.has(call.id)) return;
    running = true;
    mod.startCallService!(call.video).catch((err: unknown) => {
      running = false;
      console.warn('[selfrtc] call foreground service not started:', err);
    });
  };
  const stop = (call: Call) => {
    withMedia.delete(call.id);
    ownedBySystemScreen.delete(call.id);
    if (withMedia.size === 0 && running) {
      running = false;
      mod.stopCallService?.();
    }
  };

  return client.calls.on('callStarted', (call) => {
    // Outgoing calls publish media while they ring; incoming ones once accepted.
    if (call.direction === 'outgoing') start(call);
    call.on('statusChanged', (status) => {
      if (status === 'connecting' || status === 'active') start(call);
      else if (status === 'ended') stop(call);
    });
  });
}
