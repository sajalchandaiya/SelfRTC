import 'dart:convert';
import 'dart:math';

import 'package:shared_preferences/shared_preferences.dart';

import '../core/protocol.dart';

/// Persists what the SDK needs across launches and in background isolates.
abstract final class OpenRTCStore {
  static const _kServerUrl = 'openrtc.serverUrl';
  static const _kClientConfig = 'openrtc.clientConfig';
  static const _kDeviceId = 'openrtc.deviceId';

  static Future<String> deviceId() async {
    final prefs = await SharedPreferences.getInstance();
    var id = prefs.getString(_kDeviceId);
    if (id == null) {
      final r = Random.secure();
      id = List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
      await prefs.setString(_kDeviceId, id);
    }
    return id;
  }

  static Future<void> saveServerUrl(String url) async =>
      (await SharedPreferences.getInstance()).setString(_kServerUrl, url);

  static Future<String?> serverUrl() async => (await SharedPreferences.getInstance()).getString(_kServerUrl);

  static Future<void> saveClientConfig(ClientConfig config) async =>
      (await SharedPreferences.getInstance()).setString(_kClientConfig, jsonEncode(config.raw));

  static Future<ClientConfig?> clientConfig() async {
    final raw = (await SharedPreferences.getInstance()).getString(_kClientConfig);
    if (raw == null) return null;
    try {
      return ClientConfig.fromJson((jsonDecode(raw) as Map).cast<String, dynamic>());
    } catch (_) {
      return null;
    }
  }
}
