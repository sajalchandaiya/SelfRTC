// Unified-Plan WebRTC handler on top of flutter_webrtc.
// Dart port of mediasoup-client 3.26 `handlers/Chrome111.ts` (no DataChannels).
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See LICENSE.mediasoup-client in this directory.

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:sdp_transform/sdp_transform.dart' as sdp_transform;

import 'ortc.dart' as ortc;
import 'sdp/common_utils.dart' as common;
import 'sdp/remote_media_section.dart';
import 'sdp/remote_sdp.dart';
import 'sdp/unified_plan_utils.dart' as unified;
import 'utils.dart';

const _pcConfigBase = <String, dynamic>{
  'bundlePolicy': 'max-bundle',
  'rtcpMuxPolicy': 'require',
  'sdpSemantics': 'unified-plan',
};

/// Adds RTCP NACK for Opus (libwebrtc supports it but doesn't announce it).
void addNackSupportForOpus(Json caps) {
  for (final codec in (caps['codecs'] as List).cast<Json>()) {
    final mime = (codec['mimeType'] as String).toLowerCase();
    final fbs = (codec['rtcpFeedback'] as List?) ?? <dynamic>[];
    if ((mime == 'audio/opus' || mime == 'audio/multiopus') &&
        !fbs.any((fb) => fb['type'] == 'nack' && !truthy(fb['parameter']))) {
      codec['rtcpFeedback'] = [...fbs, <String, dynamic>{'type': 'nack'}];
    }
  }
}

Json getLocalRtpCapabilities(Map<String, dynamic> localSdpObject) {
  final caps = common.extractRtpCapabilities(localSdpObject);
  ortc.validateAndNormalizeRtpCapabilities(caps);
  addNackSupportForOpus(caps);
  return caps;
}

/// Native RTP capabilities of this WebRTC engine for [direction] (`sendonly` / `recvonly`).
Future<Json> getNativeRtpCapabilities(String direction) async {
  final pc = await createPeerConnection({..._pcConfigBase, 'iceServers': <dynamic>[]});
  try {
    final dir = direction == 'sendonly' ? TransceiverDirection.SendOnly : TransceiverDirection.RecvOnly;
    await pc.addTransceiver(
        kind: RTCRtpMediaType.RTCRtpMediaTypeAudio, init: RTCRtpTransceiverInit(direction: dir));
    await pc.addTransceiver(
        kind: RTCRtpMediaType.RTCRtpMediaTypeVideo, init: RTCRtpTransceiverInit(direction: dir));
    final offer = await pc.createOffer({});
    return getLocalRtpCapabilities(sdp_transform.parse(offer.sdp!));
  } finally {
    await pc.close();
  }
}

class HandlerSendResult {
  HandlerSendResult(this.localId, this.rtpParameters, this.rtpSender);
  final String localId;
  final Json rtpParameters;
  final RTCRtpSender rtpSender;
}

class HandlerReceiveResult {
  HandlerReceiveResult(this.localId, this.track, this.stream, this.rtpReceiver);
  final String localId;
  final MediaStreamTrack track;
  final MediaStream? stream;
  final RTCRtpReceiver rtpReceiver;
}

typedef ConnectCallback = Future<void> Function(Json dtlsParameters);

/// One RTCPeerConnection driven with SDP generated from mediasoup parameters.
class UnifiedPlanHandler {
  UnifiedPlanHandler._(this.direction, this._remoteSdp, this._getSendExtendedRtpCapabilities, this._onConnect,
      Json dtlsParameters) {
    final role = dtlsParameters['role'];
    if (role != null && role != 'auto') _forcedLocalDtlsRole = role == 'server' ? 'client' : 'server';
  }

  static Future<UnifiedPlanHandler> create({
    required String direction,
    required Json iceParameters,
    required List<Json> iceCandidates,
    required Json dtlsParameters,
    List<Map<String, dynamic>> iceServers = const [],
    String iceTransportPolicy = 'all',
    Json Function(Json nativeCaps)? getSendExtendedRtpCapabilities,
    required ConnectCallback onConnect,
  }) async {
    final h = UnifiedPlanHandler._(
      direction,
      RemoteSdp(iceParameters: iceParameters, iceCandidates: iceCandidates, dtlsParameters: dtlsParameters),
      getSendExtendedRtpCapabilities,
      onConnect,
      dtlsParameters,
    );
    h._pc = await createPeerConnection({
      ..._pcConfigBase,
      'iceServers': iceServers,
      'iceTransportPolicy': iceTransportPolicy,
    });
    h._pc.onConnectionState = (s) => h._emitState(_pcState(s));
    h._pc.onIceConnectionState = (s) {
      // Fallback for platforms that don't report connectionState.
      if (s == RTCIceConnectionState.RTCIceConnectionStateFailed) h._emitState('failed');
    };
    h._pc.onTrack = (event) {
      if (event.streams.isNotEmpty) h._remoteStreams[event.track.id ?? ''] = event.streams.first;
    };
    return h;
  }

