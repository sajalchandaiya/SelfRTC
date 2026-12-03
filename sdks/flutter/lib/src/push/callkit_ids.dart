import 'dart:convert';

import 'package:crypto/crypto.dart';

final _uuidRegex = RegExp(r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$');

/// CallKit needs a UUID per call. SelfRTC call ids are used as-is when they are UUIDs,
/// otherwise a name-based (SHA-1, v5-style) UUID is derived. The generated iOS
/// AppDelegate (`dart run selfrtc_flutter:setup`) implements the same derivation in Swift.
String callkitUuid(String callId) {
  if (_uuidRegex.hasMatch(callId)) return callId.toLowerCase();
  final b = sha1.convert(utf8.encode('selfrtc-call:$callId')).bytes.sublist(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50;
  b[8] = (b[8] & 0x3f) | 0x80;
  final hex = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}
