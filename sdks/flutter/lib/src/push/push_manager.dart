import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_callkit_incoming/flutter_callkit_incoming.dart';

import '../calls/session_client.dart';
import '../core/protocol.dart';
import 'config_store.dart';
import 'native_call_ui.dart';

bool get _isAndroid => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
bool get _isIOS => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

FirebaseOptions? firebaseOptionsFor(ClientConfig config) {
  final fb = config.firebase;
  if (fb == null) return null;
  final projectId = fb['projectId'] as String?;
  final senderId = fb['messagingSenderId'] as String?;
  if (projectId == null || senderId == null) return null;
  Map<String, dynamic>? p(String k) => (fb[k] as Map?)?.cast<String, dynamic>();
  final platform = kIsWeb ? p('web') : _isIOS ? p('ios') : _isAndroid ? p('android') : null;
  if (platform == null || platform['apiKey'] == null || platform['appId'] == null) return null;
  return FirebaseOptions(
    apiKey: platform['apiKey'] as String,
    appId: platform['appId'] as String,
    messagingSenderId: senderId,
    projectId: projectId,
    storageBucket: fb['storageBucket'] as String?,
    iosBundleId: platform['iosBundleId'] as String?,
    authDomain: platform['authDomain'] as String?,
  );
}

/// Initializes the default Firebase app from the SelfRTC client config, or reuses the
/// app's own default Firebase app. Returns false if push can't be used.
Future<bool> ensureFirebase(ClientConfig? config) async {
  if (Firebase.apps.isNotEmpty) return true; // host app already initialized Firebase
  if (config == null) return false;
  final options = firebaseOptionsFor(config);
  if (options == null) return false;
  try {
    await Firebase.initializeApp(options: options);
    return true;
  } catch (e) {
    debugPrint('[selfrtc] Firebase init failed: $e');
    return false;
  }
}

/// Top-level FCM background handler (registered automatically by `SelfRTC.initialize`).
/// If your app has its own background handler, call [SelfRTC.handleFirebaseMessage] from it instead
/// and pass `registerFirebaseBackgroundHandler: false`.
@pragma('vm:entry-point')
Future<void> selfRtcFirebaseBackgroundHandler(RemoteMessage message) async {
  WidgetsFlutterBinding.ensureInitialized();
  await ensureFirebase(await SelfRTCStore.clientConfig());
  await handleCallPushData(message.data);
}

/// Push token registration (FCM + iOS VoIP) and foreground push handling (main isolate).
class PushManager {
  PushManager({required this.session, required this.nativeUi, required this.registerBackgroundHandler});

  final SessionClient session;
  final CallkitNativeCallUi? nativeUi;
  final bool registerBackgroundHandler;
  String? pushToken;
  String? voipToken;
  bool firebaseReady = false;
  final List<StreamSubscription<dynamic>> _subs = [];
  StreamSubscription<void>? _voipSub;

  /// Must run before the first session connects so `session.hello` carries the tokens.
  Future<void> init(ClientConfig? cachedConfig) async {
    if (kIsWeb) return; // Web push: use the Web SDK service worker (not implemented in Flutter web).
    if (_isAndroid || _isIOS) {
      firebaseReady = await ensureFirebase(cachedConfig);
      if (firebaseReady) await _setupFcm();
      if (_isIOS) await _refreshVoipToken();
    }
  }

  /// Called once the client config was (re)fetched from the server.
  Future<void> onClientConfig(ClientConfig config) async {
    if (kIsWeb || firebaseReady) return;
    if (!config.fcm && config.firebase == null) return;
    firebaseReady = await ensureFirebase(config);
    if (firebaseReady) {
      await _setupFcm();
      await _sendTokens();
    }
  }

  Future<void> _setupFcm() async {
    final fm = FirebaseMessaging.instance;
    if (registerBackgroundHandler) FirebaseMessaging.onBackgroundMessage(selfRtcFirebaseBackgroundHandler);
    try {
      if (_isIOS) {
        // On iOS calls ring through PushKit; FCM is only used for non-call notifications.
        await fm.requestPermission(alert: true, badge: true, sound: true);
      }
      // Classic FCM registration token (what the server's FCM HTTP v1 sender targets).
      // ignore: deprecated_member_use
      pushToken = await fm.getToken();
    } catch (e) {
      debugPrint('[selfrtc] FCM token unavailable: $e');
    }
    // ignore: deprecated_member_use
    _subs.add(fm.onTokenRefresh.listen((t) {
      pushToken = t;
      unawaited(_sendTokens());
    }));
    _subs.add(FirebaseMessaging.onMessage.listen((m) async {
      final p = CallPushPayload.tryParse(m.data);
      if (p == null) return;
      if (p.type == 'call.incoming') {
        // The session socket is the source of truth in the foreground; make sure it's up.
        session.reconnectNow();
      } else {
        await handleCallPushData(m.data);
      }
    }));
    if (_isAndroid) {
      try {
        await FlutterCallkitIncoming.requestNotificationPermission({
          'title': 'Notification permission',
          'rationaleMessagePermission': 'Notifications are needed to show incoming calls.',
          'postNotificationMessageRequired': 'Please allow notifications to receive incoming calls.',
        });
        if (!await FlutterCallkitIncoming.canUseFullScreenIntent()) {
          await FlutterCallkitIncoming.requestFullIntentPermission();
        }
      } catch (e) {
        debugPrint('[selfrtc] notification permission request failed: $e');
      }
    }
  }

  Future<void> _refreshVoipToken() async {
    try {
      final t = await FlutterCallkitIncoming.getDevicePushTokenVoIP();
      voipToken = (t is String && t.isNotEmpty) ? t : null;
    } catch (e) {
      debugPrint('[selfrtc] VoIP token unavailable: $e');
    }
    final ui = nativeUi;
    if (ui != null && _voipSub == null) {
      _voipSub = ui.onVoipTokenChanged.listen((_) async {
        await _refreshVoipToken();
        await _sendTokens();
      });
    }
  }

  Future<void> _sendTokens() async {
    if (!session.isConnected) return; // sent with the next session.hello
    try {
      await session.request('device.update', {'pushToken': pushToken, 'voipToken': voipToken});
    } catch (e) {
      debugPrint('[selfrtc] device.update failed: $e');
    }
  }

  Future<void> dispose() async {
    for (final s in _subs) {
      await s.cancel();
    }
    _subs.clear();
    await _voipSub?.cancel();
    _voipSub = null;
  }
}
