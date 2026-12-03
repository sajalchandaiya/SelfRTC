// `dart run openrtc_flutter:setup` — patches the host app's native iOS/Android project
// for calls + push (see IMPLEMENTATION_PLAN.md §5.4). Idempotent; `--dry-run` prints a diff;
// every modified file is backed up once as `<file>.openrtc.bak`.
import 'dart:io';

import 'package:openrtc_flutter/src/setup/patches.dart';

void main(List<String> args) {
  if (args.contains('-h') || args.contains('--help')) {
    stdout.writeln('''
Usage: dart run openrtc_flutter:setup [options]

  --dry-run                 Show what would change (unified diff) without writing.
  --project <dir>           Flutter app root (default: current directory).
  --aps-environment <env>   development (default) or production.
  --no-backup               Don't write <file>.openrtc.bak backups.
  --skip-ios / --skip-android
''');
    return;
  }
  String? opt(String name) {
    final i = args.indexOf(name);
    return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
  }

  final options = SetupOptions(
    projectDir: Directory(opt('--project') ?? Directory.current.path).absolute.path,
    dryRun: args.contains('--dry-run'),
    backup: !args.contains('--no-backup'),
    apsEnvironment: opt('--aps-environment') ?? 'development',
    ios: !args.contains('--skip-ios'),
    android: !args.contains('--skip-android'),
  );
  final report = runSetup(options);
  for (final line in report.lines) {
    stdout.writeln(line);
  }
  if (report.errors.isNotEmpty) {
    for (final e in report.errors) {
      stderr.writeln('error: $e');
    }
    exitCode = 1;
  }
}
