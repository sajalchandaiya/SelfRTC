# @selfrtc/react-native

React Native SDK for [SelfRTC](https://github.com/sajalchandaiya/SelfRTC), the free, self-hosted WebRTC platform.
1:1 and group video calls on **Android and iOS**, a drop-in call screen, and native ringing through
CallKit (iOS) and ConnectionService (Android).

It runs the same calling core as the web SDK on top of [react-native-webrtc](https://github.com/react-native-webrtc/react-native-webrtc),
so React Native, Flutter and browser users can all call each other.

| | Status |
|---|---|
| 1:1 and group video/voice calls, rooms | ✅ Verified on the Android emulator (incoming, outgoing, 3-person group, video both ways with a browser) and the iOS simulator (outgoing call, receiving video) |
| Drop-in call screen (`<CallUI>`): incoming, outgoing, grid, self view, mute, camera, flip, speaker, hang up | ✅ |
| Ringing while the app is in the background / killed / phone locked (FCM + ConnectionService on Android, VoIP push + CallKit on iOS) | ⚠️ Implemented; background reconnect and cancel checked on the iOS simulator; **not yet verified on a real phone** (needs your Firebase and APNs credentials). See the [real-device test guide](../../docs/guides/real-device-testing.md) |
| Screen sharing from the phone | 🔜 Not yet. Phones can *view* someone else's screen share. |
| Expo Go | ❌ Needs native modules: use a development build (`expo prebuild`) |

## Install

The packages aren't on npm yet. Build them from the repo and install the three tarballs:

```bash
git clone https://github.com/sajalchandaiya/SelfRTC.git && cd SelfRTC
npm ci && npx tsc -b protocol sdks/web
(cd sdks/react-native && npm install && npm run build)
npm pack -w protocol -w sdks/web --pack-destination ./out
(cd sdks/react-native && npm pack --pack-destination ../../out)

# in your app (commit the tarballs, e.g. in ./vendor, so CI installs work)
npm install ./vendor/selfrtc-protocol-0.1.0.tgz ./vendor/selfrtc-client-0.1.0.tgz ./vendor/selfrtc-react-native-0.1.0.tgz
npm install react-native-webrtc react-native-svg @react-native-async-storage/async-storage \
  react-native-callkeep react-native-voip-push-notification react-native-incall-manager
# Android ringing while closed (optional): Firebase
npm install @react-native-firebase/app @react-native-firebase/messaging
cd ios && pod install
```

Requirements: React Native 0.74+ (tested on 0.88 with the New Architecture), Android 7+ (API 24), iOS 15.1+.

## Use

```tsx
import InCallManager from 'react-native-incall-manager';
import RNCallKeep from 'react-native-callkeep';
import VoipPushNotification from 'react-native-voip-push-notification';
import { RTCAudioSession } from 'react-native-webrtc';
import { CallUI, createSelfRTC, setupNativeCalling } from '@selfrtc/react-native';

// After login: one client per signed-in user.
const client = createSelfRTC({
  serverUrl: 'https://rtc.example.com',
  displayName: user.name,
  tokenProvider: () => fetch('https://api.example.com/selfrtc-token').then((r) => r.json()).then((j) => j.token),
});

setupNativeCalling(client, {
  callKeep: RNCallKeep,
  appName: 'My App',
  messaging: require('@react-native-firebase/messaging'), // Android; omit if you don't use Firebase
  voipPush: VoipPushNotification,                          // iOS
  rtcAudioSession: RTCAudioSession,                        // iOS
});
await client.connect();

// Start a call from your own button:
await client.calls.invite({ to: ['bob'], video: true });     // or ['bob', 'carol'] for a group call

// Once, last inside your root view: incoming / outgoing / in-call screens.
<CallUI client={client} inCallManager={InCallManager} />
```

Ask for camera and microphone permission before the first call (on Android with `PermissionsAndroid`;
on iOS the system asks the first time). The [example app](../../examples/react-native-call-app) shows
the whole flow, including sign-in and permissions.

**Your own UI:** the full core API is exported (`client.calls.on('incoming', ...)`, `call.accept()`,
`call.room`, `Room` events), plus hooks (`useActiveCall`, `useParticipants`, `useSessionState`) and
`<VideoView track={...} />` to render any participant's video.

## Native setup

### Android

`android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.CAMERA" />
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_PHONE_CALL" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MICROPHONE" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE_CAMERA" />

<application ...>
  <service
    android:name="io.wazo.callkeep.VoiceConnectionService"
    android:label="@string/app_name"
    android:permission="android.permission.BIND_TELECOM_CONNECTION_SERVICE"
    android:foregroundServiceType="phoneCall|microphone|camera"
    android:exported="true">
    <intent-filter><action android:name="android.telecom.ConnectionService" /></intent-filter>
  </service>
  <service android:name="io.wazo.callkeep.RNCallKeepBackgroundMessagingService" />
</application>
```

Ringing while the app is closed (Firebase): add `google-services.json` and the Google Services Gradle
plugin, then register the background handler in `index.js`, **before** `AppRegistry.registerComponent`:

```js
import RNCallKeep from 'react-native-callkeep';
import { registerBackgroundCallHandler } from '@selfrtc/react-native';

registerBackgroundCallHandler({
  messaging: require('@react-native-firebase/messaging'),
  callKeep: RNCallKeep,
  appName: 'My App',
});
```

Devices without the Android Telecom framework (some tablets, Chromebooks and emulators) are detected:
calls then ring inside the app only, instead of crashing in CallKeep.

While a call has media, `createSelfRTC` runs a foreground service (microphone, plus camera for
video calls) with a "Call in progress" notification, so the other side keeps hearing and seeing
you when the app is in the background or the phone is locked. The service and its permissions are
merged into your manifest automatically.

Battery optimization and the autostart managers of Xiaomi, Oppo, Vivo, Huawei, Samsung and others
can stop a swiped-away app from being woken by pushes. Apps can't change these settings, only send
the user there, e.g. once after sign-in (the example app shows a "Make sure calls ring" card):

```ts
import { SelfRTCBackground } from '@selfrtc/react-native';

if (!(await SelfRTCBackground.isIgnoringBatteryOptimizations())) {
  await SelfRTCBackground.requestIgnoreBatteryOptimizations(); // system "allow in background?" dialog
}
if (await SelfRTCBackground.hasAggressiveBatteryManager()) {
  await SelfRTCBackground.openAutostartSettings(); // explain why first
}
```

### iOS

iOS turns the camera off for apps in the background. During a video call `createSelfRTC` turns your
camera off properly when the app leaves the screen (the other side sees "camera off" rather than a
frozen picture) and back on when you return. Audio continues.

`Info.plist`: `NSCameraUsageDescription`, `NSMicrophoneUsageDescription`, and `UIBackgroundModes` with
`audio`, `voip` and `remote-notification`. Enable the **Push Notifications** capability.

That's all: the SDK's pod includes a small Objective-C file that registers for VoIP pushes at launch and
reports each one to CallKit right away, as iOS requires. You don't need to edit `AppDelegate`.

### Server

Upload your push credentials once (FCM service account for Android, APNs `.p8` key for iOS):
see [Push notifications](https://github.com/sajalchandaiya/SelfRTC#-push-notifications-ring-when-the-app-is-closed).

## License

Apache-2.0. ☕ [Support SelfRTC](https://buymeacoffee.com/sajal0206)
