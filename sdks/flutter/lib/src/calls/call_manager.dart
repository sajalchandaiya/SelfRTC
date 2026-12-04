import 'dart:async';

import 'package:flutter/widgets.dart';

import '../core/errors.dart';
import '../core/native.dart';
import '../core/permissions.dart';
import '../core/protocol.dart';
import '../core/signaling_client.dart';
import '../room/room.dart';
import 'call.dart';
import 'session_client.dart';

/// Native incoming-call UI (CallKit / Android full-screen notification). No-op on web.
abstract class NativeCallUi {
  Future<void> showIncoming(Call call);
  Future<void> endCall(String callId);
  Future<void> setConnected(String callId);

  /// Calls currently shown by the native UI: callId → accepted flag.
  Future<Map<String, bool>> activeCalls();
}

class NoopNativeCallUi implements NativeCallUi {
  const NoopNativeCallUi();
  @override
  Future<void> showIncoming(Call call) async {}
  @override
  Future<void> endCall(String callId) async {}
  @override
  Future<void> setConnected(String callId) async {}
  @override
  Future<Map<String, bool>> activeCalls() async => const {};
}

/// Calling API: `SelfRTC.calls`.
class CallManager extends ChangeNotifier implements CallActions {
  CallManager.internal({
    required this.session,
    required this.serverUrl,
    required this.nativeUi,
    this.autoRejectWhenBusy = true,
  }) {
    session.events.listen(_onEvent);
    session.onHello.listen(_onHello);
  }

  final SessionClient session;
  final String serverUrl;
  NativeCallUi nativeUi;

  /// Reject a second incoming call with `busy` while already in a call.
  bool autoRejectWhenBusy;

  final Map<String, Call> _calls = {};
  final _incoming = StreamController<Call>.broadcast();
  final _ended = StreamController<Call>.broadcast();
  final _connected = StreamController<Call>.broadcast();

  /// Call ids accepted from the native UI before the session knew about them.
  final Set<String> _pendingAccepts = {};
  /// Calls answered on the system call screen (its plugin runs the Android call service for them).
  final Set<String> _nativeAccepted = {};

  /// Incoming calls (also shown automatically by `SelfRTCCallOverlay`).
  Stream<Call> get onIncoming => _incoming.stream;

  /// Calls that ended (any reason; check `call.endReason`).
  Stream<Call> get onEnded => _ended.stream;

  /// Calls whose media became active.
  Stream<Call> get onConnected => _connected.stream;

  /// Calls that are not over yet.
  List<Call> get calls => _calls.values.where((c) => !c.isEnded).toList();

  /// The call the UI should show: active > outgoing > incoming.
  Call? get current {
    final live = calls;
    for (final s in [CallStatus.active, CallStatus.connecting, CallStatus.calling, CallStatus.ringing]) {
      final c = live.where((c) => c.status == s).firstOrNull;
      if (c != null) return c;
    }
    return null;
  }

  Call? byId(String callId) => _calls[callId];

  bool get _busy => calls.any((c) => c.status != CallStatus.ringing);

  // ------------------------------------------------------------------ actions

  /// Starts a call. The caller joins the media room right away (so media is instant on answer).
  Future<Call> invite({required List<String> to, bool video = false, Map<String, String>? metadata}) async {
    await SelfRTCPermissions.ensureMedia(video: video);
    final res = await session.request('call.invite', {
      'to': to,
      'video': video,
      if (metadata != null) 'metadata': metadata,
    });
    final info = CallInfo.fromJson((res['call'] as Map).cast<String, dynamic>());
    final call = Call.internal(info: info, direction: CallDirection.outgoing, status: CallStatus.calling, actions: this)
      ..myIdentity = info.caller.identity;
    _calls[call.id] = call;
    notifyListeners();
    unawaited(_joinMedia(call, res['roomToken'] as String, video: video, markActive: false));
    return call;
  }

  @override
  Future<void> accept(Call call, {bool? video}) async {
    if (call.status != CallStatus.ringing) return;
    call.status = CallStatus.connecting;
    call.update();
    notifyListeners();
    final withVideo = video ?? call.video;
    try {
      await SelfRTCPermissions.ensureMedia(video: withVideo);
      final res = await session.request('call.accept', {'callId': call.id});
      call.info = CallInfo.fromJson((res['call'] as Map).cast<String, dynamic>());
      await _joinMedia(call, res['roomToken'] as String, video: withVideo, markActive: true);
    } catch (e) {
      debugPrint('[selfrtc] accept failed: $e');
      await _finish(call, e is SelfRTCException && e.code == 'permission_denied' ? 'permission_denied' : 'failed');
      if (e is! SelfRTCException || e.code != 'call_not_found') {
        unawaited(session.request('call.hangup', {'callId': call.id}).then((_) {}, onError: (_) {}));
      }
      rethrow;
    }
  }

