// Native project patching for `dart run selfrtc_flutter:setup`.
// Pure Dart (dart:io only) — must not import Flutter.
import 'dart:io';

class SetupOptions {
  const SetupOptions({
    required this.projectDir,
    this.dryRun = false,
    this.backup = true,
    this.apsEnvironment = 'development',
    this.ios = true,
    this.android = true,
  });
  final String projectDir;
  final bool dryRun;
  final bool backup;
  final String apsEnvironment;
  final bool ios;
  final bool android;
}

class SetupReport {
  final List<String> lines = [];
  final List<String> errors = [];
  final List<String> changedFiles = [];
  void info(String s) => lines.add(s);
}

const _marker = '// >>> selfrtc_flutter';
const _markerEnd = '// <<< selfrtc_flutter';
const minIosVersion = '15.0'; // flutter_callkit_incoming 3.x podspec
const minAndroidSdk = 23;

SetupReport runSetup(SetupOptions o) {
  final r = SetupReport();
  final root = Directory(o.projectDir);
  if (!File('${root.path}/pubspec.yaml').existsSync()) {
    r.errors.add('${root.path} is not a Flutter project (no pubspec.yaml). Use --project <dir>.');
    return r;
  }
  if (o.dryRun) r.info('Dry run — nothing will be written.\n');
  if (o.ios) {
    if (Directory('${root.path}/ios').existsSync()) {
      _ios(root.path, o, r);
    } else {
      r.info('ios/ not found — skipping iOS.');
    }
  }
  if (o.android) {
    if (Directory('${root.path}/android').existsSync()) {
      _android(root.path, o, r);
    } else {
      r.info('android/ not found — skipping Android.');
    }
  }
  r.info(r.changedFiles.isEmpty
      ? '\nEverything is already set up.'
      : '\n${o.dryRun ? 'Would update' : 'Updated'} ${r.changedFiles.length} file(s).');
  return r;
}

// ---------------------------------------------------------------------------- file helper

void _apply(String path, String? before, String after, SetupOptions o, SetupReport r, String root) {
  final rel = path.startsWith(root) ? path.substring(root.length + 1) : path;
  if (before == after) {
    r.info('  ok       $rel');
    return;
  }
  r.changedFiles.add(rel);
  if (o.dryRun) {
    r.info('  ${before == null ? 'create' : 'modify'}   $rel');
    r.info(unifiedDiff(before ?? '', after, rel));
    return;
  }
  final f = File(path);
  if (before != null && o.backup) {
    final bak = File('$path.selfrtc.bak');
    if (!bak.existsSync()) bak.writeAsStringSync(before); // keep the pristine original
  }
  f.parent.createSync(recursive: true);
  f.writeAsStringSync(after);
  r.info('  ${before == null ? 'created' : 'patched'}  $rel');
}

String? _read(String path) {
  final f = File(path);
  return f.existsSync() ? f.readAsStringSync() : null;
}

/// Minimal line-based unified-style diff (LCS) with 2 lines of context.
String unifiedDiff(String a, String b, String name) {
  final x = a.isEmpty ? <String>[] : a.split('\n');
  final y = b.split('\n');
  final n = x.length, m = y.length;
  final dp = List.generate(n + 1, (_) => List<int>.filled(m + 1, 0));
  for (var i = n - 1; i >= 0; i--) {
    for (var j = m - 1; j >= 0; j--) {
      dp[i][j] = x[i] == y[j] ? dp[i + 1][j + 1] + 1 : (dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]);
    }
  }
  final ops = <(String, String)>[];
  var i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] == y[j]) {
      ops.add((' ', x[i]));
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.add(('-', x[i++]));
    } else {
      ops.add(('+', y[j++]));
    }
  }
  while (i < n) {
    ops.add(('-', x[i++]));
  }
  while (j < m) {
    ops.add(('+', y[j++]));
  }
  final keep = List<bool>.filled(ops.length, false);
  for (var k = 0; k < ops.length; k++) {
    if (ops[k].$1 != ' ') {
      for (var c = k - 2; c <= k + 2; c++) {
        if (c >= 0 && c < ops.length) keep[c] = true;
      }
    }
  }
  final out = StringBuffer('    --- $name\n    +++ $name (selfrtc)\n');
  var gap = false;
  for (var k = 0; k < ops.length; k++) {
    if (!keep[k]) {
      gap = true;
      continue;
    }
    if (gap) out.writeln('    @@');
    gap = false;
    out.writeln('    ${ops[k].$1}${ops[k].$2}');
  }
  return out.toString();
}

