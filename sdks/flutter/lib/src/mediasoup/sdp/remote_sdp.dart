// Dart port of mediasoup-client 3.26 `handlers/sdp/RemoteSdp.ts`
// (WebRTC transports only: no plain RTP, no SCTP/DataChannels).
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See ../LICENSE.mediasoup-client.

import 'package:sdp_transform/sdp_transform.dart' as sdp_transform;

import '../utils.dart';
import 'remote_media_section.dart';

/// Version string written into the SDP origin (kept equal to the ported JS version).
const mediasoupClientVersion = '3.26.0';

const _dependencyDescriptorCodecs = ['av1', 'h264'];

class MediaSectionIdx {
  const MediaSectionIdx(this.idx, [this.reuseMid]);
  final int idx;
  final String? reuseMid;
}

class RemoteSdp {
  RemoteSdp({Json? iceParameters, List<Json>? iceCandidates, Json? dtlsParameters})
      : _iceParameters = iceParameters,
        _iceCandidates = iceCandidates,
        _dtlsParameters = dtlsParameters == null ? null : deepClone(dtlsParameters) {
    _sdpObject = {
      'version': 0,
      'origin': {
        'address': '0.0.0.0',
        'ipVer': 4,
        'netType': 'IN',
        'sessionId': '10000',
        'sessionVersion': 0,
        'username': 'mediasoup-client-v$mediasoupClientVersion',
      },
      'name': '-',
      'timing': {'start': 0, 'stop': 0},
      'media': <dynamic>[],
    };
    _sdpObject['iceOptions'] = 'ice2';
    if (iceParameters?['iceLite'] == true) _sdpObject['icelite'] = 'ice-lite';
    final dtls = _dtlsParameters;
    if (dtls != null) {
      _sdpObject['msidSemantic'] = {'semantic': 'WMS', 'token': '*'};
      final fps = (dtls['fingerprints'] as List).cast<Map>();
      final last = fps.last;
      _sdpObject['fingerprint'] = {'type': last['algorithm'], 'hash': last['value']};
      _sdpObject['groups'] = [
        {'type': 'BUNDLE', 'mids': ''},
      ];
    }
  }

  Json? _iceParameters;
  final List<Json>? _iceCandidates;
  final Json? _dtlsParameters;
  final List<RemoteMediaSection> _mediaSections = [];
  final Map<String, int> _midToIndex = {};
  String? _firstMid;
  late final Map<String, dynamic> _sdpObject;

  void updateIceParameters(Json iceParameters) {
    _iceParameters = iceParameters;
    if (iceParameters['iceLite'] == true) {
      _sdpObject['icelite'] = 'ice-lite';
    } else {
      _sdpObject.remove('icelite');
    }
    for (final s in _mediaSections) {
      s.setIceParameters(iceParameters);
    }
  }

  void updateDtlsRole(String role) {
    _dtlsParameters?['role'] = role;
    for (final s in _mediaSections) {
      s.setDtlsRole(role);
    }
  }

  void setSessionExtmapAllowMixed() => setExtmapAllowMixed(_sdpObject);

  MediaSectionIdx getNextMediaSectionIdx() {
    for (var idx = 0; idx < _mediaSections.length; ++idx) {
      final s = _mediaSections[idx];
      if (s.closed) return MediaSectionIdx(idx, s.mid);
    }
    return MediaSectionIdx(_mediaSections.length);
  }

  void send({
    required Map<String, dynamic> offerMediaObject,
    String? reuseMid,
    required Json offerRtpParameters,
    required Json answerRtpParameters,
    ProducerCodecOptions? codecOptions,
  }) {
    final section = RemoteAnswerMediaSection(
      iceParameters: _iceParameters,
      iceCandidates: _iceCandidates,
      dtlsParameters: _dtlsParameters,
      offerMediaObject: offerMediaObject,
      offerRtpParameters: offerRtpParameters,
      answerRtpParameters: answerRtpParameters,
      codecOptions: codecOptions,
    );
    final obj = section.mediaObject;
    final hasDdCodec = (obj['rtp'] as List)
        .any((rtp) => _dependencyDescriptorCodecs.contains(rtp['codec'].toString().toLowerCase()));
    if (!hasDdCodec && obj['ext'] != null) {
      obj['ext'] = (obj['ext'] as List)
          .where((e) => e['uri'] != 'https://aomediacodec.github.io/av1-rtp-spec/#dependency-descriptor-rtp-header-extension')
          .toList();
    }
    if (reuseMid != null) {
      _replaceMediaSection(section, reuseMid);
    } else if (!_midToIndex.containsKey(section.mid)) {
      _addMediaSection(section);
    } else {
      _replaceMediaSection(section);
    }
  }

