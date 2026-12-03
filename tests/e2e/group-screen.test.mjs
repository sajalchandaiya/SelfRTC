/**
 * Group calling + screen sharing through the drop-in call UI in real Chromium:
 * ring two people → both accept → "Add" a third mid-call → share screen → others see it in the spotlight → stop.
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

/** getDisplayMedia needs a user-facing picker; replace it with an animated canvas. */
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

async function signIn(me) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await context.addInitScript(fakeDisplayMedia);
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`[${me}] page error:`, err.message));
  await page.goto(`${ctx.baseUrl}/call.html?me=${me}`);
  await page.waitForFunction(() => window.selfrtcClient?.calls.state === 'connected', null, { timeout: 15000 });
  return page;
}

async function poll(page, fn, arg, what, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await page.evaluate(fn, arg);
    if (last === 'ok') return;
    await new Promise((r) => setTimeout(r, 300));
  }
  assert.fail(`${what}: ${last}`);
}

/** N joined (non-pending) tiles, each with decoding video. */
const joinedTiles = (page, n) =>
  poll(
    page,
    async (want) => {
      const tiles = [...document.querySelectorAll('.ortc-grid .ortc-tile:not(.ortc-pending)')];
      if (tiles.length !== want) return `${tiles.length} tiles`;
      for (const t of tiles) {
        const v = t.querySelector('video');
        if (!v || v.videoWidth === 0) return 'tile without video';
      }
      return 'ok';
    },
    n,
    `expected ${n} joined tiles`,
  );

/** The shared screen is shown large and its frames advance. */
const seesScreen = (page) =>
  poll(
    page,
    async () => {
      if (!document.querySelector('.ortc-stage.ortc-screen-mode')) return 'no screen mode';
      const v = document.querySelector('.ortc-spotlight video');
      if (!v || v.videoWidth === 0) return 'no spotlight video';
      const before = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((r) => setTimeout(r, 600));
      if (v.getVideoPlaybackQuality().totalVideoFrames <= before) return 'frozen';
      return /is presenting/.test(document.querySelector('.ortc-spotlight .ortc-label')?.textContent ?? '') ? 'ok' : 'no label';
    },
    undefined,
    'screen share not visible',
  );

test('group call with add-participant and screen share', { skip }, async () => {
  const [ann, ben, cat, dan] = await Promise.all(['ann', 'ben', 'cat', 'dan'].map(signIn));

  await ann.fill('#to', 'ben, cat');
  await ann.click('#dial button[data-kind="video"]');
  for (const p of [ben, cat]) {
    await p.waitForSelector('.ortc-overlay [data-action="accept"]');
    const text = await p.locator('.ortc-overlay').innerText();
    assert.match(text, /Incoming group video call/);
    assert.match(text, /with /);
  }
  // Caller sees both people ringing as tiles.
  await ann.waitForFunction(() => document.querySelectorAll('.ortc-tile.ortc-pending').length === 2, null, { timeout: 5000 });

  await ben.click('.ortc-overlay [data-action="accept"]');
  await cat.click('.ortc-overlay [data-action="accept"]');
  await joinedTiles(ann, 2);
  await joinedTiles(ben, 2);
  await joinedTiles(cat, 2);

  // Add Dan from the in-call UI.
  await cat.click('.ortc-overlay [data-action="add"]');
  await cat.fill('.ortc-sheet input', 'dan');
  await cat.click('.ortc-sheet button[type="submit"]');
  await cat.waitForSelector('.ortc-sheet', { state: 'detached', timeout: 5000 });
  await ann.waitForFunction(() => [...document.querySelectorAll('.ortc-tile.ortc-pending')].some((t) => t.textContent.includes('dan')), null, { timeout: 5000 });
  await dan.waitForSelector('.ortc-overlay [data-action="accept"]');
  await dan.click('.ortc-overlay [data-action="accept"]');
  for (const p of [ann, ben, cat, dan]) await joinedTiles(p, 3);
  assert.equal(await ann.locator('.ortc-tile.ortc-pending').count(), 0);

  // Ben shares his screen.
  await ben.click('.ortc-overlay [data-action="screen"]');
  await ben.waitForSelector('.ortc-banner:not([hidden])');
  for (const p of [ann, cat, dan]) await seesScreen(p);

  // Stop from the banner: everyone goes back to the grid.
  await ben.click('.ortc-banner button');
  for (const p of [ann, cat, dan]) await p.waitForSelector('.ortc-stage.ortc-screen-mode', { state: 'detached', timeout: 8000 });
  await ben.waitForSelector('.ortc-banner', { state: 'hidden', timeout: 5000 });

  // Caller leaves; the call continues for the others.
  await ann.click('.ortc-overlay [data-action="hangup"]');
  await joinedTiles(ben, 2);
  for (const p of [ben, cat, dan]) await p.click('.ortc-overlay [data-action="hangup"]').catch(() => {});
  for (const p of [ann, ben, cat, dan]) await p.waitForSelector('.ortc-overlay', { state: 'detached', timeout: 8000 });
  for (const p of [ann, ben, cat, dan]) await p.context().close();
});