// ---------------------------------------------------------------------------- iOS

void _ios(String root, SetupOptions o, SetupReport r) {
  r.info('iOS:');
  final ios = '$root/ios';

  // Info.plist
  final plistPath = '$ios/Runner/Info.plist';
  final plist = _read(plistPath);
  if (plist == null) {
    r.errors.add('ios/Runner/Info.plist not found');
  } else {
    _apply(plistPath, plist, patchInfoPlist(plist), o, r, root);
  }

  // Entitlements
  final entPath = '$ios/Runner/Runner.entitlements';
  final ent = _read(entPath);
  final newEnt = patchEntitlements(ent, o.apsEnvironment);
  if (ent != null && newEnt == ent && !ent.contains('<string>${o.apsEnvironment}</string>')) {
    r.info('  note: Runner.entitlements already sets aps-environment; left unchanged.');
  }
  _apply(entPath, ent, newEnt, o, r, root);

  // project.pbxproj
  final pbxPath = '$ios/Runner.xcodeproj/project.pbxproj';
  final pbx = _read(pbxPath);
  if (pbx == null) {
    r.errors.add('ios/Runner.xcodeproj/project.pbxproj not found');
  } else {
    final patched = patchPbxproj(pbx);
    if (!patched.contains('CODE_SIGN_ENTITLEMENTS')) {
      r.info('  warning: no Runner build configuration found in project.pbxproj; set CODE_SIGN_ENTITLEMENTS '
          '= Runner/Runner.entitlements in Xcode manually.');
    }
    _apply(pbxPath, pbx, patched, o, r, root);
  }

  // Podfile
  final podPath = '$ios/Podfile';
  final pod = _read(podPath);
  if (pod == null) {
    r.info('  note: ios/Podfile not found (it is generated on the first `flutter build ios`); re-run setup afterwards.');
  } else {
    _apply(podPath, pod, patchPodfile(pod), o, r, root);
  }

  // AppDelegate
  final swiftPath = '$ios/Runner/AppDelegate.swift';
  final swift = _read(swiftPath);
  if (swift == null) {
    if (File('$ios/Runner/AppDelegate.m').existsSync()) {
      r.errors.add('Objective-C AppDelegate is not supported; add the PushKit/CallKit hook manually (see README).');
    } else {
      r.errors.add('ios/Runner/AppDelegate.swift not found');
    }
  } else {
    try {
      _apply(swiftPath, swift, patchAppDelegate(swift), o, r, root);
    } on SetupConflict catch (e) {
      r.errors.add('AppDelegate.swift: ${e.message}');
    }
  }
}

const _usage = {
  'NSMicrophoneUsageDescription': 'Used for audio in calls.',
  'NSCameraUsageDescription': 'Used for video in calls.',
};
const _backgroundModes = ['audio', 'voip', 'remote-notification'];

