import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';
import { FakeMediaStreamTrack } from 'fake-mediastreamtrack';
import { API_KEY, TestClient, createSendTransport, delay, joinWithFakeDevice, startTestServer, token } from './helpers.mjs';

let ctx;
before(async () => {
  ctx = await startTestServer();
});
after(async () => {
  await ctx.server.close();
});

async function expectRejected(tok, reasonPart) {
  const ws = new WebSocket(`${ctx.wsUrl}?token=${encodeURIComponent(tok)}`);
  const closed = await new Promise((resolve) => ws.addEventListener('close', (e) => resolve(e)));
  assert.equal(closed.code, 4001);
  assert.match(closed.reason, reasonPart);
}

test('healthz responds', async () => {
  const res = await fetch(`${ctx.baseUrl}/healthz`);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'ok');
});

test('dev endpoints are disabled outside dev mode', async () => {
  assert.equal((await fetch(`${ctx.baseUrl}/dev/token?room=a&identity=b`)).status, 404);
  assert.equal((await fetch(`${ctx.baseUrl}/`)).status, 404);
});

test('rejects malformed, forged and expired tokens', async () => {
  await expectRejected('not-a-jwt', /malformed/);
  const forged = await new SignJWT({ room: 'r' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(API_KEY)
    .setSubject('mallory')
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode('wrong-secret-wrong-secret-wrong-secret'));
  await expectRejected(forged, /invalid token/);
  const unknownKey = await new SignJWT({ room: 'r' }).setProtectedHeader({ alg: 'HS256' }).setIssuer('nope').setSubject('x').setExpirationTime('1h').sign(new TextEncoder().encode('x'.repeat(40)));
  await expectRejected(unknownKey, /unknown API key/);
  await expectRejected(await token('old', 'r', { ttlSeconds: -120 }), /expired/);
});

test('requests before join are refused; wrong protocol version is refused', async () => {
  const c = await TestClient.connect(ctx.wsUrl, await token('early', 'room-prejoin'));
  const res = await c.request('createTransport', { direction: 'send' });
  assert.equal(res.ok, false);
  assert.equal(res.error.code, 'not_joined');
  const caps = (await c.call('getRouterRtpCapabilities')).routerRtpCapabilities;
  const bad = await c.request('join', { protocolVersion: 999, rtpCapabilities: caps });
  assert.equal(bad.error.code, 'unsupported_protocol_version');
  const unknown = await c.request('doMagic', {});
  assert.equal(unknown.error.code, 'bad_request');
  c.close();
});

test('publish → subscribe → mute → unpublish → leave flow', async () => {
  const room = 'room-flow';
  const alice = await joinWithFakeDevice(ctx.wsUrl, 'alice', room);
  assert.deepEqual(alice.joined.peers, []);

  const sendTransport = await createSendTransport(alice.client, alice.device);
  const audio = await sendTransport.produce({ track: new FakeMediaStreamTrack({ kind: 'audio' }), appData: { source: 'microphone' } });
  const video = await sendTransport.produce({ track: new FakeMediaStreamTrack({ kind: 'video' }), appData: { source: 'camera' } });

  // Bob joins later and sees Alice with both tracks.
  const bob = await joinWithFakeDevice(ctx.wsUrl, 'bob', room);
  assert.equal(bob.joined.peers.length, 1);
  const alicePeer = bob.joined.peers[0];
  assert.equal(alicePeer.identity, 'alice');
  assert.deepEqual(alicePeer.producers.map((p) => p.source).sort(), ['camera', 'microphone']);
  await alice.client.waitEvent('peerJoined', (d) => d.peer.identity === 'bob');

  await bob.client.call('createTransport', { direction: 'recv' });
  const consumed = await bob.client.call('consume', { producerId: video.id });
  assert.equal(consumed.kind, 'video');
  assert.equal(consumed.source, 'camera');
  assert.equal(consumed.peerId, alicePeer.peerId);
  await bob.client.call('resumeConsumer', { consumerId: consumed.consumerId });

  // Cannot consume own producer.
  const own = await alice.client.request('consume', { producerId: audio.id });
  assert.equal(own.ok, false);

  // Mute/unmute is broadcast.
  await alice.client.call('pauseProducer', { producerId: audio.id });
  await bob.client.waitEvent('producerPaused', (d) => d.producerId === audio.id);
  await alice.client.call('resumeProducer', { producerId: audio.id });
  await bob.client.waitEvent('producerResumed', (d) => d.producerId === audio.id);

  // A producer created after Bob joined arrives as newProducer.
  const screen = await sendTransport.produce({ track: new FakeMediaStreamTrack({ kind: 'video' }), appData: { source: 'screen' } });
  const np = await bob.client.waitEvent('newProducer', (d) => d.producer.producerId === screen.id);
  assert.equal(np.producer.source, 'screen');

  // Unpublishing closes Bob's consumer.
  await alice.client.call('closeProducer', { producerId: video.id });
  await bob.client.waitEvent('producerClosed', (d) => d.producerId === video.id);
  await bob.client.waitEvent('consumerClosed', (d) => d.consumerId === consumed.consumerId);

  await alice.client.call('leave');
  await alice.client.closed;
  await bob.client.waitEvent('peerLeft', (d) => d.peerId === alicePeer.peerId);
  bob.client.close();
  await bob.client.closed;
  await delay(50);
  assert.equal(ctx.server.rooms.get(room), undefined, 'room is closed when empty');
});

test('same identity joining again replaces the old session', async () => {
  const first = await joinWithFakeDevice(ctx.wsUrl, 'carol', 'room-dup');
  const second = await joinWithFakeDevice(ctx.wsUrl, 'carol', 'room-dup');
  assert.equal((await first.client.waitEvent('kicked')).reason, 'duplicate_identity');
  assert.equal((await first.client.closed).code, 4002);
  assert.equal(second.joined.peers.length, 0);
  second.client.close();
});

test('tokens without publish grant cannot create a send transport', async () => {
  const c = await TestClient.connect(ctx.wsUrl, await token('viewer', 'room-grants', { grants: { publish: false, subscribe: true } }));
  const caps = (await c.call('getRouterRtpCapabilities')).routerRtpCapabilities;
  await c.call('join', { protocolVersion: 1, rtpCapabilities: caps });
  const send = await c.request('createTransport', { direction: 'send' });
  assert.equal(send.error.code, 'forbidden');
  assert.equal((await c.request('createTransport', { direction: 'recv' })).ok, true);
  c.close();
});

test('TURN credentials are issued when configured', async () => {
  const turnCtx = await startTestServer({ OPENRTC_TURN_URLS: 'turn:turn.example.com:3478', OPENRTC_TURN_SECRET: 's3cret' });
  try {
    const c = await TestClient.connect(turnCtx.wsUrl, await token('dave', 'room-turn'));
    const caps = (await c.call('getRouterRtpCapabilities')).routerRtpCapabilities;
    const { iceServers } = await c.call('join', { protocolVersion: 1, rtpCapabilities: caps });
    assert.equal(iceServers.length, 1);
    assert.match(iceServers[0].username, /^\d+:dave$/);
    assert.ok(iceServers[0].credential.length > 10);
    c.close();
  } finally {
    await turnCtx.server.close();
  }
});
