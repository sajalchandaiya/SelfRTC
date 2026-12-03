// Dart port of mediasoup-client 3.26 `handlers/sdp/commonUtils.ts`.
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See ../LICENSE.mediasoup-client.

import 'package:sdp_transform/sdp_transform.dart' as sdp_transform;

import '../utils.dart';

final _rtxRegex = RegExp(r'.+/rtx$', caseSensitive: false);

List<Map<String, dynamic>> sdpList(dynamic v) =>
    v == null ? <Map<String, dynamic>>[] : (v as List).map((e) => (e as Map).cast<String, dynamic>()).toList();

/// Extracts RTP capabilities from a local SDP (BUNDLE assumed).
Json extractRtpCapabilities(Map<String, dynamic> sdpObject) {
  final codecsMap = <int, Json>{};
  final headerExtensionMap = <String, Json>{};
  for (final m in sdpList(sdpObject['media'])) {
    final kind = m['type'];
    if (kind != 'audio' && kind != 'video') continue;
    for (final rtp in sdpList(m['rtp'])) {
      final codec = <String, dynamic>{
        'kind': kind,
        'mimeType': '$kind/${rtp['codec']}',
        'preferredPayloadType': rtp['payload'],
        'clockRate': rtp['rate'],
        if (rtp['encoding'] != null && rtp['encoding'] != '') 'channels': rtp['encoding'],
        'parameters': <String, dynamic>{},
        'rtcpFeedback': <Json>[],
      };
      codecsMap[rtp['payload'] as int] = codec;
    }
    for (final fmtp in sdpList(m['fmtp'])) {
      final parameters = sdp_transform.parseParams(fmtp['config'].toString()).cast<String, dynamic>();
      final codec = codecsMap[fmtp['payload']];
      if (codec == null) continue;
      if (parameters.containsKey('profile-level-id')) {
        parameters['profile-level-id'] = parameters['profile-level-id'].toString();
      }
      codec['parameters'] = parameters;
    }
    for (final fb in sdpList(m['rtcpFb'])) {
      final feedback = <String, dynamic>{'type': fb['type']};
      final sub = fb['subtype'];
      if (sub != null && sub != '') feedback['parameter'] = sub;
      if (fb['payload'] != '*') {
        final codec = codecsMap[int.tryParse(fb['payload'].toString())];
        if (codec == null) continue;
        (codec['rtcpFeedback'] as List).add(feedback);
      } else {
        for (final codec in codecsMap.values) {
          if (codec['kind'] == kind && !_rtxRegex.hasMatch(codec['mimeType'] as String)) {
            (codec['rtcpFeedback'] as List).add(Map<String, dynamic>.from(feedback));
          }
        }
      }
    }
    for (final ext in sdpList(m['ext'])) {
      if (ext['encrypt-uri'] != null) continue;
      final headerExtension = <String, dynamic>{'kind': kind, 'uri': ext['uri'], 'preferredId': ext['value']};
      headerExtensionMap['$kind:${ext['value']}'] = headerExtension;
    }
  }
  return {'codecs': codecsMap.values.toList(), 'headerExtensions': headerExtensionMap.values.toList()};
}

/// Extracts local DTLS parameters from a local SDP.
Json extractDtlsParameters(Map<String, dynamic> sdpObject) {
  var setup = sdpObject['setup'] as String?;
  var fingerprint = (sdpObject['fingerprint'] as Map?)?.cast<String, dynamic>();
  if (setup == null || fingerprint == null) {
    final media = sdpList(sdpObject['media']).where((m) => m['port'] != 0).firstOrNull;
    if (media != null) {
      setup ??= media['setup'] as String?;
      fingerprint ??= (media['fingerprint'] as Map?)?.cast<String, dynamic>();
    }
  }
  if (setup == null) throw StateError('no a=setup found at SDP session or media level');
  if (fingerprint == null) throw StateError('no a=fingerprint found at SDP session or media level');
  String? role;
  switch (setup) {
    case 'active':
      role = 'client';
    case 'passive':
      role = 'server';
    case 'actpass':
      role = 'auto';
  }
  return {
    if (role != null) 'role': role,
    'fingerprints': [
      {'algorithm': fingerprint['type'], 'value': fingerprint['hash']},
    ],
  };
}

String getCname(Map<String, dynamic> offerMediaObject) {
  final line = sdpList(offerMediaObject['ssrcs']).where((l) => l['attribute'] == 'cname').firstOrNull;
  return line == null ? '' : line['value'].toString();
}

/// Applies codec parameters of the offer to an SDP answer m= section.
void applyCodecParameters({required Json offerRtpParameters, required Map<String, dynamic> answerMediaObject}) {
  for (final codec in sdpList(offerRtpParameters['codecs'])) {
    final mimeType = (codec['mimeType'] as String).toLowerCase();
    if (mimeType != 'audio/opus') continue;
    final rtp = sdpList(answerMediaObject['rtp']).where((r) => r['payload'] == codec['payloadType']).firstOrNull;
    if (rtp == null) continue;
    answerMediaObject['fmtp'] ??= <dynamic>[];
    final fmtps = answerMediaObject['fmtp'] as List;
    var fmtp = fmtps.cast<Map>().where((f) => f['payload'] == codec['payloadType']).firstOrNull;
    if (fmtp == null) {
      fmtp = <String, dynamic>{'payload': codec['payloadType'], 'config': ''};
      fmtps.add(fmtp);
    }
    final parameters = sdp_transform.parseParams(fmtp['config'].toString());
    final spropStereo = (codec['parameters'] as Map?)?['sprop-stereo'];
    if (spropStereo != null) {
      final n = spropStereo is num ? spropStereo : num.tryParse(spropStereo.toString()) ?? 0;
      parameters['stereo'] = n != 0 ? 1 : 0;
    }
    final buf = StringBuffer();
    parameters.forEach((key, value) {
      if (buf.isNotEmpty) buf.write(';');
      buf.write('$key=$value');
    });
    fmtp['config'] = buf.toString();
  }
}

bool isRtxMime(String mime) => _rtxRegex.hasMatch(mime);
