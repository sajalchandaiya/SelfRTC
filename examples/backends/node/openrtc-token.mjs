// Node.js 18+ — no dependencies.  Usage: node openrtc-token.mjs <identity> [name] [room]
import { createHmac } from 'node:crypto';

const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

/** Signs an access token. Omit `room` for calling (session) tokens. */
export function openrtcToken({ apiKey, apiSecret, identity, name, room, ttlSeconds = 6 * 3600 }) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { iss: apiKey, sub: String(identity), iat: now, exp: now + ttlSeconds, grants: { publish: true, subscribe: true } };
  if (name) payload.name = name;
  if (room) payload.room = room;
  const unsigned = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}`;
  return `${unsigned}.${createHmac('sha256', apiSecret).update(unsigned).digest('base64url')}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [identity = 'alice', name, room] = process.argv.slice(2);
  console.log(openrtcToken({ apiKey: process.env.OPENRTC_API_KEY, apiSecret: process.env.OPENRTC_API_SECRET, identity, name, room }));
}
