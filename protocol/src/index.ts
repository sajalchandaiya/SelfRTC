/**
 * SelfRTC signaling protocol v1.
 *
 * Transport: WebSocket at `wss://<host>/ws?token=<JWT>`.
 * Frames are JSON:
 *   client → server request:   { id, method, data }
 *   server → client response:  { id, ok: true, data } | { id, ok: false, error }
 *   server → client event:     { event, data }
 *
 * Media-specific payloads (rtpCapabilities, rtpParameters, dtlsParameters, …)
 * are passed through opaquely as mediasoup-compatible JSON objects.
 */

export const PROTOCOL_VERSION = 1;

// Opaque mediasoup JSON blobs. Kept as `unknown`-ish records so this package
// has no dependency on mediasoup; server and SDKs cast to their own types.
export type RtpCapabilities = Record<string, unknown>;
export type RtpParameters = Record<string, unknown>;
export type DtlsParameters = Record<string, unknown>;
export type IceParameters = Record<string, unknown>;
export type IceCandidate = Record<string, unknown>;

export type MediaKind = 'audio' | 'video';
export type TrackSource = 'microphone' | 'camera' | 'screen' | 'screen_audio' | 'unknown';
export type TransportDirection = 'send' | 'recv';

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface ProducerInfo {
  producerId: string;
  kind: MediaKind;
  source: TrackSource;
  paused: boolean;
}

export interface PeerInfo {
  peerId: string;
  identity: string;
  displayName: string;
  producers: ProducerInfo[];
}

export interface TransportInfo {
  transportId: string;
  iceParameters: IceParameters;
  iceCandidates: IceCandidate[];
  dtlsParameters: DtlsParameters;
}

export interface ConsumerInfo {
  consumerId: string;
  producerId: string;
  peerId: string;
  kind: MediaKind;
  source: TrackSource;
  rtpParameters: RtpParameters;
  producerPaused: boolean;
}

// ───────────────────────────── Calling layer ─────────────────────────────
//
// A *session* socket is opened with a token that has NO `room` claim. It is used
// for presence, device registration and calls (invite / ring / accept / …).
// Accepting a call returns a *room* token; media then uses a normal room socket.

export type Platform = 'web' | 'android' | 'ios' | 'macos' | 'windows' | 'linux';

export type CalleeState = 'pending' | 'ringing' | 'accepted' | 'rejected' | 'busy' | 'missed' | 'left';
export type CallState = 'ringing' | 'active' | 'ended';
export type CallEndReason = 'cancelled' | 'rejected' | 'busy' | 'no_answer' | 'hangup' | 'caller_offline';
export type RejectReason = 'declined' | 'busy';

export interface CallUser {
  identity: string;
  displayName: string;
}

export interface CallInfo {
  callId: string;
  caller: CallUser;
  callees: (CallUser & { state: CalleeState })[];
  video: boolean;
  state: CallState;
  endReason?: CallEndReason;
  /** Room the call's media happens in. */
  room: string;
  /** Unix ms. */
  createdAt: number;
  /** Unix ms; ringing stops at this time. */
  ringUntil: number;
  /** Free-form app data passed by the caller (e.g. chat id). String values only. */
  metadata: Record<string, string>;
}

/** Request method → { request payload, response payload }. Session-socket methods start with `session.`, `device.` or `call.`. */
export interface SessionRequestMap {
  'session.hello': {
    req: { protocolVersion: number; deviceId: string; platform: Platform; displayName?: string; pushToken?: string; voipToken?: string };
    /** `calls`: calls that involve this user and are not ended (e.g. ringing while the app was closed). */
    res: { identity: string; calls: CallInfo[] };
  };
  'device.update': { req: { pushToken?: string | null; voipToken?: string | null }; res: Record<string, never> };
  'device.unregister': { req: Record<string, never>; res: Record<string, never> };
  'call.invite': { req: { to: string[]; video: boolean; metadata?: Record<string, string> }; res: { call: CallInfo; roomToken: string } };
  'call.ringing': { req: { callId: string }; res: Record<string, never> };
  'call.accept': { req: { callId: string }; res: { call: CallInfo; roomToken: string } };
  'call.reject': { req: { callId: string; reason?: RejectReason }; res: Record<string, never> };
  'call.cancel': { req: { callId: string }; res: Record<string, never> };
  'call.hangup': { req: { callId: string }; res: Record<string, never> };
  /** Ring more people into an existing call (group calls). Only people currently in the call may add. */
  'call.add': { req: { callId: string; to: string[] }; res: { call: CallInfo } };
}

export interface SessionEventMap {
  /** Someone is calling this user. Sent to every live session of each callee. */
  'call.incoming': { call: CallInfo };
  /** A callee's device is ringing (sent to the caller). */
  'call.ringing': { call: CallInfo; by: string };
  /** A callee accepted (sent to caller and other participants). */
  'call.accepted': { call: CallInfo; by: string };
  /** A callee declined or was busy (sent to the caller). The call may still be ringing others. */
  'call.rejected': { call: CallInfo; by: string; reason: RejectReason };
  /** This user answered/declined on another device: stop ringing here. */
  'call.handledElsewhere': { call: CallInfo };
  /** The call is over for everyone (or for this user, in a group call they left). */
  'call.ended': { call: CallInfo; reason: CallEndReason; by?: string };
  /** Participants changed (someone added, ringing, joined, declined, left, missed). Sent to everyone in the call. */
  'call.updated': { call: CallInfo };
}

/**
 * Data payload of push messages (FCM data message / APNs VoIP payload). All values are strings.
 *   type: 'call.incoming' | 'call.cancelled' | 'call.handledElsewhere' | 'call.missed'
 */
