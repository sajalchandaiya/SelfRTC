import { Platform } from 'react-native';
import { registerGlobals } from 'react-native-webrtc';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SelfRTC, randomId } from '@selfrtc/client';
import { pauseCameraInIosBackground, trackCallService } from './native/callService';

const DEVICE_ID_KEY = 'selfrtc.deviceId';
let globalsInstalled = false;

/**
 * Installs react-native-webrtc as the global WebRTC API (RTCPeerConnection, MediaStream,
 * navigator.mediaDevices) so the shared SelfRTC core and mediasoup-client can use it.
 * `createSelfRTC` calls it for you.
 */
export function installWebRTCGlobals(): void {
  if (globalsInstalled) return;
  registerGlobals();
  globalsInstalled = true;
}

/** Stable id of this app install (kept in AsyncStorage). The server keys push tokens by it. */
export async function getDeviceId(): Promise<string> {
  let id = await AsyncStorage.getItem(DEVICE_ID_KEY).catch(() => null);
  if (!id) {
    id = randomId();
    await AsyncStorage.setItem(DEVICE_ID_KEY, id).catch(() => {});
  }
  return id;
}

export interface CreateSelfRTCOptions {
  /** Your SelfRTC server, e.g. "https://rtc.example.com". */
  serverUrl: string;
  /** Returns a session token for the signed-in user, minted by your backend. Called on every (re)connect. */
  tokenProvider: () => Promise<string>;
  /** Shown to the people you call. */
  displayName?: string;
}

/** Creates the SelfRTC client for React Native (Android or iOS). Create one after login and keep it. */
export function createSelfRTC(opts: CreateSelfRTCOptions): SelfRTC {
  installWebRTCGlobals();
  const client = new SelfRTC({
    serverUrl: opts.serverUrl,
    tokenProvider: opts.tokenProvider,
    displayName: opts.displayName,
    platform: Platform.OS === 'ios' ? 'ios' : 'android',
    deviceId: getDeviceId,
    notifications: false,
    webPush: false,
  });
  trackCallService(client);
  pauseCameraInIosBackground(client);
  return client;
}
