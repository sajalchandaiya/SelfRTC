// Dart port of mediasoup-client 3.26 `ortc.ts` (the subset a client needs).
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See LICENSE.mediasoup-client in this directory.
//
// RTP capabilities / parameters are plain JSON-like maps, exactly like the JS
// objects, so they go over the wire unchanged and can be compared against the
// JS implementation in tests.

import 'h264.dart' as h264;
import 'utils.dart';

final _mimeTypeRegex = RegExp(r'^(audio|video)/(.+)', caseSensitive: false);
final _rtxRegex = RegExp(r'.+/rtx$', caseSensitive: false);

List<Json> _list(dynamic v) => v == null ? <Json>[] : (v as List).cast<Json>();

// ───────────────────────────── validation (light) ─────────────────────────────

/// Validates RtpCapabilities and fills defaults (mutates [caps]). Throws [ArgumentError] if invalid.
void validateAndNormalizeRtpCapabilities(Json caps) {
  if (caps['codecs'] != null && caps['codecs'] is! List) throw ArgumentError('caps.codecs is not an array');
  caps['codecs'] = _list(caps['codecs'] ?? <Json>[]).toList();
  for (final codec in _list(caps['codecs'])) {
    _validateCodec(codec, isCapability: true);
  }
  if (caps['headerExtensions'] != null && caps['headerExtensions'] is! List) {
    throw ArgumentError('caps.headerExtensions is not an array');
  }
  caps['headerExtensions'] = _list(caps['headerExtensions'] ?? <Json>[]).toList();
  for (final ext in _list(caps['headerExtensions'])) {
    if (ext['kind'] != 'audio' && ext['kind'] != 'video') throw ArgumentError('invalid ext.kind');
    if (ext['uri'] is! String || (ext['uri'] as String).isEmpty) throw ArgumentError('missing ext.uri');
    if (ext['preferredId'] is! num) throw ArgumentError('missing ext.preferredId');
    if (!truthy(ext['preferredEncrypt'])) ext['preferredEncrypt'] = false;
    if (!truthy(ext['direction'])) ext['direction'] = 'sendrecv';
  }
}

/// Validates RtpParameters and fills defaults (mutates [params]).
void validateAndNormalizeRtpParameters(Json params) {
  if (params['mid'] != null && params['mid'] is! String) throw ArgumentError('params.mid is not a string');
  if (params['codecs'] is! List) throw ArgumentError('missing params.codecs');
  for (final codec in _list(params['codecs'])) {
    _validateCodec(codec, isCapability: false);
  }
  params['headerExtensions'] = _list(params['headerExtensions'] ?? <Json>[]).toList();
  for (final ext in _list(params['headerExtensions'])) {
    if (ext['uri'] is! String) throw ArgumentError('missing ext.uri');
    if (ext['id'] is! num) throw ArgumentError('missing ext.id');
    if (!truthy(ext['encrypt'])) ext['encrypt'] = false;
    if (ext['parameters'] is! Map) ext['parameters'] = <String, dynamic>{};
  }
  params['encodings'] = _list(params['encodings'] ?? <Json>[]).toList();
  for (final enc in _list(params['encodings'])) {
    if (enc['ssrc'] != null && enc['ssrc'] is! num) throw ArgumentError('invalid encoding.ssrc');
    if (enc['rtx'] != null && (enc['rtx'] as Map)['ssrc'] is! num) throw ArgumentError('missing encoding.rtx.ssrc');
  }
  final rtcp = (params['rtcp'] as Map?)?.cast<String, dynamic>() ?? <String, dynamic>{};
  params['rtcp'] = rtcp;
  if (rtcp['reducedSize'] is! bool || rtcp['reducedSize'] != true) rtcp['reducedSize'] = true;
}

