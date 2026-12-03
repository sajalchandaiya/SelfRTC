# Open-Source, Self-Hosted RTC Platform — Implementation Plan

**Goal:** A free, self-hostable alternative to Agora. A developer runs our server on their own machine (one `docker compose up`), installs our **Web SDK** (npm) and **Flutter SDK** (pub.dev), and adds 1:1 and group audio/video calling to their app.

Working name used below: **`openrtc`** (placeholder — rename later).

---

## 1. Key decisions

### 1.1 Build vs. reuse the media server
Writing an SFU (the server that routes media) from scratch is a multi-year effort (congestion control, simulcast, RTP/RTCP, DTLS/SRTP). Every serious open-source platform builds on a proven media engine. We do the same and own everything above it.

| Option | Pros | Cons |
|---|---|---|
| **mediasoup (Node.js/C++) — recommended** | Battle-tested SFU *library* (not an app), ISC license, very high performance, we fully own the API, protocol and product | No official Flutter client — we write our Flutter SDK on `flutter_webrtc` (community `mediasoup_client_flutter` exists as reference) |
| Pion (Go) | Full control, single binary | Much more low-level work (we'd effectively write an SFU) |
| Fork/wrap LiveKit | Fastest; Flutter SDK already exists | LiveKit is *already* a free self-hosted Agora alternative — we'd have little to differentiate |

**Decision: mediasoup as the media core, everything else is ours.**

> Note on positioning: LiveKit, Jitsi and Janus already exist as free self-hosted options. Our differentiation should be decided early — e.g. Agora-style simplicity (App ID + token, one-line join), a built-in **calling layer** (ringing / accept / reject / push / CallKit) that others don't ship, first-class Flutter support, and a one-command deploy.

### 1.2 Tech stack

| Layer | Choice |
|---|---|
| Server language | TypeScript on Node.js 20+ |
| Media | mediasoup v3 (one Worker per CPU core) |
| Signaling transport | WebSocket (`ws`) with a JSON request/response + event protocol |
| Auth | JWT tokens signed with the app's API secret (Agora-style "App ID + token") |
| State / multi-node | Redis (rooms, presence, pub/sub between nodes) |
| Persistence (optional) | PostgreSQL (call history, apps/keys) — SQLite for single-node |
| NAT traversal | coturn (bundled in docker compose) with time-limited credentials |
| Recording (later phase) | mediasoup PlainTransport → FFmpeg/GStreamer |
| Web SDK | TypeScript + `mediasoup-client`, published to npm |
| Flutter SDK | Dart + `flutter_webrtc`, published to pub.dev (Android, iOS, Web, macOS, Windows) |
| Push / native call UI | Built into the SDKs (see §5): FCM (Android + Web) via Firebase Admin on the server, APNs VoIP/PushKit direct from the server (iOS), CallKit / ConnectionService wrapped inside `openrtc_flutter` |
| Deployment | Docker image, docker compose, Helm chart |
| License | Apache-2.0 (patent grant; all deps compatible: mediasoup ISC, flutter_webrtc MIT, coturn BSD) |

---

## 2. Architecture

```
                ┌──────────────── Customer's own infrastructure ────────────────┐
                │                                                               │
 Customer app   │  ┌─────────────────────────── openrtc-server ───────────────┐ │
 backend ───────┼─▶│ REST API  (create room, mint token*, kick, list, webhooks)│ │
 (mints tokens  │  │                                                          │ │
  with secret)  │  │ Signaling (WSS)  ──  Room Manager  ──  Call Manager      │ │
                │  │        │                  │                │             │ │
 Web SDK  ──WSS─┼─▶│        └───────── mediasoup Workers (1 per core) ────────┐│ │
 Flutter SDK ───┼─▶│                   Router per room, Transports,          ││ │
       │        │  │                   Producers / Consumers                 ││ │
       │        │  └──────────────────────────────────────────────────────────┘ │
       │  UDP/TCP media (SRTP)                                                │
       └────────┼──▶ server ports 40000–49999  ◀── or via coturn (3478/5349)  │
                │                                                               │
                │  Redis (state, multi-node pub/sub)   Postgres (optional)     │
                │  Push service (FCM / APNs) for incoming calls                 │
                └───────────────────────────────────────────────────────────────┘
```

**Two layers, like Agora's RTC + Call Kit:**
1. **RTC layer (rooms):** join a room, publish/subscribe audio, video, screen and data. Works for 1:1 and group.
2. **Calling layer (on top):** user-to-user invites with ringing, accept, reject, cancel, busy, timeout, and push notifications to wake mobile apps. Accepting a call = both sides joining an RTC room.

---

## 3. Server design

### 3.1 Modules
```
server/src/
  config/            env + YAML config (ports, announced IP, TURN, Redis, keys)
  auth/              JWT verify, API key/secret store, permission checks
  signaling/         WebSocket server, message router, heartbeat, reconnect sessions
  rooms/             Room, Peer, mediasoup Router lifecycle, worker load balancing
  media/             transports, producers, consumers, simulcast layers, active speaker
  calls/             call state machine, invites, timeouts, busy detection
  push/              FCM + APNs VoIP providers (customer supplies credentials)
  api/               REST admin API (Fastify) + OpenAPI spec
  webhooks/          room_started, participant_joined/left, call_missed, recording_ready …
  turn/              time-limited coturn credentials (TURN REST API / shared secret)
  cluster/           Redis-backed room→node mapping, node health
  observability/     Prometheus metrics, structured logs, /healthz
```

### 3.2 Auth model (Agora-style)
- Server admin creates an **App** → gets `API_KEY` + `API_SECRET`.
- The customer's **own backend** mints a JWT for each user:
  ```json
  { "iss": "API_KEY", "sub": "user_123", "room": "room_abc",
    "grants": { "publish": true, "subscribe": true, "data": true, "admin": false },
    "exp": 1735689600 }
  ```
- Clients connect with `wss://rtc.example.com/ws?token=…`. The server verifies the signature and enforces grants.
- We ship token helpers for Node, Python, Go, PHP and Dart (server-side) — tiny libraries.

### 3.3 Signaling protocol (v1)
JSON over WebSocket. Every request has an `id`; the server replies with `{id, ok, data|error}`. Server events have no `id`.

| Client → Server request | Purpose |
|---|---|
| `join {room, rtpCapabilities}` | Join; returns router capabilities, existing peers and their producers, ICE servers |
| `createTransport {direction: send\|recv}` | Create a WebRtcTransport |
| `connectTransport {transportId, dtlsParameters}` | DTLS handshake |
| `produce {transportId, kind, rtpParameters, appData}` | Publish a track (mic/cam/screen) |
| `consume {producerId}` / `resumeConsumer` | Subscribe to a remote track |
| `pauseProducer` / `resumeProducer` / `closeProducer` | Mute/unmute/unpublish |
| `setPreferredLayers {consumerId, spatial, temporal}` | Choose simulcast quality |
| `restartIce {transportId}` | Network change recovery |
| `sendData {to?, payload}` | Room messaging (chat, reactions) |
| `leave` | Leave the room |

| Server → Client event | |
|---|---|
| `peerJoined` / `peerLeft` | Participants |
| `newProducer` / `producerClosed` / `producerPaused` | Tracks available |
| `activeSpeaker`, `networkQuality` | UX signals |
| `kicked`, `roomClosed`, `tokenExpiring` | Control |

Calling-layer messages: `call.invite`, `call.ringing`, `call.accept`, `call.reject`, `call.cancel`, `call.end` → server events `call.incoming`, `call.accepted`, `call.rejected`, `call.missed`, `call.busy`, `call.ended`.

The protocol is versioned (`protocolVersion` in `join`) and documented in `/protocol/` so third parties can write SDKs for other platforms.

### 3.4 Call state machine
```
 idle ──invite──▶ calling ──callee online──▶ ringing ──accept──▶ connected ──end──▶ ended
                    │                          │  ├─reject──▶ rejected
                    │                          │  └─timeout(30s)──▶ missed
                    ├─callee offline → send push, wait → ringing / missed
                    ├─callee busy ─────────────────────▶ busy
                    └─caller cancel ───────────────────▶ cancelled
```
- On `accept`: the server creates a room, issues room tokens to both sides, and both SDKs join automatically.
- Group calls = invite multiple users into one room.
- Call events go to webhooks so the customer's backend can store history and billing.

### 3.5 Media features (by phase)
- Audio (Opus), video (VP8 default, H.264 for iOS Safari/hardware, VP9/AV1 later)
- Simulcast (3 layers) + automatic layer selection by subscriber bandwidth and window size
- Screen sharing (web + Flutter desktop/Android/iOS broadcast extension)
- Active speaker detection (`AudioLevelObserver`)
- Data messages (over signaling first; SCTP data channels later)
- Recording/compositing (later): per-track or composite to MP4, upload to S3-compatible storage

### 3.6 Scaling
- Single node: one mediasoup Worker per CPU core; rooms load-balanced across workers; `pipeToRouter` for big rooms spanning workers.
- Multi-node: Redis maps `room → node`; the signaling layer routes joins to the owning node. Phase 2 of scaling: cascade very large rooms across nodes with PipeTransports.
- Rough capacity planning (to be confirmed by our own load tests): a single modern core handles roughly ~500 consumers. Publish a sizing guide.

---

## 4. Client SDKs

Same concepts and naming across Web and Flutter so docs apply to both.

### 4.1 Web SDK (`@openrtc/client`)
```ts
import { OpenRTC } from '@openrtc/client';

const client = new OpenRTC({ serverUrl: 'wss://rtc.example.com' });
const room = await client.joinRoom({ token });

const tracks = await OpenRTC.createLocalTracks({ audio: true, video: true });
await room.publish(tracks);

room.on('trackSubscribed', (track, participant) => track.attach(videoElement));
room.on('participantLeft', p => …);

await room.localParticipant.setMicrophoneEnabled(false);
await room.leave();

// Calling layer
client.calls.on('incoming', call => call.accept());   // or call.reject()
const call = await client.calls.invite({ to: 'user_456', video: true });
```
Internals: signaling client with request/response + auto-reconnect, `mediasoup-client` Device, device manager (switch camera/mic/speaker), stats/network-quality, typed events. Optional `@openrtc/react` hooks and prebuilt UI later.

### 4.2 Flutter SDK (`openrtc_flutter`)
```dart
final client = OpenRTC(serverUrl: 'wss://rtc.example.com');
final room = await client.joinRoom(token: token);
await room.localParticipant.setCameraEnabled(true);
await room.localParticipant.setMicrophoneEnabled(true);

room.events.on<TrackSubscribedEvent>((e) => setState(() => remoteTracks.add(e.track)));
// Render with OpenRTCVideoView(track)

client.calls.onIncoming.listen((call) => call.accept());
```
Internals: built on `flutter_webrtc`. We implement the mediasoup client-side logic in Dart (SDP ↔ RTP parameters, Unified Plan handling) — using `mediasoup_client_flutter` as a reference or a vetted dependency.
Platform work:
- **Android:** foreground service for ongoing calls, ConnectionService integration, FCM data messages, audio routing (earpiece/speaker/Bluetooth).
- **iOS:** CallKit + PushKit VoIP push (mandatory for incoming calls when backgrounded), audio session management, ReplayKit broadcast extension for screen share.
- Web/desktop: shares the Dart core.

### 4.3 Prebuilt UI kits (part of v1.0)
Drop-in screens for Web (React + plain JS web component) and Flutter: incoming call, outgoing/ringing, 1:1 call, group grid, controls (mute, camera on/off, flip, speaker, screen share, hangup), reconnecting banner. Themeable (colors, fonts, avatars) and fully replaceable — developers can use only the headless SDK if they want their own UI.

---

## 5. Zero-config calling & notifications ("the package does everything")

**Goal:** A developer gives us their Firebase/APNs credentials **once**, adds the package, and calls work end to end — including ringing on a locked phone or in a killed app — without writing any push, CallKit, ConnectionService, permission or background-handling code.

### 5.1 What the developer does (complete list)

**On the server (once per app):**
```bash
openrtc app set-push \
  --firebase-service-account ./firebase-service-account.json \   # Android + Web push
  --firebase-client-config  ./firebase-client-config.json \      # apiKey, appId, projectId, senderId, vapidKey
  --apns-key ./AuthKey_ABC123.p8 --apns-key-id ABC123 \           # iOS VoIP push
  --apns-team-id TEAM123 --ios-bundle-id com.acme.app
```
(Or the same fields in `.env` / the admin dashboard.)

**In the Flutter app:**
```bash
flutter pub add openrtc_flutter
dart run openrtc_flutter:setup      # patches native iOS/Android project files (see §5.4)
```
```dart
void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await OpenRTC.initialize(
    serverUrl: 'https://rtc.acme.com',
    tokenProvider: () => myBackend.fetchOpenRtcToken(),  // the developer's own login
  );
  runApp(OpenRTCCallOverlay(child: MyApp()));            // shows incoming/ongoing call UI automatically
}

// Start a call anywhere:
await OpenRTC.calls.invite(to: ['user_456'], video: true);
```

**In the web app:**
```ts
await OpenRTC.initialize({ serverUrl, tokenProvider });   // also registers the bundled service worker
// copy one file: node_modules/@openrtc/client/openrtc-sw.js → public/  (or our Vite/Next plugin does it)
```

That's it. Everything below is handled by the packages.

### 5.2 How credentials flow
- **Server side:** the Firebase service-account JSON (to send FCM) and the APNs `.p8` key (to send iOS VoIP pushes) are stored encrypted per app.
- **Client side:** the SDK fetches the *public* Firebase client config from our server on `initialize()` and calls `Firebase.initializeApp(options: …)` itself, so developers **don't** need `google-services.json` / `GoogleService-Info.plist` or to run `flutterfire configure`.
  - If the host app already initialised Firebase, the SDK reuses the existing default app instead of creating its own (FCM only works on the default app). It also chains to the app's own FCM handlers so the app's other notifications keep working.
- **Why APNs separately for iOS:** FCM cannot deliver PushKit VoIP pushes. VoIP pushes are the only reliable way to ring an iOS app that's killed/backgrounded, so the server sends them directly to APNs (HTTP/2, token-based auth).

### 5.3 Features the SDK handles automatically

| Feature | Android | iOS | Web |
|---|---|---|---|
| Device registration (FCM / VoIP token) on login, refresh on change, unregister on logout | ✅ | ✅ | ✅ |
| Incoming call when app is **foreground** | In-app call screen | In-app call screen | In-app call screen |
| Incoming call when app is **background / killed / phone locked** | High-priority FCM data message → full-screen incoming-call notification + ConnectionService (self-managed) | VoIP push → CallKit native call screen (required by Apple) | Web push notification with Accept/Decline (service worker) |
| Ringtone + vibration (customisable, respects silent/DND) | ✅ | ✅ (CallKit) | ✅ (tab open) |
| Accept/Decline from lock screen or notification, joins room automatically | ✅ | ✅ | ✅ |
| Outgoing call screen with ringback tone, busy/unavailable handling | ✅ | ✅ | ✅ |
| Ongoing-call notification (mute / hang up) + foreground service so the call survives backgrounding | ✅ (FGS types `phoneCall\|microphone\|camera`) | ✅ (CallKit + background audio) | — |
| Missed-call notification (tap to call back) | ✅ | ✅ | ✅ |
| Multi-device ringing, "answered on another device" stops the others | ✅ | ✅ | ✅ |
| Call waiting / busy: second incoming call while on a call | ✅ | ✅ | ✅ |
| Caller cancels before answer → ringing stops everywhere (cancel push) | ✅ | ✅ | ✅ |
| Runtime permissions (mic, camera, notifications, full-screen intent, Bluetooth) asked at the right time with explanations | ✅ | ✅ | ✅ |
| Audio routing: earpiece / speaker / Bluetooth / wired, proximity sensor in voice calls | ✅ | ✅ | device picker |
| Picture-in-picture during video calls | ✅ | ✅ (iOS 15+) | ✅ |
| Auto-reconnect on network change with "Reconnecting…" UI | ✅ | ✅ | ✅ |
| Call history (local cache + server API), call duration | ✅ | ✅ | ✅ |
| Integration with system call log / Recents (optional) | ✅ | ✅ (CallKit) | — |

Developers can still listen to every event (`onIncoming`, `onAccepted`, `onMissed`, `onEnded`, …) and override any UI or behaviour — but nothing is required.

### 5.4 `dart run openrtc_flutter:setup` — native config done for the developer
A Flutter plugin can declare Android manifest entries itself (they merge automatically), but it **cannot** change the host app's iOS `Info.plist`, entitlements or Xcode capabilities. So we ship a setup command that patches the project safely (idempotent, shows a diff, keeps a backup):

**Android (mostly automatic via the plugin's own `AndroidManifest.xml`):**
- Permissions: `INTERNET`, `RECORD_AUDIO`, `CAMERA`, `MODIFY_AUDIO_SETTINGS`, `BLUETOOTH_CONNECT`, `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `FOREGROUND_SERVICE` + `_PHONE_CALL` / `_MICROPHONE` / `_CAMERA`, `WAKE_LOCK`, `MANAGE_OWN_CALLS`
- Our `FirebaseMessagingService`, ConnectionService, foreground service, notification channels, boot receiver
- Setup command: `minSdkVersion` check (≥ 23), ProGuard/R8 keep rules, `showWhenLocked`/`turnScreenOn` on the main activity

**iOS (done by the setup command):**
- `Info.plist`: `NSMicrophoneUsageDescription`, `NSCameraUsageDescription`, `UIBackgroundModes` = `voip`, `audio`, `remote-notification`
- `Runner.entitlements`: `aps-environment`; Xcode project: Push Notifications + Background Modes capabilities
- `AppDelegate`: PushKit registration hook (and reporting each VoIP push to CallKit immediately — Apple terminates apps that don't)
- Podfile platform version (iOS ≥ 13), optional ReplayKit broadcast extension target for screen share

**Web:** service worker file + Vite/Next.js/Webpack plugin to copy it, and a notification-permission prompt helper.

### 5.5 Steps we can't automate (documented with screenshots, checked by `openrtc doctor`)
- Creating the Firebase project and downloading the service-account JSON + web VAPID key.
- Creating the APNs Auth Key (`.p8`) in the Apple Developer portal and making sure the App ID has Push Notifications enabled (Xcode automatic signing usually handles the latter).
- Google Play: declaring full-screen intent use (Android 14+ only grants it by default to calling/alarm apps — our SDK falls back to a heads-up notification if it's denied).
- Testing on real devices (VoIP push doesn't work on the iOS simulator).

`openrtc doctor --app <id>` sends a test push to a registered device and reports exactly which step is misconfigured.

### 5.6 Server-side push logic
- `devices` table: `user_id, platform (android|ios|web), push_token, voip_token, app_version, last_seen`.
- On `call.invite`: if the callee has a live WebSocket → signal directly **and** push to their other devices; if offline → push to all devices; start the 30s ring timeout.
- Push payload contains only `callId`, caller display name/avatar, `video` flag and a short-lived signed join ticket — no secrets.
- On accept/decline/cancel/timeout: send a "stop ringing" push to all other devices; on timeout send "missed call".
- Remove invalid tokens on FCM/APNs errors; retry transient failures; per-app rate limits.
- Push providers are pluggable (FCM, APNs, Web Push/VAPID without Firebase, and later HMS for Huawei devices).

---

## 6. Self-hosting experience

```bash
git clone https://github.com/<org>/openrtc && cd openrtc
cp .env.example .env          # set PUBLIC_IP / DOMAIN, generate API key/secret
docker compose up -d          # openrtc-server + coturn + redis (+ caddy for TLS)
```
- `openrtc-cli`: `create-app`, `create-token`, `list-rooms`, `doctor` (checks ports, public IP, TURN, TLS).
- Required ports documented: 443/tcp (WSS), 40000–49999/udp (media), 3478/udp+tcp & 5349/tcp (TURN).
- Helm chart for Kubernetes (hostNetwork for media pods).
- Minimal admin dashboard (later): apps & keys, live rooms, call history, metrics.

---

## 7. Repository layout (monorepo)
```
openrtc/
  server/                 Node/TS server (signaling, SFU, calls, REST)
  sdks/web/               @openrtc/client
  sdks/react/             @openrtc/react (later)
  sdks/flutter/           openrtc_flutter
  server-sdks/            token helpers: node, python, go, php, dart
  protocol/               signaling protocol spec + JSON schemas (source of truth)
  deploy/                 docker-compose, Helm chart, coturn config, Caddyfile
  examples/               web-1to1, web-group, flutter-call-app
  docs/                   docs site (Docusaurus)
  tools/load-test/        headless-client load tester
```
Tooling: pnpm workspaces + Turborepo (JS), melos (Dart), GitHub Actions CI, Changesets for versioning.

---

## 8. Phased roadmap

Estimates assume ~3–4 engineers (1–2 backend/media, 1 web, 1 Flutter/mobile). Treat them as planning ranges, not commitments.

| Phase | Scope | Exit criteria | Est. |
|---|---|---|---|
| **0. Foundations** | Monorepo, CI, protocol v1 draft, mediasoup spike, coturn setup, auth/JWT | Spike: two browsers in a call through mediasoup | 2 wks |
| **1. Core RTC (Web)** | Signaling server, rooms, publish/subscribe audio+video, mute, leave, Web SDK, token helper (Node), docker compose, web example | 1:1 and 6-person group call working between browsers, incl. through TURN-only networks | 4–6 wks |
| **2. Flutter SDK** | Dart signaling client, mediasoup client logic, video renderer, device switching, Android + iOS + Web | Flutter ↔ Web and Flutter ↔ Flutter calls on real devices | 5–7 wks |
| **3. Calling layer + zero-config notifications** | Call state machine, invite/ring/accept/reject/cancel/timeout/busy, device registry, push service (FCM, APNs VoIP, Web Push), credential upload (`openrtc app set-push`), SDK-side Firebase auto-init, CallKit + ConnectionService + full-screen notifications, missed-call & multi-device handling, permissions flow, `openrtc_flutter:setup` native patcher, web service worker, webhooks | A fresh Flutter app with only `initialize()` + `invite()` rings on a locked/killed iPhone and Android and connects; same for a closed web tab | 7–9 wks |
| **4. Production hardening** | Reconnect + ICE restart, simulcast + layer switching, active speaker, network quality, stats, Prometheus metrics, Redis multi-node, load tests, security review | Defined load target met (e.g. 500 concurrent participants on one 8-core box); 30-min soak with network flapping | 5–6 wks |
| **5. Prebuilt UI kits** | Flutter + Web incoming/outgoing/in-call screens, `OpenRTCCallOverlay`, PiP, audio routing UI, theming | Sample app with zero custom call UI passes the cross-platform test matrix | 3–4 wks |
| **6. v1.0 release** | Docs site, quickstarts, examples, CLI `doctor` (network + push checks), Helm chart, screen share, data messages, semver + changelog | Public release on GitHub, npm, pub.dev | 3–4 wks |
| **7. Post-1.0** | Recording, React hooks, admin dashboard, Huawei (HMS) push, more server-SDK languages, E2EE (insertable streams), SIP gateway, native iOS/Android SDKs | — | ongoing |

**Total to v1.0: roughly 8–9 months.** (Phases 3 and 5 can partly overlap with Phase 4 if the mobile engineer works on them in parallel.)

---

## 9. Testing strategy
- **Unit:** call state machine, auth/grants, protocol message validation (JSON schemas).
- **Integration:** headless Chrome (Playwright) clients with fake media joining a real server in CI.
- **Cross-platform matrix:** Chrome, Firefox, Safari (macOS/iOS), Android Chrome, Flutter Android/iOS — on real devices before each release.
- **Network conditions:** `tc netem` to add packet loss, latency and bandwidth caps; UDP-blocked environments to force TURN/TCP.
- **Load:** headless bot clients (mediasoup-client in Node or Pion bots) for N rooms × M participants; track CPU, memory and bitrate.
- **Soak:** long-running calls (hours) for leaks.
- **Push/incoming-call matrix:** app foreground / background / killed / phone locked / DND × Android (Pixel, Samsung, Xiaomi, Android 10–15) × iOS (16–18) × web (Chrome, Edge, Firefox, Safari); measure push-to-ring latency.
- **Setup command:** run `openrtc_flutter:setup` against fresh `flutter create` apps (Kotlin/Java, Swift/ObjC, with flavors) in CI and build them.

---

## 10. Risks & mitigations
| Risk | Mitigation |
|---|---|
| Flutter mediasoup client logic is complex (SDP munging, platform quirks) | Spike in Phase 0; reuse/contribute to `mediasoup_client_flutter`; keep the signaling protocol simple |
| iOS background incoming calls (PushKit rules are strict — must report to CallKit on every VoIP push) | Dedicated mobile engineer; follow Apple requirements from day one |
| Self-hosters misconfigure networking (announced IP, UDP ports, TLS) → "no video" | `openrtc doctor`, clear docs, bundled coturn, TCP/TLS fallback |
| Safari/iOS codec quirks (H.264 profiles) | Negotiate H.264 baseline/constrained, test on real devices |
| Push edge cases differ by OEM (Xiaomi/Oppo/Samsung battery killers delay FCM), Android 14 full-screen-intent restrictions | High-priority data messages, fallback heartbeats, in-app guide to disable battery optimisation, heads-up fallback; device-farm testing (Firebase Test Lab / BrowserStack) |
| Native project patching breaks on unusual app setups (flavors, custom AppDelegate, add-to-app) | Idempotent patcher with dry-run/diff, backup, clear manual-steps docs as fallback, `doctor` verification |
| Host app already uses Firebase / its own CallKit plugin | Reuse default Firebase app, chain FCM handlers, configurable opt-out of our CallKit integration |
| Crowded market (LiveKit, Jitsi) | Differentiate on calling layer, Agora-like DX, Flutter-first, one-command deploy |
| Security (token leaks, abuse of TURN) | Short-lived tokens, time-limited TURN credentials, rate limits, room limits per app |

---

## 11. Immediate next steps
1. Confirm the stack decisions in §1 (mediasoup + Node/TS, Apache-2.0).
2. Pick the product name and set up the GitHub org/monorepo.
3. Phase 0 spikes: (a) browser↔browser via mediasoup; (b) Flutter↔browser via `flutter_webrtc` against the same server.
4. Write protocol v1 spec in `/protocol` before building the SDKs.
5. Early push spike (in parallel): server sends an APNs VoIP push → CallKit rings a killed iOS app; FCM data message → full-screen incoming call on a killed Android app; SDK initialises Firebase from server-provided config with no `google-services.json`.
