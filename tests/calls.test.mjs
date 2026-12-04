import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createECDH, randomBytes } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, jwtVerify } from 'jose';
import { startFakeApns, startFakeFcm } from './fakePush.mjs';
import { API_KEY, TestClient, delay, startTestServer, token } from './helpers.mjs';

let fcm, apns;
let ctx; // default server (30s ring timeout)

before(async () => {
  fcm = await startFakeFcm();
  apns = await startFakeApns();
  process.env.SELFRTC_FCM_ENDPOINT = fcm.url;
  process.env.SELFRTC_APNS_ENDPOINT = apns.url;
  ctx = await startTestServer({ SELFRTC_DB_PATH: ':memory:', SELFRTC_PUBLIC_URL: 'https://rtc.example.com' });
  configurePush(ctx);
});

after(async () => {
  await ctx.server.close();
  await fcm.close();
  await apns.close();
});

function configurePush(c) {
  c.server.store.setPushConfig(API_KEY, {
    fcm: { serviceAccount: fcm.serviceAccount },
    apns: { keyP8: apns.keyP8, keyId: 'KEY123', teamId: 'TEAM123', bundleId: 'com.acme.app', production: false },
    firebaseClient: { projectId: 'test-project', messagingSenderId: '123', android: { apiKey: 'AIza-android', appId: '1:123:android:abc' } },
  });
}

/** Opens a session socket and says hello. */
async function online(c, identity, deviceId, extra = {}) {
  const client = await TestClient.connect(c.wsUrl, await token(identity, undefined, { name: identity.toUpperCase() }));
  const hello = await client.call('session.hello', { protocolVersion: 1, deviceId, platform: 'web', ...extra });
  return { client, hello };
}

/** Registers a device then disconnects (like a phone whose app is killed). */
async function registerOfflineDevice(c, identity, deviceId, platform, tokens) {
  const { client } = await online(c, identity, deviceId, { platform, ...tokens });
  client.close();
  await client.closed;
  await delay(20);
}

const pushesFor = (tok, type) => fcm.messages.filter((m) => m.token === tok && (!type || m.data.type === type));

async function waitFor(fn, what, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = fn();
    if (v) return v;
    await delay(20);
  }
  assert.fail(`timed out waiting for ${what}`);
}

test('session.hello registers the device; unknown method before hello is refused', async () => {
  const client = await TestClient.connect(ctx.wsUrl, await token('solo'));
  const early = await client.request('call.invite', { to: ['x'], video: false });
  assert.equal(early.error.code, 'not_joined');
  const hello = await client.call('session.hello', { protocolVersion: 1, deviceId: 'solo-1', platform: 'web' });
  assert.equal(hello.identity, 'solo');
  assert.deepEqual(hello.calls, []);
  const roomMethod = await client.request('createTransport', { direction: 'send' });
  assert.equal(roomMethod.error.code, 'bad_request');
  client.close();
});

