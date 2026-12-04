import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:selfrtc_flutter/selfrtc_flutter.dart';
import 'package:selfrtc_flutter/src/calls/session_client.dart';
import 'package:selfrtc_flutter/src/core/signaling_client.dart';
import 'package:selfrtc_flutter/src/setup/patches.dart';

void main() {
  group('callkitUuid', () {
    test('UUID call ids are used as-is (lowercased)', () {
      expect(callkitUuid('3F2504E0-4F89-11D3-9A0C-0305E82C3301'), '3f2504e0-4f89-11d3-9a0c-0305e82c3301');
    });
    test('other ids get a stable name-based UUID (same as the generated Swift)', () {
      // Reference: python uuid from sha1("selfrtc-call:abc")[:16] with v5/RFC bits.
      expect(callkitUuid('abc'), 'b92c8d58-d200-58e7-836e-4daa796653a0');
      expect(callkitUuid('abc'), callkitUuid('abc'));
    });
  });

  group('urls', () {
    test('buildSocketUrl', () {
      expect(buildSocketUrl('https://rtc.example.com', 't').toString(), 'wss://rtc.example.com/ws?token=t');
      expect(buildSocketUrl('http://localhost:7880/base/', 't').toString(), 'ws://localhost:7880/base/ws?token=t');
      expect(buildSocketUrl('wss://x.io', 'a b').toString(), 'wss://x.io/ws?token=a+b');
    });
    test('httpBaseUrl', () {
      expect(httpBaseUrl('wss://rtc.example.com/'), 'https://rtc.example.com');
      expect(httpBaseUrl('ws://localhost:7880'), 'http://localhost:7880');
      expect(httpBaseUrl('https://x.io/base'), 'https://x.io/base');
    });
  });

  group('protocol', () {
    test('CallPushPayload parses string-only push data and round-trips', () {
      final p = CallPushPayload.tryParse({
        'type': 'call.incoming',
        'callId': 'c1',
        'callerIdentity': 'alice',
        'callerName': 'Alice',
        'video': 'true',
        'ringUntil': '1700000000000',
        'metadata': '{"k":"v"}',
        'ticket': 'tkt',
        'serverUrl': 'https://x.io',
      })!;
      expect(p.video, isTrue);
      expect(p.ringUntil, 1700000000000);
      expect(CallPushPayload.tryParse(p.toMap())!.toMap(), p.toMap());
      expect(CallPushPayload.tryParse({'type': 'other', 'callId': 'x'}), isNull);
      expect(CallPushPayload.tryParse({'foo': 'bar'}), isNull);
    });
    test('CallInfo.fromJson', () {
      final c = CallInfo.fromJson({
        'callId': 'c1',
        'caller': {'identity': 'alice', 'displayName': 'Alice'},
        'callees': [
          {'identity': 'bob', 'displayName': null, 'state': 'ringing'},
        ],
        'video': true,
        'state': 'ringing',
        'room': 'call-c1',
        'createdAt': 1,
        'ringUntil': 2,
        'metadata': {'topic': 'hi'},
      });
      expect(c.caller.identity, 'alice');
      expect(c.callees.single.state, CalleeState.ringing);
      expect(c.state, CallState.ringing);
      expect(c.metadata['topic'], 'hi');
    });
  });

  group('SessionClient', () {
    test('reconnects with backoff and a fresh token after the socket drops', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      final tokens = <String>[];
      final sockets = <WebSocket>[];
      server.listen((req) async {
        tokens.add(req.uri.queryParameters['token'] ?? '');
        final ws = await WebSocketTransformer.upgrade(req);
        sockets.add(ws);
        ws.listen((raw) {
          final f = jsonDecode(raw as String) as Map;
          if (f['method'] == 'session.hello') {
            ws.add(jsonEncode({
              'id': f['id'],
              'ok': true,
              'data': {'identity': 'alice', 'calls': []},
            }));
          }
        });
      });
      var n = 0;
      final client = SessionClient(
        serverUrl: 'http://127.0.0.1:${server.port}',
        tokenProvider: () async => 'tok${++n}',
        helloData: () async => {'protocolVersion': 1, 'deviceId': 'd1', 'platform': 'android'},
      );
      final hellos = <SessionHello>[];
      client.onHello.listen(hellos.add);
      client.start();
      await client.whenConnected();
      expect(client.identity, 'alice');
      await sockets.first.close(1011);
      await _until(() => hellos.length == 2, const Duration(seconds: 5));
      expect(tokens, ['tok1', 'tok2']);
      expect(client.currentToken, 'tok2');
      await client.stop();
      await server.close(force: true);
    });
  });

  group('setup patches', () {
    String fx(String name) => File('test/fixtures/native/$name').readAsStringSync();

    test('Info.plist gets usage strings + background modes, idempotently', () {
      final once = patchInfoPlist(fx('Info.plist'));
      expect(once, contains('<key>NSMicrophoneUsageDescription</key>'));
      expect(once, contains('<string>voip</string>'));
      expect(patchInfoPlist(once), once);
      // Existing UIBackgroundModes array is extended, not duplicated.
      final partial = fx('Info.plist').replaceFirst(
          '</dict>\n</plist>', '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>fetch</string>\n\t</array>\n</dict>\n</plist>');
      final p = patchInfoPlist(partial);
      expect('UIBackgroundModes'.allMatches(p).length, 1);
      expect(p, contains('\t\t<string>fetch</string>\n\t\t<string>audio</string>\n\t\t<string>voip</string>'));
    });

    test('entitlements', () {
      final created = patchEntitlements(null, 'production');
      expect(created, contains('<string>production</string>'));
      expect(patchEntitlements(created, 'development'), created);
    });

    test('pbxproj', () {
      final p = patchPbxproj(fx('project.pbxproj'));
      expect('CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;'.allMatches(p).length, 3);
      expect(p, isNot(contains('IPHONEOS_DEPLOYMENT_TARGET = 13.0;')));
      expect(patchPbxproj(p), p);
    });

    test('Podfile', () {
      final p = patchPodfile(fx('Podfile'));
      expect(p, contains("\nplatform :ios, '15.0'"));
      expect(patchPodfile(p), p);
      expect(patchPodfile("platform :ios, '16.0'\n"), "platform :ios, '16.0'\n");
      expect(p, contains("'PERMISSION_MICROPHONE=1'"));
      expect('PERMISSION_CAMERA=1'.allMatches(p).length, 1);
    });

    test('AppDelegate', () {
      final p = patchAppDelegate(fx('AppDelegate.swift'));
      expect(p, contains('import PushKit\n'));
      expect(p, contains('selfRtcRegisterPushKit()\n    return super.application'));
      expect(p, contains('extension AppDelegate: PKPushRegistryDelegate, CallkitIncomingAppDelegate'));
      expect(p, contains('import WebRTC'));
      expect(p, contains('RTCAudioSession.sharedInstance().audioSessionDidActivate(audioSession)'));
      expect(patchAppDelegate(p), p);
      expect(() => patchAppDelegate('class AppDelegate: PKPushRegistryDelegate {}'), throwsA(isA<SetupConflict>()));
    });

    test('AndroidManifest + minSdk', () {
      final m = patchManifest(fx('AndroidManifest.xml'));
      expect(m, contains('android.permission.BLUETOOTH_CONNECT'));
      expect(m, contains('android:showWhenLocked="true"'));
      expect(m, contains('android:turnScreenOn="true"'));
      expect(patchManifest(m), m);
      expect(patchMinSdk('minSdk = 21').$1, 'minSdk = 23');
      expect(patchMinSdk('minSdkVersion 26').$1, 'minSdkVersion 26');
      expect(patchMinSdk(fx('build.gradle.kts')).$1, fx('build.gradle.kts'));
    });

    test('runSetup on a temp project: dry run writes nothing, second run is a no-op', () {
      final dir = Directory.systemTemp.createTempSync('selfrtc_setup');
      addTearDown(() => dir.deleteSync(recursive: true));
      final root = dir.path;
      File('$root/pubspec.yaml').writeAsStringSync('name: x\n');
      void put(String rel, String fixture) => File('$root/$rel')
        ..createSync(recursive: true)
        ..writeAsStringSync(fx(fixture));
      put('ios/Runner/Info.plist', 'Info.plist');
      put('ios/Runner/AppDelegate.swift', 'AppDelegate.swift');
      put('ios/Podfile', 'Podfile');
      put('ios/Runner.xcodeproj/project.pbxproj', 'project.pbxproj');
      put('android/app/src/main/AndroidManifest.xml', 'AndroidManifest.xml');
      put('android/app/build.gradle.kts', 'build.gradle.kts');

      final dry = runSetup(SetupOptions(projectDir: root, dryRun: true));
      expect(dry.errors, isEmpty);
      expect(dry.changedFiles.length, 6);
      expect(File('$root/ios/Runner/Runner.entitlements').existsSync(), isFalse);
      expect(File('$root/ios/Podfile').readAsStringSync(), fx('Podfile'));

      final real = runSetup(SetupOptions(projectDir: root));
      expect(real.errors, isEmpty);
      expect(real.changedFiles.length, 6);
      expect(File('$root/ios/Podfile.selfrtc.bak').readAsStringSync(), fx('Podfile'));

      final again = runSetup(SetupOptions(projectDir: root));
      expect(again.changedFiles, isEmpty);
    });
  });
}

Future<void> _until(bool Function() cond, Duration timeout) async {
  final end = DateTime.now().add(timeout);
  while (!cond()) {
    if (DateTime.now().isAfter(end)) throw TimeoutException('condition not met');
    await Future<void>.delayed(const Duration(milliseconds: 50));
  }
}
