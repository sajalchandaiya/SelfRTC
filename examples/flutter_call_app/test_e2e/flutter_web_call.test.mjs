/**
 * End-to-end: the Flutter example app compiled for the web (selfrtc_flutter SDK, Dart
 * mediasoup-client port) calls the JS Web SDK demo through a real SelfRTC server.
 * Both run in headless Chromium with a fake camera + microphone; we check that each
 * side decodes the other's video and receives live audio, that mute propagates, and
 * that leaving is seen by the other side.
 *
 * Prereqs (from the repo root):
 *   npm install && npm run build
 *   (cd examples/flutter_call_app && flutter build web --no-web-resources-cdn)
 * Run:
 *   node --test examples/flutter_call_app/test_e2e/*.test.mjs
 * Env: SELFRTC_CHROMIUM_PATH (else Playwright's cached Chromium), FLUTTER_WEB_DIR.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const webDir = process.env.FLUTTER_WEB_DIR ?? path.resolve(here, '../build/web');

function findChromium() {
  if (process.env.SELFRTC_CHROMIUM_PATH) return process.env.SELFRTC_CHROMIUM_PATH;
  const cache = path.join(os.homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
  if (!existsSync(cache)) return undefined;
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
  return undefined;
}

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.otf': 'font/otf', '.ttf': 'font/ttf', '.css': 'text/css' };

/**
 * Serves the Flutter web build and reverse-proxies /ws, /dev and /v1 to the SelfRTC server,
 * so the Flutter app can use its own origin as serverUrl (the server sends no CORS headers).
 */
