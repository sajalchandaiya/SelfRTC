// Dart mirror of the OpenRTC signaling protocol v1 (protocol/src/index.ts).

const int protocolVersion = 1;

/// WebSocket close codes used by the server.
abstract final class CloseCode {
  static const unauthorized = 4001;
  static const kicked = 4002;
  static const protocolError = 4003;
  static const serverShutdown = 4004;
}

enum CalleeState { pending, ringing, accepted, rejected, busy, missed, left }

enum CallState { ringing, active, ended }

class CallUser {
  const CallUser({required this.identity, required this.displayName});
  factory CallUser.fromJson(Map<String, dynamic> j) =>
      CallUser(identity: j['identity'] as String, displayName: (j['displayName'] as String?) ?? j['identity'] as String);
  final String identity;
  final String displayName;
  Map<String, dynamic> toJson() => {'identity': identity, 'displayName': displayName};
}

class CallCallee extends CallUser {
  const CallCallee({required super.identity, required super.displayName, required this.state});
  factory CallCallee.fromJson(Map<String, dynamic> j) => CallCallee(
        identity: j['identity'] as String,
        displayName: (j['displayName'] as String?) ?? j['identity'] as String,
        state: _enumByName(CalleeState.values, j['state'], CalleeState.pending),
      );
  final CalleeState state;
  @override
  Map<String, dynamic> toJson() => {...super.toJson(), 'state': state.name};
}

/// Server-side description of a call (`CallInfo`).
class CallInfo {
  const CallInfo({
    required this.callId,
    required this.caller,
    required this.callees,
    required this.video,
    required this.state,
    required this.room,
    required this.createdAt,
    required this.ringUntil,
    this.endReason,
    this.metadata = const {},
  });

  factory CallInfo.fromJson(Map<String, dynamic> j) => CallInfo(
        callId: j['callId'] as String,
        caller: CallUser.fromJson((j['caller'] as Map).cast<String, dynamic>()),
        callees: ((j['callees'] as List?) ?? const [])
            .map((e) => CallCallee.fromJson((e as Map).cast<String, dynamic>()))
            .toList(),
        video: j['video'] == true,
        state: _enumByName(CallState.values, j['state'], CallState.ringing),
        endReason: j['endReason'] as String?,
        room: (j['room'] as String?) ?? '',
        createdAt: (j['createdAt'] as num?)?.toInt() ?? 0,
        ringUntil: (j['ringUntil'] as num?)?.toInt() ?? 0,
        metadata: ((j['metadata'] as Map?) ?? const {}).map((k, v) => MapEntry(k.toString(), v.toString())),
      );

  final String callId;
  final CallUser caller;
  final List<CallCallee> callees;
  final bool video;
  final CallState state;

  /// `cancelled | rejected | busy | no_answer | hangup | caller_offline`
  final String? endReason;
  final String room;
  final int createdAt;
  final int ringUntil;
  final Map<String, String> metadata;

  Map<String, dynamic> toJson() => {
        'callId': callId,
        'caller': caller.toJson(),
        'callees': callees.map((c) => c.toJson()).toList(),
        'video': video,
        'state': state.name,
        if (endReason != null) 'endReason': endReason,
        'room': room,
        'createdAt': createdAt,
        'ringUntil': ringUntil,
        'metadata': metadata,
      };
}

/// Push payload (FCM data message / APNs VoIP payload). All values are strings.
class CallPushPayload {
  const CallPushPayload({
    required this.type,
    required this.callId,
    required this.callerIdentity,
    required this.callerName,
    required this.video,
    required this.ringUntil,
    required this.metadata,
    required this.ticket,
    required this.serverUrl,
  });

  /// Returns null if [data] is not an OpenRTC call push.
  static CallPushPayload? tryParse(Map<String, dynamic> data) {
    final type = data['type'];
    if (type is! String || !_types.contains(type) || data['callId'] is! String) return null;
    return CallPushPayload(
      type: type,
      callId: data['callId'] as String,
      callerIdentity: (data['callerIdentity'] ?? '').toString(),
      callerName: (data['callerName'] ?? data['callerIdentity'] ?? '').toString(),
      video: data['video'].toString() == 'true',
      ringUntil: int.tryParse((data['ringUntil'] ?? '').toString()) ?? 0,
      metadata: (data['metadata'] ?? '{}').toString(),
      ticket: (data['ticket'] ?? '').toString(),
      serverUrl: (data['serverUrl'] ?? '').toString(),
    );
  }

  static const _types = {'call.incoming', 'call.cancelled', 'call.handledElsewhere', 'call.missed'};

  final String type;
  final String callId;
  final String callerIdentity;
  final String callerName;
  final bool video;
  final int ringUntil;
  final String metadata;
  final String ticket;
  final String serverUrl;

  Map<String, dynamic> toMap() => {
        'type': type,
        'callId': callId,
        'callerIdentity': callerIdentity,
        'callerName': callerName,
        'video': video.toString(),
        'ringUntil': ringUntil.toString(),
        'metadata': metadata,
        'ticket': ticket,
        'serverUrl': serverUrl,
      };
}

/// `GET /v1/client-config` response.
class ClientConfig {
  const ClientConfig({required this.ringTimeoutSeconds, required this.fcm, required this.apns, this.firebase, this.raw = const {}});

  factory ClientConfig.fromJson(Map<String, dynamic> j) {
    final push = (j['push'] as Map?)?.cast<String, dynamic>() ?? const {};
    return ClientConfig(
      ringTimeoutSeconds: (j['ringTimeoutSeconds'] as num?)?.toInt() ?? 30,
      fcm: push['fcm'] == true,
      apns: push['apns'] == true,
      firebase: (j['firebase'] as Map?)?.cast<String, dynamic>(),
      raw: j,
    );
  }

  final int ringTimeoutSeconds;
  final bool fcm;
  final bool apns;

  /// `{ projectId, messagingSenderId, storageBucket?, android?, ios?, web? }`
  final Map<String, dynamic>? firebase;
  final Map<String, dynamic> raw;
}

T _enumByName<T extends Enum>(List<T> values, Object? name, T fallback) {
  for (final v in values) {
    if (v.name == name) return v;
  }
  return fallback;
}
