// Automation hooks for the Flutter-web e2e test (test_e2e/flutter_web_call.test.mjs).
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:selfrtc_flutter/selfrtc_flutter.dart';
import 'package:web/web.dart' as web;

void installE2eError(String error) {
  web.window.setProperty('selfrtcFlutterError'.toJS, error.toJS);
}

/// Hooks for the calling layer (`?calls=1` mode).
void installCallHooks() {
  final w = web.window;
  Call? current() => SelfRTC.calls.current;
  w.setProperty(
    'selfrtcFlutterCalls'.toJS,
    (() => jsonEncode({
          'session': SelfRTC.sessionState.value.name,
          'calls': [
            for (final c in SelfRTC.calls.calls)
              {
                'id': c.id,
                'status': c.status.name,
                'direction': c.direction.name,
                'endReason': c.endReason,
                'remote': c.remoteDisplayName,
                'isGroup': c.isGroup,
                'callees': [for (final x in c.info.callees) {'identity': x.identity, 'state': x.state.name}],
                'room': c.room?.describe(),
              },
          ],
        }).toJS).toJS,
  );
  final ended = <Map<String, dynamic>>[];
  SelfRTC.calls.onEnded.listen((c) => ended.add({'id': c.id, 'endReason': c.endReason, 'direction': c.direction.name}));
  w.setProperty('selfrtcFlutterEndedCalls'.toJS, (() => jsonEncode(ended).toJS).toJS);
  w.setProperty(
    'selfrtcFlutterInvite'.toJS,
    ((JSString to, JSBoolean video) =>
        SelfRTC.calls.invite(to: [to.toDart], video: video.toDart).then((c) => c.id.toJS).toJS).toJS,
  );
  w.setProperty('selfrtcFlutterAccept'.toJS, (() => current()!.accept().then((_) => true.toJS).toJS).toJS);
  w.setProperty('selfrtcFlutterReject'.toJS, (() => current()!.reject().then((_) => true.toJS).toJS).toJS);
  w.setProperty(
    'selfrtcFlutterAdd'.toJS,
    ((JSString ids) => current()!.addParticipants(ids.toDart.split(',')).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty(
    'selfrtcFlutterShareScreen'.toJS,
    ((JSBoolean on) => current()!.room!.localParticipant.setScreenShareEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty('selfrtcFlutterHangup'.toJS, (() => current()!.end().then((_) => true.toJS).toJS).toJS);
  w.setProperty(
    'selfrtcFlutterCallStats'.toJS,
    (() => _stats(current()!.room!).then((s) => s.toJS).toJS).toJS,
  );
}

void installE2eHooks(Room room) {
  final w = web.window;
  // Room state as JSON.
  w.setProperty('selfrtcFlutterState'.toJS, (() => jsonEncode(room.describe()).toJS).toJS);
  // Inbound media stats (receive transport) as JSON, async.
  w.setProperty(
    'selfrtcFlutterStats'.toJS,
    (() => _stats(room).then((s) => s.toJS).toJS).toJS,
  );
  w.setProperty(
    'selfrtcFlutterSetMic'.toJS,
    ((JSBoolean on) => room.localParticipant.setMicrophoneEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty(
    'selfrtcFlutterSetCamera'.toJS,
    ((JSBoolean on) => room.localParticipant.setCameraEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty('selfrtcFlutterLeave'.toJS, (() => room.leave().then((_) => true.toJS).toJS).toJS);
}

Future<String> _stats(Room room) async {
  final inbound = <Map<String, dynamic>>[];
  for (final r in await room.getStats()) {
    if (r.type != 'inbound-rtp') continue;
    final v = r.values;
    inbound.add({
      'kind': v['kind'] ?? v['mediaType'],
      'packetsReceived': v['packetsReceived'],
      'bytesReceived': v['bytesReceived'],
      'framesDecoded': v['framesDecoded'],
      'frameWidth': v['frameWidth'],
      'frameHeight': v['frameHeight'],
      'totalAudioEnergy': v['totalAudioEnergy'],
      'audioLevel': v['audioLevel'],
    });
  }
  final outbound = <Map<String, dynamic>>[];
  for (final r in await room.getStats(send: true)) {
    if (r.type != 'outbound-rtp') continue;
    final v = r.values;
    outbound.add({'kind': v['kind'] ?? v['mediaType'], 'packetsSent': v['packetsSent'], 'rid': v['rid']});
  }
  return jsonEncode({'inbound': inbound, 'outbound': outbound});
}