function serveStatic(root, port, upstreamPort) {
  const proxied = (p) => p === '/ws' || p.startsWith('/dev/') || p.startsWith('/v1/');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (proxied(url.pathname)) {
      const up = http.request({ host: '127.0.0.1', port: upstreamPort, path: req.url, method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.writeHead(502).end());
      req.pipe(up);
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    if (!existsSync(file) || statSync(file).isDirectory()) file = path.join(root, 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  server.on('upgrade', (req, socket, head) => {
    const up = net.connect(upstreamPort, '127.0.0.1', () => {
      const headers = [];
      for (let i = 0; i < req.rawHeaders.length; i += 2) headers.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${headers.join('\r\n')}\r\n\r\n`);
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`server did not start: ${url}`);
}

const executablePath = findChromium();
const skip = !executablePath ? 'no Chromium found' : !existsSync(path.join(webDir, 'index.html')) ? `no Flutter web build at ${webDir}` : false;

let serverProc;
let staticServer;
let browser;
let serverUrl;
let appUrl;

before(async () => {
  if (skip) return;
  const port = await freePort();
  serverProc = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      SELFRTC_DEV_MODE: 'true',
      SELFRTC_PORT: String(port),
      SELFRTC_HOST: '127.0.0.1',
      SELFRTC_ANNOUNCED_ADDRESS: '127.0.0.1',
      SELFRTC_NUM_WORKERS: '1',
      SELFRTC_LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  serverUrl = `http://localhost:${port}`;
  await waitForHttp(`${serverUrl}/dev/token?room=x&identity=y`);
  const staticPort = await freePort();
  staticServer = await serveStatic(webDir, staticPort, port);
  appUrl = `http://localhost:${staticPort}`;
  browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
});

after(async () => {
  await browser?.close();
  staticServer?.close();
  serverProc?.kill('SIGTERM');
});

async function devToken(room, identity) {
  const r = await fetch(`${serverUrl}/dev/token?room=${encodeURIComponent(room)}&identity=${encodeURIComponent(identity)}&name=${encodeURIComponent(identity)}`);
  assert.equal(r.status, 200, 'dev token endpoint');
  return (await r.json()).token;
}

async function newPage(label) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`[${label}] page error:`, err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' || /selfrtc|exception/i.test(msg.text())) console.log(`[${label}] ${msg.type()}: ${msg.text()}`);
  });
  return page;
}

async function openFlutter(room, identity) {
  const page = await newPage(`flutter:${identity}`);
  const token = await devToken(room, identity);
  const q = new URLSearchParams({ server: serverUrl, token, name: identity, autojoin: '1' });
  await page.goto(`${appUrl}/?${q}`);
  await page.waitForFunction(
    () => window.selfrtcFlutterError || (window.selfrtcFlutterState && JSON.parse(window.selfrtcFlutterState()).state === 'connected'),
    null,
    { timeout: 30000 },
  );
  const err = await page.evaluate(() => window.selfrtcFlutterError);
  assert.ok(!err, `Flutter join failed: ${err}`);
  return page;
}

async function openJs(room, name) {
  const page = await newPage(`js:${name}`);
  await page.goto(`${serverUrl}/?room=${room}&name=${name}&autojoin=1`);
  await page.waitForFunction(() => window.selfrtcRoom?.state === 'connected', null, { timeout: 15000 });
  return page;
}

const flutterState = (page) => page.evaluate(() => JSON.parse(window.selfrtcFlutterState()));
const flutterStats = (page) => page.evaluate(async () => JSON.parse(await window.selfrtcFlutterStats()));

/** Media received by the Flutter app: inbound RTP stats + the DOM elements flutter_webrtc renders into. */
async function flutterMediaReport(page) {
  const s1 = await flutterStats(page);
  const dom1 = await page.evaluate(collectMediaElements);
  await new Promise((r) => setTimeout(r, 1500));
  const s2 = await flutterStats(page);
  const dom2 = await page.evaluate(collectMediaElements);
  const by = (s, kind) => s.inbound.filter((x) => x.kind === kind);
  const v1 = by(s1, 'video');
  const v2 = by(s2, 'video');
  const a1 = by(s1, 'audio');
  const a2 = by(s2, 'audio');
  return {
    videoStreams: v2.length,
    decodingVideo: v2.filter((v, i) => (v.framesDecoded ?? 0) > (v1[i]?.framesDecoded ?? 0) && v.frameWidth > 0).length,
    audioStreams: a2.length,
    flowingAudio: a2.filter((a, i) => (a.packetsReceived ?? 0) > (a1[i]?.packetsReceived ?? 0) && (a.totalAudioEnergy ?? 0) > 0).length,
    videoElementsPlaying: dom2.videos.filter((v, i) => v.width > 0 && v.frames > (dom1.videos[i]?.frames ?? 0)).length,
    liveAudioElements: dom2.audios,
    outbound: s2.outbound,
    rawAudio: process.env.E2E_DEBUG ? [a1, a2] : undefined,
  };
}

// Runs in the page: finds <video>/<audio> elements also inside shadow roots (Flutter platform views).
function collectMediaElements() {
  const videos = [];
  let audios = 0;
  const walk = (root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.tagName === 'VIDEO') {
        const q = el.getVideoPlaybackQuality?.();
        videos.push({ width: el.videoWidth, frames: q ? q.totalVideoFrames : 0, live: !!el.srcObject });
      } else if (el.tagName === 'AUDIO' && el.srcObject && el.srcObject.getAudioTracks().some((t) => t.readyState === 'live')) {
        audios++;
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  return { videos, audios };
}

/** Media received by the JS demo (same check as tests/e2e/browser-call.test.mjs). */
async function jsMediaReport(page) {
  return page.evaluate(async () => {
    const room = window.selfrtcRoom;
    const remote = [...room.participants.values()];
    const videos = remote.map((p) => document.querySelector(`#tile-${p.peerId} video`)).filter(Boolean);
    const before = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    await new Promise((r) => setTimeout(r, 1000));
    const afterF = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    return {
      participants: remote.length,
      decodingVideos: videos.filter((v, i) => v.videoWidth > 0 && afterF[i] > before[i]).length,
      liveAudio: remote.filter((p) => [...p.tracks.values()].some((t) => t.kind === 'audio' && t.mediaStreamTrack.readyState === 'live')).length,
      mutedAudio: remote.filter((p) => [...p.tracks.values()].some((t) => t.kind === 'audio' && t.muted)).length,
    };
  });
}

async function until(fn, check, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (check(last)) return last;
    await new Promise((r) => setTimeout(r, 300));
  }
  if (process.env.E2E_DEBUG) console.log('last stats', label, JSON.stringify(last));
  assert.fail(`${label}: ${JSON.stringify(last)}`);
}

test('Flutter web (Dart mediasoup port) <-> JS Web SDK: live audio + decoding video both ways', { skip }, async () => {
  const room = `flutter-e2e-${Date.now()}`;
  const flutter = await openFlutter(room, 'flutter-alice');
  const js = await openJs(room, 'js-bob');

  const fr = await until(() => flutterMediaReport(flutter), (r) => r.decodingVideo >= 1 && r.flowingAudio >= 1 && r.videoElementsPlaying >= 1 && r.liveAudioElements >= 1, 'Flutter side media');
  console.log('Flutter receives:', JSON.stringify(fr));
  const jr = await until(() => jsMediaReport(js), (r) => r.participants === 1 && r.decodingVideos === 1 && r.liveAudio === 1, 'JS side media');
  console.log('JS receives:', JSON.stringify(jr));
  // The Flutter camera is sent as 3 simulcast layers.
  assert.equal(fr.outbound.filter((o) => o.kind === 'video').length, 3, 'Flutter sends 3 simulcast video layers');

  // Mute from Flutter is seen by JS.
  await flutter.evaluate(() => window.selfrtcFlutterSetMic(false));
  await until(() => jsMediaReport(js), (r) => r.mutedAudio === 1, 'JS sees Flutter mic muted', 8000);
  await flutter.evaluate(() => window.selfrtcFlutterSetMic(true));
  await until(() => jsMediaReport(js), (r) => r.mutedAudio === 0, 'JS sees Flutter mic unmuted', 8000);

  // Mute from JS is seen by Flutter.
  await js.click('#mic');
  await until(
    () => flutterState(flutter),
    (s) => s.participants[0]?.tracks.some((t) => t.kind === 'audio' && t.muted),
    'Flutter sees JS mic muted',
    8000,
  );

  // Flutter leaves → JS sees the participant go.
  await flutter.evaluate(() => window.selfrtcFlutterLeave());
  await js.waitForFunction(() => window.selfrtcRoom.participants.size === 0, null, { timeout: 8000 });
  await flutter.context().close();
  await js.context().close();
});

test('Flutter joins a room that already has 2 JS participants (existing producers + late joiner)', { skip }, async () => {
  const room = `flutter-group-${Date.now()}`;
  const js1 = await openJs(room, 'js-1');
  const js2 = await openJs(room, 'js-2');
  const flutter = await openFlutter(room, 'flutter-carol');
  const fr = await until(() => flutterMediaReport(flutter), (r) => r.decodingVideo >= 2 && r.flowingAudio >= 2, 'Flutter receives 2 participants');
  console.log('Flutter (group) receives:', JSON.stringify({ ...fr, outbound: undefined }));
  for (const js of [js1, js2]) {
    await until(() => jsMediaReport(js), (r) => r.participants === 2 && r.decodingVideos === 2 && r.liveAudio === 2, 'JS (group) media');
  }
  // A participant leaving removes its tracks on the Flutter side.
  await js2.context().close();
  await until(() => flutterState(flutter), (s) => s.participants.length === 1, 'Flutter sees js-2 leave', 10000);
  await flutter.context().close();
  await js1.context().close();
});

// ───────────────────────────── calling layer (session socket) ─────────────────────────────

async function openFlutterCalls(identity) {
  const page = await newPage(`flutter-calls:${identity}`);
  const q = new URLSearchParams({ calls: '1', server: appUrl, me: identity });
  await page.goto(`${appUrl}/?${q}`);
  await page.waitForFunction(() => window.selfrtcFlutterCalls && JSON.parse(window.selfrtcFlutterCalls()).session === 'connected', null, { timeout: 30000 });
  return page;
}

async function openJsCalls(identity) {
  const page = await newPage(`js-calls:${identity}`);
  await page.goto(`${serverUrl}/call.html?me=${identity}`);
  await page.waitForFunction(() => window.selfrtcClient?.calls?.state === 'connected', null, { timeout: 15000 });
  return page;
}

const flutterCalls = (page) => page.evaluate(() => JSON.parse(window.selfrtcFlutterCalls()));
const flutterEnded = (page) => page.evaluate(() => JSON.parse(window.selfrtcFlutterEndedCalls()));
const jsCall = (page) =>
  page.evaluate(() => {
    const c = window.selfrtcClient.calls.active[0] ?? [...window.selfrtcClient.calls.calls.values()].at(-1);
    return c ? { id: c.id, status: c.status, endReason: c.endReason ?? null, direction: c.direction } : null;
  });

/** Media received by the JS side of a call: live remote tracks + any <video> decoding frames. */
async function jsCallMedia(page) {
  return page.evaluate(async () => {
    const room = window.selfrtcClient.calls.active[0]?.room;
    if (!room) return { participants: 0 };
    const remote = [...room.participants.values()];
    const tracks = remote.flatMap((p) => [...p.tracks.values()]);
    const videos = [...document.querySelectorAll('video')];
    const before = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    await new Promise((r) => setTimeout(r, 1000));
    return {
      participants: remote.length,
      liveAudio: tracks.filter((t) => t.kind === 'audio' && t.mediaStreamTrack.readyState === 'live').length,
      liveVideo: tracks.filter((t) => t.kind === 'video' && t.mediaStreamTrack.readyState === 'live').length,
      decodingVideos: videos.filter((v, i) => v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > before[i]).length,
    };
  });
}

async function flutterCallMedia(page) {
  const s1 = await page.evaluate(async () => JSON.parse(await window.selfrtcFlutterCallStats()));
  await new Promise((r) => setTimeout(r, 1500));
  const s2 = await page.evaluate(async () => JSON.parse(await window.selfrtcFlutterCallStats()));
  const by = (s, k) => s.inbound.filter((x) => x.kind === k);
  return {
    decodingVideo: by(s2, 'video').filter((v, i) => (v.framesDecoded ?? 0) > (by(s1, 'video')[i]?.framesDecoded ?? 0) && v.frameWidth > 0).length,
    flowingAudio: by(s2, 'audio').filter((a, i) => (a.packetsReceived ?? 0) > (by(s1, 'audio')[i]?.packetsReceived ?? 0) && (a.totalAudioEnergy ?? 0) > 0).length,
  };
}

test('call: JS Web SDK calls Flutter, Flutter accepts → media both ways, Flutter hangs up', { skip }, async () => {
  const id = Date.now();
  const flutter = await openFlutterCalls(`fl-${id}`);
  const js = await openJsCalls(`js-${id}`);
  await js.evaluate((to) => window.selfrtcClient.calls.invite({ to, video: true }), `fl-${id}`);
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'ringing' && s.calls[0]?.direction === 'incoming', 'Flutter rings');
  await flutter.evaluate(() => window.selfrtcFlutterAccept());
  const fs = await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'active' && s.calls[0]?.room?.participants?.length === 1, 'Flutter call active');
  const fm = await until(() => flutterCallMedia(flutter), (m) => m.decodingVideo >= 1 && m.flowingAudio >= 1, 'Flutter call media');
  console.log('Flutter callee:', JSON.stringify({ status: fs.calls[0].status, ...fm }));
  const jm = await until(() => jsCallMedia(js), (m) => m.participants === 1 && m.liveAudio === 1 && m.liveVideo === 1 && m.decodingVideos >= 1, 'JS caller media');
  console.log('JS caller:', JSON.stringify(jm));
  await flutter.evaluate(() => window.selfrtcFlutterHangup());
  const jc = await until(() => jsCall(js), (c) => c?.status === 'ended', 'JS sees hangup', 10000);
  console.log('JS call ended:', JSON.stringify(jc));
  await flutter.context().close();
  await js.context().close();
});

test('call: Flutter calls JS, JS accepts → media both ways, JS hangs up', { skip }, async () => {
  const id = Date.now();
  const flutter = await openFlutterCalls(`fl-${id}`);
  const js = await openJsCalls(`js-${id}`);
  await flutter.evaluate((to) => window.selfrtcFlutterInvite(to, true), `js-${id}`);
  await until(() => jsCall(js), (c) => c?.status === 'ringing' && c.direction === 'incoming', 'JS rings');
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'calling', 'Flutter calling');
  await js.evaluate(() => window.selfrtcClient.calls.active[0].accept());
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'active' && s.calls[0]?.room?.participants?.length === 1, 'Flutter call active');
  const fm = await until(() => flutterCallMedia(flutter), (m) => m.decodingVideo >= 1 && m.flowingAudio >= 1, 'Flutter caller media');
  const jm = await until(() => jsCallMedia(js), (m) => m.participants === 1 && m.liveAudio === 1 && m.liveVideo === 1 && m.decodingVideos >= 1, 'JS callee media');
  console.log('Flutter caller:', JSON.stringify(fm), 'JS callee:', JSON.stringify(jm));
  await js.evaluate(() => window.selfrtcClient.calls.active[0].hangup());
  const ended = await until(() => flutterEnded(flutter), (e) => e.length === 1, 'Flutter sees hangup', 10000);
  console.log('Flutter call ended:', JSON.stringify(ended));
  await flutter.context().close();
  await js.context().close();
});

