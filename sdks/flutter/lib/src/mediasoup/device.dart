// Simplified Dart port of mediasoup-client 3.26 Device / Transport / Producer / Consumer.
// ISC License, Copyright © 2015, Iñaki Baz Castillo <ibc@aliax.net>.
// See LICENSE.mediasoup-client in this directory.

import 'dart:async';

import 'package:flutter_webrtc/flutter_webrtc.dart';

import 'handler.dart';
import 'ortc.dart' as ortc;
import 'sdp/remote_media_section.dart';
import 'utils.dart';

export 'sdp/remote_media_section.dart' show ProducerCodecOptions;

class Device {
  bool _loaded = false;
  late Json _routerRtpCapabilities;
  late Json _recvRtpCapabilities;
  late Json _sendRtpCapabilities;
  final Map<String, bool> _canProduceByKind = {'audio': false, 'video': false};

  bool get loaded => _loaded;
  Json get recvRtpCapabilities => _recvRtpCapabilities;
  Json get sendRtpCapabilities => _sendRtpCapabilities;
  bool canProduce(String kind) => _canProduceByKind[kind] ?? false;

  Future<void> load(Json routerRtpCapabilities) async {
    if (_loaded) throw StateError('already loaded');
    final router = deepClone(routerRtpCapabilities);
    ortc.validateAndNormalizeRtpCapabilities(router);
    _routerRtpCapabilities = router;
    final nativeRecv = deepClone(await getNativeRtpCapabilities('recvonly'));
    ortc.validateAndNormalizeRtpCapabilities(nativeRecv);
    final nativeSend = deepClone(await getNativeRtpCapabilities('sendonly'));
    ortc.validateAndNormalizeRtpCapabilities(nativeSend);

    final recvExt = ortc.getExtendedRtpCapabilities(nativeRecv, deepClone(router), false);
    _recvRtpCapabilities = ortc.getRecvRtpCapabilities(recvExt);
    ortc.validateAndNormalizeRtpCapabilities(_recvRtpCapabilities);
    final sendExt = ortc.getExtendedRtpCapabilities(nativeSend, deepClone(router), false);
    _sendRtpCapabilities = ortc.getSendRtpCapabilities(sendExt);
    ortc.validateAndNormalizeRtpCapabilities(_sendRtpCapabilities);
    _canProduceByKind['audio'] = ortc.canSend('audio', _sendRtpCapabilities);
    _canProduceByKind['video'] = ortc.canSend('video', _sendRtpCapabilities);
    _loaded = true;
  }

  Json _getSendExtended(Json nativeSendCaps) =>
      deepClone(ortc.getExtendedRtpCapabilities(nativeSendCaps, deepClone(_routerRtpCapabilities), false));

  Future<Transport> createSendTransport(TransportOptions options) => _createTransport('send', options);
  Future<Transport> createRecvTransport(TransportOptions options) => _createTransport('recv', options);

  Future<Transport> _createTransport(String direction, TransportOptions o) async {
    if (!_loaded) throw StateError('not loaded');
    final transport = Transport._(direction, o.id, this, o.onConnect, o.onProduce);
    transport._handler = await UnifiedPlanHandler.create(
      direction: direction,
      iceParameters: o.iceParameters,
      iceCandidates: o.iceCandidates,
      dtlsParameters: o.dtlsParameters,
      iceServers: o.iceServers,
      iceTransportPolicy: o.iceTransportPolicy,
      getSendExtendedRtpCapabilities: _getSendExtended,
      onConnect: transport._connect,
    );
    transport._handler.connectionState.listen(transport._onState);
    return transport;
  }
}

typedef ProduceCallback = Future<String> Function(String kind, Json rtpParameters, Map<String, dynamic> appData);

class TransportOptions {
  TransportOptions({
    required this.id,
    required this.iceParameters,
    required this.iceCandidates,
    required this.dtlsParameters,
    required this.onConnect,
    this.onProduce,
    this.iceServers = const [],
    this.iceTransportPolicy = 'all',
  });
  final String id;
  final Json iceParameters;
  final List<Json> iceCandidates;
  final Json dtlsParameters;
  final List<Map<String, dynamic>> iceServers;
  final String iceTransportPolicy;

  /// Called once with the local DTLS parameters; must signal `connectTransport`.
  final Future<void> Function(Json dtlsParameters) onConnect;

  /// Called for every new producer; must signal `produce` and return the producer id.
  final ProduceCallback? onProduce;
}

class Transport {
  Transport._(this.direction, this.id, this._device, this._onConnect, this._onProduce);

  final String direction;
  final String id;
  final Device _device;
  final Future<void> Function(Json) _onConnect;
  final ProduceCallback? _onProduce;
  late final UnifiedPlanHandler _handler;
  bool _closed = false;
  Future<void> _queue = Future.value();
  String connectionState = 'new';
  final _stateController = StreamController<String>.broadcast();
  final Map<String, Producer> _producers = {};
  final Map<String, Consumer> _consumers = {};

  bool get closed => _closed;
  Stream<String> get onConnectionStateChange => _stateController.stream;
  UnifiedPlanHandler get handler => _handler;

  Future<void> _connect(Json dtlsParameters) => _onConnect(dtlsParameters);

