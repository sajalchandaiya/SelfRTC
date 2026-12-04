# selfrtc_flutter

Flutter SDK for SelfRTC: 1:1 and group calls with ringing, CallKit and Android full-screen
incoming-call UI, push for killed apps, and multi-party rooms on the SelfRTC mediasoup SFU.
Supports Android, iOS and web. Web has no push.

## Install

```yaml
dependencies:
  selfrtc_flutter:
    git:
      url: https://github.com/sajalchandaiya/SelfRTC.git
      path: sdks/flutter
```

Then patch the native projects. The command is idempotent. Use `--dry-run` to see a diff
first. Each file it changes is backed up once as `*.selfrtc.bak`.

```sh
dart run selfrtc_flutter:setup --dry-run
dart run selfrtc_flutter:setup [--aps-environment production]
```

The command changes these files:

- **iOS `Info.plist`:** microphone and camera usage strings, and `UIBackgroundModes` audio, voip and remote-notification.
- **iOS entitlements:** creates `Runner.entitlements` with `aps-environment` and sets `CODE_SIGN_ENTITLEMENTS`.
- **iOS deployment target:** raised to 15.0 in the pbxproj and Podfile.
- **iOS permissions (Podfile):** enables `PERMISSION_CAMERA`, `PERMISSION_MICROPHONE` and `PERMISSION_NOTIFICATIONS` for `permission_handler`. Without them iOS always reports these permissions as denied. If you set up an app with an older version, run `setup` again.
- **iOS `AppDelegate.swift`:**
  - adds a PushKit and CallKit hook
  - VoIP push → CallKit
  - VoIP token → SelfRTC
  - decline while killed → `POST /v1/calls/{id}/reject` with the push ticket
  - hands CallKit's audio session to WebRTC, so calls answered on the lock screen have audio
- **Android `AndroidManifest.xml`:** media and network permissions, plus `showWhenLocked` and `turnScreenOn` on the launcher activity.
- **Android build file:** checks that `minSdk` is at least 23.

Push also needs:

- Firebase options served by your SelfRTC server at `/v1/client-config`. The SDK initializes Firebase from this config, so `google-services.json` and `GoogleService-Info.plist` are not required.
- APNs VoIP credentials on the server.

## Use

```dart
Future<void> main() async {
  // Also registers the FCM background handler (registerFirebaseBackgroundHandler: true).
  await SelfRTC.initialize(
    serverUrl: 'https://rtc.example.com',
    tokenProvider: () => myBackend.fetchSelfRtcToken(), // session token (no room)
    displayName: 'Alice',
  );
  runApp(const SelfRTCCallOverlay(child: MyApp())); // rings + in-call UI on top of your app
}

// Calls
final call = await SelfRTC.calls.invite(to: ['bob'], video: true);
SelfRTC.calls.onIncoming.listen((call) { /* overlay already shows it */ });
await call.accept(); await call.reject(); await call.cancel(); await call.hangup();

// Group calls: ring several people, or add more once the call is going.
final group = await SelfRTC.calls.invite(to: ['bob', 'carol'], video: true);
await group.addParticipants(['dave']);
group.addListener(() => print(group.ringingCallees)); // who's still ringing

// Screen sharing (the overlay also has Share / Add buttons)
await call.room!.localParticipant.setScreenShareEnabled(true);

// Rooms
final room = await SelfRTC.joinRoom(token: roomToken, video: true);
await room.localParticipant.setMicrophoneEnabled(false);
await room.localParticipant.setCameraEnabled(true);
await room.localParticipant.switchCamera();
SelfRTCVideoView(someTrack); // or SelfRTCRoomView(room: room)
await room.leave();
```

## Screen sharing per platform

| Platform | What is shared | Setup |
|---|---|---|
| Android | Whole screen (system consent dialog) | None: the package ships the required `mediaProjection` foreground service and permissions (merged into your manifest automatically). A "Sharing your screen" notification shows while sharing. |
| iOS | This app's screen (ReplayKit in-app capture) | None. Sharing other apps needs a Broadcast Upload Extension (not bundled yet). |
| macOS / Windows / Linux | Primary screen | None |
| Web | Screen / window / tab (browser picker) | None (desktop browsers; mobile browsers can't share) |

Other people's shared screens are shown large in the built-in call UI, with participants in a strip.

## mediasoup-client port

`lib/src/mediasoup/` is a Dart port of a subset of mediasoup-client 3.26, covering:

- `ortc`
- the SDP helpers
- a Unified-Plan handler modeled on Chrome111
- Device, Transport, Producer and Consumer

It is ISC licensed; see `lib/src/mediasoup/LICENSE.mediasoup-client`.

`test/mediasoup_port_test.dart` compares the port against fixtures produced by the JS library,
real Chromium SDPs and a real mediasoup router. To regenerate the fixtures, run
`node tool/gen_fixtures.mjs` from `sdks/flutter`.

## Support

SelfRTC is free and open source. If it helps you, you can [buy me a coffee ☕](https://buymeacoffee.com/sajal0206).

## Push (ringing when the app is in the background or killed)

Push needs Firebase (Android) and an APNs VoIP key (iOS). Upload the credentials to your
server once per app, on the machine where its database lives:

```sh
node server/dist/cli.js app set-push --api-key <KEY> \
  --firebase-service-account ./service-account.json \
  --google-services ./google-services.json \
  --google-service-info ./GoogleService-Info.plist \
  --apns-key ./AuthKey_ABC123.p8 --apns-key-id ABC123 --apns-team-id TEAMID --ios-bundle-id com.acme.app
# add --apns-production for TestFlight / App Store builds
```

See the [main README's push section](https://github.com/sajalchandaiya/SelfRTC#-push-notifications-ring-when-the-app-is-closed)
for the Docker variant and the Firebase/Apple console steps. Background, killed and
lock-screen ringing has not been verified on a real device yet: the
[real-device test guide](../../docs/guides/real-device-testing.md) lists every case to check.

**Call `SelfRTC.initialize` when the app launches** (restore the signed-in user, as the example
app does), not only after a sign-in screen. When someone answers on the lock screen or from a
killed app, the app starts cold and must connect to the server to join the call.

**Android calls in the background:** while a call has media, the SDK runs a foreground service
(microphone, plus camera for video calls) with a "Call in progress" notification. Without it
Android cuts a backgrounded app's mic and camera, so the other side would hear silence once the
user leaves the app or locks the phone. The service and its permissions are merged into your
manifest automatically.

**Android battery savers:** battery optimization, and the autostart managers of Xiaomi, Oppo, Vivo,
Huawei, Samsung and others, can stop a swiped-away app from being woken by pushes, so calls never
ring. Apps can't change these settings, only send the user there, e.g. once after sign-in:

```dart
if (!await SelfRTCBackground.isIgnoringBatteryOptimizations()) {
  await SelfRTCBackground.requestIgnoreBatteryOptimizations(); // system "allow in background?" dialog
}
if (await SelfRTCBackground.hasAggressiveBatteryManager()) {
  await SelfRTCBackground.openAutostartSettings(); // explain why first
}
```

The example app shows this as a "Make sure calls ring" card. On iOS these do nothing.

**iPhone video in the background:** iOS turns the camera off for apps in the background. The SDK
turns your camera off properly when the app leaves the screen during a video call, so the other side
sees "camera off" rather than a frozen picture, and turns it back on when you return. Audio continues.