String patchInfoPlist(String s) {
  var out = s;
  final adds = StringBuffer();
  _usage.forEach((key, text) {
    if (!out.contains('<key>$key</key>')) adds.write('\t<key>$key</key>\n\t<string>$text</string>\n');
  });
  final modesKey = RegExp(r'<key>UIBackgroundModes</key>\s*<array>([\s\S]*?)</array>');
  final m = modesKey.firstMatch(out);
  if (m == null) {
    if (!out.contains('<key>UIBackgroundModes</key>')) {
      adds.write('\t<key>UIBackgroundModes</key>\n\t<array>\n');
      for (final mode in _backgroundModes) {
        adds.write('\t\t<string>$mode</string>\n');
      }
      adds.write('\t</array>\n');
    }
  } else {
    final body = m.group(1)!;
    final missing = _backgroundModes.where((mode) => !body.contains('<string>$mode</string>'));
    if (missing.isNotEmpty) {
      // Insert before the line holding `</array>`, one indent level deeper than it.
      final closeAt = m.end - '</array>'.length;
      final lineStart = out.lastIndexOf('\n', closeAt - 1) + 1;
      final indent = out.substring(lineStart, closeAt);
      if (indent.trim().isEmpty) {
        final insert = missing.map((mode) => '$indent\t<string>$mode</string>\n').join();
        out = out.replaceRange(lineStart, lineStart, insert);
      } else {
        final insert = missing.map((mode) => '<string>$mode</string>').join();
        out = out.replaceRange(closeAt, closeAt, insert);
      }
    }
  }
  if (adds.isEmpty) return out;
  final end = out.lastIndexOf('</dict>');
  if (end < 0) throw const SetupConflict('Info.plist has no top-level <dict>');
  return out.replaceRange(end, end, adds.toString());
}

String patchEntitlements(String? s, String apsEnvironment) {
  if (s == null) {
    return '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
        '<plist version="1.0">\n<dict>\n'
        '\t<key>aps-environment</key>\n\t<string>$apsEnvironment</string>\n'
        '</dict>\n</plist>\n';
  }
  if (s.contains('<key>aps-environment</key>')) return s;
  final end = s.lastIndexOf('</dict>');
  if (end < 0) {
    // `<dict/>` (empty) — expand it.
    return s.replaceFirst('<dict/>', '<dict>\n\t<key>aps-environment</key>\n\t<string>$apsEnvironment</string>\n</dict>');
  }
  return s.replaceRange(end, end, '\t<key>aps-environment</key>\n\t<string>$apsEnvironment</string>\n');
}

/// Adds CODE_SIGN_ENTITLEMENTS to the Runner target's build configurations and raises
/// IPHONEOS_DEPLOYMENT_TARGET to [minIosVersion].
String patchPbxproj(String s) {
  final block = RegExp(r'buildSettings = \{[^{}]*\}');
  var out = s.replaceAllMapped(block, (m) {
    var b = m.group(0)!;
    final info = RegExp(r'\n(\s*)INFOPLIST_FILE = Runner/Info\.plist;').firstMatch(b);
    if (info != null && !b.contains('CODE_SIGN_ENTITLEMENTS')) {
      final indent = info.group(1)!;
      b = b.replaceRange(info.start, info.start, '\n${indent}CODE_SIGN_ENTITLEMENTS = Runner/Runner.entitlements;');
    }
    return b;
  });
  out = out.replaceAllMapped(RegExp(r'IPHONEOS_DEPLOYMENT_TARGET = ([0-9.]+);'), (m) {
    return _versionLess(m.group(1)!, minIosVersion) ? 'IPHONEOS_DEPLOYMENT_TARGET = $minIosVersion;' : m.group(0)!;
  });
  return out;
}

String patchPodfile(String s) => _patchPermissionMacros(_patchPodPlatform(s));

