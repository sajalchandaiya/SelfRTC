import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../core/errors.dart';
import '../core/protocol.dart';
import '../core/signaling_client.dart';
import '../mediasoup/device.dart';
import 'participant.dart';
import 'tracks.dart';

enum RoomState { connecting, connected, disconnected }

/// Why a room was left: `left`, `connection_lost`, `server_shutdown` or a kick reason
/// (`duplicate_identity`, `removed_by_admin`, `room_closed`, `token_expired`).
typedef DisconnectReason = String;

sealed class RoomEvent {
  const RoomEvent();
}

class ParticipantJoinedEvent extends RoomEvent {
  const ParticipantJoinedEvent(this.participant);
  final RemoteParticipant participant;
}

class ParticipantLeftEvent extends RoomEvent {
  const ParticipantLeftEvent(this.participant);
  final RemoteParticipant participant;
}

class TrackSubscribedEvent extends RoomEvent {
  const TrackSubscribedEvent(this.track, this.participant);
  final RemoteTrack track;
  final RemoteParticipant participant;
}

class TrackUnsubscribedEvent extends RoomEvent {
  const TrackUnsubscribedEvent(this.track, this.participant);
  final RemoteTrack track;
  final RemoteParticipant participant;
}

class TrackMutedEvent extends RoomEvent {
  const TrackMutedEvent(this.track, this.participant, this.muted);
  final RemoteTrack track;
  final RemoteParticipant participant;
  final bool muted;
}

class LocalTrackPublishedEvent extends RoomEvent {
  const LocalTrackPublishedEvent(this.track);
  final LocalTrack track;
}

class LocalTrackUnpublishedEvent extends RoomEvent {
  const LocalTrackUnpublishedEvent(this.track);
  final LocalTrack track;
}

class ActiveSpeakerChangedEvent extends RoomEvent {
  const ActiveSpeakerChangedEvent(this.participant);
  final Participant? participant;
}

class RoomStateChangedEvent extends RoomEvent {
  const RoomStateChangedEvent(this.state);
  final RoomState state;
}

class RoomDisconnectedEvent extends RoomEvent {
  const RoomDisconnectedEvent(this.reason);
  final DisconnectReason reason;
}

class RoomErrorEvent extends RoomEvent {
  const RoomErrorEvent(this.error);
  final Object error;
}

extension RoomEventStream on Stream<RoomEvent> {
  /// `room.events.on<TrackSubscribedEvent>().listen(...)`
  Stream<T> on<T extends RoomEvent>() => where((e) => e is T).cast<T>();
}

class JoinRoomOptions {
  const JoinRoomOptions({
    required this.serverUrl,
    required this.token,
    this.displayName,
    this.autoSubscribe = true,
    this.forceRelay = false,
    this.audio = false,
    this.video = false,
    this.simulcast = true,
  });

  final String serverUrl;
  final String token;
  final String? displayName;

  /// Automatically subscribe to every published track (default true).
  final bool autoSubscribe;

  /// Force media through TURN.
  final bool forceRelay;

  /// Publish microphone / camera right after joining.
  final bool audio;
  final bool video;

  /// Send 3 simulcast layers for the camera (the SFU picks one per subscriber).
  final bool simulcast;
}

/// A connected SelfRTC room (one mediasoup router on the server). Port of the Web SDK's Room.
class Room extends ChangeNotifier implements LocalParticipantDelegate {
  Room._(this._opts);

  final JoinRoomOptions _opts;
  String name = '';
  RoomState state = RoomState.connecting;
  final Map<String, RemoteParticipant> participants = {};
  late final LocalParticipant localParticipant;
  Participant? activeSpeaker;
  DisconnectReason? disconnectReason;

  final _signaling = SignalingClient();
  final _device = Device();
  final _events = StreamController<RoomEvent>.broadcast();
  List<Map<String, dynamic>> _iceServers = [];
  Transport? _sendTransport;
  Future<Transport>? _sendTransportFuture;
  Transport? _recvTransport;
  final Map<String, Producer> _producers = {};
  final Map<String, ({Consumer consumer, RemoteTrack track, RemoteParticipant participant})> _consumers = {};
  final Set<String> _subscribing = {};
  List<ServerEvent>? _bufferedEvents = [];

  /// Web only: hidden renderers that play remote audio tracks.
  final Map<String, RTCVideoRenderer> _audioRenderers = {};

  Stream<RoomEvent> get events => _events.stream;

