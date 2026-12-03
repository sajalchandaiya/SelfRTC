#!/usr/bin/env node
/**
 * Generates JSON fixtures for the Dart mediasoup-client port tests by running the
 * reference JS implementation (mediasoup-client 3.26) on:
 *   - mediasoup-client's own fake parameters (testFakeParameters), and
 *   - REAL data: SDP offers produced by headless Chromium + RTP capabilities /
 *     consumer parameters produced by a real mediasoup router with the server's codecs.
 *
 * Run from the repo root (needs `npm install` + Playwright Chromium):
 *   node sdks/flutter/tool/gen_fixtures.mjs
 * Output: sdks/flutter/test/fixtures/*.json (committed, so `flutter test` needs no Node).
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const require = createRequire(path.join(repoRoot, 'package.json'));
const msLib = path.join(repoRoot, 'node_modules/mediasoup-client/lib');
const ortc = require(path.join(msLib, 'ortc.js'));
const fake = require(path.join(msLib, 'test/fakeParameters.js'));
const { RemoteSdp } = require(path.join(msLib, 'handlers/sdp/RemoteSdp.js'));
const sdpCommonUtils = require(path.join(msLib, 'handlers/sdp/commonUtils.js'));
const sdpUnifiedPlanUtils = require(path.join(msLib, 'handlers/sdp/unifiedPlanUtils.js'));
const ortcUtils = require(path.join(msLib, 'handlers/ortc/utils.js'));
const h264 = require(path.join(repoRoot, 'node_modules/h264-profile-level-id/lib/index.js'));
const sdpTransform = require('sdp-transform');
const mediasoup = await import(path.join(repoRoot, 'node_modules/mediasoup/node/lib/index.js'));
const { chromium } = await import(path.join(repoRoot, 'node_modules/playwright-core/index.mjs'));

const outDir = path.join(here, '../test/fixtures');
mkdirSync(outDir, { recursive: true });
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const write = (name, data) => {
  writeFileSync(path.join(outDir, name), JSON.stringify(data, null, 2) + '\n');
  console.log('wrote', name);
};

// Server router codecs (keep in sync with server/src/media/codecs.ts).
const mediaCodecs = [
  { kind: 'audio', mimeType: 'audio/opus', clockRate: 48000, channels: 2 },
  { kind: 'video', mimeType: 'video/VP8', clockRate: 90000, parameters: { 'x-google-start-bitrate': 1000 } },
  {
    kind: 'video',
    mimeType: 'video/H264',
    clockRate: 90000,
    parameters: { 'packetization-mode': 1, 'profile-level-id': '42e01f', 'level-asymmetry-allowed': 1, 'x-google-start-bitrate': 1000 },
  },
  { kind: 'video', mimeType: 'video/VP9', clockRate: 90000, parameters: { 'profile-id': 2, 'x-google-start-bitrate': 1000 } },
];

// ---------------------------------------------------------------- h264
{
  const ids = ['42e01f', '42001f', '4d001f', '640c1f', '64001f', 'f4001f', '42f00b', '42100b', '4d100b', '42e00b', '000000', 'zzzzzz', '42e0ff', '58f01f', '58a01f'];
  const pairs = [
    [{ 'profile-level-id': '42e01f', 'level-asymmetry-allowed': 1 }, { 'profile-level-id': '42e034', 'level-asymmetry-allowed': 1 }],
    [{ 'profile-level-id': '42e01f' }, { 'profile-level-id': '42e034' }],
    [{ 'profile-level-id': '42e034' }, { 'profile-level-id': '42e01f' }],
    [{}, {}],
    [{ 'profile-level-id': '42e01f' }, {}],
    [{ 'profile-level-id': '640c1f' }, { 'profile-level-id': '42e01f' }],
    [{ 'profile-level-id': '42f00b' }, { 'profile-level-id': '42e01f' }],
  ];
  write('h264.json', {
    parse: ids.map((id) => {
      const p = h264.parseProfileLevelId(id);
      return { id, result: p ? { profile: p.profile, level: p.level, str: h264.profileLevelIdToString(p) ?? null } : null };
    }),
    answer: pairs.map(([a, b]) => {
      let result;
      try {
        result = { ok: h264.generateProfileLevelIdStringForAnswer(a, b) ?? null };
      } catch (e) {
        result = { error: true };
      }
      return { local: a, remote: b, sameProfile: h264.isSameProfile(a, b), result };
    }),
  });
}

// ------------------------------------------------- ortc with fake parameters
function ortcCase(nativeCaps, routerCaps, preferLocalCodecsOrder = false) {
  const router = clone(routerCaps);
  ortc.validateAndNormalizeRtpCapabilities(router);
  const native = clone(nativeCaps);
  ortc.validateAndNormalizeRtpCapabilities(native);
  const recvExt = ortc.getExtendedRtpCapabilities(clone(native), clone(router), false);
  const recvCaps = ortc.getRecvRtpCapabilities(recvExt);
  ortc.validateAndNormalizeRtpCapabilities(recvCaps);
  const sendExt = ortc.getExtendedRtpCapabilities(clone(native), clone(router), preferLocalCodecsOrder);
  const sendCaps = ortc.getSendRtpCapabilities(sendExt);
  ortc.validateAndNormalizeRtpCapabilities(sendCaps);
  const out = {
    input: { nativeCaps, routerCaps, preferLocalCodecsOrder },
    normalizedRouter: router,
    normalizedNative: native,
    recvExtended: clone(recvExt),
    recvCaps,
    sendExtended: clone(sendExt),
    sendCaps,
    canSend: { audio: ortc.canSend('audio', sendCaps), video: ortc.canSend('video', sendCaps) },
    sending: {},
  };
  for (const kind of ['audio', 'video']) {
    const ext = clone(sendExt);
    const sending = ortc.getSendingRtpParameters(kind, ext);
    const remote = ortc.getSendingRemoteRtpParameters(kind, ext);
    out.sending[kind] = {
      sending: clone(sending),
      remote: clone(remote),
      reduced: sending.codecs.length ? clone(ortc.reduceCodecs(sending.codecs)) : [],
      reducedRemote: remote.codecs.length ? clone(ortc.reduceCodecs(remote.codecs)) : [],
    };
  }
  return out;
}

{
  const routerCaps = fake.generateRouterRtpCapabilities();
  const nativeCaps = fake.generateNativeRtpCapabilities();
  const consumers = ['audio/opus', 'video/VP8', 'video/H264'].map((mime) => {
    const c = fake.generateConsumerRemoteParameters({ codecMimeType: mime });
    return { mime, rtpParameters: c.rtpParameters };
  });
  const base = ortcCase(nativeCaps, routerCaps);
  base.canReceive = consumers.map((c) => ({ ...c, result: ortc.canReceive(clone(c.rtpParameters), base.recvCaps) }));
  write('ortc_fake.json', base);
  write('ortc_fake_prefer_local.json', ortcCase(nativeCaps, routerCaps, true));
}

// ----------------------------------------------- real Chromium + real mediasoup
function findChromium() {
  if (process.env.SELFRTC_CHROMIUM_PATH) return process.env.SELFRTC_CHROMIUM_PATH;
  const cache = path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  for (const dir of readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse()) {
    for (const c of [
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
      'chrome-linux/chrome',
      'chrome-linux64/chrome',
    ]) {
      if (existsSync(path.join(cache, dir, c))) return path.join(cache, dir, c);
    }
  }
  throw new Error('Chromium not found');
}

const browser = await chromium.launch({
  executablePath: findChromium(),
  headless: true,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const page = await (await browser.newContext({ permissions: ['camera', 'microphone'] })).newPage();
// getUserMedia needs a secure context: serve a blank page from localhost.
const http = await import('node:http');
const blank = http.createServer((_, res) => res.end('<html></html>'));
await new Promise((r) => blank.listen(0, '127.0.0.1', r));
await page.goto(`http://localhost:${blank.address().port}/`);
const chrome = await page.evaluate(async () => {
  async function nativeOffer(direction) {
    const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' });
    pc.addTransceiver('audio', { direction });
    pc.addTransceiver('video', { direction, sendEncodings: [{ scalabilityMode: 'L3T3' }] });
    const offer = await pc.createOffer();
    pc.close();
    return offer.sdp;
  }
  window.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  window.pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' });
  window.sendStream = new MediaStream();
  return { sendonly: await nativeOffer('sendonly'), recvonly: await nativeOffer('recvonly'), sendStreamId: window.sendStream.id };
});
// One shared send PeerConnection, exactly like Chrome111.send(): audio, then 3-layer simulcast video.
async function chromeSendOffer(kind, encodings) {
  return page.evaluate(
    async ({ kind, encodings }) => {
      const track = kind === 'audio' ? window.stream.getAudioTracks()[0] : window.stream.getVideoTracks()[0];
      const t = window.pc.addTransceiver(track, { direction: 'sendonly', streams: [window.sendStream], sendEncodings: encodings ?? undefined });
      const offer = await window.pc.createOffer();
      await window.pc.setLocalDescription(offer);
      return { createdOffer: offer.sdp, localSdp: window.pc.localDescription.sdp, mid: t.mid, trackId: track.id, encodings: encodings ?? null };
    },
    { kind, encodings },
  );
}
const setChromeAnswer = (sdp) => page.evaluate((sdp) => window.pc.setRemoteDescription({ type: 'answer', sdp }), sdp);

function chromeNativeCaps(sdp) {
  const caps = sdpCommonUtils.extractRtpCapabilities({ sdpObject: sdpTransform.parse(sdp) });
  ortc.validateAndNormalizeRtpCapabilities(caps);
  ortcUtils.addNackSupportForOpus(caps);
  return caps;
}

const worker = await mediasoup.createWorker({ logLevel: 'error' });
const router = await worker.createRouter({ mediaCodecs });
const routerCaps = clone(router.rtpCapabilities);
const listenInfos = [{ protocol: 'udp', ip: '127.0.0.1' }];
const sendT = await router.createWebRtcTransport({ listenInfos });
const recvT = await router.createWebRtcTransport({ listenInfos });
const remoteParams = (t) => ({ iceParameters: clone(t.iceParameters), iceCandidates: clone(t.iceCandidates), dtlsParameters: clone(t.dtlsParameters) });

// Device.load() equivalent.
const nativeSendCaps = chromeNativeCaps(chrome.sendonly);
const nativeRecvCaps = chromeNativeCaps(chrome.recvonly);
const chromeOrtc = ortcCase(nativeSendCaps, routerCaps);
const recvExt = ortc.getExtendedRtpCapabilities(clone(nativeRecvCaps), clone(chromeOrtc.normalizedRouter), false);
const recvCaps = ortc.getRecvRtpCapabilities(recvExt);
ortc.validateAndNormalizeRtpCapabilities(recvCaps);

// ---- Send flow (Chrome111.send) on a single RemoteSdp, audio then simulcast video.
const sendRemote = remoteParams(sendT);
const remoteSdp = new RemoteSdp({ ...clone(sendRemote) });
const sendSteps = [];
const producers = [];
const SIMULCAST = [
  { active: true, rid: 'r0', scaleResolutionDownBy: 4, maxBitrate: 150000, scalabilityMode: 'L1T3' },
  { active: true, rid: 'r1', scaleResolutionDownBy: 2, maxBitrate: 500000, scalabilityMode: 'L1T3' },
  { active: true, rid: 'r2', scaleResolutionDownBy: 1, maxBitrate: 1500000, scalabilityMode: 'L1T3' },
];
for (const kind of ['audio', 'video']) {
  const info = await chromeSendOffer(kind, kind === 'video' ? SIMULCAST : null);
  const mediaSectionIdx = remoteSdp.getNextMediaSectionIdx();
  const createdOfferObject = sdpTransform.parse(info.createdOffer);
  if (createdOfferObject.extmapAllowMixed) remoteSdp.setSessionExtmapAllowMixed();
  const native = chromeNativeCaps(info.createdOffer);
  const sendExt = clone(ortc.getExtendedRtpCapabilities(native, clone(chromeOrtc.normalizedRouter), false));
  const sending = ortc.getSendingRtpParameters(kind, sendExt);
  sending.codecs = ortc.reduceCodecs(sending.codecs, undefined);
  const sendingRemote = ortc.getSendingRemoteRtpParameters(kind, sendExt);
  sendingRemote.codecs = ortc.reduceCodecs(sendingRemote.codecs, undefined);
  let dtls;
  if (sendSteps.length === 0) {
    dtls = sdpCommonUtils.extractDtlsParameters({ sdpObject: createdOfferObject });
    dtls.role = 'client';
    remoteSdp.updateDtlsRole('server');
  }
  sending.mid = info.mid;
  const localSdpObject = sdpTransform.parse(info.localSdp);
  const offerMediaObject = localSdpObject.media[mediaSectionIdx.idx];
  sending.rtcp.cname = sdpCommonUtils.getCname({ offerMediaObject });
  sending.msid = `${chrome.sendStreamId} ${info.trackId}`;
  const codecOptions = kind === 'audio' ? { opusStereo: false, opusDtx: true, opusFec: true } : { videoGoogleStartBitrate: 1000 };
  if (!info.encodings) {
    sending.encodings = sdpUnifiedPlanUtils.getRtpEncodings({ offerMediaObject, codecs: sending.codecs });
  } else {
    sending.encodings = clone(info.encodings);
  }
  remoteSdp.send({
    offerMediaObject,
    reuseMid: mediaSectionIdx.reuseMid,
    offerRtpParameters: sending,
    answerRtpParameters: sendingRemote,
    codecOptions,
  });
  const answer = remoteSdp.getSdp();
  await setChromeAnswer(answer); // proves Chrome accepts the generated answer
  ortc.validateAndNormalizeRtpParameters(sending);
  const producer = await sendT.produce({ kind, rtpParameters: clone(sending) });
  producers.push(producer);
  sendSteps.push({
    kind,
    mediaSectionIdx: clone(mediaSectionIdx),
    createdOffer: info.createdOffer,
    localSdp: info.localSdp,
    mid: info.mid,
    trackId: info.trackId,
    encodings: info.encodings ?? null,
    codecOptions,
    dtls: dtls ?? null,
    sendingRtpParameters: clone(sending),
    sendingRemoteRtpParameters: clone(sendingRemote),
    answer,
  });
}
// Pause/resume/close on the send side.
remoteSdp.pauseMediaSection(sendSteps[1].mid);
const sendPausedSdp = remoteSdp.getSdp();
remoteSdp.resumeSendingMediaSection(sendSteps[1].mid);
remoteSdp.closeMediaSection(sendSteps[1].mid);
const sendClosedSdp = remoteSdp.getSdp();

// ---- Receive flow (Chrome111.receive) using REAL consumer parameters from mediasoup.
const recvRemote = remoteParams(recvT);
const recvSdp = new RemoteSdp({ ...clone(recvRemote) });
const recvSteps = [];
let midCounter = 0;
for (const producer of producers) {
  const consumer = await recvT.consume({ producerId: producer.id, rtpCapabilities: recvCaps, paused: true });
  const rtpParameters = clone(consumer.rtpParameters);
  const canReceive = ortc.canReceive(clone(rtpParameters), recvCaps);
  const localId = rtpParameters.mid ?? String(midCounter);
  midCounter++;
  const { msidStreamId } = ortcUtils.getMsidStreamIdAndTrackId(rtpParameters.msid);
  const streamId = msidStreamId ?? rtpParameters.rtcp?.cname ?? '-';
  const normalized = clone(rtpParameters);
  ortc.validateAndNormalizeRtpParameters(normalized);
  recvSdp.receive({ mid: localId, kind: consumer.kind, offerRtpParameters: normalized, streamId, trackId: consumer.id });
  recvSteps.push({ kind: consumer.kind, consumerId: consumer.id, rtpParameters, canReceive, localId, streamId, offer: recvSdp.getSdp() });
}
// Close the second (video) m= section, then receive the audio again => recycles nothing (kind mismatch) => new section.
recvSdp.closeMediaSection(recvSteps[1].localId);
const recvClosedSdp = recvSdp.getSdp();
const recvReuse = clone(recvSteps[1].rtpParameters);
ortc.validateAndNormalizeRtpParameters(recvReuse);
recvSdp.receive({ mid: '9', kind: 'video', offerRtpParameters: recvReuse, streamId: 's', trackId: 't' });
const recvReusedSdp = recvSdp.getSdp();

// applyCodecParameters on a real Chrome answer to the first offer.
const browser2 = await chromium.launch({ executablePath: findChromium(), headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const page2 = await (await browser2.newContext()).newPage();
const recvAnswer = await page2.evaluate(async (offer) => {
  const pc = new RTCPeerConnection({ bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' });
  await pc.setRemoteDescription({ type: 'offer', sdp: offer });
  const answer = await pc.createAnswer();
  pc.close();
  return answer.sdp;
}, recvSteps[1].offer);
await browser2.close();
const answerObject = sdpTransform.parse(recvAnswer);
for (const step of recvSteps) {
  const answerMediaObject = answerObject.media.find((m) => String(m.mid) === step.localId);
  const normalized = clone(step.rtpParameters);
  ortc.validateAndNormalizeRtpParameters(normalized);
  sdpCommonUtils.applyCodecParameters({ offerRtpParameters: normalized, answerMediaObject });
}
const recvAnswerDtls = sdpCommonUtils.extractDtlsParameters({ sdpObject: answerObject });

write('chrome_flow.json', {
  chrome,
  nativeSendCaps,
  nativeRecvCaps,
  routerCaps,
  ortc: chromeOrtc,
  recvCaps,
  send: { remote: sendRemote, steps: sendSteps, pausedSdp: sendPausedSdp, closedSdp: sendClosedSdp },
  recv: {
    remote: recvRemote,
    steps: recvSteps,
    closedSdp: recvClosedSdp,
    reusedSdp: recvReusedSdp,
    chromeAnswer: recvAnswer,
    mungedAnswer: sdpTransform.write(answerObject),
    answerDtls: recvAnswerDtls,
  },
});

await browser.close();
blank.close();
worker.close();
