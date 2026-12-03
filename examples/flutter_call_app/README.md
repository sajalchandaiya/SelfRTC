# flutter_call_app

Example app for `openrtc_flutter`. It supports 1:1 calls and rooms, and gets its tokens from
the server's dev endpoint (`/dev/token`, which requires `OPENRTC_DEV_MODE=true`).

```sh
flutter run -d chrome   # or an Android/iOS device
```

The native projects were already patched with `dart run openrtc_flutter:setup`.

## End-to-end test

This test runs Flutter web against the JS web SDK in headless Chromium. It starts the server
itself, so build the web app first:

```sh
flutter build web --no-web-resources-cdn
node --test test_e2e/*.test.mjs
```
