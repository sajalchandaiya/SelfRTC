import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_callkit_incoming/entities/entities.dart';
import 'package:flutter_callkit_incoming/flutter_callkit_incoming.dart';
import 'package:http/http.dart' as http;

import '../calls/call.dart';
import '../calls/call_manager.dart';
import '../core/protocol.dart';
import '../core/signaling_client.dart';
import 'callkit_ids.dart';

bool get nativeCallUiSupported =>
    !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);

/// Builds flutter_callkit_incoming params for an incoming call push.
CallKitParams callkitParamsFor(CallPushPayload p, {String appName = 'SelfRTC'}) {
  final remaining = p.ringUntil > 0 ? p.ringUntil - DateTime.now().millisecondsSinceEpoch : 30000;
  return CallKitParams(
    id: callkitUuid(p.callId),
    nameCaller: p.callerName.isEmpty ? p.callerIdentity : p.callerName,
    appName: appName,
    handle: p.callerIdentity,
    type: p.video ? 1 : 0,
    duration: remaining.clamp(5000, 120000),
    extra: p.toMap(),
    missedCallNotification: const NotificationParams(
      showNotification: true,
      isShowCallback: false,
      subtitle: 'Missed call',
    ),
    android: const AndroidParams(
      isCustomNotification: true,
      isShowLogo: false,
      ringtonePath: 'system_ringtone_default',
      backgroundColor: '#1F2933',
      actionColor: '#4CAF50',
      textColor: '#ffffff',
      incomingCallNotificationChannelName: 'Incoming calls',
      missedCallNotificationChannelName: 'Missed calls',
      isShowCallID: false,
      isShowFullLockedScreen: true,
      textAccept: 'Accept',
      textDecline: 'Decline',
    ),
    ios: IOSParams(
      handleType: 'generic',
      supportsVideo: true,
      maximumCallGroups: 1,
      maximumCallsPerCallGroup: 1,
      audioSessionMode: p.video ? 'videoChat' : 'voiceChat',
      audioSessionActive: true,
      audioSessionPreferredSampleRate: 44100.0,
      audioSessionPreferredIOBufferDuration: 0.005,
      supportsDTMF: false,
      supportsHolding: false,
      supportsGrouping: false,
      supportsUngrouping: false,
      ringtonePath: 'system_ringtone_default',
    ),
  );
}

/// Handles a SelfRTC push payload (any isolate): shows / ends the native ringing UI.
/// Returns true if the payload was a SelfRTC call push.
Future<bool> handleCallPushData(Map<String, dynamic> data) async {
  final p = CallPushPayload.tryParse(data);
  if (p == null) return false;
  if (!nativeCallUiSupported) return true;
  switch (p.type) {
    case 'call.incoming':
      if (p.ringUntil > 0 && p.ringUntil < DateTime.now().millisecondsSinceEpoch) return true; // stale
      await FlutterCallkitIncoming.showCallkitIncoming(callkitParamsFor(p));
    case 'call.cancelled':
    case 'call.handledElsewhere':
      await FlutterCallkitIncoming.endCall(callkitUuid(p.callId));
    case 'call.missed':
      await FlutterCallkitIncoming.endCall(callkitUuid(p.callId));
      await FlutterCallkitIncoming.showMissCallNotification(callkitParamsFor(p));
  }
  return true;
}

/// Declines a call over REST with the push ticket (works without a session, e.g. app killed).
Future<void> rejectWithTicket({required String serverUrl, required String callId, required String ticket}) async {
  if (serverUrl.isEmpty || ticket.isEmpty) return;
  try {
    await http
        .post(
          Uri.parse('${httpBaseUrl(serverUrl)}/v1/calls/${Uri.encodeComponent(callId)}/reject'),
          headers: {'Authorization': 'Bearer $ticket', 'Content-Type': 'application/json'},
          body: jsonEncode({'reason': 'declined'}),
        )
        .timeout(const Duration(seconds: 10));
  } catch (e) {
    debugPrint('[selfrtc] REST reject failed: $e');
  }
}