void _validateCodec(Json codec, {required bool isCapability}) {
  final mimeType = codec['mimeType'];
  if (mimeType is! String || mimeType.isEmpty) throw ArgumentError('missing codec.mimeType');
  final m = _mimeTypeRegex.firstMatch(mimeType);
  if (m == null) throw ArgumentError('invalid codec.mimeType');
  final kind = m.group(1)!.toLowerCase();
  if (isCapability) {
    codec['kind'] = kind;
    if (codec['preferredPayloadType'] is! num) throw ArgumentError('missing codec.preferredPayloadType');
  } else {
    if (codec['payloadType'] is! num) throw ArgumentError('missing codec.payloadType');
  }
  if (codec['clockRate'] is! num) throw ArgumentError('missing codec.clockRate');
  if (kind == 'audio') {
    if (codec['channels'] is! num) codec['channels'] = 1;
  } else {
    codec.remove('channels');
  }
  if (codec['parameters'] is! Map) {
    codec['parameters'] = <String, dynamic>{};
  } else {
    codec['parameters'] = (codec['parameters'] as Map).cast<String, dynamic>();
  }
  final params = codec['parameters'] as Json;
  for (final key in params.keys.toList()) {
    final value = params[key];
    if (value == null) params[key] = '';
    if (params[key] is! String && params[key] is! num) throw ArgumentError('invalid codec parameter $key');
    if (key == 'apt' && params[key] is! num) throw ArgumentError('invalid codec apt parameter');
  }
  if (codec['rtcpFeedback'] is! List) codec['rtcpFeedback'] = <Json>[];
  codec['rtcpFeedback'] = _list(codec['rtcpFeedback']).toList();
  for (final fb in _list(codec['rtcpFeedback'])) {
    if (fb['type'] is! String || (fb['type'] as String).isEmpty) throw ArgumentError('missing fb.type');
    if (fb['parameter'] is! String || (fb['parameter'] as String).isEmpty) fb['parameter'] = '';
  }
}

// ───────────────────────────── capabilities ─────────────────────────────

/// Generate extended RTP capabilities for sending and receiving.
Json getExtendedRtpCapabilities(Json localCaps, Json remoteCaps, bool preferLocalCodecsOrder) {
  final codecs = <Json>[];
  final headerExtensions = <Json>[];
  final localCodecs = _list(localCaps['codecs']);
  final remoteCodecs = _list(remoteCaps['codecs']);

  Json makeExtended(Json local, Json remote) => {
        'kind': local['kind'],
        'mimeType': local['mimeType'],
        'clockRate': local['clockRate'],
        'channels': local['channels'],
        'localPayloadType': local['preferredPayloadType'],
        'localRtxPayloadType': null,
        'remotePayloadType': remote['preferredPayloadType'],
        'remoteRtxPayloadType': null,
        'localParameters': local['parameters'] ?? <String, dynamic>{},
        'remoteParameters': remote['parameters'] ?? <String, dynamic>{},
        'rtcpFeedback': _reduceRtcpFeedback(local, remote),
      };

  if (preferLocalCodecsOrder) {
    for (final localCodec in localCodecs) {
      if (isRtxCodec(localCodec)) continue;
      final remote = _firstWhereOrNull(remoteCodecs, (r) => matchCodecs(r, localCodec, strict: true, modify: true));
      if (remote == null) continue;
      codecs.add(makeExtended(localCodec, remote));
    }
  } else {
    for (final remoteCodec in remoteCodecs) {
      if (isRtxCodec(remoteCodec)) continue;
      final local = _firstWhereOrNull(localCodecs, (l) => matchCodecs(l, remoteCodec, strict: true, modify: true));
      if (local == null) continue;
      codecs.add(makeExtended(local, remoteCodec));
    }
  }

  // Match RTX codecs.
  for (final ext in codecs) {
    final localRtx = _firstWhereOrNull(
        localCodecs, (c) => isRtxCodec(c) && (c['parameters'] as Map?)?['apt'] == ext['localPayloadType']);
    final remoteRtx = _firstWhereOrNull(
        remoteCodecs, (c) => isRtxCodec(c) && (c['parameters'] as Map?)?['apt'] == ext['remotePayloadType']);
    if (localRtx != null && remoteRtx != null) {
      ext['localRtxPayloadType'] = localRtx['preferredPayloadType'];
      ext['remoteRtxPayloadType'] = remoteRtx['preferredPayloadType'];
    }
  }

  // Match header extensions.
  for (final remoteExt in _list(remoteCaps['headerExtensions'])) {
    final localExt = _firstWhereOrNull(_list(localCaps['headerExtensions']), (l) => _matchHeaderExtensions(l, remoteExt));
    if (localExt == null) continue;
    var direction = 'sendrecv';
    switch (remoteExt['direction']) {
      case 'sendrecv':
        direction = 'sendrecv';
      case 'recvonly':
        direction = 'sendonly';
      case 'sendonly':
        direction = 'recvonly';
      case 'inactive':
        direction = 'inactive';
    }
    headerExtensions.add({
      'kind': remoteExt['kind'],
      'uri': remoteExt['uri'],
      'sendId': localExt['preferredId'],
      'recvId': remoteExt['preferredId'],
      'encrypt': localExt['preferredEncrypt'] ?? false,
      'direction': direction,
    });
  }

  return {'codecs': codecs, 'headerExtensions': headerExtensions};
}