test('call: Flutter calls JS, JS declines → Flutter call ends (rejected)', { skip }, async () => {
  const id = Date.now();
  const flutter = await openFlutterCalls(`fl-${id}`);
  const js = await openJsCalls(`js-${id}`);
  await flutter.evaluate((to) => window.selfrtcFlutterInvite(to, false), `js-${id}`);
  await until(() => jsCall(js), (c) => c?.status === 'ringing', 'JS rings');
  await js.evaluate(() => window.selfrtcClient.calls.active[0].reject());
  const ended = await until(() => flutterEnded(flutter), (e) => e.length === 1, 'Flutter sees decline', 10000);
  assert.equal(ended[0].endReason, 'rejected');
  // And the reverse: JS calls Flutter, Flutter declines.
  await js.evaluate((to) => window.selfrtcClient.calls.invite({ to, video: false }), `fl-${id}`);
  await until(() => flutterCalls(flutter), (s) => s.calls.some((c) => c.status === 'ringing'), 'Flutter rings');
  await flutter.evaluate(() => window.selfrtcFlutterReject());
  const jc = await until(() => jsCall(js), (c) => c?.status === 'ended', 'JS sees decline', 10000);
  console.log('decline both ways:', JSON.stringify({ flutterEnded: ended[0], js: jc }));
  await flutter.context().close();
  await js.context().close();
});