test('room demo: screen share shows as a wide tile for others and disappears when stopped', { skip }, async () => {
  const open = async (name) => {
    const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
    await context.addInitScript(fakeDisplayMedia);
    const page = await context.newPage();
    await page.goto(`${ctx.baseUrl}/?room=screen-demo&name=${name}&autojoin=1`);
    await page.waitForFunction(() => window.selfrtcRoom?.state === 'connected', null, { timeout: 15000 });
    return page;
  };
  const ada = await open('ada');
  const bo = await open('bo');
  await ada.click('#screen');
  await poll(
    bo,
    async () => {
      const v = document.querySelector('.tile.screen video');
      if (!v || v.videoWidth === 0) return 'no screen tile';
      const before = v.getVideoPlaybackQuality().totalVideoFrames;
      await new Promise((r) => setTimeout(r, 600));
      return v.getVideoPlaybackQuality().totalVideoFrames > before ? 'ok' : 'frozen';
    },
    undefined,
    'bo sees ada\'s screen',
  );
  assert.match(await bo.locator('.tile.screen .label').innerText(), /ada's screen/);
  await ada.click('#screen');
  await bo.waitForSelector('.tile.screen', { state: 'detached', timeout: 8000 });
  await ada.waitForFunction(() => document.getElementById('screen').textContent === 'Share screen', null, { timeout: 5000 });
  for (const p of [ada, bo]) await p.context().close();
});

test('call UI: browser-ended screen share is explained; phones get a "leaving stops sharing" hint', { skip }, async () => {
  const open = async (me, userAgent) => {
    const context = await browser.newContext({ permissions: ['camera', 'microphone'], ...(userAgent ? { userAgent } : {}) });
    await context.addInitScript(fakeDisplayMedia);
    const page = await context.newPage();
    await page.goto(`${ctx.baseUrl}/call.html?me=${me}`);
    await page.waitForFunction(() => window.selfrtcClient?.calls.state === 'connected', null, { timeout: 15000 });
    return page;
  };
  const androidUA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
  const desk = await open('sh-desk');
  const phone = await open('sh-phone', androidUA);
  await desk.fill('#to', 'sh-phone');
  await desk.click('#dial button[data-kind="video"]');
  await phone.click('.ortc-overlay [data-action="accept"]');
  await phone.waitForFunction(() => window.selfrtcClient.calls.active[0]?.room?.participants.size === 1, null, { timeout: 15000 });

  // Phone shares: banner warns that leaving the browser stops sharing.
  await phone.click('.ortc-overlay [data-action="screen"]');
  await phone.waitForSelector('.ortc-banner:not([hidden])');
  assert.match(await phone.locator('.ortc-banner').innerText(), /Leaving the browser will stop sharing/);
  await desk.waitForSelector('.ortc-stage.ortc-screen-mode', { timeout: 15000 });

  // The browser ends the capture (what Android Chrome does when you press Home).
  await phone.evaluate(() => {
    const room = window.selfrtcClient.calls.active[0].room;
    room.localParticipant.findTrack('screen').mediaStreamTrack.dispatchEvent(new Event('ended'));
  });
  await phone.waitForSelector('.ortc-notice', { timeout: 5000 });
  assert.match(await phone.locator('.ortc-notice').innerText(), /stopped because you left the browser/);
  await desk.waitForSelector('.ortc-stage.ortc-screen-mode', { state: 'detached', timeout: 8000 });

  // Desktop: no phone hint; stopping with the button shows no notice.
  await desk.click('.ortc-overlay [data-action="screen"]');
  await desk.waitForSelector('.ortc-banner:not([hidden])');
  assert.doesNotMatch(await desk.locator('.ortc-banner').innerText(), /Leaving the browser/);
  await desk.click('.ortc-banner button');
  await desk.waitForSelector('.ortc-banner', { state: 'hidden' });
  assert.equal(await desk.locator('.ortc-notice').count(), 0);

  await desk.click('.ortc-overlay [data-action="hangup"]');
  for (const p of [desk, phone]) await p.context().close();
});
