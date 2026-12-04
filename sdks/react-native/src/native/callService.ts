import { AppState, NativeModules, Platform } from 'react-native';
import type { Call, Room, SelfRTC } from '@selfrtc/client';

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

/**
 * iOS stops the camera for background apps, which leaves the other side looking at a frozen frame.
 * Turn the camera off properly while in the background (they see "camera off") and back on when
 * the app returns. Installed by `createSelfRTC`; returns a cleanup function.
 */
export function pauseCameraInIosBackground(client: SelfRTC): () => void {
  if (Platform.OS !== 'ios') return () => {};
  const paused = new Set<Room>();
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'background') {
      for (const call of client.calls.active) {
        const room = call.room;
        if (!room || !room.localParticipant.isCameraEnabled) continue;
        paused.add(room);
        room.localParticipant.setCameraEnabled(false).catch((err: unknown) => console.warn('[selfrtc] pausing camera failed:', err));
      }
    } else if (state === 'active' && paused.size > 0) {
      const rooms = [...paused];
      paused.clear();
      for (const room of rooms) {
        if (!client.calls.active.some((c) => c.room === room)) continue; // call ended meanwhile
        room.localParticipant.setCameraEnabled(true).catch((err: unknown) => console.warn('[selfrtc] resuming camera failed:', err));
      }
    }
  });
  return () => sub.remove();
}
