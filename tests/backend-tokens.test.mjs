// Every backend token example in examples/backends/ must produce a token the server accepts.
// Languages whose runtime isn't installed are skipped (CI on ubuntu-latest has all of them).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, API_KEY, API_SECRET } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = (p) => path.join(root, 'examples/backends', p);
const has = (cmd, args = ['--version']) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;

const LANGS = [
  { lang: 'node', cmd: process.execPath, args: [dir('node/openrtc-token.mjs')], available: true },
  { lang: 'python', cmd: 'python3', args: [dir('python/openrtc_token.py')] },
  { lang: 'ruby', cmd: 'ruby', args: [dir('ruby/openrtc_token.rb')] },
  { lang: 'php', cmd: 'php', args: [dir('php/openrtc_token.php')] },
  { lang: 'go', cmd: 'go', args: ['run', dir('go/openrtc_token.go')], probe: ['version'] },
  { lang: 'java', cmd: 'java', args: [dir('java/OpenRtcToken.java')], probe: ['-version'] },
  { lang: 'csharp', cmd: 'dotnet', args: ['run', '--project', dir('csharp/cli'), '--'], probe: ['--list-sdks'] },
];

let ctx;
before(async () => { ctx = await startTestServer(); });
after(async () => { await ctx?.server.close(); });

const decode = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const history = (t) => fetch(`${ctx.baseUrl}/v1/calls`, { headers: { authorization: `Bearer ${t}` } });

for (const l of LANGS) {
  const available = l.available || has(l.cmd, l.probe);
  test(`backend token: ${l.lang}`, { skip: !available && `${l.cmd} not installed` }, async () => {
    const env = { ...process.env, OPENRTC_API_KEY: API_KEY, OPENRTC_API_SECRET: API_SECRET };
    const run = (...a) => execFileSync(l.cmd, [...l.args, ...a], { env, encoding: 'utf8', timeout: 120_000 }).trim().split('\n').at(-1);
    // Session token, with a display name that needs JSON escaping.
    const name = 'Zoë "Z" O\'Neil';
    const session = run(`user-${l.lang}`, name);
    const claims = decode(session);
    assert.equal(claims.iss, API_KEY);
    assert.equal(claims.sub, `user-${l.lang}`);
    assert.equal(claims.name, name);
    assert.equal(claims.room, undefined);
    assert.ok(claims.exp > Date.now() / 1000 + 3600);
    assert.equal((await history(session)).status, 200, 'server accepts the session token');
    // Room token.
    const roomTok = run(`user-${l.lang}`, 'X', 'room-42');
    assert.equal(decode(roomTok).room, 'room-42');
    assert.equal((await history(roomTok)).status, 200);
    // Wrong secret → rejected.
    const bad = execFileSync(l.cmd, [...l.args, 'mallory'], { env: { ...env, OPENRTC_API_SECRET: 'x'.repeat(40) }, encoding: 'utf8', timeout: 120_000 }).trim().split('\n').at(-1);
    assert.equal((await history(bad)).status, 401);
  });
}

test('server serves the browser SDK build at /sdk/openrtc.js (CORS open)', async () => {
  const r = await fetch(`${ctx.baseUrl}/sdk/openrtc.js`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.match(await r.text(), /OpenRTC/);
  assert.equal((await fetch(`${ctx.baseUrl}/sdk/openrtc-sw.js`)).status, 200);
  assert.equal((await fetch(`${ctx.baseUrl}/sdk/../package.json`)).status, 404);
});
