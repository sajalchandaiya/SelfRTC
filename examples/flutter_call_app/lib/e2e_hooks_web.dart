// Automation hooks for the Flutter-web e2e test (test_e2e/flutter_web_call.test.mjs).
import 'dart:convert';
import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:openrtc_flutter/openrtc_flutter.dart';
import 'package:web/web.dart' as web;

void installE2eError(String error) {
  web.window.setProperty('openrtcFlutterError'.toJS, error.toJS);
}

/// Hooks for the calling layer (`?calls=1` mode).
void installCallHooks() {
  final w = web.window;
  Call? current() => OpenRTC.calls.current;
  w.setProperty(
    'openrtcFlutterCalls'.toJS,
    (() => jsonEncode({
          'session': OpenRTC.sessionState.value.name,
          'calls': [
            for (final c in OpenRTC.calls.calls)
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
  OpenRTC.calls.onEnded.listen((c) => ended.add({'id': c.id, 'endReason': c.endReason, 'direction': c.direction.name}));
  w.setProperty('openrtcFlutterEndedCalls'.toJS, (() => jsonEncode(ended).toJS).toJS);
  w.setProperty(
    'openrtcFlutterInvite'.toJS,
    ((JSString to, JSBoolean video) =>
        OpenRTC.calls.invite(to: [to.toDart], video: video.toDart).then((c) => c.id.toJS).toJS).toJS,
  );
  w.setProperty('openrtcFlutterAccept'.toJS, (() => current()!.accept().then((_) => true.toJS).toJS).toJS);
  w.setProperty('openrtcFlutterReject'.toJS, (() => current()!.reject().then((_) => true.toJS).toJS).toJS);
  w.setProperty(
    'openrtcFlutterAdd'.toJS,
    ((JSString ids) => current()!.addParticipants(ids.toDart.split(',')).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty(
    'openrtcFlutterShareScreen'.toJS,
    ((JSBoolean on) => current()!.room!.localParticipant.setScreenShareEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty('openrtcFlutterHangup'.toJS, (() => current()!.end().then((_) => true.toJS).toJS).toJS);
  w.setProperty(
    'openrtcFlutterCallStats'.toJS,
    (() => _stats(current()!.room!).then((s) => s.toJS).toJS).toJS,
  );
}

void installE2eHooks(Room room) {
  final w = web.window;
  // Room state as JSON.
  w.setProperty('openrtcFlutterState'.toJS, (() => jsonEncode(room.describe()).toJS).toJS);
  // Inbound media stats (receive transport) as JSON, async.
  w.setProperty(
    'openrtcFlutterStats'.toJS,
    (() => _stats(room).then((s) => s.toJS).toJS).toJS,
  );
  w.setProperty(
    'openrtcFlutterSetMic'.toJS,
    ((JSBoolean on) => room.localParticipant.setMicrophoneEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty(
    'openrtcFlutterSetCamera'.toJS,
    ((JSBoolean on) => room.localParticipant.setCameraEnabled(on.toDart).then((_) => true.toJS).toJS).toJS,
  );
  w.setProperty('openrtcFlutterLeave'.toJS, (() => room.leave().then((_) => true.toJS).toJS).toJS);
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