test('1:1 call: invite → incoming (socket + push) → ringing → accept → room → hangup → history', async () => {
  await registerOfflineDevice(ctx, 'bob', 'bob-phone', 'android', { pushToken: 'fcm-bob' });
  const alice = await online(ctx, 'alice', 'alice-web');
  const bob = await online(ctx, 'bob', 'bob-web');

  const { call, roomToken } = await alice.client.call('call.invite', { to: ['bob'], video: true, metadata: { chatId: '42' } });
  assert.equal(call.state, 'ringing');
  assert.equal(call.caller.displayName, 'ALICE');
  assert.equal(call.callees[0].displayName, 'BOB');
  assert.equal(decodeJwt(roomToken).room, call.room);

  // Live socket gets the event; the offline phone gets an FCM data push with a ticket.
  const incoming = await bob.client.waitEvent('call.incoming');
  assert.equal(incoming.call.callId, call.callId);
  const push = await waitFor(() => pushesFor('fcm-bob', 'call.incoming')[0], 'incoming push');
  assert.equal(push.data.callId, call.callId);
  assert.equal(push.data.callerName, 'ALICE');
  assert.equal(push.data.video, 'true');
  assert.equal(push.data.serverUrl, 'https://rtc.example.com');
  assert.deepEqual(JSON.parse(push.data.metadata), { chatId: '42' });
  assert.equal(push.android.priority, 'HIGH');
  const ticket = decodeJwt(push.data.ticket);
  assert.equal(ticket.typ, 'call_ticket');
  assert.equal(ticket.sub, 'bob');

  await bob.client.call('call.ringing', { callId: call.callId });
  await alice.client.waitEvent('call.ringing', (d) => d.by === 'bob');

  const accepted = await bob.client.call('call.accept', { callId: call.callId });
  assert.equal(accepted.call.state, 'active');
  assert.equal(decodeJwt(accepted.roomToken).sub, 'bob');
  await alice.client.waitEvent('call.accepted', (d) => d.by === 'bob');
  await waitFor(() => pushesFor('fcm-bob', 'call.handledElsewhere')[0], 'handledElsewhere push to the phone');

  // The room token really opens the call's media room.
  const media = await TestClient.connect(ctx.wsUrl, accepted.roomToken);
  assert.ok((await media.call('getRouterRtpCapabilities')).routerRtpCapabilities.codecs.length > 0);
  media.close();

  // Accepting twice is refused.
  assert.equal((await bob.client.request('call.accept', { callId: call.callId })).error.code, 'invalid_call_state');

  await alice.client.call('call.hangup', { callId: call.callId });
  const ended = await bob.client.waitEvent('call.ended');
  assert.equal(ended.reason, 'hangup');
  assert.equal(ended.by, 'alice');

  const res = await fetch(`${ctx.baseUrl}/v1/calls`, { headers: { authorization: `Bearer ${await token('bob')}` } });
  const { calls } = await res.json();
  assert.equal(calls[0].callId, call.callId);
  assert.equal(calls[0].state, 'ended');
  assert.equal(calls[0].endReason, 'hangup');
  alice.client.close();
  bob.client.close();
});

test('decline: caller is told, call ends as rejected', async () => {
  const carol = await online(ctx, 'carol', 'carol-1');
  const dave = await online(ctx, 'dave', 'dave-1');
  const { call } = await carol.client.call('call.invite', { to: ['dave'], video: false });
  await dave.client.waitEvent('call.incoming');
  await dave.client.call('call.reject', { callId: call.callId });
  assert.equal((await carol.client.waitEvent('call.rejected')).reason, 'declined');
  assert.equal((await carol.client.waitEvent('call.ended')).reason, 'rejected');
  carol.client.close();
  dave.client.close();
});

test('cancel: callee stops ringing everywhere (socket event + cancel push)', async () => {
  await registerOfflineDevice(ctx, 'frank', 'frank-phone', 'android', { pushToken: 'fcm-frank' });
  const erin = await online(ctx, 'erin', 'erin-1');
  const frank = await online(ctx, 'frank', 'frank-web');
  const { call } = await erin.client.call('call.invite', { to: ['frank'], video: false });
  await frank.client.waitEvent('call.incoming');
  await erin.client.call('call.cancel', { callId: call.callId });
  const ended = await frank.client.waitEvent('call.ended');
  assert.equal(ended.reason, 'cancelled');
  assert.equal(ended.call.callees[0].state, 'missed');
  await waitFor(() => pushesFor('fcm-frank', 'call.cancelled')[0], 'cancel push');
  erin.client.close();
  frank.client.close();
});

test('busy: calling someone who is in a call ends immediately with busy', async () => {
  const x = await online(ctx, 'xavier', 'x-1');
  const y = await online(ctx, 'yara', 'y-1');
  const z = await online(ctx, 'zed', 'z-1');
  const { call } = await x.client.call('call.invite', { to: ['yara'], video: false });
  await y.client.call('call.accept', { callId: call.callId });
  const second = await z.client.call('call.invite', { to: ['yara'], video: false });
  assert.equal(second.call.state, 'ended');
  assert.equal(second.call.endReason, 'busy');
  // And a user in a call cannot start another.
  assert.equal((await x.client.request('call.invite', { to: ['zed'], video: false })).error.code, 'invalid_call_state');
  await x.client.call('call.hangup', { callId: call.callId });
  for (const c of [x, y, z]) c.client.close();
});

