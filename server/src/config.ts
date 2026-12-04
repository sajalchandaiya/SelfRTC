import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ServerConfig {
  /** HTTP/WebSocket listen host and port. */
  host: string;
  port: number;
  /** Dev mode: serves the example app and exposes GET /dev/token. Never enable in production. */
  devMode: boolean;
  /** API key → API secret. Tokens must be signed with the secret of the key in their `iss` claim. */
  apiKeys: Map<string, string>;
  numWorkers: number;
  rtc: {
    listenIp: string;
    /** Public IP/hostname put into ICE candidates. */
    announcedAddress: string;
    minPort: number;
    maxPort: number;
    enableUdp: boolean;
    enableTcp: boolean;
  };
  ice: {
    stunUrls: string[];
    turnUrls: string[];
    /** coturn `static-auth-secret` (TURN REST API). Required when turnUrls is set. */
    turnSecret?: string;
    turnCredentialTtlSeconds: number;
  };
  /** Directory served as static files in dev mode. */
  staticDir: string;
  /** Web SDK package dir (browser build + service worker), served at /sdk/*. */
  sdkDir: string;
  maxPeersPerRoom: number;
  /** SQLite file for devices, push config and call history (":memory:" for tests). */
  dbPath: string;
  ringTimeoutSeconds: number;
  /** Cancel a ringing call this long after the caller went offline (see CallManagerOptions). */
  callerGraceSeconds: number;
  /** Public base URL of this server (put in push payloads so killed apps can reach it). */
  publicUrl: string;
  /** Serve HTTPS/WSS directly (PEM file paths). Otherwise put a TLS proxy in front. */
  tls?: { certFile: string; keyFile: string };
  /** VAPID "subject" for web push: an https URL or mailto: address identifying the server operator. */
  vapidSubject: string;
}

function list(v: string | undefined): string[] {
  return (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function int(v: string | undefined, fallback: number, name: string): number {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new Error(`${name} must be an integer, got "${v}"`);
  return n;
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

/** First non-internal IPv4 address, used as a sensible default for local/LAN testing. */
export function detectLocalIp(): string {
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return '127.0.0.1';
}

export const DEV_API_KEY = 'devkey';
export const DEV_API_SECRET = 'devsecret-change-me-devsecret-change-me';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const devMode = bool(env.SELFRTC_DEV_MODE, false);

  // SELFRTC_API_KEYS="key1:secret1,key2:secret2"
  const apiKeys = new Map<string, string>();
  for (const pair of list(env.SELFRTC_API_KEYS)) {
    const idx = pair.indexOf(':');
    if (idx <= 0) throw new Error(`Invalid SELFRTC_API_KEYS entry "${pair}" (expected key:secret)`);
    const key = pair.slice(0, idx);
    const secret = pair.slice(idx + 1);
    if (secret.length < 32) throw new Error(`API secret for "${key}" must be at least 32 characters`);
    apiKeys.set(key, secret);
  }
  if (apiKeys.size === 0) {
    if (!devMode) throw new Error('SELFRTC_API_KEYS is required (format key:secret). Generate one with `node server/dist/cli.js create-app`.');
    apiKeys.set(DEV_API_KEY, DEV_API_SECRET);
  }

  const turnUrls = list(env.SELFRTC_TURN_URLS);
  const turnSecret = env.SELFRTC_TURN_SECRET || undefined;
  if (turnUrls.length > 0 && !turnSecret) throw new Error('SELFRTC_TURN_SECRET is required when SELFRTC_TURN_URLS is set');

  const minPort = int(env.SELFRTC_RTC_MIN_PORT, 40000, 'SELFRTC_RTC_MIN_PORT');
  const maxPort = int(env.SELFRTC_RTC_MAX_PORT, 49999, 'SELFRTC_RTC_MAX_PORT');
  if (minPort > maxPort) throw new Error('SELFRTC_RTC_MIN_PORT must be <= SELFRTC_RTC_MAX_PORT');

  const here = path.dirname(fileURLToPath(import.meta.url));
  const port = int(env.SELFRTC_PORT, 7880, 'SELFRTC_PORT');
  const announcedAddress = env.SELFRTC_ANNOUNCED_ADDRESS ?? detectLocalIp();

  return {
    host: env.SELFRTC_HOST ?? '0.0.0.0',
    port,
    devMode,
    apiKeys,
    numWorkers: int(env.SELFRTC_NUM_WORKERS, Math.max(1, os.availableParallelism()), 'SELFRTC_NUM_WORKERS'),
    rtc: {
      listenIp: env.SELFRTC_RTC_LISTEN_IP ?? '0.0.0.0',
      announcedAddress,
      minPort,
      maxPort,
      enableUdp: bool(env.SELFRTC_RTC_UDP, true),
      enableTcp: bool(env.SELFRTC_RTC_TCP, true),
    },
    ice: {
      stunUrls: list(env.SELFRTC_STUN_URLS),
      turnUrls,
      turnSecret,
      turnCredentialTtlSeconds: int(env.SELFRTC_TURN_TTL_SECONDS, 24 * 3600, 'SELFRTC_TURN_TTL_SECONDS'),
    },
    staticDir: env.SELFRTC_STATIC_DIR ?? path.resolve(here, '../../examples/web-basic/public'),
    sdkDir: env.SELFRTC_SDK_DIR ?? path.resolve(here, '../../sdks/web'),
    maxPeersPerRoom: int(env.SELFRTC_MAX_PEERS_PER_ROOM, 50, 'SELFRTC_MAX_PEERS_PER_ROOM'),
    dbPath: env.SELFRTC_DB_PATH ?? path.resolve('data/selfrtc.db'),
    ringTimeoutSeconds: int(env.SELFRTC_RING_TIMEOUT_SECONDS, 30, 'SELFRTC_RING_TIMEOUT_SECONDS'),
    callerGraceSeconds: int(env.SELFRTC_CALLER_GRACE_SECONDS, 10, 'SELFRTC_CALLER_GRACE_SECONDS'),
    publicUrl: (env.SELFRTC_PUBLIC_URL ?? `http://${announcedAddress}:${port}`).replace(/\/+$/, ''),
    tls:
      env.SELFRTC_TLS_CERT && env.SELFRTC_TLS_KEY ? { certFile: env.SELFRTC_TLS_CERT, keyFile: env.SELFRTC_TLS_KEY } : undefined,
    vapidSubject:
      env.SELFRTC_VAPID_SUBJECT ??
      (env.SELFRTC_PUBLIC_URL?.startsWith('https://') ? env.SELFRTC_PUBLIC_URL : 'mailto:admin@selfrtc.invalid'),
  };
}
