// Compares the Dart mediasoup-client port against fixtures produced by the JS
// implementation (see tool/gen_fixtures.mjs). Inputs come from mediasoup-client's
// fake parameters, real headless-Chromium SDP offers and a real mediasoup router.
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:selfrtc_flutter/src/mediasoup/h264.dart' as h264;
import 'package:selfrtc_flutter/src/mediasoup/ortc.dart' as ortc;
import 'package:selfrtc_flutter/src/mediasoup/sdp/common_utils.dart' as common;
import 'package:selfrtc_flutter/src/mediasoup/sdp/remote_media_section.dart';
import 'package:selfrtc_flutter/src/mediasoup/sdp/remote_sdp.dart';
import 'package:selfrtc_flutter/src/mediasoup/sdp/unified_plan_utils.dart' as unified;
import 'package:selfrtc_flutter/src/mediasoup/utils.dart';
import 'package:sdp_transform/sdp_transform.dart' as sdp_transform;

Map<String, dynamic> fixture(String name) =>
    jsonDecode(File('test/fixtures/$name').readAsStringSync()) as Map<String, dynamic>;

Json j(dynamic v) => deepClone((v as Map).cast<String, dynamic>());

/// JSON round-trip (drops nulls like JS undefined) so deep equality is meaningful.
dynamic norm(dynamic v) => jsonDecode(jsonEncode(stripNulls(v)));

void expectJson(dynamic actual, dynamic expected, [String? reason]) =>
    expect(norm(actual), equals(norm(expected)), reason: reason);

Json nativeCapsFromSdp(String sdp) {
  final caps = common.extractRtpCapabilities(sdp_transform.parse(sdp));
  ortc.validateAndNormalizeRtpCapabilities(caps);
  addNackSupportForOpus(caps);
  return caps;
}

void addNackSupportForOpus(Json caps) {
  for (final codec in (caps['codecs'] as List).cast<Json>()) {
    final mime = (codec['mimeType'] as String).toLowerCase();
    if ((mime == 'audio/opus' || mime == 'audio/multiopus') &&
        !(codec['rtcpFeedback'] as List).any((fb) => fb['type'] == 'nack' && !truthy(fb['parameter']))) {
      (codec['rtcpFeedback'] as List).add({'type': 'nack'});
    }
  }
}

ProducerCodecOptions codecOptionsFrom(Map<String, dynamic> m) => ProducerCodecOptions(
      opusStereo: m['opusStereo'] as bool?,
      opusDtx: m['opusDtx'] as bool?,
      opusFec: m['opusFec'] as bool?,
      videoGoogleStartBitrate: m['videoGoogleStartBitrate'] as int?,
    );

void checkOrtcCase(Map<String, dynamic> f) {
  final input = f['input'] as Map<String, dynamic>;
  final prefer = input['preferLocalCodecsOrder'] as bool;
  final router = j(input['routerCaps']);
  ortc.validateAndNormalizeRtpCapabilities(router);
  expectJson(router, f['normalizedRouter'], 'normalized router caps');
  final native = j(input['nativeCaps']);
  ortc.validateAndNormalizeRtpCapabilities(native);
  expectJson(native, f['normalizedNative'], 'normalized native caps');

  final recvExt = ortc.getExtendedRtpCapabilities(deepClone(native), deepClone(router), false);
  expectJson(recvExt, f['recvExtended'], 'recv extended');
  final recvCaps = ortc.getRecvRtpCapabilities(recvExt);
  ortc.validateAndNormalizeRtpCapabilities(recvCaps);
  expectJson(recvCaps, f['recvCaps'], 'recv caps');

  final sendExt = ortc.getExtendedRtpCapabilities(deepClone(native), deepClone(router), prefer);
  expectJson(sendExt, f['sendExtended'], 'send extended');
  final sendCaps = ortc.getSendRtpCapabilities(sendExt);
  ortc.validateAndNormalizeRtpCapabilities(sendCaps);
  expectJson(sendCaps, f['sendCaps'], 'send caps');
  expect(ortc.canSend('audio', sendCaps), f['canSend']['audio']);
  expect(ortc.canSend('video', sendCaps), f['canSend']['video']);

  for (final kind in ['audio', 'video']) {
    final exp = f['sending'][kind] as Map<String, dynamic>;
    final ext = deepClone(sendExt);
    final sending = ortc.getSendingRtpParameters(kind, ext);
    final remote = ortc.getSendingRemoteRtpParameters(kind, ext);
    expectJson(sending, exp['sending'], '$kind sending');
    expectJson(remote, exp['remote'], '$kind sending remote');
    final codecs = (sending['codecs'] as List).cast<Json>();
    final remoteCodecs = (remote['codecs'] as List).cast<Json>();
    expectJson(codecs.isEmpty ? [] : ortc.reduceCodecs(codecs), exp['reduced'], '$kind reduced');
    expectJson(remoteCodecs.isEmpty ? [] : ortc.reduceCodecs(remoteCodecs), exp['reducedRemote'], '$kind reducedRemote');
  }
}

