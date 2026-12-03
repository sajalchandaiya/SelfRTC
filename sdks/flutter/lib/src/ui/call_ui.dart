import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart' show RTCVideoViewObjectFit;

import '../calls/call.dart';
import '../calls/call_manager.dart';
import '../core/errors.dart';
import '../core/protocol.dart';
import '../core/permissions.dart';
import '../openrtc.dart';
import '../room/participant.dart';
import '../room/room.dart';
import '../room/tracks.dart';
import 'video_view.dart';

/// Wrap your app with this to get incoming / outgoing / in-call screens automatically:
/// `runApp(OpenRTCCallOverlay(child: MyApp()))`. Works above or inside `MaterialApp`.
class OpenRTCCallOverlay extends StatelessWidget {
  const OpenRTCCallOverlay({super.key, required this.child, this.theme});

  final Widget child;

  /// Theme for the call screens (defaults to a dark theme).
  final ThemeData? theme;

  @override
  Widget build(BuildContext context) {
    return Directionality(
      textDirection: Directionality.maybeOf(context) ?? TextDirection.ltr,
      child: ValueListenableBuilder<CallManager?>(
        valueListenable: OpenRTC.callManager,
        builder: (context, manager, _) {
          if (manager == null) return child;
          return ListenableBuilder(
            listenable: manager,
            builder: (context, _) {
              final call = manager.current;
              return Stack(
                fit: StackFit.expand,
                children: [
                  child,
                  if (call != null) Positioned.fill(child: _wrap(context, OpenRTCCallScreen(call: call, key: ValueKey(call.id)))),
                ],
              );
            },
          );
        },
      ),
    );
  }

  Widget _wrap(BuildContext context, Widget screen) {
    Widget w = Theme(
      data: theme ?? ThemeData(brightness: Brightness.dark, colorSchemeSeed: Colors.teal, useMaterial3: true),
      child: Material(color: const Color(0xFF111418), child: screen),
    );
    if (MediaQuery.maybeOf(context) == null) w = MediaQuery.fromView(view: View.of(context), child: w);
    return w;
  }
}

/// Full-screen UI for one call (incoming, outgoing or in-call).
class OpenRTCCallScreen extends StatelessWidget {
  const OpenRTCCallScreen({super.key, required this.call});
  final Call call;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: call,
      builder: (context, _) => switch (call.status) {
        CallStatus.ringing => IncomingCallView(call: call),
        CallStatus.calling => OutgoingCallView(call: call),
        CallStatus.connecting || CallStatus.active => InCallView(call: call),
        CallStatus.ended => _CenteredStatus(title: call.remoteDisplayName, subtitle: 'Call ended'),
      },
    );
  }
}