/// permission_handler compiles out every iOS permission that isn't enabled with a preprocessor macro,
/// and then always reports it as denied. Enable the ones the SDK asks for.
String _patchPermissionMacros(String s) {
  if (s.contains('PERMISSION_MICROPHONE')) return s;
  final hook = RegExp(r'^([ \t]*)flutter_additional_ios_build_settings\(target\)[^\n]*\n', multiLine: true).firstMatch(s);
  if (hook == null) return s;
  final ind = hook.group(1)!;
  final block = '$ind# selfrtc: enable the permissions the SDK requests (permission_handler)\n'
      '${ind}target.build_configurations.each do |config|\n'
      "$ind  config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] ||= ['\$(inherited)']\n"
      "$ind  config.build_settings['GCC_PREPROCESSOR_DEFINITIONS'] += "
      "['PERMISSION_CAMERA=1', 'PERMISSION_MICROPHONE=1', 'PERMISSION_NOTIFICATIONS=1']\n"
      '${ind}end\n';
  return s.replaceRange(hook.end, hook.end, block);
}

String _patchPodPlatform(String s) {
  final active = RegExp(r'''^platform :ios, ['"]([0-9.]+)['"]''', multiLine: true).firstMatch(s);
  if (active != null) {
    if (!_versionLess(active.group(1)!, minIosVersion)) return s;
    return s.replaceRange(active.start, active.end, "platform :ios, '$minIosVersion'");
  }
  final commented = RegExp(r'''^#\s*platform :ios, ['"]([0-9.]+)['"]''', multiLine: true).firstMatch(s);
  if (commented != null) return s.replaceRange(commented.start, commented.end, "platform :ios, '$minIosVersion'");
  return "platform :ios, '$minIosVersion'\n$s";
}

bool _versionLess(String a, String b) {
  final pa = a.split('.').map((e) => int.tryParse(e) ?? 0).toList();
  final pb = b.split('.').map((e) => int.tryParse(e) ?? 0).toList();
  for (var i = 0; i < 3; i++) {
    final x = i < pa.length ? pa[i] : 0, y = i < pb.length ? pb[i] : 0;
    if (x != y) return x < y;
  }
  return false;
}

class SetupConflict implements Exception {
  const SetupConflict(this.message);
  final String message;
  @override
  String toString() => message;
}

const _swiftImports = ['PushKit', 'CallKit', 'AVFoundation', 'CryptoKit', 'WebRTC', 'flutter_callkit_incoming'];

String patchAppDelegate(String s) {
  final start = s.indexOf(_marker);
  final end = s.indexOf(_markerEnd);
  var body = s;
  if (start >= 0 && end > start) {
    // Re-generate our block (keeps it in sync with the SDK version).
    final lineEnd = s.indexOf('\n', end);
    body = s.substring(0, start).trimRight() + (lineEnd < 0 ? '' : s.substring(lineEnd + 1));
    body = body.trimRight();
    body = '$body\n';
  } else {
    if (RegExp(r'PKPushRegistryDelegate|CallkitIncomingAppDelegate').hasMatch(s)) {
      throw const SetupConflict('AppDelegate already implements PKPushRegistryDelegate/CallkitIncomingAppDelegate; '
          'merge the SelfRTC hook manually (see README).');
    }
  }
  if (!RegExp(r'class AppDelegate\b').hasMatch(body)) {
    throw const SetupConflict('no `class AppDelegate` found');
  }
  // Imports
  final importRe = RegExp(r'^import \w+[ \t]*$', multiLine: true);
  final imports = importRe.allMatches(body).toList();
  final missing = _swiftImports.where((m) => !RegExp('^import $m[ \\t]*\$', multiLine: true).hasMatch(body)).toList();
  if (missing.isNotEmpty) {
    final at = imports.isEmpty ? 0 : imports.last.end;
    final text = missing.map((m) => 'import $m').join('\n');
    body = imports.isEmpty ? '$text\n$body' : body.replaceRange(at, at, '\n$text');
  }
  // Register PushKit at launch.
  if (!body.contains('selfRtcRegisterPushKit()')) {
    final ret = RegExp(r'\n([ \t]*)return super\.application\(\s*application,\s*didFinishLaunchingWithOptions').firstMatch(body);
    if (ret == null) {
      throw const SetupConflict('could not find `return super.application(application, didFinishLaunchingWithOptions: …)`; '
          'call `selfRtcRegisterPushKit()` from didFinishLaunching manually.');
    }
    body = body.replaceRange(ret.start, ret.start, '\n${ret.group(1)}selfRtcRegisterPushKit()');
  }
  return '$body\n$appDelegateBlock';
}