  /// Joins a room. Prefer `SelfRTC.joinRoom()`.
  static Future<Room> join(JoinRoomOptions opts) async {
    final room = Room._(opts);
    try {
      await room._connect();
    } catch (e) {
      await room._teardown();
      rethrow;
    }
    if (opts.audio || opts.video) {
      try {
        List<LocalTrack> tracks;
        try {
          tracks = await createLocalTracks(CreateLocalTracksOptions(audio: opts.audio, video: opts.video));
        } catch (e) {
          // No camera, camera busy or camera permission refused: still join with the microphone
          // (same as the web SDK) instead of joining with no media at all.
          if (!(opts.audio && opts.video)) rethrow;
          room._emit(RoomErrorEvent(e));
          tracks = await createLocalTracks(const CreateLocalTracksOptions(audio: true, video: false));
        }
        for (final t in tracks) {
          await room.publish(t);
        }
      } catch (e) {
        debugPrint('[selfrtc] publishing local media failed: $e');
        room._emit(RoomErrorEvent(e));
      }
    }
    return room;
  }

  Future<void> _connect() async {
    await _signaling.connect(_opts.serverUrl, _opts.token);
    _signaling.events.listen((e) {
      final buf = _bufferedEvents;
      if (buf != null) {
        buf.add(e);
      } else {
        _onServerEvent(e);
      }
    });
    unawaited(_signaling.done.then(_onSocketClosed));

    final caps = await _signaling.request('getRouterRtpCapabilities');
    await _device.load((caps['routerRtpCapabilities'] as Map).cast<String, dynamic>());

    final joined = await _signaling.request('join', {
      'protocolVersion': protocolVersion,
      'rtpCapabilities': _device.recvRtpCapabilities,
      if (_opts.displayName != null) 'displayName': _opts.displayName,
    });
    name = joined['room'] as String;
    _iceServers = ((joined['iceServers'] as List?) ?? const [])
        .map((s) => (s as Map).cast<String, dynamic>())
        .toList();
    localParticipant = LocalParticipant(joined['identity'] as String, _opts.displayName ?? joined['identity'] as String, this)
      ..peerId = joined['peerId'] as String;

    try {
      await _createRecvTransport();
    } on SelfRTCException catch (e) {
      // Tokens without the subscribe grant can't receive; that's fine.
      if (e.code != 'forbidden') rethrow;
    }

    final peers = ((joined['peers'] as List?) ?? const []).map((p) => (p as Map).cast<String, dynamic>()).toList();
    for (final peer in peers) {
      _addParticipant(peer);
    }
    _setState(RoomState.connected);
    if (_opts.autoSubscribe) {
      for (final peer in peers) {
        for (final producer in (peer['producers'] as List? ?? const [])) {
          unawaited(_subscribe(peer['peerId'] as String, (producer as Map).cast<String, dynamic>()));
        }
      }
    }
    // Now that transports exist, process events that arrived during setup.
    final buffered = _bufferedEvents ?? const [];
    _bufferedEvents = null;
    for (final e in buffered) {
      _onServerEvent(e);
    }
  }

  // ---------------------------------------------------------------- publish

  @override
  Future<void> publish(LocalTrack track) async {
    if (track.producerId != null) return;
    final transport = await _ensureSendTransport();
    final isCamera = track.source == TrackSource.camera;
    final producer = await transport.produce(
      track: track.mediaStreamTrack,
      stream: track.mediaStream,
      encodings: isCamera && _opts.simulcast
          ? [
              RTCRtpEncoding(rid: 'q', scaleResolutionDownBy: 4, maxBitrate: 150000),
              RTCRtpEncoding(rid: 'h', scaleResolutionDownBy: 2, maxBitrate: 500000),
              RTCRtpEncoding(rid: 'f', scaleResolutionDownBy: 1, maxBitrate: 1500000),
            ]
          : track.source == TrackSource.screen
              // One sharp layer; text matters more than motion.
              ? [RTCRtpEncoding(maxBitrate: 2500000, maxFramerate: 15)]
              : null,
      codecOptions: track.kind == 'audio'
          ? const ProducerCodecOptions(opusStereo: false, opusDtx: true, opusFec: true)
          : const ProducerCodecOptions(videoGoogleStartBitrate: 1000),
      appData: {'source': track.source.wire},
    );
    track.producerId = producer.id;
    _producers[producer.id] = producer;
    localParticipant.tracks[producer.id] = track;
    if (track.muted) await setTrackMuted(track, true);
    localParticipant.changed();
    _emit(LocalTrackPublishedEvent(track));
    notifyListeners();
  }

