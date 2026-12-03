/**
 * End-to-end: real Chromium instances (fake camera + mic) join a room through
 * the example app and exchange real audio/video via the SFU.
 *
 * Needs a Chromium build. Uses $OPENRTC_CHROMIUM_PATH, else Playwright's
 * installed browser (`npx playwright-core install chromium`). Skips if none.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { findChromium, launchBrowser } from './browser.mjs';
import { startTestServer } from '../helpers.mjs';

const executablePath = findChromium();
let ctx;
let browser;

before(async () => {
  if (!executablePath) return;
  ctx = await startTestServer({ OPENRTC_DEV_MODE: 'true' });
  browser = await launchBrowser(executablePath);
});

after(async () => {
  await browser?.close();
  await ctx?.server.close();
});

async function openParticipant(name, room) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error(`[${name}] page error:`, err.message));
  await page.goto(`${ctx.baseUrl}/?room=${room}&name=${name}&autojoin=1`);
  await page.waitForFunction(() => window.openrtcRoom?.state === 'connected', null, { timeout: 15000 });
  return page;
}

/** Remote video tiles whose <video> is actually decoding frames, plus remote audio tracks that are live. */
async function mediaReport(page) {
  return page.evaluate(async () => {
    const room = window.openrtcRoom;
    const remote = [...room.participants.values()];
    const videos = remote.map((p) => document.querySelector(`#tile-${p.peerId} video`)).filter(Boolean);
    const framesBefore = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    await new Promise((r) => setTimeout(r, 1000));
    const framesAfter = videos.map((v) => v.getVideoPlaybackQuality().totalVideoFrames);
    return {
      participants: remote.length,
      decodingVideos: videos.filter((v, i) => v.videoWidth > 0 && framesAfter[i] > framesBefore[i]).length,
      liveAudio: remote.filter((p) => [...p.tracks.values()].some((t) => t.kind === 'audio' && t.mediaStreamTrack.readyState === 'live')).length,
    };
  });
}

async function waitForMedia(page, expected, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await mediaReport(page);
    if (last.participants === expected && last.decodingVideos === expected && last.liveAudio === expected) return last;
  }
  assert.fail(`media not flowing: expected ${expected} remote participants, got ${JSON.stringify(last)}`);
}

test('1:1 call: both browsers receive live audio + decoding video', { skip: !executablePath && 'no Chromium found' }, async () => {
  const alice = await openParticipant('alice', 'e2e-1to1');
  const bob = await openParticipant('bob', 'e2e-1to1');
  await waitForMedia(alice, 1);
  await waitForMedia(bob, 1);

  // Mute is reflected on the other side.
  await alice.click('#mic');
  await bob.waitForFunction(() => document.querySelector('.tile .label')?.textContent?.includes('(muted)'), null, { timeout: 5000 });

  // Leaving removes the tile on the other side.
  await alice.click('#leave');
  await bob.waitForFunction(() => window.openrtcRoom.participants.size === 0 && document.querySelectorAll('.tile').length === 1, null, { timeout: 5000 });
  await alice.context().close();
  await bob.context().close();
});

const GROUP_SIZE = Number(process.env.OPENRTC_E2E_GROUP_SIZE ?? 4);

test(`group call: ${GROUP_SIZE} browsers all see each other`, { skip: !executablePath && 'no Chromium found' }, async () => {
  const names = Array.from({ length: GROUP_SIZE }, (_, i) => `p${i + 1}`);
  const pages = [];
  for (const n of names) pages.push(await openParticipant(n, 'e2e-group'));
  for (const page of pages) await waitForMedia(page, names.length - 1);
  for (const page of pages) await page.context().close();
});
