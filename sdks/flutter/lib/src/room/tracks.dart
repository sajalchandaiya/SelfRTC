import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../core/errors.dart';
import '../core/native.dart';

/// `microphone | camera | screen | screen_audio | unknown`
enum TrackSource {
  microphone('microphone'),
  camera('camera'),
  screen('screen'),
  screenAudio('screen_audio'),
  unknown('unknown');

  const TrackSource(this.wire);
  final String wire;

  static TrackSource fromWire(Object? v) =>
      TrackSource.values.firstWhere((s) => s.wire == v, orElse: () => TrackSource.unknown);
}

abstract class SelfRTCTrack {
  SelfRTCTrack(this.kind, this.source, this.mediaStreamTrack, this.mediaStream);

  /// `audio` or `video`.
  final String kind;
  final TrackSource source;
  MediaStreamTrack mediaStreamTrack;

  /// Stream containing [mediaStreamTrack]; used for rendering with [RTCVideoRenderer].
  MediaStream mediaStream;

  bool get isVideo => kind == 'video';

  /// Bumped whenever the underlying track/stream object changes (e.g. camera switch on web).
  final ValueNotifier<int> revision = ValueNotifier(0);
}

/// A camera/microphone track captured on this device.
class LocalTrack extends SelfRTCTrack {
  LocalTrack(super.kind, super.source, super.mediaStreamTrack, super.mediaStream);

  /// Set while published.
  String? producerId;
  bool muted = false;

  /// For camera tracks: whether the front (user-facing) camera is active.
  bool isFrontCamera = true;

  Future<void> stop() async {
    try {
      await mediaStreamTrack.stop();
    } catch (_) {}
  }
}

/// A track received from another participant.
class RemoteTrack extends SelfRTCTrack {
  RemoteTrack(super.kind, super.source, super.mediaStreamTrack, super.mediaStream,
      {required this.producerId, required this.consumerId, required this.muted});
  final String producerId;
  final String consumerId;
  bool muted;
}

class CreateLocalTracksOptions {
  const CreateLocalTracksOptions({this.audio = true, this.video = true, this.frontCamera = true});
  final bool audio;
  final bool video;
  final bool frontCamera;
}

const _defaultAudio = {'echoCancellation': true, 'noiseSuppression': true, 'autoGainControl': true};

Map<String, dynamic> videoConstraints({bool front = true, String? deviceId}) => {
      if (deviceId != null) 'deviceId': deviceId else 'facingMode': front ? 'user' : 'environment',
      'width': {'ideal': 1280},
      'height': {'ideal': 720},
      'frameRate': {'ideal': 30},
    };

/// Asks for camera/microphone permission and returns ready-to-publish tracks.
Future<List<LocalTrack>> createLocalTracks([CreateLocalTracksOptions opts = const CreateLocalTracksOptions()]) async {
  if (!opts.audio && !opts.video) return [];
  MediaStream stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      'audio': opts.audio ? _defaultAudio : false,
      'video': opts.video ? videoConstraints(front: opts.frontCamera) : false,
    });
  } catch (e) {
    throw SelfRTCException('permission_denied', 'getUserMedia failed: $e');
  }
  final tracks = <LocalTrack>[];
  for (final t in stream.getTracks()) {
    // One stream per track so audio/video can be (un)published independently.
    final own = await createLocalMediaStream('selfrtc-${t.kind}-${t.id}');
    await own.addTrack(t);
    tracks.add(LocalTrack(t.kind!, t.kind == 'audio' ? TrackSource.microphone : TrackSource.camera, t, own)
      ..isFrontCamera = opts.frontCamera);
  }
  return tracks;
}

/// True where this device can share its screen: web (desktop browsers), Android, iOS (this app's
/// screen, via ReplayKit), macOS, Windows and Linux.
bool get canShareScreen {
  if (!kIsWeb) return true;
  // Mobile browsers don't implement getDisplayMedia.
  return defaultTargetPlatform != TargetPlatform.android && defaultTargetPlatform != TargetPlatform.iOS;
}

/// Starts screen capture and returns a ready-to-publish `screen` track.
///
/// * Android: asks for capture consent, then runs the bundled foreground service (required on Android 10+).
/// * iOS: captures this app's screen (ReplayKit, no extension needed).
/// * macOS / Windows / Linux: captures the primary screen.
/// * Web: the browser's screen/window/tab picker.
Future<LocalTrack> createScreenTrack() async {
  final platform = defaultTargetPlatform;
  final android = !kIsWeb && platform == TargetPlatform.android;
  final desktop = !kIsWeb &&
      (platform == TargetPlatform.macOS || platform == TargetPlatform.windows || platform == TargetPlatform.linux);
  if (!canShareScreen) throw SelfRTCException('not_supported', 'screen sharing is not supported here');

  Object video = true;
  if (android) {
    final granted = await Helper.requestCapturePermission();
    if (!granted) throw SelfRTCException('permission_denied', 'screen capture was not allowed');
    await SelfRTCNative.startScreenShareService();
  } else if (desktop) {
    final sources = await desktopCapturer.getSources(types: [SourceType.Screen]);
    if (sources.isEmpty) throw SelfRTCException('not_supported', 'no screen to capture');
    video = {
      'deviceId': {'exact': sources.first.id},
      'mandatory': {'frameRate': 15.0},
    };
  }

  MediaStream stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({'video': video, 'audio': false});
  } catch (e) {
    if (android) await SelfRTCNative.stopScreenShareService();
    throw SelfRTCException('permission_denied', 'screen capture failed or was cancelled: $e');
  }
  final tracks = stream.getVideoTracks();
  if (tracks.isEmpty) {
    if (android) await SelfRTCNative.stopScreenShareService();
    throw SelfRTCException('not_supported', 'screen capture returned no video');
  }
  return LocalTrack('video', TrackSource.screen, tracks.first, stream);
}