  void receive({
    required String mid,
    required String kind,
    required Json offerRtpParameters,
    required String streamId,
    required String trackId,
  }) {
    setSessionExtmapAllowMixed();
    final section = RemoteOfferMediaSection(
      iceParameters: _iceParameters,
      iceCandidates: _iceCandidates,
      dtlsParameters: _dtlsParameters,
      mid: mid,
      kind: kind,
      offerRtpParameters: offerRtpParameters,
      streamId: streamId,
      trackId: trackId,
    );
    final old = _mediaSections.where((m) => m.closed && m.mediaObject['type'] == kind).firstOrNull;
    if (old != null) {
      _replaceMediaSection(section, old.mid);
    } else {
      _addMediaSection(section);
    }
  }

  void pauseMediaSection(String mid) => _findMediaSection(mid).pause();
  void resumeSendingMediaSection(String mid) => _findMediaSection(mid).resume();
  void resumeReceivingMediaSection(String mid) => _findMediaSection(mid).resume();
  void disableMediaSection(String mid) => _findMediaSection(mid).disable();

  /// Closes a media section. Returns false if it was the first one (only disabled then).
  bool closeMediaSection(String mid) {
    final section = _findMediaSection(mid);
    if (mid == _firstMid) {
      disableMediaSection(mid);
      return false;
    }
    section.close();
    _regenerateBundleMids();
    return true;
  }

  void muxMediaSectionSimulcast(String mid, List<Json> encodings) {
    final section = _findMediaSection(mid);
    if (section is RemoteAnswerMediaSection) section.muxSimulcastStreams(encodings);
    _replaceMediaSection(section);
  }

  String getSdp() {
    final origin = _sdpObject['origin'] as Map;
    origin['sessionVersion'] = (origin['sessionVersion'] as int) + 1;
    return sdp_transform.write(_sdpObject, null);
  }

  void _addMediaSection(RemoteMediaSection s) {
    _firstMid ??= s.mid;
    _mediaSections.add(s);
    _midToIndex[s.mid] = _mediaSections.length - 1;
    (_sdpObject['media'] as List).add(s.mediaObject);
    _regenerateBundleMids();
  }

  void _replaceMediaSection(RemoteMediaSection s, [String? reuseMid]) {
    if (reuseMid != null) {
      final idx = _midToIndex[reuseMid];
      if (idx == null) throw StateError("no media section found for reuseMid '$reuseMid'");
      final old = _mediaSections[idx];
      _mediaSections[idx] = s;
      _midToIndex.remove(old.mid);
      _midToIndex[s.mid] = idx;
      (_sdpObject['media'] as List)[idx] = s.mediaObject;
      _regenerateBundleMids();
    } else {
      final idx = _midToIndex[s.mid];
      if (idx == null) throw StateError("no media section found with mid '${s.mid}'");
      _mediaSections[idx] = s;
      (_sdpObject['media'] as List)[idx] = s.mediaObject;
    }
  }

  RemoteMediaSection _findMediaSection(String mid) {
    final idx = _midToIndex[mid];
    if (idx == null) throw StateError("no media section found with mid '$mid'");
    return _mediaSections[idx];
  }

  void _regenerateBundleMids() {
    if (_dtlsParameters == null) return;
    ((_sdpObject['groups'] as List)[0] as Map)['mids'] =
        _mediaSections.where((s) => !s.closed).map((s) => s.mid).join(' ');
  }
}
