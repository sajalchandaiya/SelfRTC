// Dart port of h264-profile-level-id (used by mediasoup-client ortc).
// ISC License, Copyright © 2019, Iñaki Baz Castillo <ibc@aliax.net>.
// See LICENSE.mediasoup-client in this directory.

enum H264Profile {
  constrainedBaseline,
  baseline,
  main,
  constrainedHigh,
  high,
  predictiveHigh444,
}

/// Levels (numeric values match the JS enum).
class H264Level {
  static const l1b = 0;
  static const l1 = 10;
  static const l1_1 = 11;
  static const l1_2 = 12;
  static const l1_3 = 13;
  static const l2 = 20;
  static const l2_1 = 21;
  static const l2_2 = 22;
  static const l3 = 30;
  static const l3_1 = 31;
  static const l3_2 = 32;
  static const l4 = 40;
  static const l4_1 = 41;
  static const l4_2 = 42;
  static const l5 = 50;
  static const l5_1 = 51;
  static const l5_2 = 52;
  static const all = [l1, l1_2, l1_3, l2, l2_1, l2_2, l3, l3_1, l3_2, l4, l4_1, l4_2, l5, l5_1, l5_2];
}

class ProfileLevelId {
  const ProfileLevelId(this.profile, this.level);
  final H264Profile profile;
  final int level;
}

const _defaultProfileLevelId = ProfileLevelId(H264Profile.constrainedBaseline, H264Level.l3_1);

int _byteMaskString(String c, String str) {
  var r = 0;
  for (var i = 0; i < 8; i++) {
    if (str[i] == c) r |= 1 << (7 - i);
  }
  return r;
}

class _BitPattern {
  _BitPattern(String str)
      : mask = ~_byteMaskString('x', str),
        maskedValue = _byteMaskString('1', str);
  final int mask;
  final int maskedValue;
  bool isMatch(int value) => maskedValue == (value & mask);
}

class _ProfilePattern {
  _ProfilePattern(this.profileIdc, this.profileIop, this.profile);
  final int profileIdc;
  final _BitPattern profileIop;
  final H264Profile profile;
}

final _profilePatterns = [
  _ProfilePattern(0x42, _BitPattern('x1xx0000'), H264Profile.constrainedBaseline),
  _ProfilePattern(0x4d, _BitPattern('1xxx0000'), H264Profile.constrainedBaseline),
  _ProfilePattern(0x58, _BitPattern('11xx0000'), H264Profile.constrainedBaseline),
  _ProfilePattern(0x42, _BitPattern('x0xx0000'), H264Profile.baseline),
  _ProfilePattern(0x58, _BitPattern('10xx0000'), H264Profile.baseline),
  _ProfilePattern(0x4d, _BitPattern('0x0x0000'), H264Profile.main),
  _ProfilePattern(0x64, _BitPattern('00000000'), H264Profile.high),
  _ProfilePattern(0x64, _BitPattern('00001100'), H264Profile.constrainedHigh),
  _ProfilePattern(0xf4, _BitPattern('00000000'), H264Profile.predictiveHigh444),
];

ProfileLevelId? parseProfileLevelId(dynamic str) {
  const constraintSet3Flag = 0x10;
  if (str is! String || str.length != 6) return null;
  final numeric = int.tryParse(str, radix: 16);
  if (numeric == null || numeric == 0) return null;
  final levelIdc = numeric & 0xff;
  final profileIop = (numeric >> 8) & 0xff;
  final profileIdc = (numeric >> 16) & 0xff;
  int level;
  if (levelIdc == H264Level.l1_1) {
    level = (profileIop & constraintSet3Flag) != 0 ? H264Level.l1b : H264Level.l1_1;
  } else if (H264Level.all.contains(levelIdc)) {
    level = levelIdc;
  } else {
    return null;
  }
  for (final p in _profilePatterns) {
    if (profileIdc == p.profileIdc && p.profileIop.isMatch(profileIop)) {
      return ProfileLevelId(p.profile, level);
    }
  }
  return null;
}

String? profileLevelIdToString(ProfileLevelId id) {
  if (id.level == H264Level.l1b) {
    switch (id.profile) {
      case H264Profile.constrainedBaseline:
        return '42f00b';
      case H264Profile.baseline:
        return '42100b';
      case H264Profile.main:
        return '4d100b';
      default:
        return null;
    }
  }
  final String idcIop;
  switch (id.profile) {
    case H264Profile.constrainedBaseline:
      idcIop = '42e0';
    case H264Profile.baseline:
      idcIop = '4200';
    case H264Profile.main:
      idcIop = '4d00';
    case H264Profile.constrainedHigh:
      idcIop = '640c';
    case H264Profile.high:
      idcIop = '6400';
    case H264Profile.predictiveHigh444:
      idcIop = 'f400';
  }
  return '$idcIop${id.level.toRadixString(16).padLeft(2, '0')}';
}

ProfileLevelId? parseSdpProfileLevelId(Map<String, dynamic>? params) {
  final v = params?['profile-level-id'];
  return (v != null && v != '' && v != 0) ? parseProfileLevelId(v) : _defaultProfileLevelId;
}

bool isSameProfile(Map<String, dynamic>? p1, Map<String, dynamic>? p2) {
  final a = parseSdpProfileLevelId(p1);
  final b = parseSdpProfileLevelId(p2);
  return a != null && b != null && a.profile == b.profile;
}

bool _isLevelAsymmetryAllowed(Map<String, dynamic>? params) {
  final v = params?['level-asymmetry-allowed'];
  return v == true || v == 1 || v == '1';
}

bool _isLessLevel(int a, int b) {
  if (a == H264Level.l1b) return b != H264Level.l1 && b != H264Level.l1b;
  if (b == H264Level.l1b) return a != H264Level.l1;
  return a < b;
}

/// Throws [ArgumentError] on invalid/mismatching profiles (like the JS version throws TypeError).
String? generateProfileLevelIdStringForAnswer(Map<String, dynamic>? local, Map<String, dynamic>? remote) {
  bool has(Map<String, dynamic>? p) {
    final v = p?['profile-level-id'];
    return v != null && v != '' && v != 0;
  }

  if (!has(local) && !has(remote)) return null;
  final l = parseSdpProfileLevelId(local);
  final r = parseSdpProfileLevelId(remote);
  if (l == null) throw ArgumentError('invalid local_profile_level_id');
  if (r == null) throw ArgumentError('invalid remote_profile_level_id');
  if (l.profile != r.profile) throw ArgumentError('H264 Profile mismatch');
  final asym = _isLevelAsymmetryAllowed(local) && _isLevelAsymmetryAllowed(remote);
  final minLevel = _isLessLevel(l.level, r.level) ? l.level : r.level;
  return profileLevelIdToString(ProfileLevelId(l.profile, asym ? l.level : minLevel));
}
