/**
 * "Python backend + plain HTML page" integration, as a customer would set it up:
 *   - examples/backends/python/app.py (stdlib) serves examples/plain-html/index.html and mints tokens
 *   - the page loads the SDK from the SelfRTC server (/sdk/selfrtc.js) on a DIFFERENT origin
 *   - alice video-calls bob through the drop-in UI; both see each other's video.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, API_KEY, API_SECRET } from '../helpers.mjs';
import { findChromium, launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const executablePath = findChromium();
const hasPython = spawnSync('python3', ['--version'], { stdio: 'ignore' }).status === 0;
const skip = (!executablePath && 'no Chromium found') || (!hasPython && 'python3 not installed');
let ctx, browser, py, appUrl;

const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

before(async () => {
  if (skip) return;
  ctx = await startTestServer(); // production mode: no dev token endpoint, no demo pages
  const port = await freePort();
  py = spawn('python3', [path.join(root, 'examples/backends/python/app.py')], {
    cwd: path.join(root, 'examples/backends/python'),
    env: { ...process.env, SELFRTC_URL: ctx.baseUrl, SELFRTC_API_KEY: API_KEY, SELFRTC_API_SECRET: API_SECRET, PORT: String(port) },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  appUrl = `http://localhost:${port}`;
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${appUrl}/api/selfrtc-token?user=probe`)).ok) break; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await launchBrowser(executablePath);
});

after(async () => {
  await browser?.close();
  py?.kill();
  await ctx?.server.close();
});

async function open(me) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.error(`[${me}]`, e.message));
  await page.goto(`${appUrl}/?me=${me}`);
  await page.waitForFunction(() => window.client?.calls.state === 'connected', null, { timeout: 15000 });
  return page;
}

const videosPlaying = (page) => page.evaluate(() => [...document.querySelectorAll('.ortc-overlay video')].filter((v) => v.videoWidth > 0).length);

test('plain HTML page + Python backend: alice video-calls bob', { skip }, async () => {
  const alice = await open('alice');
  const bob = await open('bob');
  await alice.fill('#to', 'bob');
  await alice.click('#dial button[data-video="true"]');
  await bob.waitForSelector('.ortc-overlay [data-action="accept"]', { timeout: 10000 });
  assert.match(await bob.locator('.ortc-overlay').innerText(), /alice/i);
  await bob.click('.ortc-overlay [data-action="accept"]');
  for (const p of [alice, bob]) {
    await p.waitForFunction(() => [...document.querySelectorAll('.ortc-overlay video')].filter((v) => v.videoWidth > 0).length >= 2, null, { timeout: 15000 });
  }
  console.log('videos playing:', await videosPlaying(alice), await videosPlaying(bob));
  await alice.click('.ortc-overlay [data-action="hangup"]');
  await bob.waitForFunction(() => window.client.calls.active.length === 0, null, { timeout: 10000 });
});
