import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:openrtc_flutter/openrtc_flutter.dart';

import 'dev_certs.dart';
import 'e2e_hooks.dart';

/// Example OpenRTC app.
///
/// Normal mode: sign in with an identity (dev server tokens), call other identities, join rooms.
/// Test/dev mode (web): `?server=http://host:port&token=<room token>&name=Alice&autojoin=1`
/// joins the room directly and exposes `window.openrtcFlutter*` hooks for automation.
void main() {
  WidgetsFlutterBinding.ensureInitialized();
  allowSelfSignedOnPrivateNetwork();
  final q = Uri.base.queryParameters;
  if (q['autojoin'] == '1' && q['server'] != null && q['token'] != null) {
    runApp(MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData(brightness: Brightness.dark, useMaterial3: true),
      home: AutoJoinScreen(serverUrl: q['server']!, token: q['token']!, name: q['name']),
    ));
    return;
  }
  if (q['calls'] == '1' && q['server'] != null && q['me'] != null) {
    // Automation: sign in directly and expose call hooks.
    final server = q['server']!;
    final me = q['me']!;
    runApp(OpenRTCCallOverlay(
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        home: FutureBuilder<void>(
          future: OpenRTC.initialize(
            serverUrl: server,
            displayName: me,
            tokenProvider: () => fetchDevToken(server, me, name: me),
          ).then((_) => installCallHooks()),
          builder: (context, snap) => snap.connectionState == ConnectionState.done
              ? HomeScreen(serverUrl: server, identity: me)
              : const Scaffold(body: Center(child: CircularProgressIndicator())),
        ),
      ),
    ));
    return;
  }
  runApp(OpenRTCCallOverlay(
    child: MaterialApp(
      title: 'OpenRTC calls',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: Colors.teal, useMaterial3: true),
      home: const SignInScreen(),
    ),
  ));
}

/// Dev-server token helper (`OPENRTC_DEV_MODE=true`). In production your backend mints tokens.
Future<String> fetchDevToken(String serverUrl, String identity, {String? room, String? name}) async {
  final base = serverUrl.replaceAll(RegExp(r'/+$'), '');
  final uri = Uri.parse('$base/dev/token').replace(queryParameters: {
    'identity': identity,
    if (room != null) 'room': room,
    if (name != null) 'name': name,
  });
  final res = await http.get(uri);
  if (res.statusCode != 200) throw Exception('token request failed: ${res.statusCode} ${res.body}');
  return (jsonDecode(res.body) as Map)['token'] as String;
}

// ───────────────────────────── direct room join (automation) ─────────────────────────────

class AutoJoinScreen extends StatefulWidget {
  const AutoJoinScreen({super.key, required this.serverUrl, required this.token, this.name});
  final String serverUrl;
  final String token;
  final String? name;

  @override
  State<AutoJoinScreen> createState() => _AutoJoinScreenState();
}

class _AutoJoinScreenState extends State<AutoJoinScreen> {
  Room? _room;
  Object? _error;

  @override
  void initState() {
    super.initState();
    unawaited(_join());
  }