/// Swift appended to AppDelegate.swift. Mirrors `callkitUuid()` and `callkitParamsFor()` in Dart.
const appDelegateBlock = r'''// >>> selfrtc_flutter — generated by `dart run selfrtc_flutter:setup`; re-run to update. Do not edit inside.
private var selfRtcVoipRegistry: PKPushRegistry?
private var selfRtcFallbackEngine: FlutterEngine?

extension AppDelegate: PKPushRegistryDelegate, CallkitIncomingAppDelegate {
  func selfRtcRegisterPushKit() {
    let registry = PKPushRegistry(queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    selfRtcVoipRegistry = registry
  }

  /// The CallKit plugin instance. With the implicit engine (UIScene) a PushKit background launch
  /// may arrive before any engine registered plugins; register the plugin on a non-running engine
  /// so CallKit can still be reported (iOS terminates apps that don't report VoIP pushes).
  private func selfRtcCallkit() -> SwiftFlutterCallkitIncomingPlugin {
    if let plugin = SwiftFlutterCallkitIncomingPlugin.sharedInstance { return plugin }
    let engine = FlutterEngine(name: "selfrtc_callkit_fallback")
    if let registrar = engine.registrar(forPlugin: "SelfRTCCallkitFallback") {
      SwiftFlutterCallkitIncomingPlugin.register(with: registrar)
    }
    selfRtcFallbackEngine = engine
    return SwiftFlutterCallkitIncomingPlugin.sharedInstance
  }

  private static func selfRtcCallkitUuid(_ callId: String) -> String {
    if UUID(uuidString: callId) != nil { return callId.lowercased() }
    var b = Array(Insecure.SHA1.hash(data: Foundation.Data("selfrtc-call:\(callId)".utf8)).prefix(16))
    b[6] = (b[6] & 0x0f) | 0x50
    b[8] = (b[8] & 0x3f) | 0x80
    let h = b.map { String(format: "%02x", $0) }.joined()
    let c = Array(h)
    return [String(c[0..<8]), String(c[8..<12]), String(c[12..<16]), String(c[16..<20]), String(c[20..<32])].joined(separator: "-")
  }

  private static func selfRtcHttpBase(_ serverUrl: String?) -> String? {
    var url = serverUrl ?? ""
    if url.isEmpty {
      url = UserDefaults.standard.string(forKey: "flutter.selfrtc.serverUrl")
        ?? UserDefaults.standard.string(forKey: "selfrtc.serverUrl") ?? ""
    }
    guard var c = URLComponents(string: url) else { return nil }
    if c.scheme == "ws" { c.scheme = "http" }
    if c.scheme == "wss" { c.scheme = "https" }
    c.query = nil
    c.fragment = nil
    guard var s = c.string, !s.isEmpty else { return nil }
    while s.hasSuffix("/") { s.removeLast() }
    return s
  }

  // MARK: PKPushRegistryDelegate

  func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
    let token = pushCredentials.token.map { String(format: "%02x", $0) }.joined()
    selfRtcCallkit().setDevicePushTokenVoIP(token)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    selfRtcCallkit().setDevicePushTokenVoIP("")
  }

  func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload,
                    for type: PKPushType, completion: @escaping () -> Void) {
    guard type == .voIP else { completion(); return }
    var extra: [String: String] = [:]
    for (k, v) in payload.dictionaryPayload {
      if let key = k as? String, key != "aps" { extra[key] = (v as? String) ?? "\(v)" }
    }
    let callId = extra["callId"] ?? UUID().uuidString
    let identity = extra["callerIdentity"] ?? ""
    let name = (extra["callerName"].flatMap { $0.isEmpty ? nil : $0 }) ?? (identity.isEmpty ? "Unknown" : identity)
    let video = extra["video"] == "true"
    let ringUntil = Double(extra["ringUntil"] ?? "") ?? 0
    let remaining = ringUntil > 0 ? ringUntil - Date().timeIntervalSince1970 * 1000 : 30000

    let data = flutter_callkit_incoming.Data(id: AppDelegate.selfRtcCallkitUuid(callId), nameCaller: name,
                                             handle: identity, type: video ? 1 : 0)
    data.appName = (Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String) ?? "SelfRTC"
    data.duration = Int(min(max(remaining, 5000), 120000))
    data.extra = extra as NSDictionary
    data.handleType = "generic"
    data.supportsVideo = true
    data.maximumCallGroups = 1
    data.maximumCallsPerCallGroup = 1
    data.supportsDTMF = false
    data.supportsHolding = false
    data.supportsGrouping = false
    data.supportsUngrouping = false
    data.audioSessionMode = video ? "videoChat" : "voiceChat"
    data.missedNotificationSubtitle = "Missed call"
    data.isShowCallback = false

    let plugin = selfRtcCallkit()
    let kind = extra["type"] ?? "call.incoming"
    if kind == "call.incoming" && remaining > 0 {
      plugin.showCallkitIncoming(data, fromPushKit: true) { completion() }
    } else {
      // Not a ringing call (stale/cancel). iOS still requires reporting a call for every VoIP push:
      // report it and end it right away.
      plugin.showCallkitIncoming(data, fromPushKit: true) {
        plugin.endCall(data)
        completion()
      }
    }
  }

  // MARK: CallkitIncomingAppDelegate

  func onAccept(_ call: Call, _ action: CXAnswerCallAction) {
    // Dart (SelfRTC.calls) receives the accept event and joins the call.
    action.fulfill()
  }

  func onDecline(_ call: Call, _ action: CXEndCallAction) {
    // Decline over REST with the push ticket — works even if Flutter never started.
    let extra = call.data.extra as? [String: Any] ?? [:]
    guard let callId = extra["callId"] as? String, let ticket = extra["ticket"] as? String, !ticket.isEmpty,
          let base = AppDelegate.selfRtcHttpBase(extra["serverUrl"] as? String),
          let encoded = callId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
          let url = URL(string: "\(base)/v1/calls/\(encoded)/reject") else {
      action.fulfill()
      return
    }
    var req = URLRequest(url: url, timeoutInterval: 10)
    req.httpMethod = "POST"
    req.setValue("Bearer \(ticket)", forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = "{\"reason\":\"declined\"}".data(using: .utf8)
    var task: UIBackgroundTaskIdentifier = .invalid
    task = UIApplication.shared.beginBackgroundTask { UIApplication.shared.endBackgroundTask(task) }
    URLSession.shared.dataTask(with: req) { _, _, _ in
      if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
    }.resume()
    action.fulfill()
  }

  func onEnd(_ call: Call, _ action: CXEndCallAction) {
    action.fulfill()
  }

  func onTimeOut(_ call: Call) {}

  // CallKit owns the audio session for calls answered on the lock screen / in the background:
  // hand it to WebRTC, otherwise such calls connect without audio.
  func didActivateAudioSession(_ audioSession: AVAudioSession) {
    RTCAudioSession.sharedInstance().audioSessionDidActivate(audioSession)
    RTCAudioSession.sharedInstance().isAudioEnabled = true
  }

  func didDeactivateAudioSession(_ audioSession: AVAudioSession) {
    RTCAudioSession.sharedInstance().audioSessionDidDeactivate(audioSession)
    RTCAudioSession.sharedInstance().isAudioEnabled = false
  }

  func providerDidReset() {}
}
// <<< selfrtc_flutter
''';

