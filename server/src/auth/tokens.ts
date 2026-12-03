import { SignJWT, decodeJwt, jwtVerify, errors as joseErrors } from 'jose';
import type { AccessTokenClaims } from '@selfrtc/protocol';

export class AuthError extends Error {}

const encoder = new TextEncoder();

export interface CreateTokenOptions {
  apiKey: string;
  apiSecret: string;
  identity: string;
  /** Omit to create a session (calling) token. */
  room?: string;
  name?: string;
  grants?: AccessTokenClaims['grants'];
  /** Token lifetime in seconds (default 6h). */
  ttlSeconds?: number;
}

/** Mints an access token. Runs on the customer's backend (never in the client app). */
export async function createAccessToken(opts: CreateTokenOptions): Promise<string> {
  if (!opts.identity) throw new Error('identity is required');
  const payload: Record<string, unknown> = { grants: opts.grants ?? { publish: true, subscribe: true } };
  if (opts.room) payload.room = opts.room;
  if (opts.name) payload.name = opts.name;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(opts.apiKey)
    .setSubject(opts.identity)
    .setIssuedAt()
    .setNotBefore('0s')
    .setExpirationTime(`${opts.ttlSeconds ?? 6 * 3600}s`)
    .sign(encoder.encode(opts.apiSecret));
}

/** Verifies signature, expiry and required claims. Throws AuthError on any problem. Rejects call tickets. */
export async function verifyAccessToken(token: string, apiKeys: Map<string, string>): Promise<AccessTokenClaims> {
  const { payload } = await verifyJwt(token, apiKeys);
  if (payload.typ !== undefined) throw new AuthError('not an access token');
  if (payload.room !== undefined && (typeof payload.room !== 'string' || !payload.room)) throw new AuthError('invalid room claim');
  const grants = (payload.grants ?? {}) as AccessTokenClaims['grants'];
  return {
    iss: payload.iss as string,
    sub: payload.sub as string,
    room: payload.room as string | undefined,
    name: typeof payload.name === 'string' ? payload.name : undefined,
    grants: { publish: grants?.publish !== false, subscribe: grants?.subscribe !== false },
    exp: payload.exp as number,
  };
}

export interface CallTicketClaims {
  iss: string;
  sub: string;
  callId: string;
}

/** Short-lived token put in push payloads so a killed app can decline via REST. */
export async function createCallTicket(apiKey: string, apiSecret: string, identity: string, callId: string, expiresAtMs: number): Promise<string> {
  return new SignJWT({ typ: 'call_ticket', callId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuer(apiKey)
    .setSubject(identity)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expiresAtMs / 1000))
    .sign(encoder.encode(apiSecret));
}

export async function verifyCallTicket(token: string, apiKeys: Map<string, string>): Promise<CallTicketClaims> {
  const { payload } = await verifyJwt(token, apiKeys);
  if (payload.typ !== 'call_ticket' || typeof payload.callId !== 'string') throw new AuthError('not a call ticket');
  return { iss: payload.iss as string, sub: payload.sub as string, callId: payload.callId };
}

async function verifyJwt(token: string, apiKeys: Map<string, string>) {
  let iss: string | undefined;
  try {
    iss = decodeJwt(token).iss;
  } catch {
    throw new AuthError('malformed token');
  }
  const secret = iss ? apiKeys.get(iss) : undefined;
  if (!iss || !secret) throw new AuthError('unknown API key');

  try {
    const { payload } = await jwtVerify(token, encoder.encode(secret), {
      issuer: iss,
      algorithms: ['HS256'],
      clockTolerance: 30,
    });
    if (typeof payload.sub !== 'string' || !payload.sub) throw new AuthError('token has no identity (sub)');
    if (typeof payload.exp !== 'number') throw new AuthError('token has no expiry');
    return { payload };
  } catch (err) {
    if (err instanceof AuthError) throw err;
    if (err instanceof joseErrors.JWTExpired) throw new AuthError('token expired');
    throw new AuthError('invalid token');
  }
}