/** Replaces the browser's screen picker with an animated canvas (headless Chromium has no picker). */
function fakeDisplayMedia() {
  navigator.mediaDevices.getDisplayMedia = async () => {
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 720;
    const g = c.getContext('2d');
    let n = 0;
    setInterval(() => {
      g.fillStyle = '#1e3a8a';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#fff';
      g.font = '64px sans-serif';
      g.fillText(`Slide ${n++}`, 100 + (n % 200), 360);
    }, 66);
    return c.captureStream(15);
  };
}

test('group call: JS rings Flutter + JS, Flutter adds a third JS user, screen share both ways', { skip }, async () => {
  const id = Date.now();
  const flutter = await openFlutterCalls(`fl-${id}`);
  await flutter.context().addInitScript(fakeDisplayMedia);
  await flutter.evaluate(fakeDisplayMedia);
  const [ann, ben, cat] = await Promise.all(['ann', 'ben', 'cat'].map((n) => openJsCalls(`${n}-${id}`)));
  for (const p of [ann, ben, cat]) await p.evaluate(fakeDisplayMedia);

  await ann.evaluate(([a, b]) => window.selfrtcClient.calls.invite({ to: [a, b], video: true }), [`fl-${id}`, `ben-${id}`]);
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'ringing' && s.calls[0]?.isGroup, 'Flutter rings (group)');
  await until(() => jsCall(ben), (c) => c?.status === 'ringing', 'ben rings');
  await flutter.evaluate(() => window.selfrtcFlutterAccept());
  await ben.evaluate(() => window.selfrtcClient.calls.active[0].accept());
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.status === 'active' && s.calls[0]?.room?.participants?.length === 2, 'Flutter sees ann + ben');

  // Flutter (a callee) rings cat into the call.
  await flutter.evaluate((who) => window.selfrtcFlutterAdd(who), `cat-${id}`);
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.callees?.some((c) => c.identity === `cat-${id}` && ['pending', 'ringing'].includes(c.state)), 'cat pending in Flutter call info');
  await until(() => jsCall(cat), (c) => c?.status === 'ringing', 'cat rings');
  await cat.evaluate(() => window.selfrtcClient.calls.active[0].accept());
  await until(() => flutterCalls(flutter), (s) => s.calls[0]?.room?.participants?.length === 3, 'Flutter sees 3 others');
  const fm = await until(() => flutterCallMedia(flutter), (m) => m.decodingVideo >= 3 && m.flowingAudio >= 3, 'Flutter receives 3 people');

  // JS (ben) shares → Flutter receives a `screen` track and decodes a 4th video stream.
  await ben.click('.ortc-overlay [data-action="screen"]');
  await until(
    () => flutterCalls(flutter),
    (s) => s.calls[0]?.room?.participants?.some((p) => p.tracks.some((t) => t.source === 'screen')),
    'Flutter gets ben\'s screen track',
  );
  const fs = await until(() => flutterCallMedia(flutter), (m) => m.decodingVideo >= 4, 'Flutter decodes the screen');

  // Flutter shares → the JS UI spotlights it.
  await flutter.evaluate(() => window.selfrtcFlutterShareScreen(true));
  const shown = await until(
    () =>
      ann.evaluate(async () => {
        const v = document.querySelector('.ortc-spotlight video');
        if (!document.querySelector('.ortc-stage.ortc-screen-mode') || !v) return { ok: false };
        const before = v.getVideoPlaybackQuality().totalVideoFrames;
        await new Promise((r) => setTimeout(r, 600));
        return { ok: v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > before, label: document.querySelector('.ortc-spotlight .ortc-label')?.textContent };
      }),
    (r) => r.ok,
    'JS shows a shared screen',
  );
  await flutter.evaluate(() => window.selfrtcFlutterShareScreen(false));
  const local = await flutterCalls(flutter);
  assert.ok(!local.calls[0].room.local.tracks.some((t) => t.source === 'screen'), 'Flutter stopped sharing');
  console.log('group:', JSON.stringify({ flutterMedia: fm.decodingVideo, withScreen: fs.decodingVideo, annSees: shown.label }));

  await flutter.evaluate(() => window.selfrtcFlutterHangup());
  for (const p of [ann, ben, cat]) await p.evaluate(() => window.selfrtcClient.calls.active[0]?.hangup());
  for (const p of [flutter, ann, ben, cat]) await p.context().close();
});
