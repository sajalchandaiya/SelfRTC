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
      Show what is configured (secrets redacted).`;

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
