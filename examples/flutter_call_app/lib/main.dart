import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import 'package:selfrtc_flutter/selfrtc_flutter.dart';

import 'dev_certs.dart';
import 'e2e_hooks.dart';

/// Example SelfRTC app.
///
/// Normal mode: sign in with an identity (dev server tokens), call other identities, join rooms.
/// Test/dev mode (web): `?server=http://host:port&token=<room token>&name=Alice&autojoin=1`
/// joins the room directly and exposes `window.selfrtcFlutter*` hooks for automation.
Future<void> main() async {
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
    runApp(SelfRTCCallOverlay(
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        home: FutureBuilder<void>(
          future: SelfRTC.initialize(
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
  // Simulator automation: `--dart-define=SELFRTC_ME=alice` signs in directly, and
  // `--dart-define=SELFRTC_CALL=bob` (comma-separated) starts a video call once connected.
  const autoMe = String.fromEnvironment('SELFRTC_ME');
  if (!kIsWeb && autoMe.isNotEmpty) {
    final server = const String.fromEnvironment('SELFRTC_SERVER').isNotEmpty
        ? const String.fromEnvironment('SELFRTC_SERVER')
        : (defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:7880' : 'http://localhost:7880');
    const autoCall = String.fromEnvironment('SELFRTC_CALL');
    runApp(SelfRTCCallOverlay(
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData(colorSchemeSeed: Colors.teal, useMaterial3: true),
        home: FutureBuilder<void>(
          future: SelfRTC.initialize(
            serverUrl: server,
            displayName: autoMe,
            tokenProvider: () => fetchDevToken(server, autoMe, name: autoMe),
          ).then((_) async {
            if (autoCall.isEmpty) return;
            await Future<void>.delayed(const Duration(seconds: 2));
            try {
              final call = await SelfRTC.calls.invite(to: autoCall.split(',').map((s) => s.trim()).toList(), video: true);
              debugPrint('selfrtc auto-call started: ${call.id}');
            } catch (e) {
              debugPrint('selfrtc auto-call failed: $e');
            }
          }),
          builder: (context, snap) => snap.connectionState == ConnectionState.done
              ? HomeScreen(serverUrl: server, identity: autoMe)
              : const Scaffold(body: Center(child: CircularProgressIndicator())),
        ),
      ),
    ));
    return;
  }
  // Restore the last sign-in. Initialize SelfRTC at launch: when a call is answered on the
  // lock screen or from a killed app, the app starts here and must connect to join the call.
  final saved = await SavedSignIn.load();
  Widget home = const SignInScreen();
  if (saved != null) {
    try {
      await SelfRTC.initialize(
        serverUrl: saved.server,
        displayName: saved.identity,
        tokenProvider: () => fetchDevToken(saved.server, saved.identity, name: saved.identity),
      );
      home = HomeScreen(serverUrl: saved.server, identity: saved.identity);
    } catch (e) {
      debugPrint('selfrtc restore sign-in failed: $e');
    }
  }
  runApp(SelfRTCCallOverlay(
    child: MaterialApp(
      title: 'SelfRTC calls',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: Colors.teal, useMaterial3: true),
      home: home,
    ),
  ));
}

/// The example's remembered sign-in (server + identity).
class SavedSignIn {
  const SavedSignIn(this.server, this.identity);
  final String server;
  final String identity;

  static Future<SavedSignIn?> load() async {
    if (kIsWeb) return null;
    final prefs = await SharedPreferences.getInstance();
    final server = prefs.getString('example.server');
    final identity = prefs.getString('example.identity');
    return server == null || identity == null ? null : SavedSignIn(server, identity);
  }

  Future<void> save() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('example.server', server);
    await prefs.setString('example.identity', identity);
  }

  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('example.server');
    await prefs.remove('example.identity');
  }
}

/// Dev-server token helper (`SELFRTC_DEV_MODE=true`). In production your backend mints tokens.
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
      final room = await SelfRTC.joinRoom(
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
      body: SelfRTCRoomView(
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
          // Prefill with `--dart-define=SELFRTC_SERVER=https://192.168.x.x:7880`.
          : const String.fromEnvironment('SELFRTC_SERVER').isNotEmpty
              ? const String.fromEnvironment('SELFRTC_SERVER')
              : (defaultTargetPlatform == TargetPlatform.android ? 'http://10.0.2.2:7880' : 'http://localhost:7880'));
  final _identity = TextEditingController(text: 'alice');
  bool _busy = false;

  Future<void> _signIn() async {
    setState(() => _busy = true);
    final server = _server.text.trim();
    final identity = _identity.text.trim();
    try {
      await SelfRTC.initialize(
        serverUrl: server,
        displayName: identity,
        // Session token (no room claim). Replace with a call to your own backend.
        tokenProvider: () => fetchDevToken(server, identity, name: identity),
      );
      await SavedSignIn(server, identity).save();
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
      appBar: AppBar(title: const Text('SelfRTC sign in')),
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
    _subs.add(SelfRTC.calls.onIncoming.listen((c) => _addLog('incoming from ${c.info.caller.displayName}')));
    _subs.add(SelfRTC.calls.onConnected.listen((c) => _addLog('connected ${c.id}')));
    _subs.add(SelfRTC.calls.onEnded.listen((c) => _addLog('ended ${c.id}: ${c.endReason}')));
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
      await SelfRTC.calls.invite(to: to, video: video);
    } catch (e) {
      _addLog('invite failed: $e');
    }
  }

  Future<void> _joinRoom() async {
    try {
      final token = await fetchDevToken(widget.serverUrl, widget.identity, room: _room.text.trim());
      final room = await SelfRTC.joinRoom(token: token, audio: true, video: true);
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (ctx) => Scaffold(
          body: SelfRTCRoomView(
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
          IconButton(
            tooltip: 'Sign out',
            icon: const Icon(Icons.logout),
            onPressed: () async {
              await SelfRTC.logout();
              await SavedSignIn.clear();
              if (!context.mounted) return;
              await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => const SignInScreen()));
            },
          ),
          ValueListenableBuilder<SessionState>(
            valueListenable: SelfRTC.sessionState,
            builder: (_, s, __) => Padding(
              padding: const EdgeInsets.all(16),
              child: Icon(Icons.circle, size: 12, color: s == SessionState.connected ? Colors.green : Colors.orange),
            ),
          ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.all(24), children: [
        const BackgroundRingingCard(),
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

/// Android: offers to fix the settings that stop calls ringing after the app was swiped away.
class BackgroundRingingCard extends StatefulWidget {
  const BackgroundRingingCard({super.key});

  @override
  State<BackgroundRingingCard> createState() => _BackgroundRingingCardState();
}

class _BackgroundRingingCardState extends State<BackgroundRingingCard> with WidgetsBindingObserver {
  bool _optimized = false; // battery optimization still on
  bool _oem = false; // manufacturer with its own autostart manager

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    unawaited(_refresh());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_refresh()); // back from Settings
  }

  Future<void> _refresh() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    final optimized = !await SelfRTCBackground.isIgnoringBatteryOptimizations();
    final oem = await SelfRTCBackground.hasAggressiveBatteryManager();
    if (!mounted) return;
    setState(() {
      _optimized = optimized;
      _oem = oem;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!_optimized && !_oem) return const SizedBox.shrink();
    return Card(
      margin: const EdgeInsets.only(bottom: 24),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('Make sure calls ring', style: TextStyle(fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          const Text('Your phone may stop this app from receiving calls after you close it.'),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            if (_optimized)
              FilledButton.tonal(
                onPressed: SelfRTCBackground.requestIgnoreBatteryOptimizations,
                child: const Text('Allow background'),
              ),
            if (_oem)
              OutlinedButton(onPressed: SelfRTCBackground.openAutostartSettings, child: const Text('Open autostart settings')),
          ]),
        ]),
      ),
    );
  }
}