  @override
  Future<void> reject(Call call) async {
    if (call.isEnded) return;
    // Signal first: leaving the media room takes a moment, and the other side would otherwise
    // see us leave and record the call as ended by them.
    final sent = session.request('call.reject', {'callId': call.id, 'reason': 'declined'}).then((_) {}, onError: (_) {});
    await _finish(call, 'rejected');
    await sent;
  }

  @override
  Future<void> cancel(Call call) async {
    if (call.isEnded) return;
    // Signal first: leaving the media room takes a moment, and the other side would otherwise
    // see us leave and record the call as ended by them.
    final sent = session.request('call.cancel', {'callId': call.id}).then((_) {}, onError: (_) {});
    await _finish(call, 'cancelled');
    await sent;
  }

  @override
  Future<void> hangup(Call call) async {
    if (call.isEnded) return;
    // Signal first: leaving the media room takes a moment, and the other side would otherwise
    // see us leave and record the call as ended by them.
    final sent = session.request('call.hangup', {'callId': call.id}).then((_) {}, onError: (_) {});
    await _finish(call, 'hangup');
    await sent;
  }

  @override
  Future<void> add(Call call, List<String> identities) async {
    final to = identities.map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
    if (to.isEmpty || call.isEnded) return;
    final res = await session.request('call.add', {'callId': call.id, 'to': to});
    call.info = CallInfo.fromJson((res['call'] as Map).cast<String, dynamic>());
    call.update();
    notifyListeners();
  }

  /// Accept by id (from the native call UI). Queued if the session doesn't know the call yet.
  Future<void> acceptById(String callId) async {
    _nativeAccepted.add(callId);
    final call = _calls[callId];
    if (call != null && call.status == CallStatus.ringing) {
      await accept(call);
    } else if (call == null) {
      _pendingAccepts.add(callId);
      session.reconnectNow();
    }
  }

  /// Decline by id (from the native call UI).
  Future<void> rejectById(String callId) async {
    final call = _calls[callId];
    if (call != null) {
      await call.end();
    } else {
      await session.request('call.reject', {'callId': callId, 'reason': 'declined'}).then((_) {}, onError: (_) {});
    }
  }

  // ------------------------------------------------------------------ internals

  Future<void> _joinMedia(Call call, String roomToken, {required bool video, required bool markActive}) async {
    // Android: keep mic/camera input when the app goes to the background or the phone locks.
    if (!_nativeAccepted.contains(call.id)) {
      unawaited(SelfRTCNative.startCallService(video: video));
    }
    try {
      final room = await Room.join(JoinRoomOptions(
        serverUrl: serverUrl,
        token: roomToken,
        displayName: null,
        audio: true,
        video: video,
      ));
      if (call.isEnded) {
        await room.leave();
        return;
      }
      call.room = room;
      room.events.on<RoomDisconnectedEvent>().listen((e) {
        if (!call.isEnded && e.reason != 'left') {
          unawaited(_finish(call, 'connection_lost'));
          unawaited(session.request('call.hangup', {'callId': call.id}).then((_) {}, onError: (_) {}));
        }
      });
      await SelfRTCAudio.setSpeakerphone(video);
      if (markActive) _markActive(call);
      call.update();
      notifyListeners();
    } catch (e) {
      debugPrint('[selfrtc] joining call media failed: $e');
      if (!call.isEnded) {
        await _finish(call, 'failed');
        unawaited(session
            .request(call.status == CallStatus.calling ? 'call.cancel' : 'call.hangup', {'callId': call.id})
            .then((_) {}, onError: (_) {}));
      }
    }
  }

  void _markActive(Call call) {
    if (call.status == CallStatus.active || call.isEnded) return;
    call.status = CallStatus.active;
    call.connectedAt = DateTime.now();
    unawaited(nativeUi.setConnected(call.id));
    _connected.add(call);
    call.update();
    notifyListeners();
  }

  Future<void> _finish(Call call, String reason) async {
    if (call.isEnded) return;
    call.status = CallStatus.ended;
    call.endReason = reason;
    _pendingAccepts.remove(call.id);
    _nativeAccepted.remove(call.id);
    if (!calls.any((c) => c.room != null || c.status == CallStatus.calling || c.status == CallStatus.connecting)) {
      unawaited(SelfRTCNative.stopCallService());
    }
    final room = call.room;
    call.update();
    notifyListeners();
    _ended.add(call);
    unawaited(nativeUi.endCall(call.id));
    if (room != null) await room.leave();
    // Keep ended calls around briefly so the UI can show "Call ended".
    Timer(const Duration(seconds: 3), () {
      if (_calls[call.id] == call) {
        _calls.remove(call.id);
        notifyListeners();
      }
    });
  }

