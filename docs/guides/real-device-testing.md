# Real-device test guide: ringing in the background, when killed and on the lock screen

Simulators and emulators can't receive real pushes (FCM on Android, Apple VoIP pushes on iOS), so
the cases that matter most for a calling app have to be checked on real phones once:

- the app is **in the background**,
- the app was **swiped away / killed**,
- the phone is **locked**,
- a call over **mobile data** (needs TURN).

This guide walks through all of them with the example apps. One person can do it alone: a terminal
command (`selfrtc call`) plays the other side of the call.

## What you need

| | Android | iOS |
|---|---|---|
| Phone | Any Android 8+ phone with Google Play services | iPhone with iOS 15+ (not the simulator) |
| Account | A [Firebase](https://console.firebase.google.com) project (free) | A paid Apple Developer account |
| Files | `google-services.json` (Android app config) and a **service-account JSON** (Project settings → Service accounts → Generate new private key) | An **APNs key** (`AuthKey_XXXX.p8`, Certificates, IDs & Profiles → Keys → Apple Push Notifications service), its key ID and your team ID |
| Server | Reachable from the phone: same Wi-Fi for steps 1–4, a public server with TURN for step 5 | same |

Keep the credential files out of git. The repo's `.gitignore` already ignores
`google-services.json`, `GoogleService-Info.plist`, `AuthKey_*.p8` and `*service-account*.json`.

## 1. Server

On your computer (same Wi-Fi as the phone):

```bash
npm install
SELFRTC_DEV_MODE=true SELFRTC_ANNOUNCED_ADDRESS=<your-LAN-IP> npm start
```

Upload the push credentials once (they are stored in `data/selfrtc.db`; the dev-mode app key is `devkey`):

```bash
node server/dist/cli.js app set-push --api-key devkey \
  --firebase-service-account ./service-account.json \
  --google-services ./google-services.json \
  --apns-key ./AuthKey_ABC123.p8 --apns-key-id ABC123 --apns-team-id TEAMID \
  --ios-bundle-id <your iOS bundle id>
node server/dist/cli.js app show-push --api-key devkey   # check what is configured
```

Debug builds from Xcode use Apple's **development** push environment (the default). Add
`--apns-production` only for TestFlight / App Store builds.

## 2. Install an example app on the phone

**Flutter** ([`examples/flutter_call_app`](../../examples/flutter_call_app)):

- Android: put `google-services.json` in `android/app/`, then `flutter run -d <phone> --dart-define=SELFRTC_SERVER=http://<your-LAN-IP>:7880`.
- iOS: open `ios/Runner.xcworkspace` in Xcode, choose your team and a unique bundle ID under
  *Signing & Capabilities* (Push Notifications and Background Modes are already set up), then
  `flutter run -d <iphone> --dart-define=SELFRTC_SERVER=http://<your-LAN-IP>:7880`.

**React Native** ([`examples/react-native-call-app`](../../examples/react-native-call-app)):

- Android: put `google-services.json` in `android/app/`, `./scripts/install-sdk.sh`, `npm start`, `npm run android`.
- iOS: set your team and bundle ID in Xcode (Push Notifications is already enabled), then `npm run ios -- --device`.

Sign in as `phone1` (any name works). Then:

- **Android:** if the app shows **"Make sure calls ring"**, tap the buttons and allow it. This turns
  off battery optimization and, on Xiaomi, Oppo, Vivo, Huawei, Samsung and similar phones, opens the
  autostart settings. Without this, a swiped-away app often never rings.
- **Both:** allow notifications, microphone and camera when asked.

Check the server log for `session online … "platform":"android"` (or `ios`). Then send the app to the
background and run case 2 below: the server log must say `push sent … "devices":1`. If it says
`push: no offline devices to notify`, the phone registered no push token (see the table at the end).

## 3. The test matrix

Run each case with the terminal caller. It prints what the phone does:

```bash
node server/dist/cli.js call --to phone1 --server http://localhost:7880                    # ring, wait for an answer
node server/dist/cli.js call --to phone1 --server http://localhost:7880 --cancel-after 8   # caller hangs up after 8 s
node server/dist/cli.js call --to phone1 --server http://localhost:7880 --drop-after 8     # caller "crashes" after 8 s
```

Typical output:

```
[  0.0s] calling phone1 as "selfrtc-cli" (call 3f6c…)
[  1.2s] ringing on phone1's device
[  6.8s] accepted by phone1
```

| # | Phone state before the call | Command | Expected |
|---|---|---|---|
| 1 | App open | ring | In-app incoming call screen; `ringing` printed within ~1 s |
| 2 | App in background (home button) | ring | System call screen (Android: full-screen notification; iOS: CallKit) |
| 3 | App swiped away / killed | ring | Same as 2. The app starts by itself after you accept |
| 4 | Phone locked, screen off | ring | Screen turns on with the call; accept from the lock screen |
| 5 | Any of 2–4 | ring, then **Accept** | `accepted by phone1`; the app opens into the call |
| 6 | Any of 2–4 | ring, then **Decline** | `declined by phone1 (declined)` |
| 7 | Any of 2–4 | `--cancel-after 8` | Phone stops ringing right after `hanging up`; Android shows a missed call |
| 8 | Any of 2–4 | `--drop-after 8` | Phone stops ringing ~10 s after the drop (`SELFRTC_CALLER_GRACE_SECONDS`) |
| 9 | Any of 2–4 | ring, don't answer | Stops after the ring timeout (30 s); missed-call notification |

The terminal caller sends no audio or video. For the in-call checks below, call between two
devices instead (phone ↔ the web demo at `http://<your-LAN-IP>:7880`, or phone ↔ phone).

| # | During a call | Expected |
|---|---|---|
| 10 | Press home / switch apps (Android) | The other side keeps hearing **and seeing** you; a "Call in progress" notification shows |
| 11 | Lock the phone (Android) | Same as 10 |
| 12 | Press home / lock (iPhone) | Audio continues. Video shows "camera off" on the other side (iOS doesn't allow the camera in the background) and comes back when you return |
| 13 | Answer from the lock screen (iPhone) | You hear each other right away (CallKit hands the audio to WebRTC) |

## 4. Mobile data and TURN

Calls between different networks need TURN (see [Deploy on your own server](../../README.md#%EF%B8%8F-deploy-on-your-own-server) in the README).
On a public server with coturn running:

1. Turn Wi-Fi off on the phone (mobile data only).
2. Call between the phone and a computer on another network.
3. To prove TURN itself works, join with `forceRelay: true` (`joinRoom` option in every SDK), or open
   the web demo with `&relay=1` in dev mode. Media then only flows through TURN.

If it connects on Wi-Fi but not on mobile data: `SELFRTC_ANNOUNCED_ADDRESS` must be the public IP,
and UDP 3478 plus the relay ports (50000–59999) must be open.

## When something doesn't ring

| Symptom | Check |
|---|---|
| Nothing on Android, app killed | Battery optimization / autostart (step 2); `push sent` in the server log |
| Nothing on iPhone | `push sent` in the server log; bundle ID matches `--ios-bundle-id`; debug build ↔ development APNs (no `--apns-production`); Push Notifications capability enabled |
| Server log says `push: no offline devices to notify` | The phone still had a live connection, or no token is stored for it |
| Rings but no audio after answering on iPhone | Re-run `dart run selfrtc_flutter:setup` (Flutter) so the AppDelegate hands CallKit's audio session to WebRTC |
| Android call goes silent when the app is backgrounded | The "Call in progress" notification should be visible; if not, check microphone permission |

Please report results (phone model, OS version, which rows passed) in a GitHub issue. They help
everyone using SelfRTC.
