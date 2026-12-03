import 'dart:async';

import 'package:flutter/foundation.dart';

import '../core/native.dart';
import 'tracks.dart';

abstract class Participant extends ChangeNotifier {
  Participant(this.identity, this.displayName);
  final String identity;
  String displayName;
  String peerId = '';
  bool isSpeaking = false;

  Iterable<SelfRTCTrack> get trackList;

  SelfRTCTrack? trackBySource(TrackSource source) => trackList.where((t) => t.source == source).firstOrNull;
  SelfRTCTrack? get cameraTrack => trackBySource(TrackSource.camera);
  SelfRTCTrack? get screenTrack => trackBySource(TrackSource.screen);

  bool get isCameraEnabled;
  bool get isMicrophoneEnabled;

  /// Notify listeners (UI) that tracks / mute state changed.
  void changed() => notifyListeners();
}

class RemoteParticipant extends Participant {
  RemoteParticipant(this.peerIdValue, super.identity, super.displayName) {
    peerId = peerIdValue;
  }
  final String peerIdValue;

  /// Tracks keyed by producerId.
  final Map<String, RemoteTrack> tracks = {};

  @override
  Iterable<SelfRTCTrack> get trackList => tracks.values;

  @override
  bool get isCameraEnabled => tracks.values.any((t) => t.source == TrackSource.camera && !t.muted);

  @override
  bool get isMicrophoneEnabled => tracks.values.any((t) => t.source == TrackSource.microphone && !t.muted);
}

abstract class LocalParticipantDelegate {
  Future<void> publish(LocalTrack track);
  Future<void> unpublish(LocalTrack track, {bool stop = true});
  Future<void> setTrackMuted(LocalTrack track, bool muted);
  Future<void> switchCamera(LocalTrack track);
}

class LocalParticipant extends Participant {
  LocalParticipant(super.identity, super.displayName, this._room);
  final LocalParticipantDelegate _room;

  /// Published (or pending) tracks keyed by producerId (or a temporary key until published).
  final Map<String, LocalTrack> tracks = {};

  @override
  Iterable<SelfRTCTrack> get trackList => tracks.values;

  LocalTrack? findTrack(TrackSource source) => tracks.values.where((t) => t.source == source).firstOrNull;

  @override
  bool get isCameraEnabled => (findTrack(TrackSource.camera)?.muted ?? true) == false;

  @override
  bool get isMicrophoneEnabled => (findTrack(TrackSource.microphone)?.muted ?? true) == false;

  Future<void> setMicrophoneEnabled(bool enabled) => _setSourceEnabled(TrackSource.microphone, enabled);

  Future<void> setCameraEnabled(bool enabled) => _setSourceEnabled(TrackSource.camera, enabled);

  /// Switches between front and back camera (mobile) or to the next camera (web/desktop).
  Future<void> switchCamera() async {
    final t = findTrack(TrackSource.camera);
    if (t != null) await _room.switchCamera(t);
  }

  bool get isScreenShareEnabled => findTrack(TrackSource.screen) != null;

  /// Start/stop sharing the screen. See [createScreenTrack] for what each platform captures.
  /// Throws [SelfRTCException] (`permission_denied`) if the user cancels the system prompt.
  Future<void> setScreenShareEnabled(bool enabled) async {
    final existing = findTrack(TrackSource.screen);
    if (!enabled) {
      if (existing != null) await _room.unpublish(existing);
      await SelfRTCNative.stopScreenShareService();
      changed();
      return;
    }
    if (existing != null) return;
    final track = await createScreenTrack();
    // Stopped from the system UI (browser "Stop sharing", Android notification, …).
    track.mediaStreamTrack.onEnded = () {
      if (track.producerId != null) unawaited(setScreenShareEnabled(false));
    };
    try {
      await _room.publish(track);
    } catch (e) {
      await track.stop();
      await SelfRTCNative.stopScreenShareService();
      rethrow;
    }
    changed();
  }

  Future<void> publish(LocalTrack track) => _room.publish(track);
  Future<void> unpublish(LocalTrack track) => _room.unpublish(track);

  Future<void> _setSourceEnabled(TrackSource source, bool enabled) async {
    final existing = findTrack(source);
    if (existing != null) {
      await _room.setTrackMuted(existing, !enabled);
      changed();
      return;
    }
    if (!enabled) return;
    final created = await createLocalTracks(CreateLocalTracksOptions(
      audio: source == TrackSource.microphone,
      video: source == TrackSource.camera,
    ));
    for (final t in created) {
      await _room.publish(t);
    }
    changed();
  }
}