  @override
  Future<void> unpublish(LocalTrack track, {bool stop = true}) async {
    final id = track.producerId;
    if (id == null) return;
    final producer = _producers.remove(id);
    localParticipant.tracks.remove(id);
    track.producerId = null;
    await producer?.close();
    if (stop) await track.stop();
    await _signaling.request('closeProducer', {'producerId': id}).catchError((_) => <String, dynamic>{});
    localParticipant.changed();
    _emit(LocalTrackUnpublishedEvent(track));
    notifyListeners();
  }

  @override
  Future<void> setTrackMuted(LocalTrack track, bool muted) async {
    track.muted = muted;
    final id = track.producerId;
    final producer = id == null ? null : _producers[id];
    if (id == null || producer == null) return;
    if (muted) {
      producer.pause();
      await _signaling.request('pauseProducer', {'producerId': id});
    } else {
      producer.resume();
      await _signaling.request('resumeProducer', {'producerId': id});
    }
    localParticipant.changed();
    notifyListeners();
  }

  @override
  Future<void> switchCamera(LocalTrack track) async {
    if (!kIsWeb) {
      await Helper.switchCamera(track.mediaStreamTrack);
      track.isFrontCamera = !track.isFrontCamera;
      track.revision.value++;
      localParticipant.changed();
      return;
    }
    // Web/desktop: open the next video input and replace the sent track.
    final devices = (await navigator.mediaDevices.enumerateDevices()).where((d) => d.kind == 'videoinput').toList();
    if (devices.length < 2) return;
    final currentId = track.mediaStreamTrack.getSettings()['deviceId'];
    final idx = devices.indexWhere((d) => d.deviceId == currentId);
    final next = devices[(idx + 1) % devices.length];
    final stream = await navigator.mediaDevices.getUserMedia({'audio': false, 'video': videoConstraints(deviceId: next.deviceId)});
    final newTrack = stream.getVideoTracks().first;
    final producer = track.producerId == null ? null : _producers[track.producerId];
    await producer?.replaceTrack(newTrack);
    final old = track.mediaStreamTrack;
    track.mediaStreamTrack = newTrack;
    track.mediaStream = stream;
    track.isFrontCamera = !track.isFrontCamera;
    await old.stop();
    track.revision.value++;
    localParticipant.changed();
  }

  // -------------------------------------------------------------- subscribe

  Future<void> _subscribe(String peerId, Map<String, dynamic> info) async {
    final producerId = info['producerId'] as String;
    final participant = participants[peerId];
    final recv = _recvTransport;
    if (participant == null || recv == null || participant.tracks.containsKey(producerId)) return;
    if (!_subscribing.add(producerId)) return;
    try {
      final c = await _signaling.request('consume', {'producerId': producerId});
      final consumer = await recv.consume(
        id: c['consumerId'] as String,
        producerId: c['producerId'] as String,
        kind: c['kind'] as String,
        rtpParameters: (c['rtpParameters'] as Map).cast<String, dynamic>(),
      );
      final stream = await _streamFor(consumer);
      final track = RemoteTrack(
        consumer.kind,
        TrackSource.fromWire(c['source']),
        consumer.track,
        stream,
        producerId: producerId,
        consumerId: consumer.id,
        muted: c['producerPaused'] == true,
      );
      // Participant may have left while we were negotiating.
      if (!participants.containsKey(peerId) || state != RoomState.connected) {
        await consumer.close();
        return;
      }
      _consumers[consumer.id] = (consumer: consumer, track: track, participant: participant);
      participant.tracks[producerId] = track;
      if (kIsWeb && track.kind == 'audio') await _attachWebAudio(track);
      await _signaling.request('resumeConsumer', {'consumerId': consumer.id});
      participant.changed();
      _emit(TrackSubscribedEvent(track, participant));
      notifyListeners();
    } catch (e) {
      // The producer may have closed meanwhile; only surface unexpected errors.
      if (state == RoomState.connected && !(e is SelfRTCException && e.code == 'not_found')) _emit(RoomErrorEvent(e));
    } finally {
      _subscribing.remove(producerId);
    }
  }

