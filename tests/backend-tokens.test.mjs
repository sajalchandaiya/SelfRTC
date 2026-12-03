// Every backend token example in examples/backends/ must produce a token the server accepts.
// Languages whose runtime isn't installed are skipped (CI on ubuntu-latest has all of them).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startTestServer, API_KEY, API_SECRET } from './helpers.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = (p) => path.join(root, 'examples/backends', p);
const has = (cmd, args = ['--version']) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const execFileAsync = promisify(execFile);

/** Runs an example asynchronously (compilers like `go run` take seconds; never block the event loop). */
async function runExample(l, args, env) {
  try {
    const { stdout } = await execFileAsync(l.cmd, [...l.args, ...args], { env, encoding: 'utf8', timeout: 180_000 });
    return stdout.trim().split('\n').at(-1);
  } catch (e) {
    throw new Error(`${l.lang} example failed: ${e.message}\n--- stdout ---\n${e.stdout}\n--- stderr ---\n${e.stderr}`);
  }
}

const LANGS = [
  { lang: 'node', cmd: process.execPath, args: [dir('node/selfrtc-token.mjs')], available: true },
  { lang: 'python', cmd: 'python3', args: [dir('python/selfrtc_token.py')] },
  { lang: 'ruby', cmd: 'ruby', args: [dir('ruby/selfrtc_token.rb')] },
  { lang: 'php', cmd: 'php', args: [dir('php/selfrtc_token.php')] },
  { lang: 'go', cmd: 'go', args: ['run', dir('go/selfrtc_token.go')], probe: ['version'] },
  { lang: 'java', cmd: 'java', args: [dir('java/SelfRtcToken.java')], probe: ['-version'] },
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
    const env = { ...process.env, SELFRTC_API_KEY: API_KEY, SELFRTC_API_SECRET: API_SECRET };
    const run = (...a) => runExample(l, a, env);
    // Session token, with a display name that needs JSON escaping.
    const name = 'Zoë "Z" O\'Neil';
    const session = await run(`user-${l.lang}`, name);
    const claims = decode(session);
    assert.equal(claims.iss, API_KEY);
    assert.equal(claims.sub, `user-${l.lang}`);
    assert.equal(claims.name, name);
    assert.equal(claims.room, undefined);
    assert.ok(claims.exp > Date.now() / 1000 + 3600);
    assert.equal((await history(session)).status, 200, 'server accepts the session token');
    // Room token.
    const roomTok = await run(`user-${l.lang}`, 'X', 'room-42');
    assert.equal(decode(roomTok).room, 'room-42');
    assert.equal((await history(roomTok)).status, 200);
    // Wrong secret → rejected.
    const bad = await runExample(l, ['mallory'], { ...env, SELFRTC_API_SECRET: 'x'.repeat(40) });
    assert.equal((await history(bad)).status, 401);
  });
}

test('server serves the browser SDK build at /sdk/selfrtc.js (CORS open)', async () => {
  const r = await fetch(`${ctx.baseUrl}/sdk/selfrtc.js`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.match(await r.text(), /SelfRTC/);
  assert.equal((await fetch(`${ctx.baseUrl}/sdk/selfrtc-sw.js`)).status, 200);
  assert.equal((await fetch(`${ctx.baseUrl}/sdk/../package.json`)).status, 404);
});
