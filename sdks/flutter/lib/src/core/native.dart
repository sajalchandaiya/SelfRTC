import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Native helpers shipped inside selfrtc_flutter (Android only for now).
class SelfRTCNative {
  static const _channel = MethodChannel('dev.selfrtc.flutter/native');

  static bool get _android => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;

  /// Android 10+: screen capture is only allowed while a "mediaProjection" foreground service runs.
  static Future<void> startScreenShareService({String? title, String? text}) async {
    if (!_android) return;
    final ok = await _channel.invokeMethod<bool>('startScreenShareService', {'title': title, 'text': text});
    if (ok != true) debugPrint('[selfrtc] screen-share service did not confirm start; continuing');
  }

  /// Android: keeps microphone (and camera for [video]) input while a call runs in the background.
  static Future<void> startCallService({required bool video, String? title, String? text}) async {
    if (!_android) return;
    try {
      await _channel.invokeMethod<bool>('startCallService', {'video': video, 'title': title, 'text': text});
    } catch (e) {
      debugPrint('[selfrtc] call foreground service not started: $e');
    }
  }

  static Future<void> stopCallService() async {
    if (!_android) return;
    try {
      await _channel.invokeMethod<bool>('stopCallService');
    } catch (_) {}
  }

  static Future<bool> _bool(String method, bool fallback) async {
    if (!_android) return fallback;
    try {
      return await _channel.invokeMethod<bool>(method) ?? fallback;
    } catch (_) {
      return fallback;
    }
  }

  static Future<bool> isIgnoringBatteryOptimizations() => _bool('isIgnoringBatteryOptimizations', true);
  static Future<bool> requestIgnoreBatteryOptimizations() => _bool('requestIgnoreBatteryOptimizations', false);
  static Future<bool> openAutostartSettings() => _bool('openAutostartSettings', false);
  static Future<bool> hasAggressiveBatteryManager() => _bool('hasAggressiveBatteryManager', false);

  static Future<void> stopScreenShareService() async {
    if (!_android) return;
    try {
      await _channel.invokeMethod<bool>('stopScreenShareService');
    } catch (_) {}
  }
}
