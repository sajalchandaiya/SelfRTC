import 'dart:io';

/// True when running in the iOS Simulator (it sets SIMULATOR_DEVICE_NAME for every app).
bool get isIosSimulator => Platform.isIOS && Platform.environment.containsKey('SIMULATOR_DEVICE_NAME');
