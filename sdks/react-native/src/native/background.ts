import { NativeModules, Platform } from 'react-native';

type NativeBattery = {
  isIgnoringBatteryOptimizations?: () => Promise<boolean>;
  requestIgnoreBatteryOptimizations?: () => Promise<boolean>;
  openAutostartSettings?: () => Promise<boolean>;
  hasAggressiveBatteryManager?: () => Promise<boolean>;
};

const mod = (): NativeBattery | undefined =>
  Platform.OS === 'android' ? (NativeModules.SelfRTCNative as NativeBattery | undefined) : undefined;

async function call(name: keyof NativeBattery, fallback: boolean): Promise<boolean> {
  const fn = mod()?.[name];
  if (!fn) return fallback;
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

/**
 * Android: settings that decide whether calls still ring after the app was swiped away.
 *
 * Battery optimization (all phones) and the "autostart" / background managers of Xiaomi, Oppo,
 * Vivo, Huawei, Samsung and others can stop push messages from waking the app. Apps can't change
 * these settings themselves, only send the user to them, e.g. once after sign-in. On iOS these
 * report "nothing to do" and open nothing.
 */
export const SelfRTCBackground = {
  /** True if the app is exempt from battery optimization (always true off Android). */
  isIgnoringBatteryOptimizations: () => call('isIgnoringBatteryOptimizations', true),
  /** Shows the system "let app always run in background?" dialog. False if nothing opened. */
  requestIgnoreBatteryOptimizations: () => call('requestIgnoreBatteryOptimizations', false),
  /** Whether this phone's manufacturer adds its own background restrictions (autostart managers). */
  hasAggressiveBatteryManager: () => call('hasAggressiveBatteryManager', false),
  /** Opens the manufacturer's autostart / background-app screen (else the app's settings page). */
  openAutostartSettings: () => call('openAutostartSettings', false),
};
