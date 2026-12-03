# SelfRTC signaling protocol v1

Source of truth: [`src/index.ts`](src/index.ts). This document explains the flow; any SDK (Web, Flutter, native) implements it.

## Connection

`wss://<host>/ws?token=<access token>`

The token is a JWT (HS256) signed with the app's API secret:

```json
{ "iss": "<apiKey>", "sub": "<user identity>", "room": "<room>", "name": "Alice",
  "grants": { "publish": true, "subscribe": true }, "exp": 1767225600 }
```
Invalid/expired tokens: socket closed with code **4001**.

## Frames (JSON text)

| Direction | Shape |
|---|---|
| request | `{ "id": 1, "method": "join", "data": { … } }` |
| response | `{ "id": 1, "ok": true, "data": { … } }` or `{ "id": 1, "ok": false, "error": { "code", "message" } }` |
| event | `{ "event": "peerJoined", "data": { … } }` |

Requests on one socket are processed **in order**.

## Join and media flow

```
1. getRouterRtpCapabilities                    → { routerRtpCapabilities }
   (client loads its mediasoup-compatible Device with them)
2. join { protocolVersion: 1, rtpCapabilities, displayName? }
                                               → { peerId, room, identity, peers[], iceServers[] }
3. createTransport { direction: "recv" }       → { transportId, iceParameters, iceCandidates, dtlsParameters }
4. for each producer of existing peers:
     consume { producerId }                    → { consumerId, kind, rtpParameters, source, … }  (starts paused)
     resumeConsumer { consumerId }
   (first DTLS handshake triggers connectTransport { transportId, dtlsParameters })
5. to publish:
     createTransport { direction: "send" }
     produce { transportId, kind, rtpParameters, source }  → { producerId }
6. pauseProducer / resumeProducer / closeProducer { producerId }   (mute / unmute / unpublish)
7. restartIce { transportId }                  → { iceParameters }     (after network change)
8. leave
```

## Events

| Event | Data |
|---|---|
| `peerJoined` | `{ peer: { peerId, identity, displayName, producers[] } }` |
| `peerLeft` | `{ peerId }` |
| `newProducer` | `{ peerId, producer: { producerId, kind, source, paused } }` |
| `producerClosed` | `{ peerId, producerId }` |
| `producerPaused` / `producerResumed` | `{ peerId, producerId }` |
| `consumerClosed` | `{ consumerId, producerId }` |
| `activeSpeaker` | `{ peerId \| null }` |
| `kicked` | `{ reason: duplicate_identity \| removed_by_admin \| room_closed \| token_expired }` |

## Error codes

`bad_request`, `unauthorized`, `forbidden`, `not_joined`, `not_found`, `unsupported_protocol_version`, `cannot_consume`, `internal`.

## Close codes

`4001` unauthorized · `4002` kicked · `4003` protocol error · `4004` server shutdown.

---

# Calling layer (session socket)

Open `wss://<host>/ws?token=<session token>` where the token has **no `room` claim**. One user can have several sessions (devices).

```
session.hello { protocolVersion: 1, deviceId, platform, displayName?, pushToken?, voipToken? }
                                          → { identity, calls[] }   // calls still ringing/active for me (reconcile UI)
device.update { pushToken?, voipToken? }  // null clears
device.unregister {}                      // on logout
call.invite { to: [identities], video, metadata? }  → { call, roomToken }   // caller joins the media room right away
call.ringing { callId }                   // callee device acknowledges it's ringing
call.accept { callId }                    → { call, roomToken }
call.reject { callId, reason?: declined|busy }
call.cancel { callId }                    // caller, before anyone answered
call.hangup { callId }
call.add { callId, to: [identities] }     → { call }   // group calls: ring more people into a ringing/active call
```

`call.add` may be sent by anyone currently in the call. People who declined, missed or left can be added again.
At most 16 people can be invited to one call (besides the caller). A group call continues while at least two
people are in it.

Events: `call.incoming {call}`, `call.ringing {call, by}`, `call.accepted {call, by}`, `call.rejected {call, by, reason}`,
`call.handledElsewhere {call}` (you answered/declined on another device), `call.ended {call, reason, by?}`,
`call.updated {call}` (participants changed: someone was added, started ringing, left or missed the call; sent to
everyone in the call). `call.ringing` goes to everyone in the call, not only the caller.

**Screen sharing** needs no protocol additions: publish a video producer with `source: "screen"` (and optionally
`screen_audio`). Subscribers see the source in `newProducer` and show it differently (large, `contain` fit).

End reasons: `cancelled`, `rejected`, `busy`, `no_answer` (ring timeout, default 30s), `hangup`, `caller_offline`
(caller's media connection dropped while ringing).

## Push notifications

Devices without a live session socket are reached by push (payload = `CallPushPayload`, all string values):

| Device | `call.incoming` | `call.cancelled` / `call.handledElsewhere` | `call.missed` |
|---|---|---|---|
| Android | FCM data message, high priority | FCM data message | FCM data message |
| Web | Web Push (VAPID) to the service worker | Web Push | Web Push |
| iOS | **APNs VoIP push** (PushKit → CallKit) | not sent (iOS forbids VoIP pushes that don't show a call) — the SDK reconciles via `session.hello` when the app wakes | FCM alert notification |

The payload's `ticket` lets a killed app decline without a session token: `POST /v1/calls/{callId}/reject` with `Authorization: Bearer <ticket>`.

## REST

| Endpoint | Auth | |
|---|---|---|
| `GET /v1/client-config` | session token | Public Firebase client options per platform, push flags, ring timeout |
| `GET /v1/calls?limit=&before=` | session token | Call history of the token's identity |
| `POST /v1/calls/{id}/reject` | session token or push ticket | Decline |
