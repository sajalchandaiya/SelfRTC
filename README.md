<div align="center">

# SelfRTC

### Free, self-hosted WebRTC platform: a no-cost, open-source alternative to Agora

**Add 1:1 calls, group video calls and screen sharing to your web, Flutter or React Native app, on your own server. No per-minute fees, no usage limits, no vendor lock-in.**

[![CI](https://github.com/sajalchandaiya/SelfRTC/actions/workflows/ci.yml/badge.svg)](https://github.com/sajalchandaiya/SelfRTC/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Self-hosted](https://img.shields.io/badge/self--hosted-yes-2ea44f.svg)](#-deploy-on-your-own-server)
[![Price](https://img.shields.io/badge/price-free%20forever-2ea44f.svg)](#-faq)
[![Web SDK](https://img.shields.io/badge/SDK-Web%20(TypeScript)-3178c6.svg)](#-web-sdk-browser)
[![Flutter SDK](https://img.shields.io/badge/SDK-Flutter-02569B.svg)](#-flutter-sdk-android-ios-web)
[![React Native SDK](https://img.shields.io/badge/SDK-React%20Native-61DAFB.svg)](#%EF%B8%8F-react-native-sdk-android-ios)
[![SFU: mediasoup](https://img.shields.io/badge/SFU-mediasoup-ff6f00.svg)](https://mediasoup.org)
[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-support-FFDD00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/sajal0206)
[![Node 22+](https://img.shields.io/badge/node-22%2B-339933.svg)](https://nodejs.org)

[Screenshots](#-screenshots) · [Quick start](#-quick-start-5-minutes) · [Deploy](#-deploy-on-your-own-server) · [Guides](#-integration-guides-pick-your-stack) · [Backend](#-connect-your-backend) · [Web SDK](#-web-sdk-browser) · [Flutter SDK](#-flutter-sdk-android-ios-web) · [React Native SDK](#%EF%B8%8F-react-native-sdk-android-ios) · [AI agent prompt](#-let-your-ai-agent-do-the-integration) · [FAQ](#-faq)

<img src="docs/screenshots/web-screen-share-desktop.png" alt="SelfRTC group video call with screen sharing in the browser: a self-hosted, free WebRTC alternative to Agora" width="860">

</div>

---

## Why SelfRTC?

Hosted calling APIs such as Agora, Twilio Video or Vonage bill **per participant-minute** once you pass their free tier. Your calling bill grows with your success. SelfRTC is a **self-hosted WebRTC calling engine** that you run on your own server, so the software is **free for life** and you only pay for the server you already rent.

| | **SelfRTC** | Hosted calling APIs (Agora, Twilio, …) |
|---|---|---|
| Price | **Free** (Apache-2.0); you pay only for your server | Per-minute pricing after a free tier |
| Where calls run | **Your own server**, in any cloud or on-prem | The vendor's cloud |
| Your users' data | Media and call history stay on **your** infrastructure | Passes through a third party |
| Limits | None in the software; limited only by your hardware | Plan and quota limits |
| Lock-in | Open protocol, open source, fork it | Proprietary SDKs and APIs |
| Works with any backend | Yes: your backend only signs a small JWT | Yes |

## ✨ Features

- 📞 **1:1 voice and video calling** with real ringing: invite, ring, accept, decline, cancel, busy, no-answer timeout and hang-up, across several devices per user
- 👥 **Group calls**: ring several people at once, and add people in the middle of a call
- 🖥️ **Screen sharing**: desktop browsers, Flutter Android and iOS (in-app). Flutter desktop is untested
- 🔔 **Rings when the app is closed**:
  - Android: FCM and the full-screen call UI
  - iOS: PushKit VoIP and CallKit
  - Browsers: standard Web Push, no Firebase needed
- 🎨 **Drop-in call UI** for web, Flutter and React Native: incoming, outgoing, in-call, group grid, screen-share spotlight and the "add people" sheet, in light and dark themes. You can also build your own UI on the SDK events.
- 🧩 **Rooms API** for meetings, classes and live sessions: join a room directly without the calling layer
- 🔐 **Secure by default**:
  - your backend signs short-lived JWT access tokens
  - media is encrypted end to end on the wire (DTLS-SRTP)
  - TURN credentials are time-limited
- ⚡ **Scalable media**: a [mediasoup](https://mediasoup.org) SFU with simulcast, one worker per CPU core
- 📜 **Call history** REST API, a CLI and a single SQLite file. No Redis, Postgres or Kafka.
- 🐳 **Deploy on your own server**: Docker Compose (with coturn) or plain Node.js

## 📸 Screenshots

<table>
  <tr>
    <th>Web: home and dialer</th>
    <th>Incoming call</th>
    <th>1:1 video call</th>
    <th>Phone screen share</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/web-home.png" alt="Self-hosted WebRTC web calling app home screen" width="200"></td>
    <td><img src="docs/screenshots/web-incoming-call.png" alt="Incoming video call screen in the browser" width="200"></td>
    <td><img src="docs/screenshots/web-in-call-phone.png" alt="1:1 WebRTC video call on a phone browser" width="200"></td>
    <td><img src="docs/screenshots/web-screen-share-phone.png" alt="Viewing a shared screen on a phone" width="200"></td>
  </tr>
  <tr>
    <th>Flutter: incoming call</th>
    <th>Flutter: in a call</th>
    <th>Flutter: viewing a screen share</th>
    <th>Dark mode</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/flutter-incoming-call.png" alt="Flutter incoming call UI" width="200"></td>
    <td><img src="docs/screenshots/flutter-in-call.png" alt="Flutter video call UI" width="200"></td>
    <td><img src="docs/screenshots/flutter-screen-share.png" alt="Flutter screen share viewer" width="200"></td>
    <td><img src="docs/screenshots/web-home-dark.png" alt="Dark mode calling app" width="200"></td>
  </tr>
  <tr>
    <th>React Native: incoming call</th>
    <th>React Native: in a call</th>
    <th>React Native: group call</th>
    <th></th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/rn-android-incoming-call.png" alt="React Native incoming call screen on Android" width="200"></td>
    <td><img src="docs/screenshots/rn-android-in-call.png" alt="React Native 1:1 video call on Android" width="200"></td>
    <td><img src="docs/screenshots/rn-android-group-call.png" alt="React Native group video call on Android" width="200"></td>
    <td></td>
  </tr>
</table>

<details>
<summary><b>More screenshots: group calls, ringing, add people, desktop</b></summary>

| Group video call (desktop) | Group call ringing |
|---|---|
| <img src="docs/screenshots/web-group-call-desktop.png" alt="Free group video call, self-hosted" width="420"> | <img src="docs/screenshots/web-group-ringing-desktop.png" alt="Group call with people still ringing" width="420"> |
| **You are sharing your screen** | **Incoming group call** |
| <img src="docs/screenshots/web-sharing-your-screen.png" alt="Sharing your screen banner" width="420"> | <img src="docs/screenshots/web-incoming-group-call.png" alt="Incoming group video call" width="200"> |

| Group call (phone) | Add people | Outgoing call | Call ended | Sign in |
|---|---|---|---|---|
| <img src="docs/screenshots/web-group-call-phone.png" width="160" alt="Group call on phone"> | <img src="docs/screenshots/web-add-people.png" width="160" alt="Add people to a call"> | <img src="docs/screenshots/web-outgoing-call.png" width="160" alt="Outgoing call"> | <img src="docs/screenshots/web-call-ended.png" width="160" alt="Call ended"> | <img src="docs/screenshots/web-sign-in.png" width="160" alt="Sign in"> |

</details>

---

## 🚀 Quick start (5 minutes)

You need **Node.js 22+** (`node -v`).

```bash
git clone https://github.com/sajalchandaiya/SelfRTC.git
cd SelfRTC
npm install
npm run dev          # builds everything and starts the server in dev mode on :7880
```

- **Calling demo:** open http://localhost:7880/call.html in two tabs, sign in as `alice` and `bob`, and call one from the other.
  - For a **group call**, type several IDs: `bob, carol`.
- **Room demo:** open http://localhost:7880 in two tabs, enter the same room name and click **Join**.

**Testing on phones or other devices on your Wi-Fi:**

```bash
npm run dev:lan      # HTTPS on https://<your-LAN-IP>:7880 with a self-signed certificate (needs openssl)
```

Open the printed URL on each device and accept the certificate warning, because browsers only allow camera and microphone over HTTPS.

> [!NOTE]
> With a self-signed certificate, calls work while the page is open. Browsers won't register the service worker though, so "ring with the tab closed" needs a trusted certificate (`mkcert`, a real domain, or a tunnel). You can set `SELFRTC_TLS_CERT` and `SELFRTC_TLS_KEY` to serve HTTPS with your own certificate.

> [!IMPORTANT]
> `npm run dev` turns on **dev mode**. Dev mode serves the demo apps and an open `/dev/token` endpoint, so anyone can get a token. **Never enable dev mode on a public server.**

---

## 🧭 How it works

```
 ┌──────────────┐  1. "give me a call token"  ┌──────────────────┐
 │  Your app    │ ──────────────────────────▶ │  YOUR backend    │  any language: Node, Python,
 │ (Web/mobile) │ ◀────────────────────────── │  (signs a JWT)   │  PHP, Go, Java, Ruby, …
 └──────┬───────┘     2. JWT (HS256)          └──────────────────┘
        │ 3. WSS /ws?token=…  (signaling: rings, accept, join)
        ▼
 ┌──────────────────────────────────────────┐
 │  SelfRTC server (this repo)              │  Node.js + mediasoup SFU + SQLite
 │  calls · rooms · push · TURN credentials │
 └──────────────────────────────────────────┘
        ▲  4. encrypted audio/video (UDP 40000-49999, TCP fallback, or TURN)
        ▼
   every participant
```

Your backend **never handles media**. Its only job is to say "this user is `alice`" by signing a short token with the API secret. Everything else (signaling, ringing, push, media routing) is handled by the SelfRTC server.

There are two kinds of token:

| Token | Contains | Used for |
|---|---|---|
| **Session token** | no `room` | Calling: ring people, receive calls, group calls |
| **Room token** | `room: "room-42"` | Join one specific room directly (meetings, classes) |

---

## 🖥️ Deploy on your own server

### Minimum server requirements

| | Minimum | Recommended for production |
|---|---|---|
| CPU / RAM | 1 vCPU, 1 GB RAM | 2 or more vCPU, 2 GB or more RAM (mediasoup uses one worker per core) |
| OS | Linux x64 or arm64 (macOS works for development) | Ubuntu 22.04/24.04 or Debian 12 |
| Runtime | Node.js 22+, **or** Docker | Docker Compose (SelfRTC and coturn) |
| Network | A **public IPv4 address** (or a 1:1 NAT with a known public IP) | The same, plus a domain name |
| TLS | Needed for browsers: camera and mic only work over HTTPS | Caddy or nginx with Let's Encrypt in front of port 7880 |
| Disk | About 300 MB, plus a small SQLite database | Same |
| Bandwidth | See the estimate below | Unmetered or high-allowance plan |

**Bandwidth (rough estimate, not a benchmark):**
- **Video:** with simulcast, each sender uploads up to about 2 Mbps, and the server sends roughly 1–1.5 Mbps per video stream to each viewer. A 1:1 video call is about 4 Mbps in and 3 Mbps out at the server.
- **Audio:** about 50 kbps per person.
- **Screen sharing:** up to 2.5 Mbps.
- **Sizing:** a small 1–2 vCPU VPS comfortably handles a handful of simultaneous calls. Measure with your own traffic before sizing up.

### Ports to open (firewall or security group)

| Port | Protocol | Why |
|---|---|---|
| 443 (or 7880) | TCP | HTTPS and WebSocket signaling (behind your TLS proxy) |
| 40000–49999 | **UDP** and TCP | Media (WebRTC). You can narrow the range with `SELFRTC_RTC_MIN_PORT` and `SELFRTC_RTC_MAX_PORT`. |
| 3478 | UDP and TCP | TURN/STUN (coturn), for users behind strict firewalls or NAT |
| 5349 | TCP | TURN over TLS (optional) |
| 50000–59999 | UDP | TURN relay ports (coturn) |

```bash
# Ubuntu (ufw) example
sudo ufw allow 443/tcp && sudo ufw allow 3478 && sudo ufw allow 5349/tcp
sudo ufw allow 40000:49999/udp && sudo ufw allow 40000:49999/tcp && sudo ufw allow 50000:59999/udp
```

### Minimum configuration

This is all that's needed to use SelfRTC next to any existing backend.

**1. Generate an API key and secret.** Your backend signs tokens with the secret.

```bash
node server/dist/cli.js create-app        # from a built checkout (npm ci && npm run build)
# no Node.js on the server (Docker)? any random 32+ character secret works:
echo "SELFRTC_API_KEYS=myapp:$(openssl rand -hex 24)"
```

**2. Create `.env`** (`deploy/.env` for Docker, or `.env` in the repo folder for Node). The server and Docker Compose read it automatically.

```ini
SELFRTC_API_KEYS=APIxxxxxxxx:the-32+-character-secret-from-step-1
# Your server's PUBLIC IP: browsers and phones send media here
SELFRTC_ANNOUNCED_ADDRESS=203.0.113.10
# The HTTPS URL your apps use (put a TLS proxy in front, see below)
SELFRTC_PUBLIC_URL=https://rtc.example.com

# Strongly recommended: TURN, so calls connect through strict firewalls and mobile networks
SELFRTC_TURN_SECRET=a-long-random-secret
SELFRTC_TURN_URLS=turn:203.0.113.10:3478?transport=udp,turn:203.0.113.10:3478?transport=tcp
SELFRTC_STUN_URLS=stun:203.0.113.10:3478
```

> [!TIP]
> If calls connect on Wi-Fi but **not on mobile data or office networks**, check two things: is `SELFRTC_ANNOUNCED_ADDRESS` your *public* IP, and are TURN and the UDP ports open?
>
> To check TURN on its own, join a room with `forceRelay: true` (`joinRoom` option in the web,
> React Native and Flutter SDKs) on two devices. All media then goes through TURN: if you see and
> hear each other, TURN works. In dev mode the web demo does the same with `&relay=1` in its URL.
> CI runs this check against a real coturn (`tests/e2e/turn-relay.test.mjs`).

### Option A: Docker Compose (SelfRTC and coturn)

```bash
git clone https://github.com/sajalchandaiya/SelfRTC.git && cd SelfRTC/deploy
cp .env.example .env        # then edit .env (see above)
docker compose up -d
docker compose logs -f selfrtc
```

Docker uses host networking because WebRTC needs the real public IP and thousands of UDP ports. The database (call history, push settings) lives in the `selfrtc-data` volume. To run CLI commands inside the container, use `docker compose exec selfrtc node server/dist/cli.js …` (see [Push notifications](#-push-notifications-ring-when-the-app-is-closed)).

CI builds this image on every push, runs it, and checks it with the smoke test below. The full compose stack, including coturn on a real public IP, has not been tried on a VPS yet. Please open an issue if anything breaks.

### Option B: plain Node.js with systemd

```bash
sudo useradd --system --home /opt/selfrtc --shell /usr/sbin/nologin selfrtc
sudo git clone https://github.com/sajalchandaiya/SelfRTC.git /opt/selfrtc && cd /opt/selfrtc
sudo npm ci && sudo npm run build
sudo nano /opt/selfrtc/.env              # the settings from "Minimum configuration"
sudo chmod 600 /opt/selfrtc/.env
```

```ini
# /etc/systemd/system/selfrtc.service
[Unit]
Description=SelfRTC
After=network.target

[Service]
User=selfrtc
WorkingDirectory=/opt/selfrtc
EnvironmentFile=/opt/selfrtc/.env
# Database in /var/lib/selfrtc (created by systemd, writable by the selfrtc user)
StateDirectory=selfrtc
Environment=SELFRTC_DB_PATH=/var/lib/selfrtc/selfrtc.db
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server/dist/index.js
Restart=always

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload && sudo systemctl enable --now selfrtc
curl http://127.0.0.1:7880/healthz      # {"status":"ok",...}
journalctl -u selfrtc -f                 # logs
```

When the server runs under systemd, run CLI commands with the same database: `sudo -u selfrtc SELFRTC_DB_PATH=/var/lib/selfrtc/selfrtc.db node server/dist/cli.js …`.

mediasoup ships prebuilt binaries for Linux x64 and arm64. On other platforms `npm ci` compiles it, which needs `python3`, `make` and `g++`.

### Check your deployment

```bash
node scripts/smoke-test.mjs https://rtc.example.com <API_KEY> <API_SECRET>
```

This needs no dependencies, only Node.js 22+. It checks:
- the server is up;
- the SDK is served;
- your key and secret are accepted, and a wrong secret is rejected;
- a full ring → accept → join-media → hang-up flow works.

It also prints the ICE addresses clients will send media to. **They must be your public IP.**

### HTTPS with Caddy (automatic Let's Encrypt)

```caddyfile
# /etc/caddy/Caddyfile
rtc.example.com {
    reverse_proxy 127.0.0.1:7880     # WebSockets are proxied automatically
}
```

Point the `rtc.example.com` DNS record at your server, then reload Caddy. Your apps now use `serverUrl: 'https://rtc.example.com'`.

---

## 📚 Integration guides: pick your stack

SelfRTC works **next to any backend and any frontend**. Your backend only signs a small token, and your frontend drops in the SDK. Every guide below has copy-paste code that we've tested.

| Your frontend | Guide | | Your backend | Guide |
|---|---|---|---|---|
| **Plain HTML / JS** (no build step) | [web guide →](docs/guides/web.md#plain-html--javascript-no-npm-no-bundler) | | **Python** (Django, Flask, FastAPI) | [backend guide →](docs/guides/backend.md#python-django-flask-fastapi) |
| **React** (Vite, CRA) | [web guide →](docs/guides/web.md#react) | | **Ruby** (Rails, Sinatra) | [backend guide →](docs/guides/backend.md#ruby-rails-sinatra) |
| **Next.js** (App Router) | [web guide →](docs/guides/web.md#nextjs-app-router) | | **PHP** (Laravel, Symfony, plain) | [backend guide →](docs/guides/backend.md#php-laravel-symfony-plain-php) |
| **Vue 3 / Nuxt** | [web guide →](docs/guides/web.md#vue-3) | | **Go** | [backend guide →](docs/guides/backend.md#go) |
| **Angular** | [web guide →](docs/guides/web.md#angular) | | **Java / Kotlin** (Spring Boot) | [backend guide →](docs/guides/backend.md#java--kotlin-spring-boot) |
| **Svelte / SvelteKit** | [web guide →](docs/guides/web.md#svelte--sveltekit) | | **C# / .NET** (ASP.NET Core) | [backend guide →](docs/guides/backend.md#c--net-aspnet-core) |
| **Flutter** (Android, iOS, web) | [Flutter section ↓](#-flutter-sdk-android-ios-web) | | **Node.js** (Express, NestJS, Next) | [backend guide →](docs/guides/backend.md#nodejs-express-nestjs-fastify) |
| **React Native** (Android, iOS) | [React Native section ↓](#%EF%B8%8F-react-native-sdk-android-ios) | | | |

> **"My core backend is Python/Ruby/PHP/… and I need WebRTC."** Keep your backend exactly as it is. Run the SelfRTC server next to it (like a database), and add **one** endpoint that returns a token for the logged-in user. That's the whole server-side integration. [`examples/backends/python/app.py`](examples/backends/python/app.py) is a complete working example, standard library only, and is tested end to end in a real browser.

---

## 🔌 Connect your backend

Your backend needs **one endpoint**: it checks that the user is logged in and returns a SelfRTC token for them. Tokens are standard **HS256 JWTs**, so any JWT library works. The examples below have **no dependencies**.

Claims:

| Claim | Value | Required |
|---|---|---|
| `iss` | your API key | yes |
| `sub` | the user's ID (who they are when calling) | yes |
| `exp`, `iat` | expiry and issue time (Unix seconds) | yes |
| `name` | display name shown to others | no |
| `room` | room name. Omit it for calling (session) tokens. | no |
| `grants` | `{ "publish": true, "subscribe": true }` | no (defaults to both) |

<details open>
<summary><b>Node.js (no dependencies)</b></summary>

```js
import { createHmac } from 'node:crypto';
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

export function selfrtcToken({ apiKey, apiSecret, identity, name, room, ttlSeconds = 6 * 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: apiKey, sub: identity, iat: now, exp: now + ttlSeconds, grants: { publish: true, subscribe: true } };
  if (name) payload.name = name;
  if (room) payload.room = room; // omit for calling (session) tokens
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', apiSecret).update(unsigned).digest('base64url')}`;
}

// Express example: GET /api/selfrtc-token → { token }
app.get('/api/selfrtc-token', requireLogin, (req, res) => {
  res.json({ token: selfrtcToken({ apiKey: process.env.SELFRTC_API_KEY, apiSecret: process.env.SELFRTC_API_SECRET,
                                   identity: String(req.user.id), name: req.user.name }) });
});
```
</details>

<details>
<summary><b>Python (standard library only)</b></summary>

```python
import base64, hashlib, hmac, json, time

def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()

def selfrtc_token(api_key, api_secret, identity, name=None, room=None, ttl_seconds=6 * 3600):
    now = int(time.time())
    payload = {"iss": api_key, "sub": identity, "iat": now, "exp": now + ttl_seconds,
               "grants": {"publish": True, "subscribe": True}}
    if name: payload["name"] = name
    if room: payload["room"] = room  # omit for calling (session) tokens
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = _b64url(json.dumps(payload).encode())
    sig = hmac.new(api_secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(sig)}"

# Flask / FastAPI / Django: return {"token": selfrtc_token(KEY, SECRET, str(user.id), user.name)}
```
</details>

**Ruby, PHP, Go, Java, C#/.NET** and framework endpoints (Django, Flask, FastAPI, Rails, Laravel, Spring Boot, ASP.NET Core, Express, NestJS): see the **[backend guide](docs/guides/backend.md)**. Every token function there is a real file in [`examples/backends/`](examples/backends) that CI runs against a live server.

**From the CLI** (for testing):

```bash
node server/dist/cli.js create-token --api-key KEY --api-secret SECRET --identity alice --name Alice            # session token
node server/dist/cli.js create-token --api-key KEY --api-secret SECRET --identity alice --room demo             # room token
```

### REST API

All endpoints take `Authorization: Bearer <token>`.

| Method and path | Purpose |
|---|---|
| `GET /v1/calls?limit=50&before=<ms>` | The user's call history (calls they made, received or missed) |
| `GET /v1/client-config` | Ring timeout, push status and public push config (the SDKs use this) |
| `POST /v1/calls/:id/reject` `{"reason":"declined"\|"busy"}` | Decline a ringing call without opening a socket. Push notifications use this. |
| `GET /healthz` | Health check. Needs no token. |

```bash
curl -H "Authorization: Bearer $TOKEN" https://rtc.example.com/v1/calls
```

The real-time signaling protocol (WebSocket JSON) is documented in [protocol/README.md](protocol/README.md), so you can write an SDK for any platform.

---

## 🌐 Web SDK (browser)

> Step-by-step code for **plain HTML/JS, React, Next.js, Vue, Angular and Svelte** is in the **[web integration guide](docs/guides/web.md)**.

### Install

**No build step (plain HTML/JS, server-rendered pages):** your SelfRTC server serves the SDK itself:

```html
<script type="module">
  import { SelfRTC } from 'https://rtc.example.com/sdk/selfrtc.js';
</script>
```

**npm-based apps:** the packages aren't on npm yet. Build them from this repo and install the two tarballs:

```bash
# in the SelfRTC repo
npm ci && npm run build
npm pack -w protocol -w sdks/web          # → selfrtc-protocol-0.1.0.tgz, selfrtc-client-0.1.0.tgz

# in your web app
npm install /path/to/selfrtc-protocol-0.1.0.tgz /path/to/selfrtc-client-0.1.0.tgz
cp node_modules/@selfrtc/client/sw/selfrtc-sw.js public/      # service worker: rings when no tab is open
```

### Calling with the built-in UI

This is the fastest way to integrate:

```ts
import { SelfRTC } from '@selfrtc/client';

const client = new SelfRTC({
  serverUrl: 'https://rtc.example.com',
  displayName: currentUser.name,
  tokenProvider: async () => (await (await fetch('/api/selfrtc-token')).json()).token, // session token (no room)
});
client.mountCallUI();      // incoming / outgoing / in-call / group / screen share screens, done
await client.connect();    // goes online; also subscribes this browser to push (asks for notification permission)

// Start calls from your own buttons:
await client.calls.invite({ to: 'bob', video: true });                 // 1:1 video
await client.calls.invite({ to: 'bob', video: false });                // voice
await client.calls.invite({ to: ['bob', 'carol'], video: true });      // group call
```

### Calling with your own UI

```ts
client.calls.on('incoming', (call) => { /* show your UI, then: */ call.accept(); /* or call.reject() */ });
const call = await client.calls.invite({ to: 'bob', video: true });
call.on('ended', (reason) => console.log(reason));   // cancelled | rejected | busy | no_answer | hangup | …
call.on('updated', (info) => console.log(info.callees)); // group: who is ringing / joined / left
await call.addParticipants(['dave']);                    // add people mid-call
await call.room?.localParticipant.setScreenShareEnabled(true);  // screen share (desktop browsers)
await call.hangup();
```

### Rooms (meetings, classes, live sessions)

```ts
const room = await client.joinRoom({ token: roomToken, displayName: 'Alice' });
room.on('trackSubscribed', (track, participant) => document.body.append(track.attach())); // <video>/<audio>
room.on('participantLeft', (p) => { /* remove their tiles */ });
await room.publish(await SelfRTC.createLocalTracks({ audio: true, video: true }));
await room.localParticipant.setMicrophoneEnabled(false);
await room.leave();
```

The full working example is in [`examples/web-basic`](examples/web-basic) (`call.html` for calling, `index.html` for rooms).

---

## 📱 Flutter SDK (Android, iOS, web)

### Install

```yaml
# pubspec.yaml
dependencies:
  selfrtc_flutter:
    git:
      url: https://github.com/sajalchandaiya/SelfRTC.git
      path: sdks/flutter
```

```bash
flutter pub get
dart run selfrtc_flutter:setup --dry-run     # shows what it will change
dart run selfrtc_flutter:setup               # patches iOS + Android (idempotent, makes *.selfrtc.bak backups)
```

The setup command adds:
- camera and microphone permissions;
- the iOS background modes (VoIP, audio, push);
- the PushKit/CallKit hook in `AppDelegate`;
- the Android lock-screen flags;
- the minimum SDK check (Android 23, iOS 15).

### Use

```dart
Future<void> main() async {
  await SelfRTC.initialize(
    serverUrl: 'https://rtc.example.com',
    tokenProvider: () => myBackend.fetchSelfRtcToken(), // session token (no room)
    displayName: 'Alice',
  );
  runApp(const SelfRTCCallOverlay(child: MyApp()));      // ringing + in-call UI on top of your app
}

final call = await SelfRTC.calls.invite(to: ['bob'], video: true);          // 1:1
final group = await SelfRTC.calls.invite(to: ['bob', 'carol'], video: true); // group
await group.addParticipants(['dave']);
await call.room!.localParticipant.setScreenShareEnabled(true);              // screen share
```

### Screen sharing on each platform

| Platform | What gets shared | Setup |
|---|---|---|
| Android | The whole screen (the system asks the user first) | None. The required foreground service is bundled. |
| iOS | This app's screen | None. Sharing other apps needs a Broadcast Extension, which isn't bundled yet. |
| macOS, Windows, Linux | The primary screen | None |
| Desktop browsers | A screen, window or tab, chosen in the browser's picker | None |
| Mobile browsers | Not supported by the browsers (they can still *view* shares) | n/a |

The full Flutter docs are in [sdks/flutter/README.md](sdks/flutter/README.md), and a complete example app is in [`examples/flutter_call_app`](examples/flutter_call_app).

---

## ⚛️ React Native SDK (Android, iOS)

`@selfrtc/react-native` runs the same calling core as the web SDK on top of [react-native-webrtc](https://github.com/react-native-webrtc/react-native-webrtc), so React Native, Flutter and browser users can all call each other. It includes a drop-in `<CallUI>` (incoming, outgoing, in-call, group grid, mute, camera, flip, speaker) and native ringing through CallKit (iOS) and ConnectionService (Android).

```tsx
import InCallManager from 'react-native-incall-manager';
import RNCallKeep from 'react-native-callkeep';
import { CallUI, createSelfRTC, setupNativeCalling } from '@selfrtc/react-native';

const client = createSelfRTC({ serverUrl: 'https://rtc.example.com', displayName: user.name, tokenProvider });
setupNativeCalling(client, { callKeep: RNCallKeep, appName: 'My App' });
await client.connect();

await client.calls.invite({ to: ['bob'], video: true });   // from your own button

<CallUI client={client} inCallManager={InCallManager} />   // once, in your root view
```

| | Status |
|---|---|
| 1:1 and group calls, drop-in call UI | ✅ Tested on the Android emulator and the iOS simulator against a browser |
| Ringing while the app is closed (FCM + ConnectionService, VoIP push + CallKit) | ⚠️ Implemented, not yet verified on a real phone |
| Screen sharing from the phone | 🔜 Not yet (phones can view a share) |
| Expo Go | ❌ Needs native modules: use a development build |

The packages aren't on npm yet: install, native setup and push are in [sdks/react-native/README.md](sdks/react-native/README.md), and a complete example app is in [`examples/react-native-call-app`](examples/react-native-call-app).

---

## 🔔 Push notifications (ring when the app is closed)

| Platform | How | Setup |
|---|---|---|
| **Browsers** | Standard Web Push and the bundled service worker | **None.** The server generates its VAPID keys on first start. It needs HTTPS with a trusted certificate. |
| **Android** | FCM high-priority data message, then the full-screen call UI | A Firebase service account and `google-services.json` |
| **iOS** | APNs VoIP push (PushKit), then CallKit | An APNs `.p8` key, the team ID and the bundle ID |

> [!IMPORTANT]
> Ringing while the app is in the background, killed or the phone is locked has been checked on simulators and with fake push servers, not yet on real phones. The [real-device test guide](docs/guides/real-device-testing.md) walks through every case in about 30 minutes; `node server/dist/cli.js call --to <user>` plays the caller from a terminal.

One-time setup per app:

```bash
node server/dist/cli.js app set-push --api-key <KEY> \
  --firebase-service-account ./service-account.json \
  --google-services ./google-services.json \
  --google-service-info ./GoogleService-Info.plist \
  --apns-key ./AuthKey_ABC123.p8 --apns-key-id ABC123 --apns-team-id TEAMID --ios-bundle-id com.acme.app
# add --apns-production for TestFlight / App Store builds
node server/dist/cli.js app show-push --api-key <KEY>    # verify (secrets redacted)
```

Run it **where the server's database is**. The settings are stored in the server's SQLite database and take effect without a restart.

- **Plain Node.js:** run it from the repo folder. With systemd, prefix `sudo -u selfrtc SELFRTC_DB_PATH=/var/lib/selfrtc/selfrtc.db`.
- **Docker:** copy the files into the container's data volume, then run the same command inside it:

  ```bash
  for f in service-account.json google-services.json GoogleService-Info.plist AuthKey_ABC123.p8; do
    docker compose exec -T selfrtc sh -c "cat > /data/$f" < "$f"
  done
  docker compose exec selfrtc node server/dist/cli.js app set-push --api-key <KEY> \
    --firebase-service-account /data/service-account.json --google-services /data/google-services.json ...
  ```

The SDKs fetch the public part of this config from `GET /v1/client-config`, so **your app doesn't need to bundle Firebase config files**.

---

## 🤖 Let your AI agent do the integration

Copy the prompt below into **Claude Code, Cursor, GitHub Copilot, Windsurf** or any other coding agent. Open the agent in **your own app's repository**, fill in the three lines at the top, and the agent will:
- deploy the server, or point the app at an existing one;
- add the token endpoint to your backend;
- wire calling into your web, Flutter and/or React Native app.

````text
You are integrating SelfRTC (free, self-hosted WebRTC calling: 1:1 + group calls, screen sharing, push ringing)
into THIS repository. Source + docs: https://github.com/sajalchandaiya/SelfRTC. Read its README.md, then the guide for
this repo's stack: docs/guides/web.md (HTML/JS, React, Next.js, Vue, Angular, Svelte) and docs/guides/backend.md
(Python, Ruby, PHP, Go, Java, C#, Node). Copy the token function for this backend's language from examples/backends/.

MY SETUP (edit these):
- SelfRTC server URL: https://rtc.example.com   (or "not deployed yet — give me the deploy steps")
- Clients to integrate: web | flutter | react-native (any combination)
- How my app identifies the logged-in user: <e.g. req.user.id from session middleware>

FACTS ABOUT SELFRTC (do not invent other APIs):
1. Auth: my backend signs an HS256 JWT with the SelfRTC API secret. Claims: iss=<API key>, sub=<user id>,
   name=<display name>, iat, exp (≤ 24h), grants={publish:true,subscribe:true}. NO "room" claim = session token
   for calling. With "room": "<name>" = room token for joining that room. API key/secret come from
   `node server/dist/cli.js create-app` and are configured on the server as SELFRTC_API_KEYS=key:secret.
2. Web SDK: package @selfrtc/client (not on npm yet: build the repo, `npm pack -w protocol -w sdks/web`, install
   both .tgz files). Sites without a bundler can instead `import { SelfRTC } from '<serverUrl>/sdk/selfrtc.js'`.
   Create ONE client per logged-in user (React/Vue: in a provider/composable; Next.js: dynamic import in a
   'use client' component), and disconnect() it on logout/unmount. Usage:
     const client = new SelfRTC({ serverUrl, displayName, tokenProvider: async () => '<fetch token from backend>' });
     client.mountCallUI(); await client.connect();
     await client.calls.invite({ to: 'bob' | ['bob','carol'], video: true });
   Copy node_modules/@selfrtc/client/sw/selfrtc-sw.js to the site's public root (rings when no tab is open).
3. Flutter SDK: package selfrtc_flutter (git dependency, path: sdks/flutter). Run `dart run selfrtc_flutter:setup`.
     await SelfRTC.initialize(serverUrl: ..., tokenProvider: () => <fetch token>, displayName: ...);
     runApp(const SelfRTCCallOverlay(child: MyApp()));
     await SelfRTC.calls.invite(to: ['bob'], video: true);
3b. React Native SDK: @selfrtc/react-native (not on npm yet: build the tarballs as in sdks/react-native/README.md).
     Peers: react-native-webrtc, react-native-svg, @react-native-async-storage/async-storage, react-native-callkeep,
     react-native-voip-push-notification, react-native-incall-manager. Not Expo Go (needs a development build).
     const client = createSelfRTC({ serverUrl, tokenProvider, displayName });
     setupNativeCalling(client, { callKeep: RNCallKeep, appName: 'My App' }); await client.connect();
     <CallUI client={client} inCallManager={InCallManager} />   (last child of the root view)
4. Call history: GET {serverUrl}/v1/calls with Authorization: Bearer <session token>.
5. Server needs: Node 22+ or Docker, a public IP in SELFRTC_ANNOUNCED_ADDRESS, SELFRTC_PUBLIC_URL, HTTPS in front
   (e.g. Caddy reverse_proxy to :7880), open UDP+TCP 40000-49999, and ideally coturn (TURN) on 3478.
   Never set SELFRTC_DEV_MODE=true in production.

TASKS:
a) Backend: add an authenticated endpoint (e.g. GET /api/selfrtc-token → {"token": "..."}) in this repo's backend
   language/framework, reading SELFRTC_API_KEY and SELFRTC_API_SECRET from env. Never ship the secret to clients.
   Add the env vars to the example env file.
b) Web (if selected): install the SDK, create the client once after login, mount the call UI, call connect(),
   add "Video call" / "Voice call" buttons where users can reach other users (use their user id as `to`),
   copy the service worker, and disconnect on logout.
c) Flutter (if selected): add the dependency, run the setup command, initialize after login, wrap the app in
   SelfRTCCallOverlay, add call buttons.
c2) React Native (if selected): install the tarballs and peers, apply the Android manifest and iOS Info.plist
   entries from sdks/react-native/README.md, request camera/mic permissions, create the client after login,
   render <CallUI>, add call buttons.
d) If the server isn't deployed: write the exact deploy steps for my hosting (Docker Compose in deploy/ or Node +
   systemd + Caddy), including the firewall ports.
e) Verify: build/type-check the project, and give me a short manual test plan (two browsers/devices, call each other).
Keep changes minimal and idiomatic for this codebase. Ask me only if something essential is missing.
````

---

## ⚙️ Configuration reference

All settings are environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `SELFRTC_API_KEYS` | — (required unless dev mode) | `key:secret[,key2:secret2]`. Each secret must be at least 32 characters. |
| `SELFRTC_ANNOUNCED_ADDRESS` | first LAN IPv4 | **Public** IP or hostname that clients send media to |
| `SELFRTC_PUBLIC_URL` | `http://<announced>:<port>` | Public HTTPS URL of this server (included in pushes) |
| `SELFRTC_PORT` / `SELFRTC_HOST` | `7880` / `0.0.0.0` | HTTP and WebSocket port and bind address |
| `SELFRTC_RTC_MIN_PORT` / `SELFRTC_RTC_MAX_PORT` | `40000` / `49999` | Media ports. Open UDP and TCP in the firewall. |
| `SELFRTC_RTC_UDP` / `SELFRTC_RTC_TCP` | `true` / `true` | Media transports |
| `SELFRTC_NUM_WORKERS` | CPU cores | mediasoup workers |
| `SELFRTC_STUN_URLS` | — | Comma-separated STUN URLs |
| `SELFRTC_TURN_URLS` / `SELFRTC_TURN_SECRET` | — | coturn URLs and its `static-auth-secret` |
| `SELFRTC_MAX_PEERS_PER_ROOM` | `50` | Maximum participants in one room |
| `SELFRTC_RING_TIMEOUT_SECONDS` | `30` | How long calls ring |
| `SELFRTC_CALLER_GRACE_SECONDS` | `10` | Cancel a ringing call when the caller has been offline this long (app crashed, killed or lost network) |
| `SELFRTC_DB_PATH` | `./data/selfrtc.db` | SQLite database: devices, push credentials, call history |
| `SELFRTC_TLS_CERT` / `SELFRTC_TLS_KEY` | — | Serve HTTPS/WSS directly from PEM files, without a proxy |
| `SELFRTC_LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error` |
| `SELFRTC_DEV_MODE` | `false` | Serves the demo apps and `/dev/token`. **Never use in production.** |
| `SELFRTC_RTC_LISTEN_IP` | `0.0.0.0` | Local IP that mediasoup binds media sockets to |
| `SELFRTC_TURN_TTL_SECONDS` | `86400` | Lifetime of the TURN credentials handed to clients |
| `SELFRTC_VAPID_SUBJECT` | `SELFRTC_PUBLIC_URL` if HTTPS | `mailto:` or `https:` contact for Web Push |
| `SELFRTC_STATIC_DIR` | `examples/web-basic/public` | Folder served at `/` (demo apps, dev mode) |
| `SELFRTC_SDK_DIR` | `sdks/web` | Where `/sdk/selfrtc.js` and the service worker are served from |
| `SELFRTC_ENV_FILE` | `.env` | Env file read at startup. Real environment variables win. |

---

## ✅ Project status

| Piece | State |
|---|---|
| Signaling protocol v1 (rooms and calling): [`protocol/`](protocol/README.md) | ✅ |
| Server: signaling, mediasoup SFU, JWT auth, TURN credentials, CLI | ✅ |
| Calling: invite, ring, accept, decline, cancel, busy, timeout, hang-up, several devices per user, call history | ✅ |
| Group calls: ring several people, add people mid-call, the call continues while at least 2 people remain | ✅ server, web, Flutter |
| Screen sharing | ✅ web and Flutter web tested in Chromium. Android and iOS capture not yet tried on a real device. |
| Push: FCM HTTP v1, APNs VoIP (CallKit) and Web Push, call tickets, invalid-token cleanup | ✅ tested against fake FCM/APNs servers. Not yet tested against real Google and Apple services. |
| Web SDK `@selfrtc/client`: rooms, calls, auto-reconnect, background notifications, drop-in UI | ✅ |
| Flutter SDK `selfrtc_flutter`: Dart mediasoup-client port, rooms, calls, group calls, screen share, FCM/CallKit ringing, call UI, `setup` tool | ✅ unit tests in CI; Flutter-web ↔ JS end-to-end tests in Chromium (run locally, not in CI yet) |
| React Native SDK `@selfrtc/react-native`: calls, group calls, drop-in `<CallUI>`, CallKit/ConnectionService ringing | ✅ calls tested on the Android emulator and iOS simulator; Android build in CI. ⚠️ Ringing while closed not yet verified on a real phone; no screen sharing from the phone yet |
| Web: ring when no tab is open (Web Push, service worker with Accept and Decline, deep-link auto-answer) | ✅ tested in Chromium |
| `deploy/`: Dockerfile, Docker Compose with coturn | ✅ image built, run and smoke-tested in CI. ⚠️ Full compose stack and coturn not yet tried on a VPS. |
| Integration guides: plain HTML/JS (in CI), React, Next.js, Vue (verified manually in Chromium, not in CI), Angular and Svelte (not build-tested); backends in 7 languages | ✅ |
| Packages on npm and pub.dev | 🔜 for now install from this repo (see above), or load `/sdk/selfrtc.js` from your server |

**Tests:**
- 14 calling and 8 signaling tests
- Backend token examples in 7 languages (Node, Python, Ruby, PHP, Go, Java, C#) checked against a live server
- 11 real-browser tests: rooms, calling UI, group calls with screen share, Web Push, plain HTML page + Python backend
- 27 Flutter unit tests
- 6 React Native SDK unit tests, plus the example app's Android build in CI
- 6 Flutter-web ↔ JS end-to-end tests (run locally: `examples/flutter_call_app`)

```bash
npm test             # signaling + calling tests (fake FCM/APNs; no browser needed)
npm run test:e2e     # real Chromium with fake camera/mic: rooms, calling UI, group calls + screen share, web push
npm run test:all     # both (browser tests run one file at a time to keep timing stable)
SELFRTC_E2E_GROUP_SIZE=6 npm run test:e2e
cd sdks/flutter && flutter test
```

The end-to-end tests need Chromium: run `npx playwright-core install chromium`, or set `SELFRTC_CHROMIUM_PATH`.

---

## ❓ FAQ

<details>
<summary><b>Is SelfRTC really free? Is it lifetime free?</b></summary>

Yes. SelfRTC is open source under the Apache-2.0 license. There are no per-minute fees, no seat limits and no license keys, and nothing expires. You run it on your own server, so the only cost is the server and its bandwidth. It's free for commercial use too.
</details>

<details>
<summary><b>Is this a free alternative to Agora, Twilio Video, Vonage or Zoom SDK?</b></summary>

For in-app voice calls, video calls, group calls and screen sharing, yes. You get a calling engine with ringing, push notifications for closed apps, and drop-in UIs for web, Flutter and React Native, without paying per minute. The difference: you host and operate the server yourself, so you own its uptime and scaling.
</details>

<details>
<summary><b>Can I deploy it on my own server or in a private cloud?</b></summary>

Yes. That is the whole point. It runs on any Linux VPS (AWS, GCP, Azure, DigitalOcean, Hetzner, a bare-metal box) or on-prem, with plain Node.js or Docker. Media and call history never leave your infrastructure.
</details>

<details>
<summary><b>Does it work with my existing backend (Laravel, Django, Rails, Spring, Express, Go, …)?</b></summary>

Yes. Your backend only signs a small HS256 JWT ([examples above](#-connect-your-backend)). There's no SDK to install on the server side and no database to share.
</details>

<details>
<summary><b>How many people can be in a call?</b></summary>

A group *call* can include up to 16 invited people plus the caller, invited at the start or added during the call. A *room* allows 50 people by default (`SELFRTC_MAX_PEERS_PER_ROOM`). Real capacity depends on your CPU and bandwidth, because SelfRTC uses an SFU (mediasoup) that forwards streams and doesn't mix them.
</details>

<details>
<summary><b>Why can't users on mobile data connect, when Wi-Fi works?</b></summary>

Media goes to `SELFRTC_ANNOUNCED_ADDRESS`. That must be your server's public IP. Also open the UDP ports and run TURN (coturn, included in Docker Compose) for networks that block UDP.
</details>

<details>
<summary><b>Can I share my screen from a phone browser?</b></summary>

No. Mobile browsers (Chrome on Android, Safari on iOS) don't support screen capture. Use the Flutter app on the phone (React Native can't share yet), or a desktop browser. Phone browsers can still **view** someone else's shared screen.
</details>

<details>
<summary><b>Is the media encrypted?</b></summary>

Yes. All WebRTC media uses DTLS-SRTP between each device and your server, and signaling runs over WSS/HTTPS. Because it's an SFU, your server can see the media; it is your server, so no third party can.
</details>

---

## 📁 Repository layout

```
protocol/                 signaling protocol v1 (source of truth): protocol/README.md
server/                   Node.js/TypeScript server: signaling, calls, rooms, mediasoup, push, auth, CLI
sdks/web/                 @selfrtc/client: Web SDK + drop-in call UI + service worker
sdks/flutter/             selfrtc_flutter: Flutter SDK (Android, iOS, web)
sdks/react-native/        @selfrtc/react-native: React Native SDK (Android, iOS)
examples/web-basic/       browser demos: call.html (calling) and index.html (rooms)
examples/plain-html/      single-file HTML page (SDK loaded from the server, no build step)
examples/backends/        token code for Python, Ruby, PHP, Go, Java, C#, Node (tested in CI) + Python demo app
examples/flutter_call_app Flutter example app
examples/react-native-call-app  React Native example app
deploy/                   Dockerfile, docker-compose (+ coturn), .env.example
tests/                    integration + real-browser end-to-end tests
docs/                     integration guides (docs/guides), screenshots, landing page
```

See [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) for the roadmap.

## 🤝 Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). Before you open a PR, run `npm run test:all`, and also `flutter test` in `sdks/flutter` if you changed the Flutter SDK. The protocol in `protocol/` is the source of truth, so update `protocol/README.md` whenever you change messages.

## ☕ Support SelfRTC

SelfRTC is free and always will be. If it saves you money on calling fees, you can help keep it going:

<a href="https://buymeacoffee.com/sajal0206"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-☕-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy me a coffee" height="40"></a>

You can also ⭐ **star the repo** so others can find a free, self-hosted WebRTC platform, or share it with a team that's paying per minute today.

## 📄 License

[Apache-2.0](LICENSE): free for personal and commercial use.

<sub>Keywords: free WebRTC platform · self-hosted WebRTC server · open-source video calling SDK · free alternative to Agora · Twilio Video alternative · no-cost calling engine · lifetime free video call API · deploy on your own server · Flutter video call SDK · JavaScript WebRTC SDK · mediasoup SFU · group video call · screen sharing · CallKit · FCM push calls</sub>