class IncomingCallView extends StatelessWidget {
  const IncomingCallView({super.key, required this.call});
  final Call call;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Column(
        children: [
          const Spacer(),
          _Avatar(name: call.info.caller.displayName, size: 112),
          const SizedBox(height: 24),
          Text(call.info.caller.displayName, style: Theme.of(context).textTheme.headlineMedium),
          const SizedBox(height: 8),
          Text(
              '${call.isGroup ? 'Incoming group ' : 'Incoming '}${call.video ? 'video' : 'audio'} call',
              style: Theme.of(context).textTheme.titleMedium?.copyWith(color: Colors.white70)),
          if (call.isGroup) ...[
            const SizedBox(height: 6),
            Text('with ${call.otherNames().where((n) => n != call.info.caller.displayName).join(', ')}',
                textAlign: TextAlign.center, style: const TextStyle(color: Colors.white54)),
          ],
          const Spacer(),
          Padding(
            padding: const EdgeInsets.only(bottom: 48),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: [
                _RoundButton(
                  key: const Key('openrtc-decline'),
                  icon: Icons.call_end,
                  color: Colors.red,
                  label: 'Decline',
                  onPressed: () => unawaited(call.reject()),
                ),
                _RoundButton(
                  key: const Key('openrtc-accept'),
                  icon: call.video ? Icons.videocam : Icons.call,
                  color: Colors.green,
                  label: 'Accept',
                  onPressed: () => unawaited(call.accept().catchError((Object e) => debugPrint('accept: $e'))),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class OutgoingCallView extends StatelessWidget {
  const OutgoingCallView({super.key, required this.call});
  final Call call;

  @override
  Widget build(BuildContext context) {
    final room = call.room;
    return Stack(
      fit: StackFit.expand,
      children: [
        if (room != null && call.video)
          ListenableBuilder(
            listenable: room,
            builder: (context, _) {
              final cam = room.localParticipant.findTrack(TrackSource.camera);
              return cam == null ? const SizedBox() : Opacity(opacity: 0.5, child: OpenRTCVideoView(cam));
            },
          ),
        SafeArea(
          child: Column(
            children: [
              const Spacer(),
              _Avatar(name: call.remoteDisplayName, size: 112),
              const SizedBox(height: 24),
              Text(call.remoteDisplayName, style: Theme.of(context).textTheme.headlineMedium),
              const SizedBox(height: 8),
              Text(call.remoteRinging ? 'Ringing…' : 'Calling…',
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(color: Colors.white70)),
              const Spacer(),
              Padding(
                padding: const EdgeInsets.only(bottom: 48),
                child: _RoundButton(
                  key: const Key('openrtc-cancel'),
                  icon: Icons.call_end,
                  color: Colors.red,
                  label: 'Cancel',
                  onPressed: () => unawaited(call.cancel()),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class InCallView extends StatefulWidget {
  const InCallView({super.key, required this.call});
  final Call call;

  @override
  State<InCallView> createState() => _InCallViewState();
}

class _InCallViewState extends State<InCallView> {
  bool _adding = false;

  @override
  Widget build(BuildContext context) {
    final call = widget.call;
    final room = call.room;
    if (room == null) return _CenteredStatus(title: call.remoteDisplayName, subtitle: 'Connecting…');
    return Stack(
      fit: StackFit.expand,
      children: [
        OpenRTCRoomView(
          room: room,
          title: call.remoteDisplayName,
          startedAt: call.connectedAt,
          waitingText: call.status == CallStatus.active ? 'Connecting media…' : 'Connecting…',
          ringing: call.isGroup ? [for (final c in call.ringingCallees) (c.identity, c.displayName, c.state == CalleeState.ringing)] : const [],
          onAddPeople: () => setState(() => _adding = true),
          onHangup: () => unawaited(call.hangup()),
        ),
        if (_adding)
          Positioned.fill(
            child: AddPeopleSheet(
              onCancel: () => setState(() => _adding = false),
              onSubmit: (ids) async {
                await call.addParticipants(ids);
                if (mounted) setState(() => _adding = false);
              },
            ),
          ),
      ],
    );
  }
}

/// "Add people" bottom sheet. Self-contained (own Overlay/Localizations) so it also works when the
/// call overlay sits above `MaterialApp`.
class AddPeopleSheet extends StatefulWidget {
  const AddPeopleSheet({super.key, required this.onSubmit, required this.onCancel});
  final Future<void> Function(List<String> identities) onSubmit;
  final VoidCallback onCancel;

  @override
  State<AddPeopleSheet> createState() => _AddPeopleSheetState();
}

class _AddPeopleSheetState extends State<AddPeopleSheet> {
  final _controller = TextEditingController();
  final _overlayKey = GlobalKey<OverlayState>();
  late final OverlayEntry _entry = OverlayEntry(builder: _buildSheet);
  String? _error;
  bool _busy = false;

  @override
  void setState(VoidCallback fn) {
    super.setState(fn);
    _entry.markNeedsBuild();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final ids = _controller.text.split(RegExp(r'[,\s]+')).where((s) => s.isNotEmpty).toList();
    if (ids.isEmpty) {
      setState(() => _error = 'Enter at least one user ID.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSubmit(ids);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = e is OpenRTCException ? e.message : 'Could not add people.';
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    // TextField needs an Overlay and MaterialLocalizations; provide them when above MaterialApp.
    Widget sheet = Overlay(key: _overlayKey, initialEntries: [_entry]);
    if (Localizations.maybeLocaleOf(context) == null) {
      sheet = Localizations(
        locale: const Locale('en'),
        delegates: const [DefaultMaterialLocalizations.delegate, DefaultWidgetsLocalizations.delegate],
        child: sheet,
      );
    }
    return sheet;
  }

  Widget _buildSheet(BuildContext context) {
    return GestureDetector(
      onTap: widget.onCancel,
      child: ColoredBox(
        color: Colors.black54,
        child: Align(
          alignment: Alignment.bottomCenter,
          child: GestureDetector(
            onTap: () {},
            child: Container(
              constraints: const BoxConstraints(maxWidth: 440),
              padding: EdgeInsets.fromLTRB(20, 20, 20, 20 + MediaQuery.viewInsetsOf(context).bottom + MediaQuery.paddingOf(context).bottom),
              decoration: const BoxDecoration(
                color: Color(0xFF111827),
                borderRadius: BorderRadius.vertical(top: Radius.circular(22)),
              ),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Add people', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: Colors.white)),
                  const SizedBox(height: 6),
                  const Text('They will get an incoming call and can join this call.', style: TextStyle(color: Colors.white60)),
                  const SizedBox(height: 14),
                  TextField(
                    key: const Key('openrtc-add-input'),
                    controller: _controller,
                    autofocus: true,
                    autocorrect: false,
                    textInputAction: TextInputAction.send,
                    onSubmitted: (_) => _submit(),
                    style: const TextStyle(color: Colors.white),
                    decoration: InputDecoration(
                      hintText: 'User IDs, e.g. carol, dave',
                      filled: true,
                      fillColor: const Color(0xFF1F2937),
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12), borderSide: BorderSide.none),
                      errorText: _error,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Row(children: [
                    Expanded(
                      child: TextButton(
                        onPressed: widget.onCancel,
                        style: TextButton.styleFrom(backgroundColor: const Color(0xFF374151), foregroundColor: Colors.white, padding: const EdgeInsets.all(14)),
                        child: const Text('Cancel'),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextButton(
                        key: const Key('openrtc-add-submit'),
                        onPressed: _busy ? null : _submit,
                        style: TextButton.styleFrom(backgroundColor: Colors.green, foregroundColor: Colors.white, padding: const EdgeInsets.all(14)),
                        child: Text(_busy ? 'Ringing…' : 'Ring'),
                      ),
                    ),
                  ]),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Group grid + local preview + controls for a [Room]. Usable without the calling layer.
///
/// When someone shares their screen it is shown large ("spotlight") with the participants in a strip.
class OpenRTCRoomView extends StatelessWidget {
  const OpenRTCRoomView({
    super.key,
    required this.room,
    this.onHangup,
    this.title,
    this.startedAt,
    this.waitingText = 'Waiting for others to join…',
    this.ringing = const [],
    this.onAddPeople,
  });

  final Room room;
  final VoidCallback? onHangup;
  final String? title;
  final DateTime? startedAt;
  final String waitingText;

  /// Invited people not in the room yet: (identity, display name, device ringing). Shown as tiles.
  final List<(String, String, bool)> ringing;

  /// Shows an "add people" button when set.
  final VoidCallback? onAddPeople;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: room,
      builder: (context, _) {
        final remotes = room.participants.values.toList();
        final inRoom = {for (final p in remotes) p.identity};
        final pending = ringing.where((r) => !inRoom.contains(r.$1)).toList();
        final local = room.localParticipant;
        final presenter = remotes.where((p) => p.screenTrack != null).lastOrNull;
        final top = MediaQuery.paddingOf(context).top;

        final Widget body;
        if (presenter != null) {
          body = _ScreenSpotlight(presenter: presenter, participants: remotes, pending: pending);
        } else if (remotes.isEmpty && pending.isEmpty) {
          body = _CenteredStatus(title: title ?? room.name, subtitle: waitingText);
        } else {
          body = Padding(
            padding: EdgeInsets.only(top: remotes.length + pending.length > 1 ? top + 56 : 0, bottom: remotes.length + pending.length > 1 ? 104 + MediaQuery.paddingOf(context).bottom : 0),
            child: _Grid(participants: remotes, pending: pending),
          );
        }
        return Stack(
          fit: StackFit.expand,
          children: [
            body,
            Positioned(
              right: 16,
              top: top + 64,
              width: 110,
              height: 160,
              child: ClipRRect(borderRadius: BorderRadius.circular(12), child: ParticipantTile(participant: local)),
            ),
            if (title != null || startedAt != null)
              Positioned(
                left: 16,
                top: top + 16,
                right: 16,
                child: Align(alignment: Alignment.centerLeft, child: _TitleChip(title: title, startedAt: startedAt, state: room.state)),
              ),
            if (local.isScreenShareEnabled)
              Positioned(
                top: top + 60,
                left: 0,
                right: 0,
                child: Center(
                  child: _SharingBanner(onStop: () => unawaited(local.setScreenShareEnabled(false))),
                ),
              ),
            Positioned(left: 0, right: 0, bottom: 0, child: _Controls(room: room, onHangup: onHangup, onAddPeople: onAddPeople)),
          ],
        );
      },
    );
  }
}

class _SharingBanner extends StatelessWidget {
  const _SharingBanner({required this.onStop});
  final VoidCallback onStop;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 4, 4, 4),
      decoration: BoxDecoration(color: const Color(0xEE2563EB), borderRadius: BorderRadius.circular(999)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.screen_share, size: 16, color: Colors.white),
        const SizedBox(width: 8),
        const Text("You're sharing your screen", style: TextStyle(color: Colors.white)),
        const SizedBox(width: 8),
        TextButton(
          key: const Key('openrtc-stop-share'),
          onPressed: onStop,
          style: TextButton.styleFrom(
            backgroundColor: Colors.white,
            foregroundColor: const Color(0xFF1D4ED8),
            shape: const StadiumBorder(),
            minimumSize: const Size(0, 32),
            padding: const EdgeInsets.symmetric(horizontal: 12),
          ),
          child: const Text('Stop'),
        ),
      ]),
    );
  }
}

/// Shared screen large, everyone else in a strip (bottom on phones, right side on wide screens).
class _ScreenSpotlight extends StatelessWidget {
  const _ScreenSpotlight({required this.presenter, required this.participants, required this.pending});
  final RemoteParticipant presenter;
  final List<RemoteParticipant> participants;
  final List<(String, String, bool)> pending;

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    return LayoutBuilder(builder: (context, c) {
      final wide = c.maxWidth >= 900;
      final screen = ClipRRect(
        borderRadius: BorderRadius.circular(14),
        child: ColoredBox(
          color: Colors.black,
          child: Stack(fit: StackFit.expand, children: [
            OpenRTCVideoView(presenter.screenTrack!, fit: RTCVideoViewObjectFit.RTCVideoViewObjectFitContain),
            Positioned(left: 10, bottom: 10, child: _Label(text: '${presenter.displayName} is presenting')),
          ]),
        ),
      );
      final tiles = [
        for (final p in participants) ParticipantTile(participant: p, key: ValueKey(p.peerId)),
        for (final r in pending) _PendingTile(name: r.$2, ringing: r.$3, key: ValueKey('pending-${r.$1}')),
      ];
      final strip = ListView.separated(
        scrollDirection: wide ? Axis.vertical : Axis.horizontal,
        itemCount: tiles.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8, height: 8),
        itemBuilder: (_, i) => SizedBox(
          width: wide ? 220 : 150,
          height: wide ? 136 : 104,
          child: ClipRRect(borderRadius: BorderRadius.circular(12), child: tiles[i]),
        ),
      );
      return Padding(
        padding: EdgeInsets.fromLTRB(8, top + 56, 8, 104 + MediaQuery.paddingOf(context).bottom),
        child: wide
            ? Row(children: [Expanded(child: screen), const SizedBox(width: 8), SizedBox(width: 220, child: strip)])
            : Column(children: [Expanded(child: screen), const SizedBox(height: 8), SizedBox(height: 104, child: strip)]),
      );
    });
  }
}

class _Grid extends StatelessWidget {
  const _Grid({required this.participants, this.pending = const []});
  final List<RemoteParticipant> participants;
  final List<(String, String, bool)> pending;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(builder: (context, c) {
      final n = participants.length + pending.length;
      final wide = c.maxWidth > c.maxHeight;
      final cols = n <= 1 ? 1 : (n == 2 ? (wide ? 2 : 1) : (n <= 4 ? 2 : (wide ? 3 : 2)));
      final rows = (n / cols).ceil();
      final gap = n > 1 ? 8.0 : 0.0;
      return GridView.count(
        physics: const NeverScrollableScrollPhysics(),
        padding: EdgeInsets.symmetric(horizontal: gap),
        crossAxisCount: cols,
        mainAxisSpacing: gap,
        crossAxisSpacing: gap,
        childAspectRatio: ((c.maxWidth - gap * (cols + 1)) / cols) / ((c.maxHeight - gap * (rows - 1)) / rows),
        children: [
          for (final p in participants)
            ClipRRect(borderRadius: BorderRadius.circular(n > 1 ? 14 : 0), child: ParticipantTile(participant: p, key: ValueKey(p.peerId))),
          for (final r in pending)
            ClipRRect(borderRadius: BorderRadius.circular(14), child: _PendingTile(name: r.$2, ringing: r.$3, key: ValueKey('pending-${r.$1}'))),
        ],
      );
    });
  }
}

/// Someone invited to the call whose phone is still ringing.
class _PendingTile extends StatelessWidget {
  const _PendingTile({super.key, required this.name, required this.ringing});
  final String name;
  final bool ringing;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: const Color(0xFF161B22),
      child: Stack(fit: StackFit.expand, children: [
        Center(
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Opacity(opacity: 0.6, child: _Avatar(name: name, size: 56)),
            const SizedBox(height: 8),
            Text(ringing ? 'Ringing…' : 'Calling…', style: const TextStyle(color: Colors.white60, fontSize: 13)),
          ]),
        ),
        Positioned(left: 6, bottom: 6, child: _Label(text: name)),
      ]),
    );
  }
}

class _Label extends StatelessWidget {
  const _Label({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(999)),
      child: Text(text, style: const TextStyle(fontSize: 12, color: Colors.white)),
    );
  }
}

/// Video (or avatar) of one participant with name + mute indicator.
class ParticipantTile extends StatelessWidget {
  const ParticipantTile({super.key, required this.participant});
  final Participant participant;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: participant,
      builder: (context, _) {
        final cam = participant.cameraTrack;
        final showVideo = cam != null && participant.isCameraEnabled;
        return Container(
          decoration: BoxDecoration(
            color: const Color(0xFF1E242B),
            border: Border.all(color: participant.isSpeaking ? Colors.tealAccent : Colors.transparent, width: 2),
          ),
          child: Stack(
            fit: StackFit.expand,
            children: [
              if (showVideo) OpenRTCVideoView(cam) else Center(child: _Avatar(name: participant.displayName, size: 64)),
              Positioned(
                left: 6,
                bottom: 6,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(4)),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    if (!participant.isMicrophoneEnabled) const Icon(Icons.mic_off, size: 14, color: Colors.redAccent),
                    Text(participant is LocalParticipant ? 'You' : participant.displayName,
                        style: const TextStyle(fontSize: 12, color: Colors.white)),
                  ]),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _Controls extends StatefulWidget {
  const _Controls({required this.room, this.onHangup, this.onAddPeople});
  final Room room;
  final VoidCallback? onHangup;
  final VoidCallback? onAddPeople;

  @override
  State<_Controls> createState() => _ControlsState();
}

class _ControlsState extends State<_Controls> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() f) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await f();
    } catch (e) {
      debugPrint('[openrtc] control failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final lp = widget.room.localParticipant;
    final isMobile = !kIsWeb && (defaultTargetPlatform == TargetPlatform.android || defaultTargetPlatform == TargetPlatform.iOS);
    List<Widget> buttons(double size) => [
            _RoundButton(
              size: size,
              key: const Key('openrtc-mic'),
              icon: lp.isMicrophoneEnabled ? Icons.mic : Icons.mic_off,
              color: lp.isMicrophoneEnabled ? Colors.white24 : Colors.white,
              iconColor: lp.isMicrophoneEnabled ? Colors.white : Colors.black,
              onPressed: () => _run(() => lp.setMicrophoneEnabled(!lp.isMicrophoneEnabled)),
            ),
            _RoundButton(
              size: size,
              key: const Key('openrtc-camera'),
              icon: lp.isCameraEnabled ? Icons.videocam : Icons.videocam_off,
              color: lp.isCameraEnabled ? Colors.white24 : Colors.white,
              iconColor: lp.isCameraEnabled ? Colors.white : Colors.black,
              onPressed: () => _run(() => lp.setCameraEnabled(!lp.isCameraEnabled)),
            ),
            if (lp.findTrack(TrackSource.camera) != null)
              _RoundButton(
                size: size,
                key: const Key('openrtc-flip'),
                icon: Icons.cameraswitch,
                color: Colors.white24,
                onPressed: () => _run(lp.switchCamera),
              ),
            if (isMobile)
              _RoundButton(
                size: size,
                key: const Key('openrtc-speaker'),
                icon: OpenRTCAudio.speakerOn ? Icons.volume_up : Icons.hearing,
                color: OpenRTCAudio.speakerOn ? Colors.white : Colors.white24,
                iconColor: OpenRTCAudio.speakerOn ? Colors.black : Colors.white,
                onPressed: () => _run(() => OpenRTCAudio.setSpeakerphone(!OpenRTCAudio.speakerOn)),
              ),
            if (canShareScreen)
              _RoundButton(
                size: size,
                key: const Key('openrtc-screen'),
                icon: lp.isScreenShareEnabled ? Icons.stop_screen_share : Icons.screen_share,
                color: lp.isScreenShareEnabled ? const Color(0xFF3B82F6) : Colors.white24,
                onPressed: () => _run(() => lp.setScreenShareEnabled(!lp.isScreenShareEnabled)),
              ),
            if (widget.onAddPeople != null)
              _RoundButton(
                size: size,
                key: const Key('openrtc-add'),
                icon: Icons.person_add_alt_1,
                color: Colors.white24,
                onPressed: widget.onAddPeople!,
              ),
            if (widget.onHangup != null)
              _RoundButton(
                size: size,
                key: const Key('openrtc-hangup'),
                icon: Icons.call_end,
                color: Colors.red,
                onPressed: widget.onHangup!,
              ),
          ];
    // One row that scales down on narrow screens (so overlays can reserve a fixed height).
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
        child: LayoutBuilder(builder: (context, c) {
          const spacing = 12.0;
          final n = buttons(64).length;
          final size = ((c.maxWidth - spacing * (n - 1)) / n).clamp(40.0, 64.0);
          final row = buttons(size);
          return Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              for (var i = 0; i < row.length; i++) ...[if (i > 0) const SizedBox(width: spacing), row[i]],
            ],
          );
        }),
      ),
    );
  }
}


class _TitleChip extends StatefulWidget {
  const _TitleChip({this.title, this.startedAt, required this.state});
  final String? title;
  final DateTime? startedAt;
  final RoomState state;

  @override
  State<_TitleChip> createState() => _TitleChipState();
}

class _TitleChipState extends State<_TitleChip> {
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = widget.startedAt;
    String? duration;
    if (s != null) {
      final d = DateTime.now().difference(s);
      duration = '${d.inMinutes.toString().padLeft(2, '0')}:${(d.inSeconds % 60).toString().padLeft(2, '0')}';
    }
    final status = widget.state == RoomState.disconnected ? 'Disconnected' : duration;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(color: Colors.black54, borderRadius: BorderRadius.circular(8)),
      child: Text([if (widget.title != null) widget.title!, if (status != null) status].join('  ·  '),
          style: const TextStyle(color: Colors.white)),
    );
  }
}

class _CenteredStatus extends StatelessWidget {
  const _CenteredStatus({required this.title, required this.subtitle});
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        _Avatar(name: title, size: 96),
        const SizedBox(height: 16),
        Text(title, style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 6),
        Text(subtitle, style: const TextStyle(color: Colors.white70)),
      ]),
    );
  }
}

class _Avatar extends StatelessWidget {
  const _Avatar({required this.name, required this.size});
  final String name;
  final double size;