/// RTP capabilities for receiving media.
Json getRecvRtpCapabilities(Json extended) => _getRtpCapabilities('recvonly', extended);

/// RTP capabilities for sending media.
Json getSendRtpCapabilities(Json extended) => _getRtpCapabilities('sendonly', extended);

Json _getRtpCapabilities(String direction, Json extended) {
  final isSending = direction == 'sendonly';
  final codecs = <Json>[];
  final headerExtensions = <Json>[];
  for (final ec in _list(extended['codecs'])) {
    codecs.add(_withoutNulls({
      'kind': ec['kind'],
      'mimeType': ec['mimeType'],
      'preferredPayloadType': isSending ? ec['localPayloadType'] : ec['remotePayloadType'],
      'clockRate': ec['clockRate'],
      'channels': ec['channels'],
      'parameters': ec['localParameters'],
      'rtcpFeedback': ec['rtcpFeedback'],
    }));
    if (!truthy(ec['localRtxPayloadType']) || !truthy(ec['remoteRtxPayloadType'])) continue;
    codecs.add({
      'kind': ec['kind'],
      'mimeType': '${ec['kind']}/rtx',
      'preferredPayloadType': isSending ? ec['localRtxPayloadType'] : ec['remoteRtxPayloadType'],
      'clockRate': ec['clockRate'],
      'parameters': {'apt': isSending ? ec['localPayloadType'] : ec['remotePayloadType']},
      'rtcpFeedback': <Json>[],
    });
  }
  for (final ext in _list(extended['headerExtensions'])) {
    if (ext['direction'] != 'sendrecv' && ext['direction'] != direction) continue;
    headerExtensions.add({
      'kind': ext['kind'],
      'uri': ext['uri'],
      'preferredId': isSending ? ext['sendId'] : ext['recvId'],
      'preferredEncrypt': ext['encrypt'] ?? false,
      'direction': ext['direction'],
    });
  }
  return {'codecs': codecs, 'headerExtensions': headerExtensions};
}

Json _sendingParams(String kind, Json extended, {required bool remote}) {
  final params = <String, dynamic>{
    'codecs': <Json>[],
    'headerExtensions': <Json>[],
    'encodings': <Json>[],
    'rtcp': <String, dynamic>{},
  };
  final codecs = params['codecs'] as List<Json>;
  for (final ec in _list(extended['codecs'])) {
    if (ec['kind'] != kind) continue;
    codecs.add(_withoutNulls({
      'mimeType': ec['mimeType'],
      'payloadType': ec['localPayloadType'],
      'clockRate': ec['clockRate'],
      'channels': ec['channels'],
      'parameters': remote ? ec['remoteParameters'] : ec['localParameters'],
      'rtcpFeedback': ec['rtcpFeedback'],
    }));
    if (truthy(ec['localRtxPayloadType'])) {
      codecs.add({
        'mimeType': '${ec['kind']}/rtx',
        'payloadType': ec['localRtxPayloadType'],
        'clockRate': ec['clockRate'],
        'parameters': {'apt': ec['localPayloadType']},
        'rtcpFeedback': <Json>[],
      });
    }
  }
  final exts = params['headerExtensions'] as List<Json>;
  for (final ext in _list(extended['headerExtensions'])) {
    if ((truthy(ext['kind']) && ext['kind'] != kind) ||
        (ext['direction'] != 'sendrecv' && ext['direction'] != 'sendonly')) {
      continue;
    }
    exts.add({'uri': ext['uri'], 'id': ext['sendId'], 'encrypt': ext['encrypt'], 'parameters': <String, dynamic>{}});
  }
  return params;
}

/// RTP parameters of the given kind for sending media. `mid`, encodings and rtcp are left empty.
Json getSendingRtpParameters(String kind, Json extended) => _sendingParams(kind, extended, remote: false);

/// RTP parameters of the given kind suitable for the remote SDP answer.
Json getSendingRemoteRtpParameters(String kind, Json extended) {
  final params = _sendingParams(kind, extended, remote: true);
  final exts = _list(params['headerExtensions']);
  final codecs = _list(params['codecs']);
  bool hasExt(String uri) => exts.any((e) => e['uri'] == uri);
  bool Function(Json) keep;
  if (hasExt('http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01')) {
    keep = (fb) => fb['type'] != 'goog-remb';
  } else if (hasExt('http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time')) {
    keep = (fb) => fb['type'] != 'transport-cc';
  } else {
    keep = (fb) => fb['type'] != 'transport-cc' && fb['type'] != 'goog-remb';
  }
  for (final codec in codecs) {
    codec['rtcpFeedback'] = _list(codec['rtcpFeedback']).where(keep).toList();
  }
  return params;
}

