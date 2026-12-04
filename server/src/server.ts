import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { CloseCode } from '@selfrtc/protocol';
import type { ServerConfig } from './config.js';
import { AuthError, createAccessToken, verifyAccessToken } from './auth/tokens.js';
import { WorkerPool } from './media/WorkerPool.js';
import { RoomManager } from './rooms/RoomManager.js';
import { Connection } from './signaling/Connection.js';
import { serveStatic } from './http/static.js';
import { serveSdk } from './http/sdk.js';
import { handleApi, json } from './http/api.js';
import { Store } from './store/Store.js';
import { PushService } from './push/PushService.js';
import { SessionRegistry } from './calls/SessionRegistry.js';
import { CallManager } from './calls/CallManager.js';
import { SessionConnection } from './signaling/SessionConnection.js';
import { createLogger } from './logger.js';

const log = createLogger('server');
const HEARTBEAT_MS = 15_000;

export interface RunningServer {
  port: number;
  rooms: RoomManager;
  calls: CallManager;
  store: Store;
  sessions: SessionRegistry;
  close(): Promise<void>;
}

export async function startServer(
  config: ServerConfig,
  opts: { onFatal?: (err: Error) => void } = {},
): Promise<RunningServer> {
  const workers = await WorkerPool.create(config.numWorkers, (err) => opts.onFatal?.(err));
  const store = new Store(config.dbPath);
  const push = new PushService(store, config.vapidSubject);
  const sessions = new SessionRegistry();
  const calls = new CallManager(
    {
      apiKeys: config.apiKeys,
      ringTimeoutSeconds: config.ringTimeoutSeconds,
      callerGraceSeconds: config.callerGraceSeconds,
      publicUrl: config.publicUrl,
    },
    sessions,
    store,
    push,
  );
  const rooms = new RoomManager(workers, (name) => calls.onRoomClosed(name));
  calls.setRoomPresence((room, identity) => !!rooms.get(room)?.findPeerByIdentity(identity));
  const staticRoot = path.resolve(config.staticDir);

  const handler: http.RequestListener = async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/healthz') return json(res, 200, { status: 'ok', ...rooms.stats(), sessions: sessions.size });
      if (await handleApi(req, res, url, { config, store, calls, push })) return;
      if (await serveSdk(config.sdkDir, req, res, url.pathname)) return;

      if (config.devMode && url.pathname === '/dev/token') {
        // DEV ONLY: in production the customer's backend mints tokens with its API secret.
        // Without ?room= this returns a session (calling) token.
        const room = url.searchParams.get('room') ?? undefined;
        const identity = url.searchParams.get('identity');
        if (!identity) return json(res, 400, { error: 'identity is required' });
        const [apiKey, apiSecret] = [...config.apiKeys.entries()][0]!;
        const token = await createAccessToken({
          apiKey,
          apiSecret,
          room,
          identity,
          name: url.searchParams.get('name') ?? undefined,
        });
        // Dev only: lets apps on another local origin (e.g. `flutter run -d chrome`) fetch dev tokens.
        res.setHeader('access-control-allow-origin', '*');
        return json(res, 200, { token });
      }

      if (config.devMode && (await serveStatic(staticRoot, req, res))) return;
      json(res, 404, { error: 'not found' });
    } catch (err) {
      log.error('http error', { error: String(err) });
      if (!res.headersSent) json(res, 500, { error: 'internal error' });
    }
  };
  const httpServer = config.tls
    ? https.createServer({ cert: readFileSync(config.tls.certFile), key: readFileSync(config.tls.keyFile) }, handler)
    : http.createServer(handler);

  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
  const alive = new WeakSet<WebSocket>();

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, async (ws) => {
      alive.add(ws);
      ws.on('pong', () => alive.add(ws));
      // Buffer frames the client sends while we verify the token asynchronously.
      const early: string[] = [];
      const bufferEarly = (raw: Buffer, isBinary: boolean) => {
        if (!isBinary && early.length < 32) early.push(raw.toString());
      };
      ws.on('message', bufferEarly);
      const token = url.searchParams.get('token') ?? '';
      try {
        const claims = await verifyAccessToken(token, config.apiKeys);
        if (!claims.room) {
          // No room in the token → session socket (presence, devices, calls).
          ws.off('message', bufferEarly);
          new SessionConnection(ws, claims, { registry: sessions, calls, store }, early);
          return;
        }
        const room = await rooms.acquire(claims.room);
        if (ws.readyState !== ws.OPEN) {
          room.detachConnection();
          return;
        }
        ws.off('message', bufferEarly);
        new Connection(ws, room, claims, config, early);
      } catch (err) {
        const reason = err instanceof AuthError ? err.message : 'internal error';
        if (!(err instanceof AuthError)) log.error('connection setup failed', { error: String(err) });
        ws.close(CloseCode.Unauthorized, reason);
      }
    });
  });

  // Detect dead sockets (mobile networks drop silently).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(config.port, config.host, () => resolve());
  });
  const address = httpServer.address();
  const port = typeof address === 'object' && address ? address.port : config.port;
  log.info('listening', {
    url: `${config.tls ? 'https' : 'http'}://${config.host}:${port}`,
    devMode: config.devMode,
    announcedAddress: config.rtc.announcedAddress,
    rtcPorts: `${config.rtc.minPort}-${config.rtc.maxPort}`,
  });

  return {
    port,
    rooms,
    calls,
    store,
    sessions,
    async close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.close(CloseCode.ServerShutdown, 'server shutting down');
      rooms.closeAll();
      wss.close();
      await new Promise<void>((r) => httpServer.close(() => r()));
      httpServer.closeAllConnections();
      workers.close();
      calls.close();
      push.close();
      store.close();
    },
  };
}
