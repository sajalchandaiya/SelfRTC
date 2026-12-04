/**
 * End-to-end: a call whose media is forced through TURN (coturn) reaches the other side.
 * Proves the server's TURN credentials work with a real coturn and that relayed media flows,
 * which is what users on mobile data / strict networks depend on.
 *
 * Needs Chromium (see browser.mjs) and coturn's `turnserver` on PATH
 * (`brew install coturn`, `apt install coturn`). Skips otherwise.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { findChromium, launchBrowser } from './browser.mjs';
import { startTestServer } from '../helpers.mjs';

const executablePath = findChromium();
const hasTurn = spawnSync('turnserver', ['-h'], { stdio: 'ignore' }).error === undefined;
const skip = (!executablePath && 'no Chromium found') || (!hasTurn && 'coturn (turnserver) not installed');
const SECRET = 'turn-test-secret';

let ctx;
let browser;
let coturn;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

before(async () => {
  if (skip) return;
  const port = await freePort();
  coturn = spawn('turnserver', [
    '-n', // no config file
    '--listening-ip=127.0.0.1',
    '--relay-ip=127.0.0.1',
    `--listening-port=${port}`,
    '--min-port=51000',
    '--max-port=51200',
    '--use-auth-secret',
    `--static-auth-secret=${SECRET}`,
    '--realm=selfrtc-test',
    '--fingerprint',
    '--no-tls',
    '--allow-loopback-peers', // the SFU is on 127.0.0.1 in this test
    // coturn 4.6 refuses loopback peers while its admin console has no password.
    `--cli-password=${randomBytes(12).toString('hex')}`,
    '--log-file=stdout',
    '--simple-log',
    `--pidfile=${path.join(os.tmpdir(), `selfrtc-turn-test-${process.pid}.pid`)}`,
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`coturn did not start:\n${output}`)), 10000);
    const onData = (d) => {
      output += d;
      if (/Relay ports initialization done|listener opened on|Total auth threads/i.test(output)) {
        clearTimeout(timer);
        resolve();
      }
    };
    coturn.stdout.setEncoding('utf8').on('data', onData);
    coturn.stderr.setEncoding('utf8').on('data', onData);
    coturn.on('exit', (code) => reject(new Error(`coturn exited (${code}):\n${output}`)));
  });
  ctx = await startTestServer({
    SELFRTC_DEV_MODE: 'true',
    SELFRTC_TURN_URLS: `turn:127.0.0.1:${port}?transport=udp,turn:127.0.0.1:${port}?transport=tcp`,
    SELFRTC_TURN_SECRET: SECRET,
  });
  browser = await launchBrowser(executablePath);
});

after(async () => {
  await browser?.close();
  await ctx?.server.close();
  coturn?.kill();
});

async function openRelayed(name, room) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  // Keep every RTCPeerConnection so the test can read which ICE path was chosen.
  await page.addInitScript(() => {
    const Native = window.RTCPeerConnection;
    window.__pcs = [];
    window.RTCPeerConnection = function (...args) {
      const pc = new Native(...args);
      window.__pcs.push(pc);
      return pc;
    };
    window.RTCPeerConnection.prototype = Native.prototype;
    Object.setPrototypeOf(window.RTCPeerConnection, Native);
  });
  page.on('pageerror', (err) => console.error(`[${name}] page error:`, err.message));
  await page.goto(`${ctx.baseUrl}/?room=${room}&name=${name}&autojoin=1&relay=1`);
  await page.waitForFunction(() => window.selfrtcRoom?.state === 'connected', null, { timeout: 15000 });
  return page;
}

/** Decoding remote video + live remote audio, and the candidate types of the connected ICE pairs. */
async function report(page) {
  return page.evaluate(async () => {
    const remote = [...window.selfrtcRoom.participants.values()];
    const videos = remote.map((p) => document.querySelector(`#tile-${p.peerId} video`)).filter(Boolean);
    const before = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    await new Promise((r) => setTimeout(r, 1000));
    const decoding = videos.filter((v, i) => v.videoWidth > 0 && v.getVideoPlaybackQuality().totalVideoFrames > before[i]).length;
    const liveAudio = remote.filter((p) => [...p.tracks.values()].some((t) => t.kind === 'audio' && t.mediaStreamTrack.readyState === 'live')).length;
    const pathTypes = [];
    for (const pc of window.__pcs) {
      if (pc.connectionState !== 'connected') continue;
      const stats = await pc.getStats();
      for (const s of stats.values()) {
        if (s.type !== 'candidate-pair' || s.state !== 'succeeded' || !s.nominated) continue;
        pathTypes.push(stats.get(s.localCandidateId)?.candidateType);
      }
    }
    return { participants: remote.length, decoding, liveAudio, pathTypes };
  });
}

test('call forced through TURN: media flows over the relay', { skip }, async () => {
  const alice = await openRelayed('alice', 'e2e-turn');
  const bob = await openRelayed('bob', 'e2e-turn');
  for (const page of [alice, bob]) {
    const deadline = Date.now() + 25000;
    let last;
    while (Date.now() < deadline) {
      last = await report(page);
      if (last.participants === 1 && last.decoding === 1 && last.liveAudio === 1 && last.pathTypes.length >= 2) break;
    }
    assert.equal(last.decoding, 1, `remote video not decoding: ${JSON.stringify(last)}`);
    assert.equal(last.liveAudio, 1, `remote audio not live: ${JSON.stringify(last)}`);
    // Send + receive transports are connected, and only through the relay.
    assert.ok(last.pathTypes.length >= 2, `expected 2 connected transports: ${JSON.stringify(last)}`);
    assert.ok(last.pathTypes.every((t) => t === 'relay'), `media must go through TURN: ${JSON.stringify(last)}`);
  }
  await alice.context().close();
  await bob.context().close();
});
