// Dart port of mediasoup-client 3.26 `handlers/sdp/RemoteMediaSection.ts`
// (WebRTC transports only: no plain RTP, no SCTP/DataChannels).
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See ../LICENSE.mediasoup-client.

import 'package:sdp_transform/sdp_transform.dart' as sdp_transform;

import '../utils.dart';
import 'common_utils.dart';

final _mimeTypeRegex = RegExp(r'^(audio|video)/(.+)', caseSensitive: false);

String _codecName(Json codec) {
  final m = _mimeTypeRegex.firstMatch(codec['mimeType'] as String);
  if (m == null) throw ArgumentError('invalid codec.mimeType');
  return m.group(2)!;
}

const _extmapAllowMixedKey = 'extmap-allow-mixed';

/// Dart sdp_transform stores a=extmap-allow-mixed differently from the JS one; this
/// checks both representations.
bool hasExtmapAllowMixed(Map<String, dynamic> obj) =>
    obj[_extmapAllowMixedKey] != null || (obj['extmapAllowMixed'] is List && (obj['extmapAllowMixed'] as List).isNotEmpty) ||
    obj['extmapAllowMixed'] == _extmapAllowMixedKey;

void setExtmapAllowMixed(Map<String, dynamic> obj) {
  obj.remove('extmapAllowMixed');
  obj[_extmapAllowMixedKey] = _extmapAllowMixedKey;
}

void _removeExtmapAllowMixed(Map<String, dynamic> obj) {
  obj.remove('extmapAllowMixed');
  obj.remove(_extmapAllowMixedKey);
}

String _fmtpConfig(Map<dynamic, dynamic> params) {
  final buf = StringBuffer();
  params.forEach((key, value) {
    if (buf.isNotEmpty) buf.write(';');
    buf.write('$key=$value');
  });
  return buf.toString();
}

abstract class RemoteMediaSection {
  RemoteMediaSection({Json? iceParameters, List<Json>? iceCandidates, Json? dtlsParameters}) {
    if (iceParameters != null) setIceParameters(iceParameters);
    if (iceCandidates != null) {
      final candidates = <Map<String, dynamic>>[];
      for (final c in iceCandidates) {
        final obj = <String, dynamic>{
          'foundation': c['foundation'],
          'component': 1,
          'ip': c['address'] ?? c['ip'],
          'port': c['port'],
          'priority': c['priority'],
          'transport': c['protocol'],
          'type': c['type'],
        };
        if (c['tcpType'] != null) obj['tcptype'] = c['tcpType'];
        candidates.add(obj);
      }
      mediaObject['candidates'] = candidates;
      mediaObject['endOfCandidates'] = 'end-of-candidates';
      mediaObject['iceOptions'] = 'renomination';
    }
    if (dtlsParameters != null) setDtlsRole(dtlsParameters['role'] as String?);
  }

  final Map<String, dynamic> mediaObject = {
    'type': '',
    'port': 0,
    'protocol': '',
    'payloads': '',
    'rtp': <dynamic>[],
    'fmtp': <dynamic>[],
  };

  String get mid => mediaObject['mid'].toString();
  bool get closed => mediaObject['port'] == 0;

  void setIceParameters(Json iceParameters) {
    mediaObject['iceUfrag'] = iceParameters['usernameFragment'];
    mediaObject['icePwd'] = iceParameters['password'];
  }

  void setDtlsRole(String? role);
  void resume();

  void pause() => mediaObject['direction'] = 'inactive';
  void disable() => pause();

  void close() {
    disable();
    mediaObject['port'] = 0;
    for (final k in [
      'candidates',
      'endOfCandidates',
      'iceUfrag',
      'icePwd',
      'iceOptions',
      'rtcp',
      'rtcpFb',
      'ssrcs',
      'ssrcGroups',
      'simulcast',
      'simulcast_03',
      'rids',
    ]) {
      mediaObject.remove(k);
    }
    mediaObject['rtp'] = <dynamic>[];
    mediaObject['fmtp'] = <dynamic>[];
    _removeExtmapAllowMixed(mediaObject);
  }
}