/// Reduce codecs to those compatible with [capCodec] (or the first one + its RTX).
List<Json> reduceCodecs(List<Json> codecs, [Json? capCodec]) {
  final filtered = <Json>[];
  if (capCodec == null) {
    filtered.add(codecs[0]);
    if (codecs.length > 1 && isRtxCodec(codecs[1])) filtered.add(codecs[1]);
  } else {
    for (var idx = 0; idx < codecs.length; ++idx) {
      if (matchCodecs(codecs[idx], capCodec, strict: true)) {
        filtered.add(codecs[idx]);
        if (idx + 1 < codecs.length && isRtxCodec(codecs[idx + 1])) filtered.add(codecs[idx + 1]);
        break;
      }
    }
    if (filtered.isEmpty) throw ArgumentError('no matching codec found');
  }
  return filtered;
}

/// Whether media of [kind] can be sent with the given capabilities.
bool canSend(String kind, Json rtpCapabilities) => _list(rtpCapabilities['codecs']).any((c) => c['kind'] == kind);

/// Whether the given RTP parameters can be received with the given capabilities.
bool canReceive(Json rtpParameters, Json rtpCapabilities) {
  validateAndNormalizeRtpParameters(rtpParameters);
  final codecs = _list(rtpParameters['codecs']);
  if (codecs.isEmpty) return false;
  final first = codecs[0];
  return _list(rtpCapabilities['codecs']).any((c) => c['preferredPayloadType'] == first['payloadType']);
}

bool isRtxCodec(Json? codec) => codec != null && _rtxRegex.hasMatch(codec['mimeType'] as String? ?? '');

bool matchCodecs(Json a, Json b, {bool strict = false, bool modify = false}) {
  final aMime = (a['mimeType'] as String).toLowerCase();
  final bMime = (b['mimeType'] as String).toLowerCase();
  if (aMime != bMime) return false;
  if (a['clockRate'] != b['clockRate']) return false;
  if (a['channels'] != b['channels']) return false;
  final aParams = (a['parameters'] as Map?)?.cast<String, dynamic>() ?? <String, dynamic>{};
  final bParams = (b['parameters'] as Map?)?.cast<String, dynamic>() ?? <String, dynamic>{};
  switch (aMime) {
    case 'video/h264':
      if (strict) {
        if ((aParams['packetization-mode'] ?? 0) != (bParams['packetization-mode'] ?? 0)) return false;
        if (!h264.isSameProfile(aParams, bParams)) return false;
        String? selected;
        try {
          selected = h264.generateProfileLevelIdStringForAnswer(aParams, bParams);
        } catch (_) {
          return false;
        }
        if (modify) {
          if (selected != null) {
            aParams['profile-level-id'] = selected;
            bParams['profile-level-id'] = selected;
          } else {
            aParams.remove('profile-level-id');
            bParams.remove('profile-level-id');
          }
        }
      }
    case 'video/vp9':
      if (strict) {
        if ((aParams['profile-id'] ?? 0) != (bParams['profile-id'] ?? 0)) return false;
      }
  }
  return true;
}

bool _matchHeaderExtensions(Json a, Json b) {
  if (truthy(a['kind']) && truthy(b['kind']) && a['kind'] != b['kind']) return false;
  return a['uri'] == b['uri'];
}

List<Json> _reduceRtcpFeedback(Json a, Json b) {
  final out = <Json>[];
  for (final aFb in _list(a['rtcpFeedback'])) {
    final match = _firstWhereOrNull(
      _list(b['rtcpFeedback']),
      (bFb) =>
          bFb['type'] == aFb['type'] &&
          (bFb['parameter'] == aFb['parameter'] || (!truthy(bFb['parameter']) && !truthy(aFb['parameter']))),
    );
    if (match != null) out.add(match);
  }
  return out;
}

Json _withoutNulls(Json m) => m..removeWhere((_, v) => v == null);

T? _firstWhereOrNull<T>(Iterable<T> items, bool Function(T) test) {
  for (final i in items) {
    if (test(i)) return i;
  }
  return null;
}
