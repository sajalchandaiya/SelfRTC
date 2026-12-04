import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:permission_handler/permission_handler.dart';

import 'errors.dart';
import 'native.dart';
import 'simulator.dart';

bool get _isMobile =>
    !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

/// Runtime permissions, asked at the moment they are needed.
abstract final class SelfRTCPermissions {
  /// Microphone (+ camera for video). Throws `SelfRTCException('permission_denied')` if refused.
  /// On web the browser prompts during getUserMedia instead.
  static Future<void> ensureMedia({required bool video}) async {
    if (!_isMobile) return;
    final perms = [Permission.microphone, if (video) Permission.camera];
    final result = await perms.request();
    final mic = result[Permission.microphone];
    if (mic != null && !mic.isGranted && !mic.isLimited) {
      throw SelfRTCException('permission_denied', 'microphone permission denied');
    }
    // Camera refusal is tolerated: the call continues audio-only.
  }

  /// Notification permission (Android 13+ / iOS) used for incoming-call notifications.
  static Future<bool> ensureNotifications() async {
    if (!_isMobile) return true;
    final s = await Permission.notification.request();
    return s.isGranted || s.isProvisional;
  }
}

/// Audio routing helpers.
abstract final class SelfRTCAudio {
  static bool _speakerOn = false;
  static bool get speakerOn => _speakerOn;

  /// Route call audio to the loudspeaker (true) or earpiece (false). No-op on web/desktop.
  static Future<void> setSpeakerphone(bool on) async {
    _speakerOn = on;
    if (!_isMobile) return;
    // Changing the audio route aborts the app inside Apple's audio stack on the iOS Simulator
    // (flutter-webrtc issue #1770). The Simulator has no earpiece anyway.
    if (isIosSimulator) return;
    try {
      await Helper.setSpeakerphoneOn(on);
    } catch (e) {
      debugPrint('[selfrtc] setSpeakerphone failed: $e');
    }
  }
}

/// Android: settings that decide whether calls still ring after the app was swiped away.
///
/// Battery optimization (all phones) and the "autostart" / background managers of Xiaomi, Oppo,
/// Vivo, Huawei, Samsung and others can stop push messages from waking the app. Apps can't change
/// these settings themselves, only send the user to them, e.g. once after sign-in:
///
/// ```dart
/// if (!await SelfRTCBackground.isIgnoringBatteryOptimizations()) {
///   await SelfRTCBackground.requestIgnoreBatteryOptimizations();
/// }
/// if (await SelfRTCBackground.hasAggressiveBatteryManager()) {
///   // explain why, then: await SelfRTCBackground.openAutostartSettings();
/// }
/// ```
/// On iOS and web these return "nothing to do" (true / false) and open nothing.
abstract final class SelfRTCBackground {
  /// True if the app is exempt from battery optimization (always true off Android).
  static Future<bool> isIgnoringBatteryOptimizations() => SelfRTCNative.isIgnoringBatteryOptimizations();

  /// Shows the system "let app always run in background?" dialog. Returns false if nothing opened.
  static Future<bool> requestIgnoreBatteryOptimizations() => SelfRTCNative.requestIgnoreBatteryOptimizations();

  /// Whether this phone's manufacturer adds its own background restrictions (autostart managers).
  static Future<bool> hasAggressiveBatteryManager() => SelfRTCNative.hasAggressiveBatteryManager();

  /// Opens the manufacturer's autostart / background-app screen (else the app's settings page).
  static Future<bool> openAutostartSettings() => SelfRTCNative.openAutostartSettings();
}