/// Codec options applied to the SDP answer for a sending m= section.
class ProducerCodecOptions {
  const ProducerCodecOptions({
    this.opusStereo,
    this.opusFec,
    this.opusDtx,
    this.opusMaxPlaybackRate,
    this.opusMaxAverageBitrate,
    this.opusPtime,
    this.opusNack,
    this.videoGoogleStartBitrate,
    this.videoGoogleMaxBitrate,
    this.videoGoogleMinBitrate,
  });
  final bool? opusStereo;
  final bool? opusFec;
  final bool? opusDtx;
  final int? opusMaxPlaybackRate;
  final int? opusMaxAverageBitrate;
  final int? opusPtime;
  final bool? opusNack;
  final int? videoGoogleStartBitrate;
  final int? videoGoogleMaxBitrate;
  final int? videoGoogleMinBitrate;
}

class RemoteAnswerMediaSection extends RemoteMediaSection {
  RemoteAnswerMediaSection({
    super.iceParameters,
    super.iceCandidates,
    super.dtlsParameters,
    required Map<String, dynamic> offerMediaObject,
    required Json offerRtpParameters,
    required Json answerRtpParameters,
    ProducerCodecOptions? codecOptions,
  }) {
    mediaObject['mid'] = offerMediaObject['mid'].toString();
    mediaObject['type'] = offerMediaObject['type'];
    mediaObject['protocol'] = offerMediaObject['protocol'];
    mediaObject['connection'] = <String, dynamic>{'ip': '127.0.0.1', 'version': 4};
    mediaObject['port'] = 7;

    final type = offerMediaObject['type'];
    if (type != 'audio' && type != 'video') {
      throw UnsupportedError('only audio/video m= sections are supported');
    }
    mediaObject['direction'] = 'recvonly';
    final rtpList = <dynamic>[];
    final rtcpFbList = <dynamic>[];
    final fmtpList = <dynamic>[];
    mediaObject['rtp'] = rtpList;
    mediaObject['rtcpFb'] = rtcpFbList;
    mediaObject['fmtp'] = fmtpList;

    final answerCodecs = sdpList(answerRtpParameters['codecs']);
    final offerCodecs = sdpList(offerRtpParameters['codecs']);
    for (final codec in answerCodecs) {
      final rtp = <String, dynamic>{
        'payload': codec['payloadType'],
        'codec': _codecName(codec),
        'rate': codec['clockRate'],
      };
      if ((codec['channels'] as num? ?? 0) > 1) rtp['encoding'] = codec['channels'];
      rtpList.add(rtp);

      final codecParameters = deepClone<Map<String, dynamic>>(
          (codec['parameters'] as Map?)?.cast<String, dynamic>() ?? <String, dynamic>{});
      var codecRtcpFeedback = sdpList(deepClone(codec['rtcpFeedback'] ?? <dynamic>[]));

      if (codecOptions != null) {
        final o = codecOptions;
        // NOTE: like the JS code, this mutates the offer codec (the producer's rtpParameters).
        final offerCodec = offerCodecs.firstWhere((c) => c['payloadType'] == codec['payloadType']);
        final offerParams = offerCodec['parameters'] as Map;
        switch ((codec['mimeType'] as String).toLowerCase()) {
          case 'audio/opus':
          case 'audio/multiopus':
            if (o.opusStereo != null) {
              offerParams['sprop-stereo'] = o.opusStereo! ? 1 : 0;
              codecParameters['stereo'] = o.opusStereo! ? 1 : 0;
            }
            if (o.opusFec != null) {
              offerParams['useinbandfec'] = o.opusFec! ? 1 : 0;
              codecParameters['useinbandfec'] = o.opusFec! ? 1 : 0;
            }
            if (o.opusDtx != null) {
              offerParams['usedtx'] = o.opusDtx! ? 1 : 0;
              codecParameters['usedtx'] = o.opusDtx! ? 1 : 0;
            }
            if (o.opusMaxPlaybackRate != null) codecParameters['maxplaybackrate'] = o.opusMaxPlaybackRate;
            if (o.opusMaxAverageBitrate != null) codecParameters['maxaveragebitrate'] = o.opusMaxAverageBitrate;
            if (o.opusPtime != null) {
              offerParams['ptime'] = o.opusPtime;
              codecParameters['ptime'] = o.opusPtime;
            }
            if (o.opusNack != true) {
              offerCodec['rtcpFeedback'] = sdpList(offerCodec['rtcpFeedback'])
                  .where((fb) => fb['type'] != 'nack' || truthy(fb['parameter']))
                  .toList();
              codecRtcpFeedback =
                  codecRtcpFeedback.where((fb) => fb['type'] != 'nack' || truthy(fb['parameter'])).toList();
            }
          case 'video/vp8':
          case 'video/vp9':
          case 'video/h264':
          case 'video/h265':
          case 'video/av1':
            if (o.videoGoogleStartBitrate != null) codecParameters['x-google-start-bitrate'] = o.videoGoogleStartBitrate;
            if (o.videoGoogleMaxBitrate != null) codecParameters['x-google-max-bitrate'] = o.videoGoogleMaxBitrate;
            if (o.videoGoogleMinBitrate != null) codecParameters['x-google-min-bitrate'] = o.videoGoogleMinBitrate;
        }
      }

      final config = _fmtpConfig(codecParameters);
      if (config.isNotEmpty) fmtpList.add(<String, dynamic>{'payload': codec['payloadType'], 'config': config});
      for (final fb in codecRtcpFeedback) {
        rtcpFbList.add(<String, dynamic>{
          'payload': codec['payloadType'],
          'type': fb['type'],
          if (fb['parameter'] != null) 'subtype': fb['parameter'],
        });
      }
    }
    mediaObject['payloads'] = answerCodecs.map((c) => c['payloadType']).join(' ');

    final exts = <dynamic>[];
    mediaObject['ext'] = exts;
    final offerExts = sdpList(offerMediaObject['ext']);
    for (final ext in sdpList(answerRtpParameters['headerExtensions'])) {
      if (!offerExts.any((l) => l['uri'] == ext['uri'])) continue;
      exts.add(<String, dynamic>{'uri': ext['uri'], 'value': ext['id']});
    }

    if (hasExtmapAllowMixed(offerMediaObject)) setExtmapAllowMixed(mediaObject);

    // Simulcast.
    final simulcast = (offerMediaObject['simulcast'] as Map?)?.cast<String, dynamic>();
    final simulcast03 = (offerMediaObject['simulcast_03'] as Map?)?.cast<String, dynamic>();
    if (simulcast != null) {
      mediaObject['simulcast'] = <String, dynamic>{'dir1': 'recv', 'list1': simulcast['list1']};
      mediaObject['rids'] = _recvRids(offerMediaObject);
    } else if (simulcast03 != null) {
      mediaObject['simulcast_03'] = <String, dynamic>{
        'value': simulcast03['value'].toString().replaceAll('send', 'recv'),
      };
      mediaObject['rids'] = _recvRids(offerMediaObject);
    }

    mediaObject['rtcpMux'] = 'rtcp-mux';
    mediaObject['rtcpRsize'] = 'rtcp-rsize';
  }