void main() {
  group('h264-profile-level-id', () {
    final f = fixture('h264.json');
    test('parse / toString', () {
      for (final c in (f['parse'] as List).cast<Map<String, dynamic>>()) {
        final p = h264.parseProfileLevelId(c['id']);
        final r = c['result'] as Map<String, dynamic>?;
        if (r == null) {
          expect(p, isNull, reason: c['id'] as String);
        } else {
          expect(p, isNotNull, reason: c['id'] as String);
          expect(p!.profile.index + 1, r['profile'], reason: c['id'] as String);
          expect(p.level, r['level'], reason: c['id'] as String);
          expect(h264.profileLevelIdToString(p), r['str'], reason: c['id'] as String);
        }
      }
    });
    test('isSameProfile / answer', () {
      for (final c in (f['answer'] as List).cast<Map<String, dynamic>>()) {
        final a = j(c['local']);
        final b = j(c['remote']);
        expect(h264.isSameProfile(a, b), c['sameProfile']);
        final r = c['result'] as Map<String, dynamic>;
        if (r['error'] == true) {
          expect(() => h264.generateProfileLevelIdStringForAnswer(a, b), throwsArgumentError);
        } else {
          expect(h264.generateProfileLevelIdStringForAnswer(a, b), r['ok']);
        }
      }
    });
  });

  group('ortc (mediasoup-client fake parameters)', () {
    test('remote codec order', () {
      final f = fixture('ortc_fake.json');
      checkOrtcCase(f);
      final recvCaps = j(f['recvCaps']);
      for (final c in (f['canReceive'] as List).cast<Map<String, dynamic>>()) {
        expect(ortc.canReceive(j(c['rtpParameters']), recvCaps), c['result'], reason: c['mime'] as String);
      }
    });
    test('prefer local codec order', () => checkOrtcCase(fixture('ortc_fake_prefer_local.json')));
  });

  group('real Chromium SDP + real mediasoup router', () {
    final f = fixture('chrome_flow.json');
    final chrome = f['chrome'] as Map<String, dynamic>;

    test('extractRtpCapabilities from Chrome offers', () {
      expectJson(nativeCapsFromSdp(chrome['sendonly'] as String), f['nativeSendCaps']);
      expectJson(nativeCapsFromSdp(chrome['recvonly'] as String), f['nativeRecvCaps']);
    });

    test('Device.load equivalent (ortc with real router caps)', () {
      checkOrtcCase(f['ortc'] as Map<String, dynamic>);
      final router = j(f['routerCaps']);
      ortc.validateAndNormalizeRtpCapabilities(router);
      final recvExt = ortc.getExtendedRtpCapabilities(nativeCapsFromSdp(chrome['recvonly'] as String), router, false);
      final recvCaps = ortc.getRecvRtpCapabilities(recvExt);
      ortc.validateAndNormalizeRtpCapabilities(recvCaps);
      expectJson(recvCaps, f['recvCaps']);
    });

    test('send flow: audio + simulcast video answers are identical to JS', () {
      final send = f['send'] as Map<String, dynamic>;
      final remote = send['remote'] as Map<String, dynamic>;
      final router = j((f['ortc'] as Map)['normalizedRouter']);
      final remoteSdp = RemoteSdp(
        iceParameters: j(remote['iceParameters']),
        iceCandidates: (remote['iceCandidates'] as List).map(j).toList(),
        dtlsParameters: j(remote['dtlsParameters']),
      );
      var first = true;
      for (final step in (send['steps'] as List).cast<Map<String, dynamic>>()) {
        final kind = step['kind'] as String;
        final idx = remoteSdp.getNextMediaSectionIdx();
        expectJson({'idx': idx.idx, 'reuseMid': idx.reuseMid}, step['mediaSectionIdx']);
        final created = sdp_transform.parse(step['createdOffer'] as String);
        if (hasExtmapAllowMixed(created)) remoteSdp.setSessionExtmapAllowMixed();
        final native = nativeCapsFromSdp(step['createdOffer'] as String);
        final sendExt = deepClone(ortc.getExtendedRtpCapabilities(native, deepClone(router), false));
        final sending = ortc.getSendingRtpParameters(kind, sendExt);
        sending['codecs'] = ortc.reduceCodecs((sending['codecs'] as List).cast<Json>());
        final sendingRemote = ortc.getSendingRemoteRtpParameters(kind, sendExt);
        sendingRemote['codecs'] = ortc.reduceCodecs((sendingRemote['codecs'] as List).cast<Json>());
        if (first) {
          final dtls = common.extractDtlsParameters(created)..['role'] = 'client';
          expectJson(dtls, step['dtls']);
          remoteSdp.updateDtlsRole('server');
          first = false;
        }
        sending['mid'] = step['mid'];
        final local = sdp_transform.parse(step['localSdp'] as String);
        final offerMediaObject = (local['media'] as List)[idx.idx] as Map<String, dynamic>;
        (sending['rtcp'] as Map)['cname'] = common.getCname(offerMediaObject);
        sending['msid'] = '${chrome['sendStreamId']} ${step['trackId']}';
        if (step['encodings'] == null) {
          sending['encodings'] =
              unified.getRtpEncodings(offerMediaObject: offerMediaObject, codecs: sending['codecs'] as List);
        } else {
          sending['encodings'] = deepClone(step['encodings']);
        }
        remoteSdp.send(
          offerMediaObject: offerMediaObject,
          reuseMid: idx.reuseMid,
          offerRtpParameters: sending,
          answerRtpParameters: sendingRemote,
          codecOptions: codecOptionsFrom(step['codecOptions'] as Map<String, dynamic>),
        );
        final answer = remoteSdp.getSdp();
        ortc.validateAndNormalizeRtpParameters(sending);
        expectJson(sending, step['sendingRtpParameters'], '$kind sendingRtpParameters (sent to server)');
        expectJson(sendingRemote, step['sendingRemoteRtpParameters'], '$kind sendingRemoteRtpParameters');
        expect(answer, step['answer'], reason: '$kind SDP answer');
      }
      final videoMid = (send['steps'] as List)[1]['mid'] as String;
      remoteSdp.pauseMediaSection(videoMid);
      expect(remoteSdp.getSdp(), send['pausedSdp']);
      remoteSdp.resumeSendingMediaSection(videoMid);
      remoteSdp.closeMediaSection(videoMid);
      expect(remoteSdp.getSdp(), send['closedSdp']);
    });

    test('receive flow: offers built from real consumer parameters are identical to JS', () {
      final recv = f['recv'] as Map<String, dynamic>;
      final remote = recv['remote'] as Map<String, dynamic>;
      final recvCaps = j(f['recvCaps']);
      final remoteSdp = RemoteSdp(
        iceParameters: j(remote['iceParameters']),
        iceCandidates: (remote['iceCandidates'] as List).map(j).toList(),
        dtlsParameters: j(remote['dtlsParameters']),
      );
      final steps = (recv['steps'] as List).cast<Map<String, dynamic>>();
      for (final step in steps) {
        final rtp = j(step['rtpParameters']);
        expect(ortc.canReceive(deepClone(rtp), recvCaps), step['canReceive']);
        ortc.validateAndNormalizeRtpParameters(rtp);
        remoteSdp.receive(
          mid: step['localId'] as String,
          kind: step['kind'] as String,
          offerRtpParameters: rtp,
          streamId: step['streamId'] as String,
          trackId: step['consumerId'] as String,
        );
        expect(remoteSdp.getSdp(), step['offer'], reason: '${step['kind']} offer');
      }
      remoteSdp.closeMediaSection(steps[1]['localId'] as String);
      expect(remoteSdp.getSdp(), recv['closedSdp']);
      final reuse = j(steps[1]['rtpParameters']);
      ortc.validateAndNormalizeRtpParameters(reuse);
      remoteSdp.receive(mid: '9', kind: 'video', offerRtpParameters: reuse, streamId: 's', trackId: 't');
      expect(remoteSdp.getSdp(), recv['reusedSdp']);

      // applyCodecParameters on Chrome's real answer + DTLS extraction.
      final answer = sdp_transform.parse(recv['chromeAnswer'] as String);
      for (final step in steps) {
        final m = (answer['media'] as List).cast<Map<String, dynamic>>().firstWhere((m) => m['mid'].toString() == step['localId']);
        final rtp = j(step['rtpParameters']);
        ortc.validateAndNormalizeRtpParameters(rtp);
        common.applyCodecParameters(offerRtpParameters: rtp, answerMediaObject: m);
      }
      // The two sdp-transform libraries differ on unrelated session lines (e.g. Chrome's
      // "a=msid-semantic: WMS"), so compare the munged fmtp lines per m= section.
      final expected = sdp_transform.parse(recv['mungedAnswer'] as String);
      for (var i = 0; i < (answer['media'] as List).length; i++) {
        expectJson((answer['media'] as List)[i]['fmtp'], (expected['media'] as List)[i]['fmtp'], 'answer fmtp m=$i');
      }
      expectJson(common.extractDtlsParameters(answer), recv['answerDtls']);
    });
  });
}