export interface CallPushPayload {
  type: 'call.incoming' | 'call.cancelled' | 'call.handledElsewhere' | 'call.missed';
  callId: string;
  callerIdentity: string;
  callerName: string;
  video: 'true' | 'false';
  /** Unix ms as string. */
  ringUntil: string;
  /** JSON-encoded metadata. */
  metadata: string;
  /**
   * Short-lived JWT (expires shortly after ringUntil) that lets this callee
   * decline via REST without a session token — e.g. from a lock-screen action
   * while the app is killed:  POST /v1/calls/{callId}/reject  (Authorization: Bearer <ticket>)
   */
  ticket: string;
  /** Server base URL, so a killed app can reach the right server. */
  serverUrl: string;
}

/** GET /v1/client-config (Authorization: Bearer <session token>). Public values only. */
export interface ClientConfig {
  ringTimeoutSeconds: number;
  push: { fcm: boolean; apns: boolean; webPush: boolean };
  /** Standard Web Push (no Firebase needed in browsers). Subscribe with this applicationServerKey. */
  webPush?: { vapidPublicKey: string };
  /** Firebase client options per platform (from the app's firebase config). */
  firebase?: {
    projectId: string;
    messagingSenderId: string;
    storageBucket?: string;
    android?: { apiKey: string; appId: string };
    ios?: { apiKey: string; appId: string; iosBundleId?: string };
    web?: { apiKey: string; appId: string; authDomain?: string; vapidKey?: string };
  };
}

/** Room-socket methods (media). */
export interface RoomRequestMap {
  getRouterRtpCapabilities: { req: Record<string, never>; res: { routerRtpCapabilities: RtpCapabilities } };
  join: {
    req: { protocolVersion: number; rtpCapabilities: RtpCapabilities; displayName?: string };
    res: { peerId: string; room: string; identity: string; peers: PeerInfo[]; iceServers: IceServer[] };
  };
  createTransport: { req: { direction: TransportDirection }; res: TransportInfo };
  connectTransport: { req: { transportId: string; dtlsParameters: DtlsParameters }; res: Record<string, never> };
  restartIce: { req: { transportId: string }; res: { iceParameters: IceParameters } };
  produce: {
    req: { transportId: string; kind: MediaKind; rtpParameters: RtpParameters; source: TrackSource };
    res: { producerId: string };
  };
  pauseProducer: { req: { producerId: string }; res: Record<string, never> };
  resumeProducer: { req: { producerId: string }; res: Record<string, never> };
  closeProducer: { req: { producerId: string }; res: Record<string, never> };
  consume: { req: { producerId: string }; res: ConsumerInfo };
  resumeConsumer: { req: { consumerId: string }; res: Record<string, never> };
  closeConsumer: { req: { consumerId: string }; res: Record<string, never> };
  leave: { req: Record<string, never>; res: Record<string, never> };
}

/** Room-socket events. */
export interface RoomEventMap {
  peerJoined: { peer: PeerInfo };
  peerLeft: { peerId: string };
  newProducer: { peerId: string; producer: ProducerInfo };
  producerClosed: { peerId: string; producerId: string };
  producerPaused: { peerId: string; producerId: string };
  producerResumed: { peerId: string; producerId: string };
  consumerClosed: { consumerId: string; producerId: string };
  activeSpeaker: { peerId: string | null };
  kicked: { reason: KickReason };
}

export type KickReason = 'duplicate_identity' | 'removed_by_admin' | 'room_closed' | 'token_expired';

/** All request methods → { req, res }. */
export interface RequestMap extends RoomRequestMap, SessionRequestMap {}
/** All server events → payload. */
export interface EventMap extends RoomEventMap, SessionEventMap {}

export type RoomMethod = keyof RoomRequestMap;
export type SessionMethod = keyof SessionRequestMap;
export type Method = keyof RequestMap;
export type EventName = keyof EventMap;

export interface RequestFrame<M extends Method = Method> {
  id: number;
  method: M;
  data: RequestMap[M]['req'];
}

export interface SuccessResponseFrame<M extends Method = Method> {
  id: number;
  ok: true;
  data: RequestMap[M]['res'];
}

export interface ErrorResponseFrame {
  id: number;
  ok: false;
  error: ProtocolError;
}

export type ResponseFrame<M extends Method = Method> = SuccessResponseFrame<M> | ErrorResponseFrame;

export interface EventFrame<E extends EventName = EventName> {
  event: E;
  data: EventMap[E];
}

export type ServerFrame = ResponseFrame | EventFrame;

export type ErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_joined'
  | 'not_found'
  | 'unsupported_protocol_version'
  | 'cannot_consume'
  | 'call_not_found'
  | 'invalid_call_state'
  | 'internal';

export interface ProtocolError {
  code: ErrorCode;
  message: string;
}

/** WebSocket close codes used by the server (4000–4999 is the application range). */
export const CloseCode = {
  Unauthorized: 4001,
  Kicked: 4002,
  ProtocolError: 4003,
  ServerShutdown: 4004,
} as const;

/** Claims inside an SelfRTC access token (JWT, HS256, signed with the app's API secret). */
export interface AccessTokenClaims {
  /** API key of the app (issuer). */
  iss: string;
  /** Unique user identity inside the app. */
  sub: string;
  /** Room the token grants access to. Omit for a session (calling) token. */
  room?: string;
  /** Optional display name. */
  name?: string;
  grants?: {
    publish?: boolean;
    subscribe?: boolean;
  };
  exp: number;
  nbf?: number;
  iat?: number;
}

export function isEventFrame(frame: ServerFrame): frame is EventFrame {
  return (frame as EventFrame).event !== undefined;
}
