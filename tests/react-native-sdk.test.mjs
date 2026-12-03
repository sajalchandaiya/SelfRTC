// Pure-JS parts of the React Native SDK (no device needed), plus the web core changes it relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'selfrtc-rn-'));
const out = path.join(dir, 'push.mjs');
await build({ entryPoints: ['sdks/react-native/src/native/push.ts'], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'silent' });
const push = await import(pathToFileURL(out).href);
const { buildSocketUrl } = await import('../sdks/web/dist/SignalingClient.js');
const { randomId } = await import('../sdks/web/dist/calls/CallClient.js');

test('callkitUuid: UUID call ids pass through, others match the Flutter SDK derivation', () => {
  assert.equal(push.callkitUuid('3F2504E0-4F89-41D3-9A0C-0305E82C3301'), '3f2504e0-4f89-41d3-9a0c-0305e82c3301');
  // Same value the Flutter SDK's test expects for "abc".
  assert.equal(push.callkitUuid('abc'), 'b92c8d58-d200-58e7-836e-4daa796653a0');
  assert.match(push.callkitUuid('Zoë 📞'), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('sha1 matches node:crypto', () => {
  for (const s of ['', 'abc', 'selfrtc-call:x', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'Zoë "Z" O\'Neil 📞'.repeat(9)]) {
    const mine = Buffer.from(push.sha1(new TextEncoder().encode(s))).toString('hex');
    assert.equal(mine, createHash('sha1').update(s).digest('hex'), JSON.stringify(s));
  }
});

test('parseCallPush', () => {
  assert.equal(push.parseCallPush(undefined), null);
  assert.equal(push.parseCallPush({ type: 'chat.message', callId: 'x' }), null);
  assert.equal(push.parseCallPush({ type: 'call.incoming' }), null);
  const p = push.parseCallPush({
    type: 'call.incoming',
    callId: 'c1',
    callerIdentity: 'bob',
    callerName: '',
    video: 'true',
    ringUntil: '1700000000000',
    metadata: '{"topic":"x"}',
    ticket: 't',
    serverUrl: 'wss://rtc.example.com/',
  });
  assert.deepEqual(p, {
    type: 'call.incoming',
    callId: 'c1',
    callerIdentity: 'bob',
    callerName: 'bob',
    video: true,
    ringUntil: 1700000000000,
    metadata: { topic: 'x' },
    ticket: 't',
    serverUrl: 'wss://rtc.example.com/',
  });
  assert.deepEqual(push.parseCallPush({ type: 'call.missed', callId: 'c', metadata: 'not json' }).metadata, {});
});

test('httpBase', () => {
  assert.equal(push.httpBase('wss://rtc.example.com/'), 'https://rtc.example.com');
  assert.equal(push.httpBase('ws://10.0.2.2:7880/base//?x=1'), 'http://10.0.2.2:7880/base');
  assert.equal(push.httpBase(' https://a.b '), 'https://a.b');
});

test('buildSocketUrl works without URL.searchParams (React Native)', () => {
  assert.equal(buildSocketUrl('https://rtc.example.com', 't'), 'wss://rtc.example.com/ws?token=t');
  assert.equal(buildSocketUrl('http://localhost:7880/base/', 't'), 'ws://localhost:7880/base/ws?token=t');
  assert.equal(buildSocketUrl('wss://x.io', 'a b+/='), 'wss://x.io/ws?token=a%20b%2B%2F%3D');
  assert.throws(() => buildSocketUrl('rtc.example.com', 't'));
});

test('randomId falls back when crypto.randomUUID is missing', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    const ids = new Set(Array.from({ length: 200 }, () => randomId()));
    assert.equal(ids.size, 200);
    for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally {
    Object.defineProperty(globalThis, 'crypto', desc);
  }
});
