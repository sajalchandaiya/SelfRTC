import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';

import '../core/errors.dart';
import '../core/protocol.dart';
import '../core/signaling_client.dart';

enum SessionState { disconnected, connecting, connected }

typedef TokenProvider = Future<String> Function();

/// Result of `session.hello`.
class SessionHello {
  const SessionHello(this.identity, this.calls);
  final String identity;
  final List<CallInfo> calls;
}

/// The *session* socket (token without `room`): presence, device registration and calls.
/// Reconnects automatically with exponential backoff, fetching a fresh token each time.
class SessionClient {
  SessionClient({
    required this.serverUrl,
    required this.tokenProvider,
    required this.helloData,
  });

  final String serverUrl;
  final TokenProvider tokenProvider;

  /// Builds the `session.hello` payload (deviceId, platform, push tokens…) at connect time.
  final Future<Map<String, dynamic>> Function() helloData;

  SignalingClient? _socket;
  final state = ValueNotifier<SessionState>(SessionState.disconnected);
  final _events = StreamController<ServerEvent>.broadcast();
  final _hellos = StreamController<SessionHello>.broadcast();
  bool _running = false;
  int _gen = 0; // bumped by stop(): a connect attempt from an older generation is discarded
  int _attempt = 0;
  Timer? _retryTimer;
  Completer<void>? _connectedCompleter;
  String? identity;

  /// The last token used successfully (also valid for REST calls such as /v1/client-config).
  String? currentToken;

  Stream<ServerEvent> get events => _events.stream;

  /// Emitted after every successful (re)connection.
  Stream<SessionHello> get onHello => _hellos.stream;

  bool get isConnected => state.value == SessionState.connected;

  void start() {
    if (_running) return;
    _running = true;
    unawaited(_connectLoop());
  }

  bool _paused = false;

  /// Disconnected on purpose while the app is in the background; any [reconnectNow],
  /// [request] or [whenConnected] connects again.
  bool get isPaused => _paused;

  Future<void> pause() async {
    if (!_running) return;
    await stop();
    _paused = true;
  }

  Future<void> stop() async {
    _paused = false;
    _running = false;
    _gen++;
    _retryTimer?.cancel();
    final s = _socket;
    _socket = null;
    await s?.close();
    state.value = SessionState.disconnected;
  }

  /// Reconnect now (e.g. app resumed / network changed / push received).
  void reconnectNow() {
    if (_paused) {
      _paused = false;
      start();
      return;
    }
    if (!_running) return;
    if (state.value == SessionState.disconnected) {
      _retryTimer?.cancel();
      _attempt = 0;
      unawaited(_connectLoop());
    }
  }

  /// Waits for the session to be connected (up to [timeout]).
  Future<void> whenConnected([Duration timeout = const Duration(seconds: 15)]) async {
    if (isConnected) return;
    if (_paused) reconnectNow();
    if (!_running) throw SelfRTCException('not_initialized', 'session not started');
    _connectedCompleter ??= Completer<void>();
    await _connectedCompleter!.future.timeout(timeout,
        onTimeout: () => throw SelfRTCException('connection_failed', 'session not connected'));
  }

  Future<Map<String, dynamic>> request(String method, [Map<String, dynamic> data = const {}]) async {
    await whenConnected();
    return _socket!.request(method, data);
  }

  Future<void> _connectLoop() async {
    if (!_running || state.value != SessionState.disconnected) return;
    final gen = _gen;
    state.value = SessionState.connecting;
    final socket = SignalingClient();
    try {
      final token = await tokenProvider();
      await socket.connect(serverUrl, token);
      if (gen != _gen) {
        await socket.close(); // stopped while connecting
        return;
      }
      _socket = socket;
      socket.events.listen((e) {
        if (!_events.isClosed) _events.add(e);
      });
      unawaited(socket.done.then((code) => _onClosed(socket, code)));
      final hello = await socket.request('session.hello', await helloData());
      if (gen != _gen) return; // stopped while connecting (stop() closed the socket)
      currentToken = token;
      identity = hello['identity'] as String?;
      final calls = ((hello['calls'] as List?) ?? const [])
          .map((c) => CallInfo.fromJson((c as Map).cast<String, dynamic>()))
          .toList();
      _attempt = 0;
      state.value = SessionState.connected;
      _connectedCompleter?.complete();
      _connectedCompleter = null;
      _hellos.add(SessionHello(identity ?? '', calls));
    } catch (e) {
      await socket.close();
      if (gen != _gen) return;
      debugPrint('[selfrtc] session connect failed: $e');
      if (_socket == socket) _socket = null;
      state.value = SessionState.disconnected;
      _scheduleRetry();
    }
  }

  void _onClosed(SignalingClient socket, int? code) {
    if (_socket != socket) return;
    _socket = null;
    state.value = SessionState.disconnected;
    if (code == CloseCode.kicked) debugPrint('[selfrtc] session replaced/kicked');
    _scheduleRetry();
  }

  void _scheduleRetry() {
    if (!_running) return;
    _retryTimer?.cancel();
    // 1s, 2s, 4s … capped at 30s, with ±20% jitter.
    final base = min(30000, 1000 * pow(2, _attempt).toInt());
    final jitter = (base * 0.2 * (Random().nextDouble() * 2 - 1)).round();
    _attempt = min(_attempt + 1, 10);
    _retryTimer = Timer(Duration(milliseconds: base + jitter), () => unawaited(_connectLoop()));
  }
}