  Future<MediaStream> _streamFor(Consumer consumer) async {
    if (!kIsWeb && consumer.stream != null) return consumer.stream!;
    // Own stream per track: on web a renderer plays every audio track in its stream, so
    // video renderers must not get the audio track too.
    final s = await createLocalMediaStream('selfrtc-remote-${consumer.id}');
    await s.addTrack(consumer.track);
    return s;
  }

  Future<void> _attachWebAudio(RemoteTrack track) async {
    final r = RTCVideoRenderer();
    await r.initialize();
    r.srcObject = track.mediaStream;
    // Streams made with createLocalMediaStream are tagged 'local' and the web renderer mutes
    // their <audio> element (to avoid echo of local mics); remote audio must play.
    r.muted = false;
    _audioRenderers[track.consumerId] = r;
  }

  void _removeConsumerByProducer(String producerId) {
    for (final entry in _consumers.entries.toList()) {
      final v = entry.value;
      if (v.track.producerId != producerId) continue;
      _consumers.remove(entry.key);
      unawaited(v.consumer.close());
      v.participant.tracks.remove(producerId);
      final r = _audioRenderers.remove(v.track.consumerId);
      if (r != null) {
        r.srcObject = null;
        unawaited(r.dispose());
      }
      v.participant.changed();
      _emit(TrackUnsubscribedEvent(v.track, v.participant));
      notifyListeners();
    }
  }

  // -------------------------------------------------------------- transports

  List<Map<String, dynamic>> get _rtcIceServers => _iceServers
      .map((s) => {
            'urls': s['urls'],
            if (s['username'] != null) 'username': s['username'],
            if (s['credential'] != null) 'credential': s['credential'],
          })
      .toList();

  Future<TransportOptions> _transportOptions(String direction) async {
    final info = await _signaling.request('createTransport', {'direction': direction});
    final transportId = info['transportId'] as String;
    return TransportOptions(
      id: transportId,
      iceParameters: (info['iceParameters'] as Map).cast<String, dynamic>(),
      iceCandidates: (info['iceCandidates'] as List).map((c) => (c as Map).cast<String, dynamic>()).toList(),
      dtlsParameters: (info['dtlsParameters'] as Map).cast<String, dynamic>(),
      iceServers: _rtcIceServers,
      iceTransportPolicy: _opts.forceRelay ? 'relay' : 'all',
      onConnect: (dtls) => _signaling.request('connectTransport', {'transportId': transportId, 'dtlsParameters': dtls}),
      onProduce: direction == 'send'
          ? (kind, rtpParameters, appData) async {
              final r = await _signaling.request('produce', {
                'transportId': transportId,
                'kind': kind,
                'rtpParameters': rtpParameters,
                'source': appData['source'] ?? 'unknown',
              });
              return r['producerId'] as String;
            }
          : null,
    );
  }

  void _wireTransport(Transport t) {
    t.onConnectionStateChange.listen((s) {
      if (s == 'failed' && state == RoomState.connected) unawaited(_restartIce(t));
    });
  }

  Future<void> _restartIce(Transport t) async {
    try {
      final r = await _signaling.request('restartIce', {'transportId': t.id});
      await t.restartIce((r['iceParameters'] as Map).cast<String, dynamic>());
    } catch (e) {
      _emit(RoomErrorEvent(e));
    }
  }

  Future<void> _createRecvTransport() async {
    final t = await _device.createRecvTransport(await _transportOptions('recv'));
    _recvTransport = t;
    _wireTransport(t);
  }

  Future<Transport> _ensureSendTransport() {
    final existing = _sendTransport;
    if (existing != null) return Future.value(existing);
    return _sendTransportFuture ??= () async {
      try {
        final t = await _device.createSendTransport(await _transportOptions('send'));
        _wireTransport(t);
        _sendTransport = t;
        return t;
      } finally {
        _sendTransportFuture = null;
      }
    }();
  }

  /// Raw WebRTC stats of the receive / send transports (for diagnostics and tests).
  Future<List<StatsReport>> getStats({bool send = false}) async =>
      await (send ? _sendTransport : _recvTransport)?.getStats() ?? const <StatsReport>[];

  // ------------------------------------------------------------ server events

