/// SelfRTC Flutter SDK: rooms, calls, push/CallKit ringing and prebuilt call UI on top of a
/// self-hosted SelfRTC (mediasoup) server.
library;

export 'package:flutter_webrtc/flutter_webrtc.dart' show RTCVideoViewObjectFit, MediaStream, MediaStreamTrack;

export 'src/calls/call.dart' show Call, CallDirection, CallStatus;
export 'src/calls/call_manager.dart' show CallManager;
export 'src/calls/session_client.dart' show SessionState, TokenProvider;
export 'src/core/errors.dart';
export 'src/core/permissions.dart';
export 'src/core/protocol.dart'
    show CallInfo, CallUser, CallCallee, CalleeState, CallState, CallPushPayload, ClientConfig, protocolVersion;
export 'src/selfrtc.dart';
export 'src/push/callkit_ids.dart' show callkitUuid;
export 'src/push/push_manager.dart' show selfRtcFirebaseBackgroundHandler;
export 'src/room/participant.dart';
export 'src/room/room.dart';
export 'src/room/tracks.dart';
export 'src/ui/call_ui.dart';
export 'src/ui/video_view.dart';