  void _handleIncoming(CallInfo info) {
    final existing = _calls[info.callId];
    if (existing != null) return;
    if (_busy && autoRejectWhenBusy) {
      unawaited(session.request('call.reject', {'callId': info.callId, 'reason': 'busy'}).then((_) {}, onError: (_) {}));
      return;
    }
    final call = Call.internal(info: info, direction: CallDirection.incoming, status: CallStatus.ringing, actions: this)
      ..myIdentity = _identity;
    _calls[call.id] = call;
    unawaited(session.request('call.ringing', {'callId': call.id}).then((_) {}, onError: (_) {}));
    notifyListeners();
    _incoming.add(call);
    if (_pendingAccepts.remove(call.id)) {
      unawaited(accept(call).catchError((_) {}));
      return;
    }
    // Foreground: the in-app overlay rings. Background (Android, socket still alive): native UI.
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (lifecycle != null && lifecycle != AppLifecycleState.resumed) {
      unawaited(() async {
        // A push may already have put this call on the system call screen.
        final shown = await nativeUi.activeCalls().catchError((Object _) => const <String, bool>{});
        if (!shown.containsKey(call.id) && call.status == CallStatus.ringing) await nativeUi.showIncoming(call);
      }());
    }
  }

  void _onEvent(ServerEvent e) {
    final raw = e.data['call'];
    if (raw is! Map) return;
    final info = CallInfo.fromJson(raw.cast<String, dynamic>());
    final call = _calls[info.callId];
    switch (e.event) {
      case 'call.incoming':
        _handleIncoming(info);
      case 'call.ringing':
        if (call == null) break;
        call.info = info;
        call.remoteRinging = true;
        call.update();
      case 'call.accepted':
        if (call == null) break;
        call.info = info;
        if (call.direction == CallDirection.outgoing) _markActive(call);
        call.update();
      case 'call.rejected' || 'call.updated':
        if (call == null) break;
        call.info = info;
        call.update();
        notifyListeners();
      case 'call.handledElsewhere':
        if (call != null) {
          unawaited(_finish(call, 'handled_elsewhere'));
        } else {
          unawaited(nativeUi.endCall(info.callId));
        }
      case 'call.ended':
        final reason = e.data['reason'] as String? ?? info.endReason ?? 'hangup';
        if (call != null) {
          unawaited(_finish(call, reason));
        } else {
          unawaited(nativeUi.endCall(info.callId));
        }
    }
  }

  String? _identity;

  Future<void> _onHello(SessionHello hello) async {
    _identity = hello.identity;
    final live = <String, CallInfo>{for (final c in hello.calls) c.callId: c};
    // Calls we thought were ringing but the server no longer has → ended while we were offline.
    for (final call in calls) {
      if (call.status == CallStatus.ringing && !live.containsKey(call.id)) unawaited(_finish(call, 'no_answer'));
    }
    // Calls still ringing for us (e.g. pushed while the app was closed).
    for (final info in hello.calls) {
      final iAmCallee = info.callees.any((c) =>
          c.identity == hello.identity && (c.state == CalleeState.pending || c.state == CalleeState.ringing));
      if (info.state == CallState.ringing && iAmCallee) _handleIncoming(info);
    }
    // Reconcile the native ringing UI with the server's view.
    try {
      final native = await nativeUi.activeCalls();
      for (final entry in native.entries) {
        final info = live[entry.key];
        final ringingForMe = info != null &&
            info.state != CallState.ended &&
            info.callees.any((c) => c.identity == hello.identity && c.state != CalleeState.rejected);
        final known = _calls[entry.key];
        if (!ringingForMe && (known == null || known.status == CallStatus.ringing)) {
          await nativeUi.endCall(entry.key);
          if (known != null) unawaited(_finish(known, 'no_answer'));
        } else if (entry.value && known != null && known.status == CallStatus.ringing) {
          // Accepted on the lock screen / CallKit while the app was starting.
          unawaited(accept(known).catchError((_) {}));
        }
      }
    } catch (e) {
      debugPrint('[selfrtc] native call reconciliation failed: $e');
    }
  }

  /// REST: `GET /v1/client-config` base URL helper.
  String get httpBase => httpBaseUrl(serverUrl);
}