String? callIdFromCallkit(CallKitParams params) {
  final extra = params.extra;
  final id = extra?['callId'];
  return id is String ? id : null;
}

/// Background handler for native call-UI actions (Android: app killed / background isolate).
@pragma('vm:entry-point')
Future<void> selfRtcCallkitBackgroundHandler(CallEvent event) async {
  if (event is CallEventActionCallDecline) {
    final extra = event.callKitParams.extra ?? const {};
    await rejectWithTicket(
      serverUrl: (extra['serverUrl'] ?? '').toString(),
      callId: (extra['callId'] ?? '').toString(),
      ticket: (extra['ticket'] ?? '').toString(),
    );
  }
}

/// CallKit / Android incoming-call UI bridged to the [CallManager].
class CallkitNativeCallUi implements NativeCallUi {
  CallkitNativeCallUi();

  StreamSubscription<CallEvent?>? _sub;
  CallManager? _manager;
  final _voipTokenChanged = StreamController<void>.broadcast();

  /// Fires when iOS reports a new VoIP token.
  Stream<void> get onVoipTokenChanged => _voipTokenChanged.stream;

  void attach(CallManager manager) {
    _manager = manager;
    _sub ??= FlutterCallkitIncoming.onEvent.listen(_onEvent);
    if (defaultTargetPlatform == TargetPlatform.android) {
      unawaited(FlutterCallkitIncoming.onBackgroundMessage(selfRtcCallkitBackgroundHandler).catchError((Object e) {
        debugPrint('[selfrtc] callkit background handler not registered: $e');
      }));
    }
  }

  void _onEvent(CallEvent? event) {
    final m = _manager;
    if (event == null || m == null) return;
    switch (event) {
      case CallEventActionDidUpdateDevicePushTokenVoip():
        _voipTokenChanged.add(null);
      case CallEventActionCallIncoming():
        // A push put a call on the system screen while the app was in the background: connect,
        // so a cancel / answered-elsewhere from the server ends the ringing right away.
        m.session.reconnectNow();
      case CallEventActionCallAccept(:final callKitParams):
        final id = callIdFromCallkit(callKitParams);
        if (id != null) unawaited(m.acceptById(id));
      case CallEventActionCallDecline(:final callKitParams):
        final id = callIdFromCallkit(callKitParams);
        if (id == null) break;
        if (defaultTargetPlatform == TargetPlatform.iOS) {
          // The generated AppDelegate already declined over REST (also works when killed);
          // just update local state.
          final call = m.byId(id);
          if (call != null && call.status == CallStatus.ringing) unawaited(m.rejectById(id));
        } else {
          unawaited(m.rejectById(id));
        }
      case CallEventActionCallEnded(:final callKitParams):
        final id = callIdFromCallkit(callKitParams);
        final call = id == null ? null : m.byId(id);
        if (call != null && !call.isEnded) unawaited(call.end());
      default:
        break;
    }
  }

  @override
  Future<void> showIncoming(Call call) async {
    await FlutterCallkitIncoming.showCallkitIncoming(callkitParamsFor(CallPushPayload(
      type: 'call.incoming',
      callId: call.id,
      callerIdentity: call.info.caller.identity,
      callerName: call.info.caller.displayName,
      video: call.video,
      ringUntil: call.info.ringUntil,
      metadata: jsonEncode(call.metadata),
      ticket: '',
      serverUrl: _manager?.serverUrl ?? '',
    )));
  }

  @override
  Future<void> endCall(String callId) async {
    try {
      await FlutterCallkitIncoming.endCall(callkitUuid(callId));
    } catch (_) {}
  }

  @override
  Future<void> setConnected(String callId) async {
    try {
      await FlutterCallkitIncoming.setCallConnected(callkitUuid(callId));
    } catch (_) {}
  }

  @override
  Future<Map<String, bool>> activeCalls() async {
    final out = <String, bool>{};
    for (final c in await FlutterCallkitIncoming.activeCalls()) {
      final id = callIdFromCallkit(c);
      if (id != null) out[id] = c.isAccepted;
    }
    return out;
  }
}