  void _onState(String s) {
    connectionState = s;
    if (!_stateController.isClosed) _stateController.add(s);
  }

  /// Serializes operations on the PeerConnection (mediasoup-client's AwaitQueue).
  Future<T> _enqueue<T>(Future<T> Function() task) {
    final completer = Completer<T>();
    _queue = _queue.then((_) async {
      if (_closed) {
        completer.completeError(StateError('transport closed'));
        return;
      }
      try {
        completer.complete(await task());
      } catch (e, st) {
        completer.completeError(e, st);
      }
    });
    return completer.future;
  }

  Future<Producer> produce({
    required MediaStreamTrack track,
    required MediaStream stream,
    List<RTCRtpEncoding>? encodings,
    ProducerCodecOptions? codecOptions,
    Map<String, dynamic> appData = const {},
  }) {
    if (direction != 'send') throw StateError('not a sending transport');
    final kind = track.kind!;
    if (!_device.canProduce(kind)) throw StateError('cannot produce $kind');
    return _enqueue(() async {
      final r = await _handler.send(track: track, stream: stream, encodings: encodings, codecOptions: codecOptions);
      try {
        ortc.validateAndNormalizeRtpParameters(r.rtpParameters);
        final id = await _onProduce!(kind, r.rtpParameters, appData);
        final producer = Producer._(this, id, r.localId, track, r.rtpSender, r.rtpParameters, appData);
        _producers[id] = producer;
        return producer;
      } catch (e) {
        unawaited(_handler.stopSending(r.localId).catchError((_) {}));
        rethrow;
      }
    });
  }

  Future<Consumer> consume({
    required String id,
    required String producerId,
    required String kind,
    required Json rtpParameters,
    Map<String, dynamic> appData = const {},
  }) {
    if (direction != 'recv') throw StateError('not a receiving transport');
    final params = deepClone(rtpParameters);
    if (!ortc.canReceive(params, _device.recvRtpCapabilities)) {
      throw StateError('cannot consume this Producer');
    }
    return _enqueue(() async {
      final r = await _handler.receive(trackId: id, kind: kind, rtpParameters: params);
      final consumer = Consumer._(this, id, r.localId, producerId, kind, r.track, r.stream, params, appData);
      _consumers[id] = consumer;
      return consumer;
    });
  }

  Future<void> restartIce(Json iceParameters) => _enqueue(() => _handler.restartIce(iceParameters));

  Future<void> updateIceServers(List<Map<String, dynamic>> iceServers) =>
      _enqueue(() => _handler.updateIceServers(iceServers));

  Future<List<StatsReport>> getStats() => _handler.getStats();

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    for (final p in _producers.values) {
      p._closed = true;
    }
    for (final c in _consumers.values) {
      c._closed = true;
    }
    _producers.clear();
    _consumers.clear();
    await _handler.close();
    await _stateController.close();
  }

  Future<void> _closeProducer(Producer p) async {
    _producers.remove(p.id);
    await _enqueue(() => _handler.stopSending(p.localId)).catchError((_) {});
  }

  Future<void> _closeConsumer(Consumer c) async {
    _consumers.remove(c.id);
    await _enqueue(() => _handler.stopReceiving([c.localId])).catchError((_) {});
  }

  Future<void> _replaceTrack(Producer p, MediaStreamTrack? track) =>
      _enqueue(() => _handler.replaceTrack(p.localId, track));
}

class Producer {
  Producer._(this._transport, this.id, this.localId, this._track, this.rtpSender, this.rtpParameters, this.appData);

  final Transport _transport;
  final String id;
  final String localId;
  MediaStreamTrack? _track;
  final RTCRtpSender rtpSender;
  final Json rtpParameters;
  final Map<String, dynamic> appData;
  bool _closed = false;
  bool _paused = false;

  MediaStreamTrack? get track => _track;
  String get kind => _track?.kind ?? (rtpParameters['codecs'] as List).first['mimeType'].toString().split('/').first;
  bool get closed => _closed;
  bool get paused => _paused;

  /// Pauses sending (disables the track; like mediasoup-client's default `disableTrackOnPause`).
  void pause() {
    _paused = true;
    _track?.enabled = false;
  }

  void resume() {
    _paused = false;
    _track?.enabled = true;
  }

  Future<void> replaceTrack(MediaStreamTrack? track) async {
    await _transport._replaceTrack(this, track);
    _track = track;
    if (track != null) track.enabled = !_paused;
  }

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    await _transport._closeProducer(this);
  }
}

class Consumer {
  Consumer._(this._transport, this.id, this.localId, this.producerId, this.kind, this.track, this.stream,
      this.rtpParameters, this.appData);

  final Transport _transport;
  final String id;
  final String localId;
  final String producerId;
  final String kind;
  final MediaStreamTrack track;

  /// The remote MediaStream delivered by `ontrack` (may be null on some platforms).
  final MediaStream? stream;
  final Json rtpParameters;
  final Map<String, dynamic> appData;
  bool _closed = false;

  bool get closed => _closed;

  Future<void> close() async {
    if (_closed) return;
    _closed = true;
    await _transport._closeConsumer(this);
  }
}
