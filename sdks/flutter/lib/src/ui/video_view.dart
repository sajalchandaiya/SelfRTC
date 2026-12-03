import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';

import '../room/tracks.dart';

/// Renders a local or remote video track.
class SelfRTCVideoView extends StatefulWidget {
  const SelfRTCVideoView(this.track, {super.key, this.fit = RTCVideoViewObjectFit.RTCVideoViewObjectFitCover, this.mirror});

  final SelfRTCTrack track;
  final RTCVideoViewObjectFit fit;

  /// Defaults to true for the local front camera.
  final bool? mirror;

  @override
  State<SelfRTCVideoView> createState() => _SelfRTCVideoViewState();
}

class _SelfRTCVideoViewState extends State<SelfRTCVideoView> {
  final _renderer = RTCVideoRenderer();
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    _init();
    widget.track.revision.addListener(_attach);
  }

  Future<void> _init() async {
    await _renderer.initialize();
    if (!mounted) return;
    _ready = true;
    _attach();
  }

  void _attach() {
    if (!_ready) return;
    _renderer.srcObject = widget.track.mediaStream;
    if (mounted) setState(() {});
  }

  @override
  void didUpdateWidget(SelfRTCVideoView old) {
    super.didUpdateWidget(old);
    if (old.track != widget.track) {
      old.track.revision.removeListener(_attach);
      widget.track.revision.addListener(_attach);
      _attach();
    }
  }

  @override
  void dispose() {
    widget.track.revision.removeListener(_attach);
    _renderer.srcObject = null;
    _renderer.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final t = widget.track;
    final mirror = widget.mirror ?? (t is LocalTrack && t.source == TrackSource.camera && t.isFrontCamera);
    return RTCVideoView(_renderer, objectFit: widget.fit, mirror: mirror);
  }
}