// ---------------------------------------------------------------------------- Android

const _androidPermissions = [
  'android.permission.INTERNET',
  'android.permission.RECORD_AUDIO',
  'android.permission.CAMERA',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CHANGE_NETWORK_STATE',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.WAKE_LOCK',
];

void _android(String root, SetupOptions o, SetupReport r) {
  r.info('Android:');
  final manifestPath = '$root/android/app/src/main/AndroidManifest.xml';
  final manifest = _read(manifestPath);
  if (manifest == null) {
    r.errors.add('android/app/src/main/AndroidManifest.xml not found');
  } else {
    try {
      _apply(manifestPath, manifest, patchManifest(manifest), o, r, root);
    } on SetupConflict catch (e) {
      r.errors.add('AndroidManifest.xml: ${e.message}');
    }
  }

  final kts = '$root/android/app/build.gradle.kts';
  final groovy = '$root/android/app/build.gradle';
  final gradlePath = File(kts).existsSync() ? kts : groovy;
  final gradle = _read(gradlePath);
  if (gradle == null) {
    r.info('  note: android/app/build.gradle(.kts) not found; make sure minSdk >= $minAndroidSdk.');
    return;
  }
  final res = patchMinSdk(gradle);
  _apply(gradlePath, gradle, res.$1, o, r, root);
  if (res.$2 != null) r.info('  note: ${res.$2}');
}

