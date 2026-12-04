import type { WebSocket } from 'ws';
import {
  CloseCode,
  PROTOCOL_VERSION,
  type AccessTokenClaims,
  type Platform,
  type SessionEventMap,
  type SessionMethod,
  type SessionRequestMap,
} from '@selfrtc/protocol';
import type { CallManager } from '../calls/CallManager.js';
import type { LiveSession, SessionRegistry } from '../calls/SessionRegistry.js';
import { createLogger } from '../logger.js';
import { RpcError } from '../rooms/errors.js';
import type { Store } from '../store/Store.js';
import { asObject, oneOf, optStr, str } from './validate.js';

const log = createLogger('session');
const PLATFORMS: readonly Platform[] = ['web', 'android', 'ios', 'macos', 'windows', 'linux'];

type Handler<M extends SessionMethod> = (data: Record<string, unknown>) => Promise<SessionRequestMap[M]['res']>;

/** A "session" socket (token without a room): device registration + calling. */
export class SessionConnection implements LiveSession {
  readonly appKey: string;
  readonly identity: string;
  deviceId = '';
  displayName: string;
  private registered = false;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly ws: WebSocket,
    claims: AccessTokenClaims,
    private readonly deps: { registry: SessionRegistry; calls: CallManager; store: Store },
    earlyFrames: string[] = [],
  ) {
    this.appKey = claims.iss;
    this.identity = claims.sub;
    this.displayName = claims.name ?? claims.sub;
    for (const text of earlyFrames) this.enqueue(text);
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return void ws.close(CloseCode.ProtocolError, 'binary frames are not supported');
      this.enqueue(raw.toString());
    });
    ws.on('close', () => this.cleanup());
    ws.on('error', (err) => log.warn('socket error', { identity: this.identity, error: String(err) }));
  }

  private enqueue(text: string): void {
    this.queue = this.queue.then(() => this.handleFrame(text));
  }

  private async handleFrame(text: string): Promise<void> {
    let frame: { id?: unknown; method?: unknown; data?: unknown };
    try {
      frame = JSON.parse(text);
    } catch {
      return void this.ws.close(CloseCode.ProtocolError, 'invalid JSON');
    }
    if (typeof frame.id !== 'number' || typeof frame.method !== 'string') {
      return void this.ws.close(CloseCode.ProtocolError, 'frame must have numeric id and string method');
    }
    const { id, method } = frame;
    try {
      const handler = this.handlers[method as SessionMethod] as Handler<SessionMethod> | undefined;
      if (!handler) throw new RpcError('bad_request', `unknown method "${method}" on a session socket`);
      if (method !== 'session.hello' && !this.registered) throw new RpcError('not_joined', 'send session.hello first');
      const data = await handler(asObject(frame.data ?? {}));
      this.send({ id, ok: true, data });
    } catch (err) {
      const rpc = err instanceof RpcError ? err : new RpcError('internal', 'internal error');
      if (!(err instanceof RpcError)) log.error('request failed', { method, identity: this.identity, error: String(err) });
      this.send({ id, ok: false, error: { code: rpc.code, message: rpc.message } });
    }
  }

  private readonly handlers: { [M in SessionMethod]: Handler<M> } = {
    'session.hello': async (data) => {
      if (this.registered) throw new RpcError('bad_request', 'already said hello');
      if (data.protocolVersion !== PROTOCOL_VERSION) {
        throw new RpcError('unsupported_protocol_version', `server speaks protocol v${PROTOCOL_VERSION}`);
      }
      this.deviceId = str(data, 'deviceId');
      const platform = oneOf(data, 'platform', PLATFORMS);
      this.displayName = optStr(data, 'displayName') ?? this.displayName;
      const existing = this.deps.store.getDevice(this.appKey, this.deviceId);
      const sameUser = existing?.identity === this.identity;
      this.deps.store.upsertDevice({
        appKey: this.appKey,
        deviceId: this.deviceId,
        identity: this.identity,
        platform,
        displayName: this.displayName,
        pushToken: optStr(data, 'pushToken', 4096) ?? (sameUser ? existing.pushToken : null),
        voipToken: optStr(data, 'voipToken', 4096) ?? (sameUser ? existing.voipToken : null),
      });
      this.deps.registry.add(this);
      this.registered = true;
      log.info('session online', { identity: this.identity, deviceId: this.deviceId, platform });
      return { identity: this.identity, calls: this.deps.calls.callsFor(this.appKey, this.identity) };
    },

    'device.update': async (data) => {
      const device = this.deps.store.getDevice(this.appKey, this.deviceId);
      if (!device) throw new RpcError('not_found', 'device not registered');
      const pick = (key: 'pushToken' | 'voipToken', current: string | null) =>
        data[key] === undefined ? current : data[key] === null ? null : optStr(data, key, 4096) ?? null;
      this.deps.store.upsertDevice({ ...device, pushToken: pick('pushToken', device.pushToken), voipToken: pick('voipToken', device.voipToken) });
      return {};
    },

    'device.unregister': async () => {
      this.deps.store.deleteDevice(this.appKey, this.deviceId);
      return {};
    },

    'call.invite': async (data) => {
      const to = data.to;
      if (!Array.isArray(to) || !to.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 256)) {
        throw new RpcError('bad_request', 'to must be an array of identities');
      }
      if (typeof data.video !== 'boolean') throw new RpcError('bad_request', 'video must be a boolean');
      const metadata = data.metadata === undefined ? {} : asObject(data.metadata, 'metadata');
      if (!Object.values(metadata).every((v) => typeof v === 'string') || JSON.stringify(metadata).length > 2048) {
        throw new RpcError('bad_request', 'metadata must be string values, max 2KB');
      }
      return this.deps.calls.invite(
        this.appKey,
        { identity: this.identity, displayName: this.displayName },
        to as string[],
        data.video,
        metadata as Record<string, string>,
      );
    },

    'call.ringing': async (data) => {
      this.deps.calls.ringing(this.appKey, str(data, 'callId'), this.identity);
      return {};
    },

    'call.accept': async (data) => this.deps.calls.accept(this.appKey, str(data, 'callId'), this.identity, this.deviceId),

    'call.reject': async (data) => {
      const reason = data.reason === undefined ? 'declined' : oneOf(data, 'reason', ['declined', 'busy'] as const);
      this.deps.calls.reject(this.appKey, str(data, 'callId'), this.identity, reason, this.deviceId);
      return {};
    },

    'call.cancel': async (data) => {
      this.deps.calls.cancel(this.appKey, str(data, 'callId'), this.identity);
      return {};
    },

    'call.hangup': async (data) => {
      this.deps.calls.hangup(this.appKey, str(data, 'callId'), this.identity);
      return {};
    },

    'call.add': async (data) => {
      const to = data.to;
      if (!Array.isArray(to) || to.length === 0 || !to.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 256)) {
        throw new RpcError('bad_request', 'to must be a non-empty array of identities');
      }
      return { call: this.deps.calls.add(this.appKey, str(data, 'callId'), this.identity, to as string[]) };
    },
  };

  notify<E extends keyof SessionEventMap>(event: E, data: SessionEventMap[E]): void {
    this.send({ event, data });
  }

  private send(frame: unknown): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(frame));
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.registered) {
      this.deps.registry.remove(this);
      log.info('session offline', { identity: this.identity, deviceId: this.deviceId });
      this.deps.calls.onSessionClosed(this.appKey, this.identity);
    }
  }
}
