# openrtc_flutter

Flutter SDK for OpenRTC: 1:1 and group calls with ringing, CallKit and Android full-screen
incoming-call UI, push for killed apps, and multi-party rooms on the OpenRTC mediasoup SFU.
Supports Android, iOS and web. Web has no push.

## Install

```yaml
dependencies:
  openrtc_flutter:
    path: ../sdks/flutter   # or a git / hosted reference
```

Then patch the native projects. The command is idempotent. Use `--dry-run` to see a diff
first. Each file it changes is backed up once as `*.openrtc.bak`.

```sh
dart run openrtc_flutter:setup --dry-run
dart run openrtc_flutter:setup [--aps-environment production]
```

The command changes these files:

- **iOS `Info.plist`:** microphone and camera usage strings, and `UIBackgroundModes` audio, voip and remote-notification.
- **iOS entitlements:** creates `Runner.entitlements` with `aps-environment` and sets `CODE_SIGN_ENTITLEMENTS`.
- **iOS deployment target:** raised to 15.0 in the pbxproj and Podfile.
- **iOS `AppDelegate.swift`:**
  - adds a PushKit and CallKit hook
  - VoIP push → CallKit
  - VoIP token → OpenRTC
  - decline while killed → `POST /v1/calls/{id}/reject` with the push ticket
- **Android `AndroidManifest.xml`:** media and network permissions, plus `showWhenLocked` and `turnScreenOn` on the launcher activity.
- **Android build file:** checks that `minSdk` is at least 23.

Push also needs:

- Firebase options served by your OpenRTC server at `/v1/client-config`. The SDK initializes Firebase from this config, so `google-services.json` and `GoogleService-Info.plist` are not required.
- APNs VoIP credentials on the server.

## Use

```dart
Future<void> main() async {
  // Also registers the FCM background handler (registerFirebaseBackgroundHandler: true).
  await OpenRTC.initialize(
    serverUrl: 'https://rtc.example.com',
    tokenProvider: () => myBackend.fetchOpenRtcToken(), // session token (no room)
    displayName: 'Alice',
  );
  runApp(const OpenRTCCallOverlay(child: MyApp())); // rings + in-call UI on top of your app
}

// Calls
final call = await OpenRTC.calls.invite(to: ['bob'], video: true);
OpenRTC.calls.onIncoming.listen((call) { /* overlay already shows it */ });
await call.accept(); await call.reject(); await call.cancel(); await call.hangup();

// Group calls: ring several people, or add more once the call is going.
final group = await OpenRTC.calls.invite(to: ['bob', 'carol'], video: true);
await group.addParticipants(['dave']);
group.addListener(() => print(group.ringingCallees)); // who's still ringing

// Screen sharing (the overlay also has Share / Add buttons)
await call.room!.localParticipant.setScreenShareEnabled(true);

// Rooms
final room = await OpenRTC.joinRoom(token: roomToken, video: true);
await room.localParticipant.setMicrophoneEnabled(false);
await room.localParticipant.setCameraEnabled(true);
await room.localParticipant.switchCamera();
OpenRTCVideoView(someTrack); // or OpenRTCRoomView(room: room)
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
