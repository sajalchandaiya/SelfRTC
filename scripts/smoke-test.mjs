#!/usr/bin/env node
/**
 * Checks a running SelfRTC server end to end. No dependencies (Node.js 22+).
 *
 *   node scripts/smoke-test.mjs https://rtc.example.com <API_KEY> <API_SECRET>
 *
 * 1. /healthz  2. /sdk/selfrtc.js  3. token auth on /v1/calls (and a wrong secret is rejected)
 * 4. alice calls bob over two session sockets → bob accepts
 * 5. both join the media room and the media engine (mediasoup) creates a WebRTC transport
 * Media packets themselves need open UDP ports + a correct SELFRTC_ANNOUNCED_ADDRESS; test those
 * with two real devices (see README → Deploy).
 */
import { createHmac } from 'node:crypto';

const [base, apiKey, apiSecret] = process.argv.slice(2);
if (!base || !apiKey || !apiSecret) {
  console.error('Usage: node scripts/smoke-test.mjs <server-url> <api-key> <api-secret>');
  process.exit(2);
}
const url = base.replace(/\/+$/, '');
const wsUrl = url.replace(/^http/, 'ws') + '/ws';

const b64 = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
function token(identity, secret = apiSecret) {
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: apiKey, sub: identity, name: identity, iat: now, exp: now + 600, grants: { publish: true, subscribe: true } })}`;
  return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`;
}

let step = 0;
async function check(name, fn) {
  step++;
  try {
    const detail = await fn();
    console.log(`✅ ${step}. ${name}${detail ? ` (${detail})` : ''}`);
  } catch (e) {
    console.error(`❌ ${step}. ${name}: ${e.message}`);
    process.exit(1);
  }
}

/** Minimal protocol client over the built-in WebSocket. */
async function connect(tok) {
  const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(tok)}`);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error(`WebSocket to ${wsUrl} failed (proxy must allow WebSocket upgrades)`)), { once: true });
  });
  let id = 0;
  const pending = new Map();
  const events = [];
  const waiters = new Set();
  ws.addEventListener('message', (m) => {
    const f = JSON.parse(m.data);
    if (f.event) { events.push(f); for (const w of waiters) w(f); }
    else { pending.get(f.id)?.(f); pending.delete(f.id); }
  });
  return {
    ws,
    async call(method, data = {}) {
      const res = await new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, resolve);
        ws.send(JSON.stringify({ id: n, method, data }));
        setTimeout(() => reject(new Error(`${method}: no response`)), 10_000);
      });
      if (!res.ok) throw new Error(`${method}: ${res.error?.code} ${res.error?.message}`);
      return res.data;
    },
    waitEvent(name, timeoutMs = 10_000) {
      const found = events.find((f) => f.event === name);
      if (found) return Promise.resolve(found.data);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timed out waiting for ${name}`)), timeoutMs);
        const w = (f) => { if (f.event === name) { clearTimeout(t); waiters.delete(w); resolve(f.data); } };
        waiters.add(w);
      });
    },
  };
}

console.log(`SelfRTC smoke test → ${url}\n`);
await check('server is up (/healthz)', async () => {
  const r = await fetch(`${url}/healthz`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return `rooms: ${(await r.json()).rooms ?? 0}`;
});
await check('browser SDK is served (/sdk/selfrtc.js)', async () => {
  const r = await fetch(`${url}/sdk/selfrtc.js`, { method: 'HEAD' });
  if (!r.ok) throw new Error(`HTTP ${r.status}. Was the server built with "npm run build"?`);
  return `${Math.round(Number(r.headers.get('content-length')) / 1024)} KB`;
});
await check('API key + secret are accepted', async () => {
  const r = await fetch(`${url}/v1/calls`, { headers: { authorization: `Bearer ${token('smoke-alice')}` } });
  if (r.status === 401) throw new Error('401: the key/secret do not match SELFRTC_API_KEYS on the server');
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
});
await check('a token signed with a wrong secret is rejected', async () => {
  const r = await fetch(`${url}/v1/calls`, { headers: { authorization: `Bearer ${token('mallory', 'x'.repeat(40))}` } });
  if (r.status !== 401) throw new Error(`expected 401, got ${r.status}`);
});

const alice = await connect(token('smoke-alice'));
const bob = await connect(token('smoke-bob'));
// Session sockets introduce themselves first (no push token: nothing is sent to real devices).
await alice.call('session.hello', { protocolVersion: 1, deviceId: 'smoke-test', platform: 'web' });
await bob.call('session.hello', { protocolVersion: 1, deviceId: 'smoke-test', platform: 'web' });
let call, aliceRoom, bobRoom;
await check('alice rings bob (session WebSocket + call.invite)', async () => {
  const res = await alice.call('call.invite', { to: ['smoke-bob'], video: true });
  call = res.call;
  aliceRoom = res.roomToken;
  await bob.waitEvent('call.incoming');
  return `call ${call.callId}`;
});
await check('bob accepts', async () => {
  const res = await bob.call('call.accept', { callId: call.callId });
  bobRoom = res.roomToken;
  await alice.waitEvent('call.accepted');
});
for (const [who, tok] of [['alice', () => aliceRoom], ['bob', () => bobRoom]]) {
  await check(`${who} joins the media room and gets a WebRTC transport (mediasoup)`, async () => {
    const media = await connect(tok());
    const { routerRtpCapabilities } = await media.call('getRouterRtpCapabilities');
    await media.call('join', { protocolVersion: 1, rtpCapabilities: routerRtpCapabilities, displayName: who });
    const t = await media.call('createTransport', { direction: 'send' });
    const cands = (t.iceCandidates ?? []).map((c) => `${c.protocol} ${c.address}:${c.port}`);
    media.ws.close();
    return `ICE: ${cands.join(', ') || 'none'}`;
  });
}
await check('hang up', async () => {
  await alice.call('call.hangup', { callId: call.callId });
  await bob.waitEvent('call.ended');
});
alice.ws.close();
bob.ws.close();
console.log('\nAll checks passed. If calls still fail between devices on different networks, check that the');
console.log('ICE addresses above are your PUBLIC IP (SELFRTC_ANNOUNCED_ADDRESS), the UDP ports are open, and TURN is set.');