  void _onServerEvent(ServerEvent e) {
    final d = e.data;
    switch (e.event) {
      case 'peerJoined':
        final peer = (d['peer'] as Map).cast<String, dynamic>();
        final p = _addParticipant(peer);
        _emit(ParticipantJoinedEvent(p));
        notifyListeners();
        if (_opts.autoSubscribe) {
          for (final producer in (peer['producers'] as List? ?? const [])) {
            unawaited(_subscribe(peer['peerId'] as String, (producer as Map).cast<String, dynamic>()));
          }
        }
      case 'peerLeft':
        final p = participants[d['peerId']];
        if (p == null) break;
        for (final producerId in p.tracks.keys.toList()) {
          _removeConsumerByProducer(producerId);
        }
        participants.remove(d['peerId']);
        if (activeSpeaker == p) activeSpeaker = null;
        _emit(ParticipantLeftEvent(p));
        notifyListeners();
      case 'newProducer':
        if (_opts.autoSubscribe) {
          unawaited(_subscribe(d['peerId'] as String, (d['producer'] as Map).cast<String, dynamic>()));
        }
      case 'producerClosed':
      case 'consumerClosed':
        _removeConsumerByProducer(d['producerId'] as String);
      case 'producerPaused':
      case 'producerResumed':
        final p = participants[d['peerId']];
        final t = p?.tracks[d['producerId']];
        if (p == null || t == null) break;
        t.muted = e.event == 'producerPaused';
        p.changed();
        _emit(TrackMutedEvent(t, p, t.muted));
        notifyListeners();
      case 'activeSpeaker':
        final peerId = d['peerId'] as String?;
        final who = peerId == null
            ? null
            : peerId == localParticipant.peerId
                ? localParticipant
                : participants[peerId];
        activeSpeaker?.isSpeaking = false;
        activeSpeaker = who;
        who?.isSpeaking = true;
        _emit(ActiveSpeakerChangedEvent(who));
        notifyListeners();
      case 'kicked':
        unawaited(_disconnect(d['reason'] as String? ?? 'removed_by_admin'));
    }
  }

  RemoteParticipant _addParticipant(Map<String, dynamic> peer) {
    final peerId = peer['peerId'] as String;
    return participants.putIfAbsent(
      peerId,
      () => RemoteParticipant(peerId, peer['identity'] as String, (peer['displayName'] as String?) ?? peer['identity'] as String),
    );
  }

  void _onSocketClosed(int? code) {
    if (state == RoomState.disconnected) return;
    unawaited(_disconnect(code == CloseCode.serverShutdown
        ? 'server_shutdown'
        : code == CloseCode.kicked
            ? 'room_closed'
            : 'connection_lost'));
  }

  // ---------------------------------------------------------------- leaving

  /// Leaves the room and stops all local tracks.
  Future<void> leave() async {
    if (state == RoomState.disconnected) return;
    await _signaling.request('leave').catchError((_) => <String, dynamic>{});
    await _disconnect('left');
  }

  Future<void> _disconnect(DisconnectReason reason) async {
    if (state == RoomState.disconnected) return;
    disconnectReason = reason;
    await _teardown();
    _emit(RoomDisconnectedEvent(reason));
    notifyListeners();
  }

  Future<void> _teardown() async {
    _setState(RoomState.disconnected);
    try {
      for (final t in localParticipant.tracks.values) {
        await t.stop();
      }
    } catch (_) {
      // localParticipant not initialized (join failed early).
    }
    for (final r in _audioRenderers.values) {
      r.srcObject = null;
      await r.dispose();
    }
    _audioRenderers.clear();
    _consumers.clear();
    _producers.clear();
    await _sendTransport?.close();
    await _recvTransport?.close();
    await _signaling.close();
  }

  void _setState(RoomState s) {
    if (state == s) return;
    state = s;
    _emit(RoomStateChangedEvent(s));
    notifyListeners();
  }

  void _emit(RoomEvent e) {
    if (!_events.isClosed) _events.add(e);
  }

  /// Debug/test summary of the room (JSON-friendly).
  Map<String, dynamic> describe() => {
        'state': state.name,
        'room': name,
        'participants': participants.values
            .map((p) => {
                  'peerId': p.peerId,
                  'identity': p.identity,
                  'tracks': p.tracks.values
                      .map((t) => {'kind': t.kind, 'source': t.source.wire, 'muted': t.muted, 'producerId': t.producerId})
                      .toList(),
                })
            .toList(),
        'local': {
          'peerId': localParticipant.peerId,
          'tracks': localParticipant.tracks.values.map((t) => {'kind': t.kind, 'source': t.source.wire, 'muted': t.muted}).toList(),
        },
      };
}