  final String direction;
  final RemoteSdp _remoteSdp;
  final Json Function(Json nativeCaps)? _getSendExtendedRtpCapabilities;
  final ConnectCallback _onConnect;
  String? _forcedLocalDtlsRole;
  late final RTCPeerConnection _pc;
  final Map<String, RTCRtpTransceiver> _mapMidTransceiver = {};
  final Map<String, MediaStream> _remoteStreams = {};
  bool _transportReady = false;
  bool _closed = false;
  int _nextRecvLocalId = 0;
  final _stateController = StreamController<String>.broadcast();
  String _lastState = 'new';

  Stream<String> get connectionState => _stateController.stream;
  String get lastConnectionState => _lastState;
  RTCPeerConnection get peerConnection => _pc;

  void _emitState(String s) {
    if (_lastState == s || _closed) return;
    _lastState = s;
    _stateController.add(s);
  }

  static String _pcState(RTCPeerConnectionState s) => switch (s) {
        RTCPeerConnectionState.RTCPeerConnectionStateNew => 'new',
        RTCPeerConnectionState.RTCPeerConnectionStateConnecting => 'connecting',
        RTCPeerConnectionState.RTCPeerConnectionStateConnected => 'connected',
        RTCPeerConnectionState.RTCPeerConnectionStateDisconnected => 'disconnected',
        RTCPeerConnectionState.RTCPeerConnectionStateFailed => 'failed',
        RTCPeerConnectionState.RTCPeerConnectionStateClosed => 'closed',
      };

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    try {
      await _pc.close();
    } catch (_) {}
    await _stateController.close();
  }

  Future<void> updateIceServers(List<Map<String, dynamic>> iceServers) async {
    final config = Map<String, dynamic>.from(_pc.getConfiguration);
    config['iceServers'] = iceServers;
    await _pc.setConfiguration(config);
  }

  Future<void> restartIce(Json iceParameters) async {
    _assertNotClosed();
    _remoteSdp.updateIceParameters(iceParameters);
    if (!_transportReady) return;
    if (direction == 'send') {
      final offer = await _pc.createOffer({'iceRestart': true});
      await _pc.setLocalDescription(offer);
      await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'answer'));
    } else {
      await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'offer'));
      final answer = await _pc.createAnswer({});
      await _pc.setLocalDescription(answer);
    }
  }

  Future<List<StatsReport>> getStats() => _pc.getStats();

  // ------------------------------------------------------------------ sending

  Future<HandlerSendResult> send({
    required MediaStreamTrack track,
    required MediaStream stream,
    List<RTCRtpEncoding>? encodings,
    ProducerCodecOptions? codecOptions,
    Json? codec,
  }) async {
    _assertNotClosed();
    _assertDirection('send');
    final kind = track.kind!;
    if (encodings != null && encodings.length > 1) {
      var maxTemporalLayers = 1;
      for (final e in encodings) {
        final t = e.scalabilityMode != null ? parseScalabilityMode(e.scalabilityMode).temporalLayers : 3;
        if (t > maxTemporalLayers) maxTemporalLayers = t;
      }
      for (var i = 0; i < encodings.length; i++) {
        encodings[i].rid = 'r$i';
        encodings[i].scalabilityMode = 'L1T$maxTemporalLayers';
      }
    }

    final transceiver = await _pc.addTransceiver(
      track: track,
      kind: kind == 'audio' ? RTCRtpMediaType.RTCRtpMediaTypeAudio : RTCRtpMediaType.RTCRtpMediaTypeVideo,
      init: RTCRtpTransceiverInit(
        direction: TransceiverDirection.SendOnly,
        streams: [stream],
        sendEncodings: encodings,
      ),
    );
    try {
      final mediaSectionIdx = _remoteSdp.getNextMediaSectionIdx();
      final offer = await _pc.createOffer({});
      var localSdpObject = sdp_transform.parse(offer.sdp!);
      if (hasExtmapAllowMixed(localSdpObject)) _remoteSdp.setSessionExtmapAllowMixed();
      final nativeCaps = getLocalRtpCapabilities(localSdpObject);
      final sendExtended = _getSendExtendedRtpCapabilities!(nativeCaps);
      final sending = ortc.getSendingRtpParameters(kind, sendExtended);
      sending['codecs'] = ortc.reduceCodecs((sending['codecs'] as List).cast<Json>(), codec);
      final sendingRemote = ortc.getSendingRemoteRtpParameters(kind, sendExtended);
      sendingRemote['codecs'] = ortc.reduceCodecs((sendingRemote['codecs'] as List).cast<Json>(), codec);

      if (!_transportReady) {
        await _setupTransport(_forcedLocalDtlsRole ?? 'client', localSdpObject);
      }
      await _pc.setLocalDescription(offer);
      localSdpObject = sdp_transform.parse((await _pc.getLocalDescription())!.sdp!);
      final offerMediaObject = (localSdpObject['media'] as List)[mediaSectionIdx.idx] as Map<String, dynamic>;
      final localId = await _midOf(transceiver, sdpMid: offerMediaObject['mid']?.toString());
      sending['mid'] = localId;
      (sending['rtcp'] as Map)['cname'] = common.getCname(offerMediaObject);
      sending['msid'] = '${stream.id} ${track.id}';

      List<Json> parsedEncodings() =>
          unified.getRtpEncodings(offerMediaObject: offerMediaObject, codecs: sending['codecs'] as List);
      if (encodings == null || encodings.isEmpty) {
        sending['encodings'] = parsedEncodings();
      } else if (encodings.length == 1) {
        final list = parsedEncodings();
        list[0].addAll(_encodingToJson(encodings[0]));
        sending['encodings'] = list;
      } else {
        sending['encodings'] = encodings.map(_encodingToJson).toList();
      }

      _remoteSdp.send(
        offerMediaObject: offerMediaObject,
        reuseMid: mediaSectionIdx.reuseMid,
        offerRtpParameters: sending,
        answerRtpParameters: sendingRemote,
        codecOptions: codecOptions,
      );
      await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'answer'));
      _mapMidTransceiver[localId] = transceiver;
      return HandlerSendResult(localId, sending, transceiver.sender);
    } catch (e) {
      try {
        await transceiver.stop();
      } catch (_) {}
      rethrow;
    }
  }

  static Json _encodingToJson(RTCRtpEncoding e) => {
        'active': e.active,
        if (e.rid != null) 'rid': e.rid,
        if (e.maxBitrate != null) 'maxBitrate': e.maxBitrate,
        if (e.maxFramerate != null) 'maxFramerate': e.maxFramerate,
        if (e.scaleResolutionDownBy != null) 'scaleResolutionDownBy': e.scaleResolutionDownBy,
        if (e.scalabilityMode != null) 'scalabilityMode': e.scalabilityMode,
      };

  Future<void> stopSending(String localId) async {
    _assertDirection('send');
    if (_closed) return;
    final transceiver = _mapMidTransceiver[localId];
    if (transceiver == null) throw StateError('associated RTCRtpTransceiver not found');
    try {
      await transceiver.sender.replaceTrack(null);
    } catch (_) {}
    await _pc.removeTrack(transceiver.sender);
    final closed = _remoteSdp.closeMediaSection(localId);
    if (closed) {
      try {
        await transceiver.stop();
      } catch (_) {}
    }
    final offer = await _pc.createOffer({});
    await _pc.setLocalDescription(offer);
    await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'answer'));
    _mapMidTransceiver.remove(localId);
  }

  Future<void> replaceTrack(String localId, MediaStreamTrack? track) async {
    _assertNotClosed();
    final transceiver = _mapMidTransceiver[localId];
    if (transceiver == null) throw StateError('associated RTCRtpTransceiver not found');
    await transceiver.sender.replaceTrack(track);
  }

  // ---------------------------------------------------------------- receiving

  Future<HandlerReceiveResult> receive({
    required String trackId,
    required String kind,
    required Json rtpParameters,
    String? streamId,
  }) async {
    _assertNotClosed();
    _assertDirection('recv');
    final localId = rtpParameters['mid'] as String? ?? '${_nextRecvLocalId++}';
    String? msidStreamId;
    final msid = rtpParameters['msid'];
    if (msid is String && msid.trim().isNotEmpty) msidStreamId = msid.trim().split(RegExp(r'\s+')).first;
    _remoteSdp.receive(
      mid: localId,
      kind: kind,
      offerRtpParameters: rtpParameters,
      streamId: streamId ?? msidStreamId ?? (rtpParameters['rtcp'] as Map?)?['cname'] as String? ?? '-',
      trackId: trackId,
    );
    await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'offer'));
    final answer = await _pc.createAnswer({});
    final localSdpObject = sdp_transform.parse(answer.sdp!);
    final answerMediaObject = (localSdpObject['media'] as List)
        .cast<Map<String, dynamic>>()
        .firstWhere((m) => m['mid'].toString() == localId);
    common.applyCodecParameters(offerRtpParameters: rtpParameters, answerMediaObject: answerMediaObject);
    if (!_transportReady) {
      await _setupTransport(_forcedLocalDtlsRole ?? 'client', localSdpObject);
    }
    await _pc.setLocalDescription(RTCSessionDescription(sdp_transform.write(localSdpObject, null), 'answer'));
    final transceivers = await _pc.getTransceivers();
    final transceiver = transceivers.where((t) => _safeMid(t) == localId).firstOrNull;
    if (transceiver == null) throw StateError('new RTCRtpTransceiver not found');
    _mapMidTransceiver[localId] = transceiver;
    final track = transceiver.receiver.track!;
    return HandlerReceiveResult(localId, track, _remoteStreams[track.id] ?? _remoteStreams[trackId], transceiver.receiver);
  }

  Future<void> stopReceiving(List<String> localIds) async {
    _assertDirection('recv');
    if (_closed) return;
    for (final localId in localIds) {
      if (!_mapMidTransceiver.containsKey(localId)) throw StateError('associated RTCRtpTransceiver not found');
      _remoteSdp.closeMediaSection(localId);
    }
    await _pc.setRemoteDescription(RTCSessionDescription(_remoteSdp.getSdp(), 'offer'));
    final answer = await _pc.createAnswer({});
    await _pc.setLocalDescription(answer);
    for (final localId in localIds) {
      _mapMidTransceiver.remove(localId);
    }
  }

  // ------------------------------------------------------------------ helpers

  Future<void> _setupTransport(String localDtlsRole, Map<String, dynamic> localSdpObject) async {
    final dtls = common.extractDtlsParameters(localSdpObject);
    dtls['role'] = localDtlsRole;
    _remoteSdp.updateDtlsRole(localDtlsRole == 'client' ? 'server' : 'client');
    await _onConnect(dtls);
    _transportReady = true;
  }

  static String? _safeMid(RTCRtpTransceiver t) {
    try {
      final m = t.mid;
      return m.isEmpty ? null : m;
    } catch (_) {
      return null;
    }
  }

  /// flutter_webrtc's native transceiver objects keep the `mid` they had when created,
  /// so after negotiation we re-fetch the transceivers to learn the assigned MID.
  /// The MID of a transceiver we just added. `sdpMid` is the mid of the media section it was
  /// assigned in the local SDP: used when the platform can't map the transceiver back (iOS
  /// flutter_webrtc gives `addTransceiver` results ids that `getTransceivers` doesn't use).
  Future<String> _midOf(RTCRtpTransceiver transceiver, {String? sdpMid}) async {
    if (kIsWeb) {
      final m = _safeMid(transceiver);
      if (m != null) return m;
    }
    final trackId = transceiver.sender.track?.id;
    for (final t in await _pc.getTransceivers()) {
      final same = t.transceiverId == transceiver.transceiverId ||
          (trackId != null && t.sender.track?.id == trackId);
      if (same) {
        final m = _safeMid(t);
        if (m != null) return m;
      }
    }
    final m = _safeMid(transceiver) ?? sdpMid;
    if (m != null && m.isNotEmpty) return m;
    throw StateError('could not determine transceiver MID');
  }

  void _assertNotClosed() {
    if (_closed) throw StateError('method called in a closed handler');
  }

  void _assertDirection(String d) {
    if (direction != d) throw StateError('method can just be called for handlers with "$d" direction');
  }
}