test('iOS: incoming call is sent as an APNs VoIP push with a valid provider token', async () => {
  await registerOfflineDevice(ctx, 'ivy', 'ivy-iphone', 'ios', { pushToken: 'fcm-ivy', voipToken: 'voip-ivy' });
  const gus = await online(ctx, 'gus', 'gus-1');
  const { call } = await gus.client.call('call.invite', { to: ['ivy'], video: true });
  const req = await waitFor(() => apns.requests.find((r) => r.body.callId === call.callId), 'APNs request');
  assert.equal(req.headers[':path'], '/3/device/voip-ivy');
  assert.equal(req.headers['apns-push-type'], 'voip');
  assert.equal(req.headers['apns-topic'], 'com.acme.app.voip');
  assert.equal(req.headers['apns-priority'], '10');
  const jwt = req.headers.authorization.replace(/^bearer /, '');
  const { payload, protectedHeader } = await jwtVerify(jwt, apns.publicKey);
  assert.equal(payload.iss, 'TEAM123');
  assert.equal(protectedHeader.kid, 'KEY123');
  assert.equal(req.body.type, 'call.incoming');
  assert.equal(req.body.callerName, 'GUS');
  // No FCM data push to iOS for incoming calls (VoIP only).
  assert.equal(pushesFor('fcm-ivy', 'call.incoming').length, 0);
  await gus.client.call('call.cancel', { callId: call.callId });
  gus.client.close();
});

test('REST decline with the push ticket (app killed); ticket for another call is refused', async () => {
  await registerOfflineDevice(ctx, 'kim', 'kim-phone', 'android', { pushToken: 'fcm-kim' });
  const hal = await online(ctx, 'hal', 'hal-1');
  const first = await hal.client.call('call.invite', { to: ['kim'], video: false });
  const push = await waitFor(() => pushesFor('fcm-kim', 'call.incoming').find((m) => m.data.callId === first.call.callId), 'push');

  const wrong = await fetch(`${ctx.baseUrl}/v1/calls/not-this-call/reject`, { method: 'POST', headers: { authorization: `Bearer ${push.data.ticket}` } });
  assert.equal(wrong.status, 401);
  // A ticket can't be used to open sockets either.
  const ws = new WebSocket(`${ctx.wsUrl}?token=${push.data.ticket}`);
  assert.equal((await new Promise((r) => ws.addEventListener('close', r))).code, 4001);

  const ok = await fetch(`${ctx.baseUrl}/v1/calls/${first.call.callId}/reject`, { method: 'POST', headers: { authorization: `Bearer ${push.data.ticket}` } });
  assert.equal(ok.status, 200);
  assert.equal((await hal.client.waitEvent('call.ended')).reason, 'rejected');
  hal.client.close();
});

test('reconnecting callee gets the still-ringing call in session.hello', async () => {
  const ian = await online(ctx, 'ian', 'ian-1');
  const { call } = await ian.client.call('call.invite', { to: ['jill'], video: false });
  const jill = await online(ctx, 'jill', 'jill-phone', { platform: 'android' });
  assert.deepEqual(jill.hello.calls.map((c) => c.callId), [call.callId]);
  await jill.client.call('call.accept', { callId: call.callId });
  await ian.client.waitEvent('call.accepted');
  await ian.client.call('call.hangup', { callId: call.callId });
  ian.client.close();
  jill.client.close();
});

test('caller drops out of the call room while ringing → callee stops ringing (caller_offline)', async () => {
  const leo = await online(ctx, 'leo', 'leo-1');
  const mia = await online(ctx, 'mia', 'mia-1');
  const { call, roomToken } = await leo.client.call('call.invite', { to: ['mia'], video: false });
  const media = await TestClient.connect(ctx.wsUrl, roomToken);
  await media.call('getRouterRtpCapabilities');
  media.close(); // caller's app died
  assert.equal((await mia.client.waitEvent('call.ended', (d) => d.call.callId === call.callId)).reason, 'caller_offline');
  leo.client.close();
  mia.client.close();
});

test('caller session drops while ringing (never joined the room) → call cancelled after the grace period', async () => {
  const c = await startTestServer({ SELFRTC_DB_PATH: ':memory:', SELFRTC_CALLER_GRACE_SECONDS: '1' });
  try {
    const oli = await online(c, 'oli', 'oli-1');
    const pam = await online(c, 'pam', 'pam-1');
    const { call } = await oli.client.call('call.invite', { to: ['pam'], video: false });
    await pam.client.waitEvent('call.incoming');
    oli.client.close(); // caller's app killed / network gone
    const ended = await pam.client.waitEvent('call.ended', (d) => d.call.callId === call.callId, 4000);
    assert.equal(ended.reason, 'caller_offline');
    pam.client.close();
  } finally {
    await c.server.close();
  }
});

