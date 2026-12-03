import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

import 'errors.dart';

const _requestTimeout = Duration(seconds: 15);

/// Converts http(s)://host[/path] to ws(s)://host[/path]/ws?token=…
Uri buildSocketUrl(String serverUrl, String token) {
  final u = Uri.parse(serverUrl);
  final scheme = switch (u.scheme) { 'http' => 'ws', 'https' => 'wss', '' => 'wss', final s => s };
  final path = '${u.path.replaceAll(RegExp(r'/+$'), '')}/ws';
  return u.replace(scheme: scheme, path: path, queryParameters: {...u.queryParameters, 'token': token});
}

/// Converts ws(s):// to http(s):// for REST calls.
String httpBaseUrl(String serverUrl) {
  final u = Uri.parse(serverUrl);
  final scheme = switch (u.scheme) { 'ws' => 'http', 'wss' => 'https', final s => s };
  final base = Uri(scheme: scheme, userInfo: u.userInfo, host: u.host, port: u.hasPort ? u.port : null, path: u.path);
  return base.toString().replaceAll(RegExp(r'/+$'), '');
}

class ServerEvent {
  const ServerEvent(this.event, this.data);
  final String event;
  final Map<String, dynamic> data;
}

/// JSON request/response + server events over one WebSocket (protocol v1).
class SignalingClient {
  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  int _nextId = 1;
  final Map<int, (Completer<Map<String, dynamic>>, Timer)> _pending = {};
  final _events = StreamController<ServerEvent>.broadcast(sync: true);
  final _closed = Completer<int?>();
  bool _open = false;

  Stream<ServerEvent> get events => _events.stream;

  /// Completes with the close code when the socket closes.
  Future<int?> get done => _closed.future;
  bool get isOpen => _open;

  Future<void> connect(String serverUrl, String token) async {
    final channel = WebSocketChannel.connect(buildSocketUrl(serverUrl, token));
    _channel = channel;
    try {
      await channel.ready;
    } catch (e) {
      throw OpenRTCException('connection_failed', 'cannot connect to $serverUrl ($e)');
    }
    _open = true;
    _sub = channel.stream.listen(
      _onMessage,
      onDone: () => _onDone(channel.closeCode, channel.closeReason),
      onError: (_) {},
      cancelOnError: false,
    );
  }

  Future<Map<String, dynamic>> request(String method, [Map<String, dynamic> data = const {}]) {
    final channel = _channel;
    if (channel == null || !_open) {
      return Future.error(OpenRTCException('connection_closed', 'not connected'));
    }
    final id = _nextId++;
    final completer = Completer<Map<String, dynamic>>();
    final timer = Timer(_requestTimeout, () {
      if (_pending.remove(id) != null) completer.completeError(OpenRTCException('timeout', '$method timed out'));
    });
    _pending[id] = (completer, timer);
    channel.sink.add(jsonEncode({'id': id, 'method': method, 'data': data}));
    return completer.future;
  }

  Future<void> close([int code = 1000]) async {
    _failAll(OpenRTCException('connection_closed', 'closed by client'));
    final ch = _channel;
    _channel = null;
    if (ch != null) {
      try {
        await ch.sink.close(code);
      } catch (_) {}
    }
    _onDone(code, 'closed by client');
  }

  void _onMessage(dynamic raw) {
    if (raw is! String) return;
    Map<String, dynamic> frame;
    try {
      frame = (jsonDecode(raw) as Map).cast<String, dynamic>();
    } catch (_) {
      return;
    }
    final event = frame['event'];
    if (event is String) {
      if (!_events.isClosed) {
        _events.add(ServerEvent(event, ((frame['data'] as Map?) ?? const {}).cast<String, dynamic>()));
      }
      return;
    }
    final id = frame['id'];
    final p = _pending.remove(id);
    if (p == null) return;
    p.$2.cancel();
    if (frame['ok'] == true) {
      p.$1.complete(((frame['data'] as Map?) ?? const {}).cast<String, dynamic>());
    } else {
      final err = (frame['error'] as Map?) ?? const {};
      p.$1.completeError(OpenRTCException((err['code'] ?? 'internal').toString(), (err['message'] ?? '').toString()));
    }
  }

  void _onDone(int? code, String? reason) {
    _open = false;
    _failAll(OpenRTCException('connection_closed', reason ?? 'connection closed ($code)'));
    _sub?.cancel();
    _sub = null;
    if (!_closed.isCompleted) _closed.complete(code);
    if (!_events.isClosed) _events.close();
  }

  void _failAll(Object err) {
    for (final p in _pending.values) {
      p.$2.cancel();
      p.$1.completeError(err);
    }
    _pending.clear();
  }
}
