import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ClientConfig } from '@openrtc/protocol';
import type { CallManager } from '../calls/CallManager.js';
import type { ServerConfig } from '../config.js';
import { AuthError, verifyAccessToken, verifyCallTicket } from '../auth/tokens.js';
import type { PushService } from '../push/PushService.js';
import { RpcError } from '../rooms/errors.js';
import type { Store } from '../store/Store.js';

export function json(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function bearer(req: IncomingMessage): string {
  const h = req.headers.authorization ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m?.[1]) throw new AuthError('missing bearer token');
  return m[1];
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 16 * 1024) throw new RpcError('bad_request', 'body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return typeof v === 'object' && v !== null ? v : {};
  } catch {
    throw new RpcError('bad_request', 'invalid JSON body');
  }
}

/**
 * Public REST API (Bearer auth, CORS-enabled for browser apps on other origins).
 *   GET  /v1/client-config            public client settings (Firebase options, ring timeout)
 *   GET  /v1/calls?limit=&before=     call history of the token's identity
 *   POST /v1/calls/{id}/reject        decline (session token or push-payload ticket)
 * Returns false if the path isn't handled.
 */
export async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  deps: { config: ServerConfig; store: Store; calls: CallManager; push: PushService },
): Promise<boolean> {
  if (!url.pathname.startsWith('/v1/')) return false;
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'authorization, content-type');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return true;
  }

  try {
    if (req.method === 'GET' && url.pathname === '/v1/client-config') {
      const claims = await verifyAccessToken(bearer(req), deps.config.apiKeys);
      const cfg = deps.store.getPushConfig(claims.iss);
      const body: ClientConfig = {
        ringTimeoutSeconds: deps.config.ringTimeoutSeconds,
        push: deps.push.isConfigured(claims.iss),
        firebase: cfg?.firebaseClient,
        webPush: { vapidPublicKey: deps.push.vapid.publicKey },
      };
      json(res, 200, body);
      return true;
    }

    if (req.method === 'GET' && url.pathname === '/v1/calls') {
      const claims = await verifyAccessToken(bearer(req), deps.config.apiKeys);
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const before = url.searchParams.get('before');
      json(res, 200, { calls: deps.store.callHistory(claims.iss, claims.sub, limit, before ? Number(before) : undefined) });
      return true;
    }

    const rejectMatch = /^\/v1\/calls\/([^/]+)\/reject$/.exec(url.pathname);
    if (req.method === 'POST' && rejectMatch) {
      const callId = decodeURIComponent(rejectMatch[1]!);
      const token = bearer(req);
      let appKey: string;
      let identity: string;
      try {
        const ticket = await verifyCallTicket(token, deps.config.apiKeys);
        if (ticket.callId !== callId) throw new AuthError('ticket is for another call');
        appKey = ticket.iss;
        identity = ticket.sub;
      } catch (err) {
        if (err instanceof AuthError && err.message === 'ticket is for another call') throw err;
        const claims = await verifyAccessToken(token, deps.config.apiKeys);
        appKey = claims.iss;
        identity = claims.sub;
      }
      const body = await readJson(req);
      deps.calls.reject(appKey, callId, identity, body.reason === 'busy' ? 'busy' : 'declined');
      json(res, 200, {});
      return true;
    }

    json(res, 404, { error: 'not found' });
    return true;
  } catch (err) {
    if (err instanceof AuthError) json(res, 401, { error: { code: 'unauthorized', message: err.message } });
    else if (err instanceof RpcError) json(res, err.code === 'call_not_found' ? 404 : err.code === 'forbidden' ? 403 : 400, { error: { code: err.code, message: err.message } });
    else throw err;
    return true;
  }
}
