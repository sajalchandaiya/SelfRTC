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
  const devMode = bool(env.OPENRTC_DEV_MODE, false);

  // OPENRTC_API_KEYS="key1:secret1,key2:secret2"
  const apiKeys = new Map<string, string>();
  for (const pair of list(env.OPENRTC_API_KEYS)) {
    const idx = pair.indexOf(':');
    if (idx <= 0) throw new Error(`Invalid OPENRTC_API_KEYS entry "${pair}" (expected key:secret)`);
    const key = pair.slice(0, idx);
    const secret = pair.slice(idx + 1);
    if (secret.length < 32) throw new Error(`API secret for "${key}" must be at least 32 characters`);
    apiKeys.set(key, secret);
  }
  if (apiKeys.size === 0) {
    if (!devMode) throw new Error('OPENRTC_API_KEYS is required (format key:secret). Use `openrtc create-app` to generate one.');
    apiKeys.set(DEV_API_KEY, DEV_API_SECRET);
  }

  const turnUrls = list(env.OPENRTC_TURN_URLS);
  const turnSecret = env.OPENRTC_TURN_SECRET || undefined;
  if (turnUrls.length > 0 && !turnSecret) throw new Error('OPENRTC_TURN_SECRET is required when OPENRTC_TURN_URLS is set');

  const minPort = int(env.OPENRTC_RTC_MIN_PORT, 40000, 'OPENRTC_RTC_MIN_PORT');
  const maxPort = int(env.OPENRTC_RTC_MAX_PORT, 49999, 'OPENRTC_RTC_MAX_PORT');
  if (minPort > maxPort) throw new Error('OPENRTC_RTC_MIN_PORT must be <= OPENRTC_RTC_MAX_PORT');

  const here = path.dirname(fileURLToPath(import.meta.url));
  const port = int(env.OPENRTC_PORT, 7880, 'OPENRTC_PORT');
  const announcedAddress = env.OPENRTC_ANNOUNCED_ADDRESS ?? detectLocalIp();

  return {
    host: env.OPENRTC_HOST ?? '0.0.0.0',
    port,
    devMode,
    apiKeys,
    numWorkers: int(env.OPENRTC_NUM_WORKERS, Math.max(1, os.availableParallelism()), 'OPENRTC_NUM_WORKERS'),
    rtc: {
      listenIp: env.OPENRTC_RTC_LISTEN_IP ?? '0.0.0.0',
      announcedAddress,
      minPort,
      maxPort,
      enableUdp: bool(env.OPENRTC_RTC_UDP, true),
      enableTcp: bool(env.OPENRTC_RTC_TCP, true),
    },
    ice: {
      stunUrls: list(env.OPENRTC_STUN_URLS),
      turnUrls,
      turnSecret,
      turnCredentialTtlSeconds: int(env.OPENRTC_TURN_TTL_SECONDS, 24 * 3600, 'OPENRTC_TURN_TTL_SECONDS'),
    },
    staticDir: env.OPENRTC_STATIC_DIR ?? path.resolve(here, '../../examples/web-basic/public'),
    sdkDir: env.OPENRTC_SDK_DIR ?? path.resolve(here, '../../sdks/web'),
    maxPeersPerRoom: int(env.OPENRTC_MAX_PEERS_PER_ROOM, 50, 'OPENRTC_MAX_PEERS_PER_ROOM'),
    dbPath: env.OPENRTC_DB_PATH ?? path.resolve('data/openrtc.db'),
    ringTimeoutSeconds: int(env.OPENRTC_RING_TIMEOUT_SECONDS, 30, 'OPENRTC_RING_TIMEOUT_SECONDS'),
    publicUrl: (env.OPENRTC_PUBLIC_URL ?? `http://${announcedAddress}:${port}`).replace(/\/+$/, ''),
    tls:
      env.OPENRTC_TLS_CERT && env.OPENRTC_TLS_KEY ? { certFile: env.OPENRTC_TLS_CERT, keyFile: env.OPENRTC_TLS_KEY } : undefined,
    vapidSubject:
      env.OPENRTC_VAPID_SUBJECT ??
      (env.OPENRTC_PUBLIC_URL?.startsWith('https://') ? env.OPENRTC_PUBLIC_URL : 'mailto:admin@openrtc.invalid'),
  };
}
