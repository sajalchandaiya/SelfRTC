# flutter_call_app

Example app for `selfrtc_flutter`. It supports 1:1 calls and rooms, and gets its tokens from
the server's dev endpoint (`/dev/token`, which requires `SELFRTC_DEV_MODE=true`).

Start the server in dev mode first, from the repo root:

```sh
npm install
npm run dev       # http://localhost:7880 (fine for Chrome on this machine)
npm run dev:lan   # https://<your-LAN-IP>:7880, needed for phones (camera access requires HTTPS)
```

Then run the app:

```sh
flutter run -d chrome
# Android / iOS device on the same Wi-Fi: prefill the server URL
flutter run --dart-define=SELFRTC_SERVER=https://192.168.x.x:7880
```

The phone must trust the dev server's self-signed certificate (or use a real certificate).

Simulator automation (no typing or tapping needed):

```sh
# sign in directly as fios and start a video call to bob once connected
flutter run --dart-define=SELFRTC_ME=fios --dart-define=SELFRTC_CALL=bob
```

The iOS Simulator has no camera, so calls from it send audio only. The SDK falls back to the
microphone when the camera fails.

The native projects were already patched with `dart run selfrtc_flutter:setup`.

## End-to-end test

This test runs Flutter web against the JS web SDK in headless Chromium. It starts the server
itself, so build the web app first:

```sh
flutter build web --no-web-resources-cdn
node --test test_e2e/*.test.mjs
```
