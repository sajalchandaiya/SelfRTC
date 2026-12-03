# SelfRTC React Native example

A small app built with [`@selfrtc/react-native`](../../sdks/react-native): sign in, call one or more people,
and receive calls. It works with the browser demo and the Flutter example, so you can call between all three.

Tested with React Native 0.88 (New Architecture) on the Android emulator and the iOS simulator.

## Run it

**1. Start a SelfRTC server in dev mode** (from the repo root). Phones and simulators reach it over your LAN:

```bash
npm install
SELFRTC_DEV_MODE=true SELFRTC_ANNOUNCED_ADDRESS=<your-LAN-IP> npm start
```

**2. Install the app and the SDK** (builds the SelfRTC packages from this repo, then installs them as tarballs
together with the app's other dependencies; run it again after changing the SDK):

```bash
cd examples/react-native-call-app
./scripts/install-sdk.sh
```

**3. Run it:**

```bash
npm start                  # Metro
npm run android            # emulator or device
cd ios && pod install && cd .. && npm run ios
```

Sign in with the server URL (`http://<your-LAN-IP>:7880`; the Android emulator can also use `http://10.0.2.2:7880`)
and any user id. Open `http://localhost:7880` in a browser, sign in as someone else, and call each other.

The sign-in uses the server's dev token endpoint (`/dev/token`). In your app, your backend mints tokens:
see the [backend guide](../../docs/guides/backend.md).

## Ringing while the app is closed

- **Android:** add your `google-services.json` to `android/app/` (the Gradle file applies the Google Services
  plugin only when it is there) and upload the Firebase service account to the server with `cli.js app set-push`.
- **iOS:** set your team and bundle id, enable Push Notifications, and upload your APNs key with `cli.js app set-push`.

This part is implemented but not yet verified on real phones.

## Testing hooks

Deep links: `selfrtcexample://signin?server=http://10.0.2.2:7880&identity=alice&name=Alice` and
`selfrtcexample://call?to=bob,carol&video=1`.

```bash
adb shell am start -a android.intent.action.VIEW -d "'selfrtcexample://call?to=bob&video=1'" dev.selfrtc.rnexample
# iOS simulator, without the "Open in…?" prompt:
xcrun simctl launch booted dev.selfrtc.rnexample -selfrtcLink 'selfrtcexample://call?to=bob&video=1'
```

The iOS simulator has no camera: calls from it send audio only, but you see the other side's video.