String patchManifest(String s) {
  var out = s;
  final missing = _androidPermissions.where((p) => !out.contains('"$p"')).toList();
  if (missing.isNotEmpty) {
    final app = RegExp(r'\n([ \t]*)<application\b').firstMatch(out);
    if (app == null) throw const SetupConflict('no <application> element');
    final indent = app.group(1)!;
    final text = missing.map((p) => '\n$indent<uses-permission android:name="$p"/>').join();
    out = out.replaceRange(app.start, app.start, text);
  }
  // Main (launcher) activity: show over the lock screen for incoming calls.
  final activities = RegExp(r'<activity\b[^>]*>[\s\S]*?</activity>').allMatches(out).toList();
  final main = activities.where((m) => m.group(0)!.contains('android.intent.category.LAUNCHER')).firstOrNull;
  if (main == null) throw const SetupConflict('no launcher <activity> found');
  final open = RegExp(r'<activity\b[^>]*>').firstMatch(main.group(0)!)!;
  var tag = open.group(0)!;
  final attrIndent = RegExp(r'\n([ \t]*)android:').firstMatch(tag)?.group(1) ?? ' ';
  for (final attr in ['android:showWhenLocked="true"', 'android:turnScreenOn="true"']) {
    final name = attr.split('=').first;
    if (!tag.contains('$name=')) {
      final close = tag.endsWith('/>') ? tag.length - 2 : tag.length - 1;
      final sep = attrIndent == ' ' ? ' ' : '\n$attrIndent';
      tag = tag.substring(0, close).trimRight() + sep + attr + tag.substring(close);
    }
  }
  if (tag != open.group(0)) {
    final at = main.start + open.start;
    out = out.replaceRange(at, at + open.group(0)!.length, tag);
  }
  return out;
}

/// Returns the patched gradle file and an optional note.
(String, String?) patchMinSdk(String s) {
  final re = RegExp(r'(minSdk(?:Version)?\s*=?\s*)(\d+)');
  final m = re.firstMatch(s);
  if (m != null) {
    final v = int.parse(m.group(2)!);
    if (v >= minAndroidSdk) return (s, null);
    return (s.replaceRange(m.start, m.end, '${m.group(1)}$minAndroidSdk'), 'raised minSdk $v → $minAndroidSdk');
  }
  if (RegExp(r'minSdk(?:Version)?\s*=?\s*flutter\.minSdkVersion').hasMatch(s)) {
    return (s, 'minSdk = flutter.minSdkVersion (24 on current Flutter) — OK (SelfRTC needs >= $minAndroidSdk).');
  }
  return (s, 'could not find minSdk; make sure it is >= $minAndroidSdk.');
}
