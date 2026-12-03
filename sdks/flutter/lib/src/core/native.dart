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

  static Future<void> stopScreenShareService() async {
    if (!_android) return;
    try {
      await _channel.invokeMethod<bool>('stopScreenShareService');
    } catch (_) {}
  }
}