  Future<void> _join() async {
    try {
      final room = await OpenRTC.joinRoom(
        serverUrl: widget.serverUrl,
        token: widget.token,
        displayName: widget.name,
        audio: true,
        video: true,
      );
      installE2eHooks(room);
      setState(() => _room = room);
    } catch (e) {
      setState(() => _error = e);
      installE2eError(e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final room = _room;
    if (_error != null) return Scaffold(body: Center(child: Text('Join failed: $_error')));
    if (room == null) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    return Scaffold(
      body: OpenRTCRoomView(
        room: room,
        title: room.name,
        onHangup: () async {
          await room.leave();
          if (mounted) setState(() {});
        },
      ),
    );
  }
}

// ───────────────────────────── calling demo ─────────────────────────────

class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key});

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _server = TextEditingController(
      text: kIsWeb
          ? Uri.base.origin
          // Prefill with `--dart-define=OPENRTC_SERVER=https://192.168.x.x:7880`.
          : const String.fromEnvironment('OPENRTC_SERVER').isNotEmpty
              ? const String.fromEnvironment('OPENRTC_SERVER')
              : (defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:7880' : 'http://localhost:7880'));
  final _identity = TextEditingController(text: 'alice');
  bool _busy = false;

  Future<void> _signIn() async {
    setState(() => _busy = true);
    final server = _server.text.trim();
    final identity = _identity.text.trim();
    try {
      await OpenRTC.initialize(
        serverUrl: server,
        displayName: identity,
        // Session token (no room claim). Replace with a call to your own backend.
        tokenProvider: () => fetchDevToken(server, identity, name: identity),
      );
      if (!mounted) return;
      await Navigator.of(context).pushReplacement(MaterialPageRoute(
        builder: (_) => HomeScreen(serverUrl: server, identity: identity),
      ));
    } catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('$e')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('OpenRTC sign in')),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        TextField(controller: _server, decoration: const InputDecoration(labelText: 'Server URL')),
        const SizedBox(height: 12),
        TextField(controller: _identity, decoration: const InputDecoration(labelText: 'Your identity')),
        const SizedBox(height: 24),
        FilledButton(onPressed: _busy ? null : _signIn, child: const Text('Sign in')),
      ]),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.serverUrl, required this.identity});
  final String serverUrl;
  final String identity;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final _callee = TextEditingController(text: 'bob');
  final _room = TextEditingController(text: 'demo');
  final List<String> _log = [];
  final List<StreamSubscription<Call>> _subs = [];

  @override
  void initState() {
    super.initState();
    // Optional: the overlay already shows the UI; this is just to illustrate the events.
    _subs.add(OpenRTC.calls.onIncoming.listen((c) => _addLog('incoming from ${c.info.caller.displayName}')));
    _subs.add(OpenRTC.calls.onConnected.listen((c) => _addLog('connected ${c.id}')));
    _subs.add(OpenRTC.calls.onEnded.listen((c) => _addLog('ended ${c.id}: ${c.endReason}')));
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    super.dispose();
  }

  void _addLog(String s) => setState(() => _log.insert(0, s));

  Future<void> _call(bool video) async {
    final to = _callee.text.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
    try {
      await OpenRTC.calls.invite(to: to, video: video);
    } catch (e) {
      _addLog('invite failed: $e');
    }
  }

  Future<void> _joinRoom() async {
    try {
      final token = await fetchDevToken(widget.serverUrl, widget.identity, room: _room.text.trim());
      final room = await OpenRTC.joinRoom(token: token, audio: true, video: true);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (ctx) => Scaffold(
          body: OpenRTCRoomView(
            room: room,
            title: room.name,
            onHangup: () async {
              await room.leave();
              if (ctx.mounted) Navigator.of(ctx).pop();
            },
          ),
        ),
      ));
    } catch (e) {
      _addLog('join failed: $e');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text('Signed in as ${widget.identity}'),
        actions: [
          ValueListenableBuilder<SessionState>(
            valueListenable: OpenRTC.sessionState,
            builder: (_, s, __) => Padding(
              padding: const EdgeInsets.all(16),
              child: Icon(Icons.circle, size: 12, color: s == SessionState.connected ? Colors.green : Colors.orange),
            ),
          ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        TextField(controller: _callee, decoration: const InputDecoration(labelText: 'Call (identities, comma separated)')),
        const SizedBox(height: 12),
        Row(children: [
          Expanded(child: FilledButton.icon(onPressed: () => _call(false), icon: const Icon(Icons.call), label: const Text('Audio'))),
          const SizedBox(width: 12),
          Expanded(child: FilledButton.icon(onPressed: () => _call(true), icon: const Icon(Icons.videocam), label: const Text('Video'))),
        ]),
        const Divider(height: 48),
        TextField(controller: _room, decoration: const InputDecoration(labelText: 'Room name')),
        const SizedBox(height: 12),
        OutlinedButton(onPressed: _joinRoom, child: const Text('Join room')),
        const Divider(height: 48),
        for (final l in _log) Text(l),
      ]),
    );
  }
}
