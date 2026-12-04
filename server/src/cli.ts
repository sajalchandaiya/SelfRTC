#!/usr/bin/env node
import './load-env.js';
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createAccessToken } from './auth/tokens.js';
import { Store } from './store/Store.js';
import type { PushConfig } from './push/types.js';
import { mergeFirebaseClient, parseFirebaseWebConfig, parseGoogleServiceInfoPlist, parseGoogleServicesJson } from './push/firebaseFiles.js';

const USAGE = `Usage:
  selfrtc create-app
      Generate a new API key + secret. Add it to SELFRTC_API_KEYS as "key:secret".

  selfrtc create-token --api-key <key> --api-secret <secret> [--room <room>] --identity <id> [--name <name>] [--ttl <seconds>] [--no-publish] [--no-subscribe]
      Mint an access token (for testing; normally your backend does this). Omit --room for a session (calling) token.

  selfrtc app set-push --api-key <key> [options]
      Store push credentials for an app (in SELFRTC_DB_PATH, default ./data/selfrtc.db). Options:
        --firebase-service-account <file.json>   Firebase Admin service account (sends Android + web pushes)
        --google-services <google-services.json> Android client config     [--android-package <name>]
        --google-service-info <GoogleService-Info.plist>  iOS client config
        --firebase-web-config <web-config.json>  Web client config         [--vapid-key <key>]
        --apns-key <AuthKey_XXXX.p8> --apns-key-id <id> --apns-team-id <id> --ios-bundle-id <id> [--apns-production]
                                                 iOS VoIP pushes (CallKit). Use --apns-production for App Store/TestFlight builds.

  selfrtc app show-push --api-key <key>
      Show what is configured (secrets redacted).

  selfrtc call --to <identity>[,<identity>…] [--server <url>] [--as <identity>] [--video]
               [--cancel-after <s>] [--drop-after <s>] [--hold <s>]
               [--api-key <key> --api-secret <secret>]
      Place a test call from the terminal (no media) and print what happens: ringing, accepted,
      declined, ended. For testing ringing on real phones: background / killed / locked.
        --cancel-after <s>  hang up properly after s seconds (phone should stop ringing at once)
        --drop-after <s>    drop the connection without hanging up (caller crash; the server ends
                            the call after SELFRTC_CALLER_GRACE_SECONDS)
        --hold <s>          how long to wait for the call to end (default: ring timeout + 15 s)
      Token: --api-key/--api-secret, else the first key in SELFRTC_API_KEYS, else the dev-mode
      /dev/token endpoint of --server (default http://localhost:7880).`;

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'create-app': {
      const key = `API${randomBytes(6).toString('hex')}`;
      const secret = randomBytes(32).toString('base64url');
      console.log(`API key:    ${key}\nAPI secret: ${secret}\n\nSELFRTC_API_KEYS=${key}:${secret}`);
      return;
    }
    case 'create-token': {
      const { values } = parseArgs({
        args: rest,
        options: {
          'api-key': { type: 'string' },
          'api-secret': { type: 'string' },
          room: { type: 'string' },
          identity: { type: 'string' },
          name: { type: 'string' },
          ttl: { type: 'string' },
          'no-publish': { type: 'boolean' },
          'no-subscribe': { type: 'boolean' },
        },
      });
      const apiKey = values['api-key'];
      const apiSecret = values['api-secret'];
      if (!apiKey || !apiSecret || !values.identity) throw new Error(USAGE);
      const token = await createAccessToken({
        apiKey,
        apiSecret,
        room: values.room,
        identity: values.identity,
        name: values.name,
        ttlSeconds: values.ttl ? Number(values.ttl) : undefined,
        grants: { publish: !values['no-publish'], subscribe: !values['no-subscribe'] },
      });
      console.log(token);
      return;
    }
    case 'call':
      await testCall(rest);
      return;
    case 'app': {
      const [sub, ...args] = rest;
      const { values } = parseArgs({
        args,
        options: {
          'api-key': { type: 'string' },
          'firebase-service-account': { type: 'string' },
          'google-services': { type: 'string' },
          'android-package': { type: 'string' },
          'google-service-info': { type: 'string' },
          'firebase-web-config': { type: 'string' },
          'vapid-key': { type: 'string' },
          'apns-key': { type: 'string' },
          'apns-key-id': { type: 'string' },
          'apns-team-id': { type: 'string' },
          'ios-bundle-id': { type: 'string' },
          'apns-production': { type: 'boolean' },
        },
      });
      const apiKey = values['api-key'];
      if (!apiKey || (sub !== 'set-push' && sub !== 'show-push')) throw new Error(USAGE);
      const store = new Store(process.env.SELFRTC_DB_PATH ?? path.resolve('data/selfrtc.db'));
      try {
        if (sub === 'show-push') {
          console.log(JSON.stringify(redact(store.getPushConfig(apiKey)), null, 2));
          return;
        }
        const read = (f: string) => readFileSync(f, 'utf8');
        const cfg: PushConfig = store.getPushConfig(apiKey) ?? {};
        if (values['firebase-service-account']) {
          const sa = JSON.parse(read(values['firebase-service-account']));
          if (!sa.project_id || !sa.client_email || !sa.private_key) throw new Error('not a Firebase service account file');
          cfg.fcm = { serviceAccount: { project_id: sa.project_id, client_email: sa.client_email, private_key: sa.private_key, token_uri: sa.token_uri } };
        }
        const parts = [cfg.firebaseClient ?? {}];
        if (values['google-services']) parts.push(parseGoogleServicesJson(read(values['google-services']), values['android-package']));
        if (values['google-service-info']) parts.push(parseGoogleServiceInfoPlist(read(values['google-service-info'])));
        if (values['firebase-web-config']) parts.push(parseFirebaseWebConfig(read(values['firebase-web-config']), values['vapid-key']));
        cfg.firebaseClient = mergeFirebaseClient(parts);
        if (values['apns-key']) {
          const keyId = values['apns-key-id'] ?? /AuthKey_([A-Z0-9]+)\.p8$/.exec(values['apns-key'])?.[1];
          if (!keyId || !values['apns-team-id'] || !values['ios-bundle-id']) {
            throw new Error('--apns-key needs --apns-key-id (or AuthKey_<ID>.p8 file name), --apns-team-id and --ios-bundle-id');
          }
          cfg.apns = {
            keyP8: read(values['apns-key']),
            keyId,
            teamId: values['apns-team-id'],
            bundleId: values['ios-bundle-id'],
            production: !!values['apns-production'],
          };
        }
        store.setPushConfig(apiKey, cfg);
        console.log('Saved. Current push config:');
        console.log(JSON.stringify(redact(cfg), null, 2));
      } finally {
        store.close();
      }
      return;
    }
    default:
      console.log(USAGE);
      process.exitCode = command ? 1 : 0;
  }
}

