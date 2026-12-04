import 'dart:async';
import 'dart:convert';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;

import 'calls/call_manager.dart';
import 'calls/session_client.dart';
import 'core/errors.dart';
import 'core/protocol.dart';
import 'core/signaling_client.dart';
import 'push/config_store.dart';
import 'push/native_call_ui.dart';
import 'push/push_manager.dart';
import 'room/room.dart';

String _platformName() {
  if (kIsWeb) return 'web';
  return switch (defaultTargetPlatform) {
    TargetPlatform.android => 'android',
    TargetPlatform.iOS => 'ios',
    TargetPlatform.macOS => 'macos',
    TargetPlatform.windows => 'windows',
    _ => 'linux',
  };
}

/// Entry point of the SelfRTC Flutter SDK.
///
/// ```dart
/// await SelfRTC.initialize(serverUrl: 'https://rtc.acme.com', tokenProvider: backend.fetchToken);
/// runApp(SelfRTCCallOverlay(child: MyApp()));
/// final call = await SelfRTC.calls.invite(to: ['bob'], video: true);
/// ```
abstract final class SelfRTC {
  static _Client? _client;
  static final ValueNotifier<CallManager?> _callManager = ValueNotifier(null);

  /// The current [CallManager] (null until [initialize]); used by `SelfRTCCallOverlay`.
  static ValueListenable<CallManager?> get callManager => _callManager;

  static bool get isInitialized => _client != null;

  /// Server base URL given to [initialize].
  static String? get serverUrl => _client?.serverUrl;

  /// Calling API (invite / incoming / accept / …). Requires [initialize].
  static CallManager get calls {
    final c = _client;
    if (c == null) throw SelfRTCException('not_initialized', 'call SelfRTC.initialize() first');
    return c.calls;
  }

  /// Session socket state (connecting / connected / disconnected).
  static ValueListenable<SessionState> get sessionState =>
      _client?.session.state ?? ValueNotifier(SessionState.disconnected);

  /// Last client config fetched from `GET /v1/client-config` (cached across launches).
  static ClientConfig? get clientConfig => _client?.config;

  /// Starts the calling layer: session socket (auto-reconnect), device + push registration,
  /// native incoming-call UI. Safe to call before `runApp`.
  ///
  /// [tokenProvider] returns a fresh *session* access token (no `room` claim) from your backend.
  static Future<void> initialize({
    required String serverUrl,
    required TokenProvider tokenProvider,
    String? displayName,
    bool registerFirebaseBackgroundHandler = true,
    bool autoRejectWhenBusy = true,
  }) async {
    WidgetsFlutterBinding.ensureInitialized();
    if (_client != null) await logout(unregisterDevice: false);
    final client = _Client(serverUrl, tokenProvider, displayName, autoRejectWhenBusy, registerFirebaseBackgroundHandler);
    _client = client;
    _callManager.value = client.calls;
    await client.start();
  }

  /// Joins a room directly (no calling layer needed). [serverUrl] defaults to the initialized one.
  static Future<Room> joinRoom({
    required String token,
    String? serverUrl,
    String? displayName,
    bool audio = true,
    bool video = true,
    bool autoSubscribe = true,
    bool forceRelay = false,
    bool simulcast = true,
  }) {
    final url = serverUrl ?? _client?.serverUrl;
    if (url == null) throw SelfRTCException('not_initialized', 'pass serverUrl or call SelfRTC.initialize() first');
    return Room.join(JoinRoomOptions(
      serverUrl: url,
      token: token,
      displayName: displayName ?? _client?.displayName,
      audio: audio,
      video: video,
      autoSubscribe: autoSubscribe,
      forceRelay: forceRelay,
      simulcast: simulcast,
    ));
  }

  /// Stops the session; by default also unregisters this device from push (call on user logout).
  static Future<void> logout({bool unregisterDevice = true}) async {
    final c = _client;
    _client = null;
    _callManager.value = null;
    if (c == null) return;
    if (unregisterDevice && c.session.isConnected) {
      await c.session.request('device.unregister').then((_) {}, onError: (_) {});
    }
    await c.stop();
  }

  /// For apps that register their own FCM background handler: forward messages here.
  /// Returns true if it was a SelfRTC call push (and was handled).
  @pragma('vm:entry-point')
  static Future<bool> handleFirebaseMessage(RemoteMessage message) async {
    await ensureFirebase(await SelfRTCStore.clientConfig());
    return handleCallPushData(message.data);
  }
}

class _Client with WidgetsBindingObserver {
  _Client(this.serverUrl, this.tokenProvider, this.displayName, bool autoRejectWhenBusy, bool registerBg) {
    nativeUi = nativeCallUiSupported ? CallkitNativeCallUi() : null;
    session = SessionClient(serverUrl: serverUrl, tokenProvider: tokenProvider, helloData: _hello);
    calls = CallManager.internal(
      session: session,
      serverUrl: serverUrl,
      nativeUi: nativeUi ?? const NoopNativeCallUi(),
      autoRejectWhenBusy: autoRejectWhenBusy,
    );
    push = PushManager(session: session, nativeUi: nativeUi, registerBackgroundHandler: registerBg);
  }