  static List<dynamic> _recvRids(Map<String, dynamic> offerMediaObject) => [
        for (final rid in sdpList(offerMediaObject['rids']))
          if (rid['direction'] == 'send') <String, dynamic>{'id': rid['id'], 'direction': 'recv'},
      ];

  @override
  void setDtlsRole(String? role) {
    switch (role) {
      case 'client':
        mediaObject['setup'] = 'active';
      case 'server':
        mediaObject['setup'] = 'passive';
      case 'auto':
        mediaObject['setup'] = 'actpass';
    }
  }

  @override
  void resume() => mediaObject['direction'] = 'recvonly';

  void muxSimulcastStreams(List<Json> encodings) {
    final simulcast = mediaObject['simulcast'] as Map?;
    if (simulcast == null || simulcast['list1'] == null) return;
    final layers = <String, Json>{};
    for (final e in encodings) {
      if (e['rid'] != null) layers[e['rid'].toString()] = e;
    }
    final streams = sdp_transform.parseSimulcastStreamList(simulcast['list1'].toString());
    for (final stream in streams) {
      for (final format in stream as List) {
        format['paused'] = layers[format['scid'].toString()]?['active'] != true;
      }
    }
    simulcast['list1'] = streams
        .map((formats) => (formats as List).map((f) => '${f['paused'] == true ? '~' : ''}${f['scid']}').join(','))
        .join(';');
  }
}

