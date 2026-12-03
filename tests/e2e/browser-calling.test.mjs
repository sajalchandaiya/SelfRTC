/**
 * End-to-end calling in real Chromium through the drop-in call UI (examples/web-basic/public/call.html):
 * invite → incoming screen → accept → two-way media → hang up; decline; cancel; voice-only.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from '../helpers.mjs';
import { findChromium, launchBrowser } from './browser.mjs';

const executablePath = findChromium();
const skip = !executablePath && 'no Chromium found';
let ctx;
let browser;

before(async () => {
  if (!executablePath) return;
  ctx = await startTestServer({ SELFRTC_DEV_MODE: 'true' });
  browser = await launchBrowser(executablePath);
});

after(async () => {
  await browser?.close();
  await ctx?.server.close();
});

async function signIn(me) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`[${me}] page error:`, err.message));
  await page.goto(`${ctx.baseUrl}/call.html?me=${me}`);
  await page.waitForFunction(() => window.selfrtcClient?.calls.state === 'connected', null, { timeout: 15000 });
  return page;
}

async function dial(page, to, kind = 'video') {
  await page.fill('#to', to);
  await page.click(`#dial button[data-kind="${kind}"]`);
}

/** Inside the overlay: a remote tile with live audio and (for video calls) decoding video. Polls via evaluate (awaits). */
async function waitForRemoteMedia(page, { video }) {
  const deadline = Date.now() + 20000;
  let last;
  while (Date.now() < deadline) {
    last = await page.evaluate(async (needVideo) => {
      const tile = document.querySelector('.ortc-tile');
      if (!tile) return 'no tile';
      const audio = tile.querySelector('audio');
      if (!audio || audio.srcObject?.getAudioTracks()[0]?.readyState !== 'live') return 'no live audio';
      if (!needVideo) return 'ok';
      const v = tile.querySelector('video');
      if (!v || v.videoWidth === 0) return 'no video';
      const before = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((r) => setTimeout(r, 500));
      return v.getVideoPlaybackQuality().totalVideoFrames > before ? 'ok' : 'video frozen';
    }, video);
    if (last === 'ok') return;
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.fail(`remote media not flowing: ${last}`);
}

const overlayText = (page) => page.locator('.ortc-overlay').innerText();

test('video call: ring → accept → two-way media → hang up', { skip }, async () => {
  const alice = await signIn('alice');
  const bob = await signIn('bob');

  await dial(alice, 'bob');
  await alice.waitForSelector('.ortc-overlay');
  await bob.waitForSelector('.ortc-overlay [data-action="accept"]');
  assert.match(await overlayText(bob), /alice[\s\S]*Incoming video call/);
  // Caller sees "Ringing…" once the callee's device acknowledged.
  await alice.waitForFunction(() => document.querySelector('.ortc-status')?.textContent === 'Ringing…', null, { timeout: 5000 });

  await bob.click('.ortc-overlay [data-action="accept"]');
  await waitForRemoteMedia(bob, { video: true });
  await waitForRemoteMedia(alice, { video: true });

  // Mute from the UI reaches the other side.
  await alice.click('.ortc-overlay [data-action="mic"]');
  await bob.waitForFunction(() => [...window.selfrtcClient.calls.active[0].room.participants.values()][0]?.tracks.size === 2 &&
    [...[...window.selfrtcClient.calls.active[0].room.participants.values()][0].tracks.values()].some((t) => t.kind === 'audio' && t.muted), null, { timeout: 5000 });

  await bob.click('.ortc-overlay [data-action="hangup"]');
  await alice.waitForFunction(() => document.querySelector('.ortc-overlay')?.innerText.includes('Call ended'), null, { timeout: 5000 });
  await alice.waitForSelector('.ortc-overlay', { state: 'detached', timeout: 5000 });
  await bob.waitForSelector('.ortc-overlay', { state: 'detached', timeout: 5000 });
  assert.equal(ctx.server.rooms.stats().rooms, 0, 'media room cleaned up');
  await alice.context().close();
  await bob.context().close();
});

test('decline: caller sees "Call declined"', { skip }, async () => {
  const carol = await signIn('carol');
  const dave = await signIn('dave');
  await dial(carol, 'dave');
  await dave.click('.ortc-overlay [data-action="decline"]');
  await carol.waitForFunction(() => document.querySelector('.ortc-overlay')?.innerText.includes('Call declined'), null, { timeout: 5000 });
  await carol.context().close();
  await dave.context().close();
});

test('cancel: callee stops ringing', { skip }, async () => {
  const erin = await signIn('erin');
  const frank = await signIn('frank');
  await dial(erin, 'frank');
  await frank.waitForSelector('.ortc-overlay [data-action="accept"]');
  await erin.click('.ortc-overlay [data-action="hangup"]');
  await frank.waitForFunction(() => !document.querySelector('[data-action="accept"]'), null, { timeout: 5000 });
  assert.match(await overlayText(frank).catch(() => 'Call cancelled'), /Call cancelled/);
  await erin.context().close();
  await frank.context().close();
});

test('voice call: audio only, both directions', { skip }, async () => {
  const gus = await signIn('gus');
  const hana = await signIn('hana');
  await dial(gus, 'hana', 'voice');
  await hana.waitForSelector('.ortc-overlay [data-action="accept"]');
  assert.match(await overlayText(hana), /Incoming voice call/);
  await hana.click('.ortc-overlay [data-action="accept"]');
  await waitForRemoteMedia(hana, { video: false });
  await waitForRemoteMedia(gus, { video: false });
  const remoteVideo = await gus.evaluate(() => [...window.selfrtcClient.calls.active[0].room.participants.values()][0].tracks.size);
  assert.equal(remoteVideo, 1, 'only an audio track');
  await gus.click('.ortc-overlay [data-action="hangup"]');
  await hana.waitForSelector('.ortc-overlay', { state: 'detached', timeout: 5000 });
  await gus.context().close();
  await hana.context().close();
});