function redact(cfg: PushConfig | undefined): unknown {
  if (!cfg) return null;
  return {
    fcm: cfg.fcm ? { projectId: cfg.fcm.serviceAccount.project_id, clientEmail: cfg.fcm.serviceAccount.client_email, privateKey: '***' } : null,
    apns: cfg.apns ? { ...cfg.apns, keyP8: '***' } : null,
    firebaseClient: cfg.firebaseClient ?? null,
  };
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

/** `selfrtc call`: places a call over the session socket and narrates what happens. */
async function testCall(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      to: { type: 'string' },
      server: { type: 'string' },
      as: { type: 'string' },
      video: { type: 'boolean' },
      'cancel-after': { type: 'string' },
      'drop-after': { type: 'string' },
      hold: { type: 'string' },
      'api-key': { type: 'string' },
      'api-secret': { type: 'string' },
    },
  });
  const to = (values.to ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (to.length === 0) throw new Error(USAGE);
  const server = (values.server ?? 'http://localhost:7880').replace(/\/+$/, '');
  const identity = values.as ?? 'selfrtc-cli';
  const t0 = Date.now();
  const say = (msg: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s] ${msg}`);

  let apiKey = values['api-key'];
  let apiSecret = values['api-secret'];
  if (!apiKey || !apiSecret) {
    const first = (process.env.SELFRTC_API_KEYS ?? '').split(',')[0]?.trim();
    const i = first ? first.indexOf(':') : -1;
    if (first && i > 0) [apiKey, apiSecret] = [first.slice(0, i), first.slice(i + 1)];
  }
  let token: string;
  if (apiKey && apiSecret) {
    token = await createAccessToken({ apiKey, apiSecret, identity, name: 'SelfRTC CLI' });
  } else {
    const res = await fetch(`${server}/dev/token?identity=${encodeURIComponent(identity)}&name=SelfRTC%20CLI`);
    if (!res.ok) throw new Error(`no API key given and ${server}/dev/token failed (${res.status}); pass --api-key/--api-secret`);
    token = ((await res.json()) as { token: string }).token;
  }

  const wsUrl = `${server.replace(/^http/i, 'ws')}/ws?token=${encodeURIComponent(token)}`;
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error(`cannot connect to ${wsUrl.split('?')[0]}`)), { once: true });
  });
  let nextId = 1;
  const pending = new Map<number, (f: { ok: boolean; data?: unknown; error?: { code: string; message: string } }) => void>();
  let done!: () => void;
  const finished = new Promise<void>((r) => (done = r));
  ws.addEventListener('message', (e) => {
    const f = JSON.parse(String(e.data));
    if (typeof f.id === 'number') {
      pending.get(f.id)?.(f);
      pending.delete(f.id);
      return;
    }
    const d = f.data ?? {};
    switch (f.event) {
      case 'call.ringing': say(`ringing on ${d.by}'s device`); break;
      case 'call.accepted': say(`accepted by ${d.by}`); break;
      case 'call.rejected': say(`declined by ${d.by} (${d.reason})`); break;
      case 'call.updated': break;
      case 'call.ended':
        say(`call ended: ${d.reason}${d.by ? ` (by ${d.by})` : ''}`);
        done();
        break;
      default: say(`event ${f.event}`);
    }
  });
  const request = (method: string, data: unknown) =>
    new Promise<unknown>((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (f) => (f.ok ? resolve(f.data) : reject(new Error(`${method}: ${f.error?.code} ${f.error?.message}`))));
      ws.send(JSON.stringify({ id, method, data }));
    });

  await request('session.hello', { protocolVersion: 1, deviceId: `cli-${identity}`, platform: 'web' });
  const res = (await request('call.invite', { to, video: !!values.video })) as { call: { callId: string; ringUntil: number } };
  const callId = res.call.callId;
  say(`calling ${to.join(', ')} as "${identity}" (call ${callId})`);

  const cancelAfter = values['cancel-after'] ? Number(values['cancel-after']) : undefined;
  const dropAfter = values['drop-after'] ? Number(values['drop-after']) : undefined;
  if (cancelAfter !== undefined) {
    setTimeout(() => {
      say('hanging up (cancel)');
      void request('call.hangup', { callId }).catch((e) => say(String(e)));
    }, cancelAfter * 1000);
  }
  if (dropAfter !== undefined) {
    setTimeout(() => {
      say('dropping the connection without hanging up (simulated caller crash); the server should end the call shortly');
      ws.close();
      done();
    }, dropAfter * 1000);
  }
  const holdMs = values.hold ? Number(values.hold) * 1000 : Math.max(0, res.call.ringUntil - Date.now()) + 15_000;
  const timeout = new Promise<void>((r) => setTimeout(r, holdMs).unref());
  await Promise.race([finished, timeout]);
  if (ws.readyState === ws.OPEN) {
    await request('call.hangup', { callId }).catch(() => {});
    ws.close();
  }
}
