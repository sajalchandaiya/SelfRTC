// `selfrtc call`: the terminal test caller used for real-device ringing tests.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { API_KEY, API_SECRET, TestClient, startTestServer, token } from './helpers.mjs';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../server/dist/cli.js', import.meta.url));
let ctx;

before(async () => {
  ctx = await startTestServer({ SELFRTC_DB_PATH: ':memory:' });
});
after(async () => ctx.server.close());

test('selfrtc call rings the callee, then cancels and reports the end', async () => {
  const sam = await TestClient.connect(ctx.wsUrl, await token('sam'));
  await sam.call('session.hello', { protocolVersion: 1, deviceId: 'sam-1', platform: 'web' });
  const out = run(process.execPath, [cli, 'call', '--to', 'sam', '--server', ctx.baseUrl, '--api-key', API_KEY, '--api-secret', API_SECRET, '--cancel-after', '1'], {
    env: { ...process.env, SELFRTC_API_KEYS: '' },
  });
  const incoming = await sam.waitEvent('call.incoming', () => true, 5000);
  assert.equal(incoming.call.caller.identity, 'selfrtc-cli');
  await sam.call('call.ringing', { callId: incoming.call.callId });
  const ended = await sam.waitEvent('call.ended', (d) => d.call.callId === incoming.call.callId, 5000);
  assert.equal(ended.reason, 'cancelled');
  const { stdout } = await out;
  assert.match(stdout, /calling sam as "selfrtc-cli"/);
  assert.match(stdout, /ringing on sam's device/);
  assert.match(stdout, /call ended: cancelled/);
  sam.close();
});