  @override
  Widget build(BuildContext context) {
    final initials = name.trim().isEmpty
        ? '?'
        : name.trim().split(RegExp(r'\s+')).take(2).map((w) => w.characters.first.toUpperCase()).join();
    final hue = (name.hashCode % 360).abs().toDouble();
    return CircleAvatar(
      radius: size / 2,
      backgroundColor: HSLColor.fromAHSL(1, hue, 0.45, 0.4).toColor(),
      child: Text(initials, style: TextStyle(fontSize: size / 2.6, color: Colors.white)),
    );
  }
}

class _RoundButton extends StatelessWidget {
  const _RoundButton({super.key, required this.icon, required this.color, required this.onPressed, this.label, this.iconColor, this.size = 64});
  final double size;
  final IconData icon;
  final Color color;
  final Color? iconColor;
  final VoidCallback onPressed;
  final String? label;

  @override
  Widget build(BuildContext context) {
    final button = RawMaterialButton(
      onPressed: onPressed,
      shape: const CircleBorder(),
      fillColor: color,
      constraints: BoxConstraints.tightFor(width: size, height: size),
      child: Icon(icon, color: iconColor ?? Colors.white, size: size * 0.44),
    );
    if (label == null) return button;
    return Column(mainAxisSize: MainAxisSize.min, children: [
      button,
      const SizedBox(height: 8),
      Text(label!, style: const TextStyle(color: Colors.white70)),
    ]);
  }
}
