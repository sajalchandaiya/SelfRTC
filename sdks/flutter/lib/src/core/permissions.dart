import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:permission_handler/permission_handler.dart';

import 'errors.dart';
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