test('caller reconnects within the grace period → call keeps ringing', async () => {
  const c = await startTestServer({ SELFRTC_DB_PATH: ':memory:', SELFRTC_CALLER_GRACE_SECONDS: '1' });
  try {
    const quinn = await online(c, 'quinn', 'quinn-1');
    const rae = await online(c, 'rae', 'rae-1');
    const { call } = await quinn.client.call('call.invite', { to: ['rae'], video: false });
    await rae.client.waitEvent('call.incoming');
    quinn.client.close();
    await delay(200);
    const back = await online(c, 'quinn', 'quinn-1'); // network blip: back quickly
    assert.deepEqual(back.hello.calls.map((x) => x.callId), [call.callId]);
    await delay(1500);
    assert.ok(!rae.client.events.some((f) => f.event === 'call.ended'), 'call must not end');
    await rae.client.call('call.accept', { callId: call.callId });
    await back.client.waitEvent('call.accepted');
    back.client.close();
    rae.client.close();
  } finally {
    await c.server.close();
  }
});

test('client-config exposes public Firebase options only; requires a token', async () => {
  assert.equal((await fetch(`${ctx.baseUrl}/v1/client-config`)).status, 401);
  const res = await fetch(`${ctx.baseUrl}/v1/client-config`, { headers: { authorization: `Bearer ${await token('nina')}` } });
  const body = await res.json();
  assert.deepEqual(body.push, { fcm: true, apns: true, webPush: true });
  assert.ok(body.webPush.vapidPublicKey.length > 80);
  assert.equal(body.firebase.android.appId, '1:123:android:abc');
  assert.equal(body.ringTimeoutSeconds, 30);
  assert.ok(!JSON.stringify(body).includes('PRIVATE KEY'));
});

test('invalid FCM tokens are dropped', async () => {
  fcm.invalidTokens.add('fcm-stale');
  await registerOfflineDevice(ctx, 'olga', 'olga-phone', 'android', { pushToken: 'fcm-stale' });
  const pat = await online(ctx, 'pat', 'pat-1');
  const { call } = await pat.client.call('call.invite', { to: ['olga'], video: false });
  await waitFor(() => ctx.server.store.getDevice(API_KEY, 'olga-phone').pushToken === null, 'token to be cleared');
  await pat.client.call('call.cancel', { callId: call.callId });
  pat.client.close();
});

test('ring timeout → no_answer for caller, missed push for callee', async () => {
  const quick = await startTestServer({ SELFRTC_DB_PATH: ':memory:', SELFRTC_RING_TIMEOUT_SECONDS: '1' });
  configurePush(quick);
  try {
    await registerOfflineDevice(quick, 'quinn', 'quinn-phone', 'android', { pushToken: 'fcm-quinn' });
    const rob = await online(quick, 'rob', 'rob-1');
    const { call } = await rob.client.call('call.invite', { to: ['quinn'], video: false });
    const ended = await rob.client.waitEvent('call.ended', () => true, 3000);
    assert.equal(ended.reason, 'no_answer');
    assert.equal(ended.call.callees[0].state, 'missed');
    await waitFor(() => pushesFor('fcm-quinn', 'call.missed').find((m) => m.data.callId === call.callId), 'missed push');
    rob.client.close();
  } finally {
    await quick.server.close();
  }
});

