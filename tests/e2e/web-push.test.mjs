/**
 * Web push flow with a real service worker in Chromium:
 *   SDK subscribes + registers device → user closes tab → incoming call → server sends Web Push
 *   → service worker shows Accept/Decline notification → cancel replaces it with "Missed call"
 *   → opening the notification's deep link auto-answers and media flows.
 *
 * Headless Chromium can't reach Google's real push service, so: pushManager.subscribe() returns a
 * subscription pointing at a local fake push service (which records what the server sent), and the
 * push is delivered into the service worker via the DevTools protocol.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { createCallTicket } from '../../server/dist/auth/tokens.js';
import { API_KEY, API_SECRET, startTestServer } from '../helpers.mjs';
import { findChromium, launchBrowser } from './browser.mjs';

const executablePath = findChromium();
const skip = !executablePath && 'no Chromium found';
let ctx, browser, pushService;
const pushRequests = [];

before(async () => {
  if (!executablePath) return;
  ctx = await startTestServer({ SELFRTC_DEV_MODE: 'true' });
  browser = await launchBrowser(executablePath);
  pushService = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      pushRequests.push({ url: req.url, headers: req.headers, size: Buffer.concat(chunks).length });
      res.writeHead(201).end();
    });
  });
  await new Promise((r) => pushService.listen(0, '127.0.0.1', r));
});

after(async () => {
  await browser?.close();
  await ctx?.server.close();
  pushService?.close();
});

async function waitFor(fn, what, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
}

async function payloadFor(call, identity, type) {
  return {
    type,
    callId: call.callId,
    callerIdentity: call.caller.identity,
    callerName: call.caller.displayName,
    video: String(call.video),
    ringUntil: String(call.ringUntil),
    metadata: '{}',
    ticket: await createCallTicket(API_KEY, API_SECRET, identity, call.callId, call.ringUntil + 60000),
    serverUrl: ctx.baseUrl,
  };
}

test('web push: register → ring while tab closed → notification → missed → deep-link accept', { skip }, async () => {
  const endpoint = `http://127.0.0.1:${pushService.address().port}/push/wendy`;
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') };

  const wendyCtx = await browser.newContext({ permissions: ['camera', 'microphone', 'notifications'] });
  await wendyCtx.addInitScript(({ endpoint, keys }) => {
    let sub = null;
    PushManager.prototype.getSubscription = async () => sub;
    PushManager.prototype.subscribe = async (opts) => {
      sub = {
        endpoint,
        options: { applicationServerKey: opts.applicationServerKey.buffer },
        toJSON: () => ({ endpoint, expirationTime: null, keys }),
        unsubscribe: async () => ((sub = null), true),
      };
      return sub;
    };
  }, { endpoint, keys });

  // 1. Wendy signs in once → SDK registers the service worker and the push subscription.
  const wendy = await wendyCtx.newPage();
  await wendy.goto(`${ctx.baseUrl}/call.html?me=wendy`);
  await waitFor(() => ctx.server.store.devicesFor(API_KEY, 'wendy')[0]?.pushToken, 'push subscription registered');
  assert.equal(JSON.parse(ctx.server.store.devicesFor(API_KEY, 'wendy')[0].pushToken).endpoint, endpoint);
  await waitFor(() => wendy.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === 'activated'), 'service worker active');

  // 2. She closes the tab (no live session left).
  await wendy.goto(`${ctx.baseUrl}/healthz`);
  await waitFor(() => ctx.server.sessions.sessions(API_KEY, 'wendy').length === 0, 'wendy offline');

  // 3. Vic calls her → the server sends an encrypted Web Push to her subscription.
  const vicCtx = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const vic = await vicCtx.newPage();
  await vic.goto(`${ctx.baseUrl}/call.html?me=vic`);
  await vic.waitForFunction(() => window.selfrtcClient?.calls.state === 'connected');
  const first = await vic.evaluate(async () => (await window.selfrtcClient.calls.invite({ to: 'wendy', video: true })).info);
  const req = await waitFor(() => pushRequests.find((r) => r.url === '/push/wendy'), 'push to wendy');
  assert.equal(req.headers['content-encoding'], 'aes128gcm');

  // 4. Deliver that push into her service worker → ringing notification with Accept / Decline.
  const cdp = await wendyCtx.newCDPSession(wendy);
  const registrations = [];
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => registrations.push(...e.registrations));
  await cdp.send('ServiceWorker.enable');
  const reg = await waitFor(() => registrations.find((r) => r.scopeURL.startsWith(ctx.baseUrl) && !r.isDeleted), 'sw registration');
  const deliver = async (payload) =>
    cdp.send('ServiceWorker.deliverPushMessage', { origin: ctx.baseUrl, registrationId: reg.registrationId, data: JSON.stringify(payload) });
  const notifications = () =>
    wendy.evaluate(async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications()).map((n) => ({ title: n.title, body: n.body, tag: n.tag, actions: n.actions.map((a) => a.action) })));

  await deliver(await payloadFor(first, 'wendy', 'call.incoming'));
  const ringing = await waitFor(async () => (await notifications()).find((n) => n.tag === `selfrtc-call-${first.callId}`), 'ringing notification');
  assert.equal(ringing.title, 'Incoming video call');
  assert.equal(ringing.body, 'vic is calling');
  assert.deepEqual(ringing.actions, ['accept', 'decline']);

  // 5. Vic gives up → cancel push → ringing notification replaced by "Missed call".
  await vic.evaluate(() => window.selfrtcClient.calls.active[0].cancel());
  await waitFor(() => pushRequests.filter((r) => r.url === '/push/wendy').length >= 2, 'cancel push');
  await deliver(await payloadFor(first, 'wendy', 'call.cancelled'));
  await waitFor(async () => {
    const ns = await notifications();
    // The ringing notification is replaced in place (same tag) by "Missed call", without actions.
    const n = ns.find((x) => x.tag === `selfrtc-call-${first.callId}`);
    return ns.length === 1 && n?.title === 'Missed call' && n.actions.length === 0;
  }, 'missed-call notification');

  // 6. Second call; Wendy taps "Accept" → the worker opens the app with this deep link → SDK auto-answers.
  await vic.waitForFunction(() => window.selfrtcClient.calls.active.length === 0);
  const second = await vic.evaluate(async () => (await window.selfrtcClient.calls.invite({ to: 'wendy', video: true })).info);
  await wendy.goto(`${ctx.baseUrl}/call.html?selfrtcCall=${second.callId}&selfrtcAction=accept`);
  await vic.waitForFunction(() => window.selfrtcClient.calls.active[0]?.status === 'active', null, { timeout: 15000 });
  await wendy.waitForFunction(() => location.search === '', null, { timeout: 5000 }); // deep-link params cleaned up
  await vic.waitForFunction(
    () => {
      const v = document.querySelector('.ortc-tile video');
      return v && v.videoWidth > 0;
    },
    null,
    { timeout: 20000 },
  );
  await vic.evaluate(() => window.selfrtcClient.calls.active[0].hangup());
  await wendyCtx.close();
  await vicCtx.close();
});
