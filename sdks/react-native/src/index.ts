// Core API shared with the web SDK (rooms, calls, events), running on react-native-webrtc.
export {
  SelfRTC,
  Room,
  Call,
  CallClient,
  LocalParticipant,
  RemoteParticipant,
  LocalTrack,
  RemoteTrack,
  SelfRTCError,
  PROTOCOL_VERSION,
  type RoomEvents,
  type RoomState,
  type JoinRoomOptions,
  type DisconnectReason,
  type CallDirection,
  type CallStatus,
  type CallEndedReason,
  type CallEvents,
  type CallClientEvents,
  type InviteOptions,
  type SessionState,
  type PushTokens,
  type IconName,
} from '@selfrtc/client';

export { createSelfRTC, installWebRTCGlobals, getDeviceId, type CreateSelfRTCOptions } from './client';
export { VideoView, type VideoViewProps } from './VideoView';
export { CallUI, type CallUIProps, type InCallManagerLike } from './CallUI';
export { Icon } from './Icon';
export { useActiveCall, useSessionState, useParticipants, useElapsed, type ParticipantTile } from './hooks';
export {
  setupNativeCalling,
  registerBackgroundCallHandler,
  handleCallPush,
  supportsSystemCallScreen,
  type NativeCallingOptions,
  type CallKeepLike,
  firebaseMessaging,
  type FirebaseMessagingLike,
  type FirebaseMessagingAdapter,
  type VoipPushLike,
  type RTCAudioSessionLike,
} from './native/nativeCalling';
export { parseCallPush, callkitUuid, declineWithTicket, type CallPush } from './native/push';
export { SelfRTCBackground } from './native/background';