test('web push: closed browser tab gets an encrypted, VAPID-signed push; 410 drops the subscription', async () => {
  const received = [];
  let status = 201;
  const pushService = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks) });
      res.writeHead(status).end();
    });
  });
  await new Promise((r) => pushService.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${pushService.address().port}/push/sub-1`;
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const subscription = JSON.stringify({ endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } });
  try {
    await registerOfflineDevice(ctx, 'wendy', 'wendy-browser', 'web', { pushToken: subscription });
    const vic = await online(ctx, 'vic', 'vic-1');
    const { call } = await vic.client.call('call.invite', { to: ['wendy'], video: true });
    const req = await waitFor(() => received[0], 'web push request');
    assert.equal(req.url, '/push/sub-1');
    assert.equal(req.headers['content-encoding'], 'aes128gcm');
    assert.equal(req.headers.urgency, 'high');
    assert.ok(Number(req.headers.ttl) > 0 && Number(req.headers.ttl) <= 30);
    assert.ok(req.body.length > 100, 'payload is encrypted, not empty');
    assert.ok(!req.body.toString('latin1').includes(call.callId), 'payload is not plaintext');
    // VAPID: "vapid t=<jwt>, k=<server public key>"; JWT audience = push service origin.
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.authorization);
    assert.equal(decodeProtectedHeader(jwt).alg, 'ES256');
    assert.equal(decodeJwt(jwt).aud, new URL(endpoint).origin);
    assert.equal(k, ctx.server.store.getSetting('vapid') && JSON.parse(ctx.server.store.getSetting('vapid')).publicKey);

    // Subscription expired at the push service → removed.
    status = 410;
    await vic.client.call('call.cancel', { callId: call.callId });
    await waitFor(() => ctx.server.store.getDevice(API_KEY, 'wendy-browser').pushToken === null, 'subscription to be dropped');
    vic.client.close();
  } finally {
    pushService.close();
  }
});

test('group call: invite two, add a third mid-call, everyone sees call.updated; re-add after decline', async () => {
  const [ann, ben, cat, dan] = await Promise.all(['g-ann', 'g-ben', 'g-cat', 'g-dan'].map((id) => online(ctx, id, `${id}-web`)));

  const { call } = await ann.client.call('call.invite', { to: ['g-ben', 'g-cat'], video: true });
  await ben.client.waitEvent('call.incoming', (d) => d.call.callId === call.callId);
  await cat.client.waitEvent('call.incoming', (d) => d.call.callId === call.callId);

  // Only people in the call may add.
  const notIn = await dan.client.request('call.add', { callId: call.callId, to: ['g-dan'] });
  assert.equal(notIn.error.code, 'forbidden');

  await ben.client.call('call.accept', { callId: call.callId });
  await cat.client.call('call.reject', { callId: call.callId });
  await ann.client.waitEvent('call.rejected', (d) => d.by === 'g-cat');

  // Ben (a callee) adds Dan while active.
  const added = await ben.client.call('call.add', { callId: call.callId, to: ['g-dan', 'g-ann', 'g-ben'] });
  assert.equal(added.call.state, 'active');
  assert.deepEqual(
    added.call.callees.map((c) => [c.identity, c.state]),
    [['g-ben', 'accepted'], ['g-cat', 'rejected'], ['g-dan', 'pending']],
  );
  const inc = await dan.client.waitEvent('call.incoming', (d) => d.call.callId === call.callId);
  assert.equal(inc.call.callees.length, 3);
  await ann.client.waitEvent('call.updated', (d) => d.call.callees.some((c) => c.identity === 'g-dan'));

  await dan.client.call('call.ringing', { callId: call.callId });
  await ben.client.waitEvent('call.ringing', (d) => d.by === 'g-dan'); // not only the caller
  await dan.client.call('call.accept', { callId: call.callId });
  await ann.client.waitEvent('call.accepted', (d) => d.by === 'g-dan');

  // Cat declined earlier; she can be re-invited.
  await ann.client.call('call.add', { callId: call.callId, to: ['g-cat'] });
  await cat.client.waitEvent('call.incoming', (d) => d.call.callees.find((c) => c.identity === 'g-cat')?.state === 'pending');
  await cat.client.call('call.accept', { callId: call.callId });

  // Caller leaves: call goes on for the other three.
  await ann.client.call('call.hangup', { callId: call.callId });
  const upd = await ben.client.waitEvent('call.updated', (d) => !d.call.callees.some((c) => c.state === 'pending') && d.call.state === 'active');
  assert.equal(upd.call.state, 'active');
  await ben.client.call('call.hangup', { callId: call.callId });
  await dan.client.call('call.hangup', { callId: call.callId });
  const ended = await cat.client.waitEvent('call.ended', (d) => d.call.callId === call.callId);
  assert.equal(ended.reason, 'hangup');

  const late = await ben.client.request('call.add', { callId: call.callId, to: ['g-ann'] });
  assert.equal(late.error.code, 'invalid_call_state');
  for (const p of [ann, ben, cat, dan]) p.client.close();
});
