import type { CallPushPayload } from '@selfrtc/protocol';

/** A SelfRTC call push (FCM data message or APNs VoIP payload), parsed. */
export interface CallPush {
  type: CallPushPayload['type'];
  callId: string;
  callerIdentity: string;
  callerName: string;
  video: boolean;
  /** Unix ms; 0 if unknown. */
  ringUntil: number;
  metadata: Record<string, string>;
  /** Lets this device decline without a session: POST /v1/calls/{id}/reject. */
  ticket: string;
  serverUrl: string;
}

const TYPES = new Set(['call.incoming', 'call.cancelled', 'call.handledElsewhere', 'call.missed']);

/** Returns null when `data` is not a SelfRTC call push (so you can pass every message through). */
export function parseCallPush(data: Record<string, unknown> | null | undefined): CallPush | null {
  if (!data || typeof data !== 'object') return null;
  const type = data.type;
  if (typeof type !== 'string' || !TYPES.has(type) || typeof data.callId !== 'string') return null;
  const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));
  let metadata: Record<string, string> = {};
  try {
    const parsed = JSON.parse(str(data.metadata) || '{}');
    if (parsed && typeof parsed === 'object') metadata = parsed;
  } catch {
    /* ignore */
  }
  return {
    type: type as CallPush['type'],
    callId: data.callId,
    callerIdentity: str(data.callerIdentity),
    callerName: str(data.callerName) || str(data.callerIdentity) || 'Unknown',
    video: str(data.video) === 'true',
    ringUntil: Number(str(data.ringUntil)) || 0,
    metadata,
    ticket: str(data.ticket),
    serverUrl: str(data.serverUrl),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * CallKit / ConnectionService need a UUID per call. SelfRTC call ids are UUIDs and are used as-is;
 * anything else gets a name-based (SHA-1, v5-style) UUID. Same derivation as the Flutter SDK and
 * the iOS PushKit glue (ios/SelfRTCPushKit.m).
 */
export function callkitUuid(callId: string): string {
  if (UUID_RE.test(callId)) return callId.toLowerCase();
  const b = sha1(utf8(`selfrtc-call:${callId}`)).slice(0, 16);
  b[6] = (b[6]! & 0x0f) | 0x50;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** http(s) base URL of the server from a push's serverUrl (accepts ws/wss too). */
export function httpBase(serverUrl: string): string {
  return serverUrl
    .trim()
    .replace(/^ws:/i, 'http:')
    .replace(/^wss:/i, 'https:')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
}

/** Declines a ringing call using the push ticket (works while the app has no session). */
export async function declineWithTicket(push: Pick<CallPush, 'callId' | 'ticket' | 'serverUrl'>, reason: 'declined' | 'busy' = 'declined'): Promise<boolean> {
  if (!push.ticket || !push.serverUrl) return false;
  try {
    const res = await fetch(`${httpBase(push.serverUrl)}/v1/calls/${encodeURIComponent(push.callId)}/reject`, {
      method: 'POST',
      headers: { authorization: `Bearer ${push.ticket}`, 'content-type': 'application/json' },
      body: JSON.stringify({ reason }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (const ch of s) {
    let c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    c = 0;
  }
  return new Uint8Array(out);
}

/** Minimal SHA-1 (only used to derive CallKit UUIDs for non-UUID call ids). */
export function sha1(msg: Uint8Array): Uint8Array {
  const len = msg.length;
  const words = new Uint32Array((((len + 8) >> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2]! |= msg[i]! << (24 - (i % 4) * 8);
  words[len >> 2]! |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 1] = len * 8;
  let [a, b, c, d, e] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let i = 0; i < words.length; i += 16) {
    for (let t = 0; t < 80; t++) w[t] = t < 16 ? words[i + t]! : rol(w[t - 3]! ^ w[t - 8]! ^ w[t - 14]! ^ w[t - 16]!, 1);
    let [A, B, C, D, E] = [a, b, c, d, e];
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (B & C) | (~B & D) : t < 40 ? B ^ C ^ D : t < 60 ? (B & C) | (B & D) | (C & D) : B ^ C ^ D;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const tmp = (rol(A, 5) + f + E + k + w[t]!) >>> 0;
      [E, D, C, B, A] = [D, C, rol(B, 30) >>> 0, A, tmp];
    }
    [a, b, c, d, e] = [(a + A) >>> 0, (b + B) >>> 0, (c + C) >>> 0, (d + D) >>> 0, (e + E) >>> 0];
  }
  const out = new Uint8Array(20);
  [a, b, c, d, e].forEach((v, i) => {
    out[i * 4] = v >>> 24;
    out[i * 4 + 1] = (v >>> 16) & 255;
    out[i * 4 + 2] = (v >>> 8) & 255;
    out[i * 4 + 3] = v & 255;
  });
  return out;
}
