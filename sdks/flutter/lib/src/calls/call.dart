import 'package:flutter/foundation.dart';

import '../core/protocol.dart';
import '../room/room.dart';

enum CallDirection { incoming, outgoing }

enum CallStatus {
  /// Incoming call ringing on this device.
  ringing,

  /// Outgoing call waiting for a callee to answer.
  calling,

  /// Accepted; joining the media room.
  connecting,

  /// Media connected.
  active,

  /// Over (see [Call.endReason]).
  ended,
}

/// A 1:1 or group call. Listen to it (it's a [ChangeNotifier]) to rebuild UI.
class Call extends ChangeNotifier {
  Call.internal({required this.info, required this.direction, required this.status, required this.actions});

  CallInfo info;
  final CallDirection direction;
  CallStatus status;
  final CallActions actions;

  /// Media room once joined.
  Room? room;

  /// `cancelled | rejected | busy | no_answer | hangup | caller_offline | handled_elsewhere | connection_lost | failed`
  String? endReason;

  /// When media became active.
  DateTime? connectedAt;

  /// True once at least one callee device is ringing (outgoing calls).
  bool remoteRinging = false;

  String get id => info.callId;
  bool get video => info.video;
  bool get isIncoming => direction == CallDirection.incoming;
  bool get isEnded => status == CallStatus.ended;
  Map<String, String> get metadata => info.metadata;

  /// More than two people invited (or added later).
  bool get isGroup => info.callees.length > 1;

  /// The other party's display name(s). [me] = your identity, to leave yourself out in group calls.
  String get remoteDisplayName => isIncoming && !isGroup
      ? info.caller.displayName
      : _joinNames(otherNames());

  /// Everyone in the call except [me] (caller first), skipping people who declined or were busy.
  List<String> otherNames([String? me]) {
    me ??= myIdentity;
    return [
      if (info.caller.identity != me) info.caller.displayName,
      for (final c in info.callees)
        if (c.identity != me && c.state != CalleeState.rejected && c.state != CalleeState.busy) c.displayName,
    ];
  }

  /// Invited people still ringing (not yet in the call).
  List<CallCallee> get ringingCallees => [
        for (final c in info.callees)
          if (c.identity != myIdentity && (c.state == CalleeState.pending || c.state == CalleeState.ringing)) c,
      ];

  /// Set by the call manager: this device's identity.
  String? myIdentity;

  static String _joinNames(List<String> names) {
    if (names.isEmpty) return '';
    if (names.length == 1) return names.first;
    if (names.length > 3) return '${names.take(2).join(', ')} and ${names.length - 2} others';
    return '${names.sublist(0, names.length - 1).join(', ')} and ${names.last}';
  }

  /// Ring more people into this call (group call). Allowed once you are in the call.
  Future<void> addParticipants(List<String> identities) => actions.add(this, identities);

  /// Accept an incoming call: joins the room and publishes microphone (+ camera for video calls).
  Future<void> accept({bool? video}) => actions.accept(this, video: video);

  /// Decline an incoming call.
  Future<void> reject() => actions.reject(this);

  /// Cancel an outgoing call before it is answered.
  Future<void> cancel() => actions.cancel(this);

  /// Leave an active call.
  Future<void> hangup() => actions.hangup(this);

  /// Does the right thing for the current state (reject / cancel / hang up).
  Future<void> end() {
    if (status == CallStatus.ringing) return reject();
    if (status == CallStatus.calling && direction == CallDirection.outgoing) return cancel();
    return hangup();
  }

  void update() => notifyListeners();

  @override
  String toString() => 'Call($id, ${direction.name}, ${status.name}${endReason != null ? ', $endReason' : ''})';
}

/// Implemented by the call manager.
abstract class CallActions {
  Future<void> accept(Call call, {bool? video});
  Future<void> reject(Call call);
  Future<void> cancel(Call call);
  Future<void> hangup(Call call);
  Future<void> add(Call call, List<String> identities);
}