  final String serverUrl;
  final TokenProvider tokenProvider;
  final String? displayName;
  late final SessionClient session;
  late final CallManager calls;
  late final PushManager push;
  CallkitNativeCallUi? nativeUi;
  ClientConfig? config;
  String? _deviceId;
  StreamSubscription<SessionHello>? _helloSub;
  bool _configFetched = false;

  Future<Map<String, dynamic>> _hello() async => {
        'protocolVersion': protocolVersion,
        'deviceId': _deviceId ??= await SelfRTCStore.deviceId(),
        'platform': _platformName(),
        if (displayName != null) 'displayName': displayName,
        if (push.pushToken != null) 'pushToken': push.pushToken,
        if (push.voipToken != null) 'voipToken': push.voipToken,
      };

  Future<void> start() async {
    await SelfRTCStore.saveServerUrl(serverUrl);
    _deviceId = await SelfRTCStore.deviceId();
    config = await SelfRTCStore.clientConfig();
    nativeUi?.attach(calls);
    try {
      await push.init(config);
    } catch (e) {
      debugPrint('[selfrtc] push init failed: $e');
    }
    WidgetsBinding.instance.addObserver(this);
    _helloSub = session.onHello.listen((_) {
      if (!_configFetched) unawaited(_fetchClientConfig());
    });
    session.start();
  }

  Future<void> _fetchClientConfig() async {
    final token = session.currentToken;
    if (token == null) return;
    try {
      final res = await http.get(
        Uri.parse('${httpBaseUrl(serverUrl)}/v1/client-config'),
        headers: {'Authorization': 'Bearer $token'},
      ).timeout(const Duration(seconds: 10));
      if (res.statusCode != 200) {
        debugPrint('[selfrtc] client-config HTTP ${res.statusCode}');
        return;
      }
      final cfg = ClientConfig.fromJson((jsonDecode(res.body) as Map).cast<String, dynamic>());
      _configFetched = true;
      config = cfg;
      await SelfRTCStore.saveClientConfig(cfg);
      await push.onClientConfig(cfg);
    } catch (e) {
      debugPrint('[selfrtc] client-config fetch failed: $e');
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _pauseCameraOnIosBackground(state);
    if (state == AppLifecycleState.resumed) {
      session.reconnectNow();
    } else if (state == AppLifecycleState.paused && _canRingViaPush && calls.calls.isEmpty) {
      // The OS suspends backgrounded apps, but the server would treat a suspended socket as live
      // (until the heartbeat notices, up to ~30 s) and skip the push, so the call wouldn't ring.
      // Disconnect now so the server pushes right away; reconnect on resume or when a push arrives.
      unawaited(session.pause());
    }
  }

  /// Rooms whose camera we turned off because the app went to the background on iOS.
  final Set<Room> _cameraPausedRooms = {};

  /// iOS stops the camera for background apps, which leaves the other side looking at a frozen
  /// frame. Turn the camera off properly (they see "camera off"), and back on when we return.
  void _pauseCameraOnIosBackground(AppLifecycleState state) {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.iOS) return;
    if (state == AppLifecycleState.paused) {
      for (final call in calls.calls) {
        final room = call.room;
        if (room == null || !room.localParticipant.isCameraEnabled) continue;
        _cameraPausedRooms.add(room);
        unawaited(room.localParticipant.setCameraEnabled(false).catchError((Object e) {
          debugPrint('[selfrtc] pausing camera in background failed: $e');
        }));
      }
    } else if (state == AppLifecycleState.resumed && _cameraPausedRooms.isNotEmpty) {
      final rooms = _cameraPausedRooms.toList();
      _cameraPausedRooms.clear();
      for (final room in rooms) {
        if (!calls.calls.any((c) => c.room == room)) continue; // call ended meanwhile
        unawaited(room.localParticipant.setCameraEnabled(true).catchError((Object e) {
          debugPrint('[selfrtc] resuming camera failed: $e');
        }));
      }
    }
  }

  /// Whether this device can be woken by a push (FCM on Android, VoIP push on iOS).
  bool get _canRingViaPush {
    if (kIsWeb) return false;
    if (defaultTargetPlatform == TargetPlatform.iOS) return push.voipToken != null;
    if (defaultTargetPlatform == TargetPlatform.android) return push.pushToken != null;
    return false;
  }


  Future<void> stop() async {
    WidgetsBinding.instance.removeObserver(this);
    await _helloSub?.cancel();
    await push.dispose();
    await session.stop();
  }
}