class RemoteOfferMediaSection extends RemoteMediaSection {
  RemoteOfferMediaSection({
    super.iceParameters,
    super.iceCandidates,
    super.dtlsParameters,
    required String mid,
    required String kind,
    required Json offerRtpParameters,
    required String streamId,
    required String trackId,
  }) {
    mediaObject['mid'] = mid;
    mediaObject['type'] = kind;
    mediaObject['connection'] = <String, dynamic>{'ip': '127.0.0.1', 'version': 4};
    mediaObject['protocol'] = 'UDP/TLS/RTP/SAVPF';
    mediaObject['port'] = 7;
    setExtmapAllowMixed(mediaObject);

    if (kind != 'audio' && kind != 'video') throw UnsupportedError('only audio/video m= sections are supported');
    mediaObject['direction'] = 'sendonly';
    final rtpList = <dynamic>[];
    final rtcpFbList = <dynamic>[];
    final fmtpList = <dynamic>[];
    mediaObject['rtp'] = rtpList;
    mediaObject['rtcpFb'] = rtcpFbList;
    mediaObject['fmtp'] = fmtpList;
    mediaObject['msid'] = '$streamId $trackId';

    final codecs = sdpList(offerRtpParameters['codecs']);
    for (final codec in codecs) {
      final rtp = <String, dynamic>{
        'payload': codec['payloadType'],
        'codec': _codecName(codec),
        'rate': codec['clockRate'],
      };
      if ((codec['channels'] as num? ?? 0) > 1) rtp['encoding'] = codec['channels'];
      rtpList.add(rtp);
      final config = _fmtpConfig((codec['parameters'] as Map?) ?? const {});
      if (config.isNotEmpty) fmtpList.add(<String, dynamic>{'payload': codec['payloadType'], 'config': config});
      for (final fb in sdpList(codec['rtcpFeedback'])) {
        rtcpFbList.add(<String, dynamic>{
          'payload': codec['payloadType'],
          'type': fb['type'],
          if (fb['parameter'] != null) 'subtype': fb['parameter'],
        });
      }
    }
    mediaObject['payloads'] = codecs.map((c) => c['payloadType']).join(' ');
    mediaObject['ext'] = [
      for (final ext in sdpList(offerRtpParameters['headerExtensions']))
        <String, dynamic>{'uri': ext['uri'], 'value': ext['id']},
    ];
    mediaObject['rtcpMux'] = 'rtcp-mux';
    mediaObject['rtcpRsize'] = 'rtcp-rsize';

    final encoding = sdpList(offerRtpParameters['encodings']).first;
    final ssrc = encoding['ssrc'];
    final rtxSsrc = (encoding['rtx'] as Map?)?['ssrc'];
    final cname = (offerRtpParameters['rtcp'] as Map?)?['cname'];
    final ssrcs = <dynamic>[];
    final groups = <dynamic>[];
    mediaObject['ssrcs'] = ssrcs;
    mediaObject['ssrcGroups'] = groups;
    if (truthy(ssrc) && truthy(cname)) {
      ssrcs.add(<String, dynamic>{'id': ssrc, 'attribute': 'cname', 'value': cname});
    }
    if (truthy(rtxSsrc)) {
      if (truthy(cname)) ssrcs.add(<String, dynamic>{'id': rtxSsrc, 'attribute': 'cname', 'value': cname});
      if (truthy(ssrc)) groups.add(<String, dynamic>{'semantics': 'FID', 'ssrcs': '$ssrc $rtxSsrc'});
    }
  }

  @override
  void setDtlsRole(String? role) => mediaObject['setup'] = 'actpass';

  @override
  void resume() => mediaObject['direction'] = 'sendonly';
}
