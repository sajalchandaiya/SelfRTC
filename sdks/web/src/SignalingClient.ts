import {
  isEventFrame,
  type EventFrame,
  type EventMap,
  type EventName,
  type Method,
  type RequestMap,
  type ServerFrame,
} from '@openrtc/protocol';
import { Emitter } from './Emitter.js';
import { OpenRTCError } from './errors.js';

const REQUEST_TIMEOUT_MS = 15_000;

type SignalingEvents = {
  event: (frame: EventFrame) => void;
  close: (code: number, reason: string) => void;
};

interface Pending {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Converts http(s)://host to ws(s)://host/ws?token=… */
export function buildSocketUrl(serverUrl: string, token: string): string {
  const url = new URL(serverUrl);
  if (url.protocol === 'http:') url.protocol = 'ws:';
  else if (url.protocol === 'https:') url.protocol = 'wss:';
  url.pathname = url.pathname.replace(/\/+$/, '') + '/ws';
  url.searchParams.set('token', token);
  return url.toString();
}

/** JSON request/response + server events over one WebSocket. */
export class SignalingClient extends Emitter<SignalingEvents> {
  private ws?: WebSocket;
  private nextId = 1;
  private pending = new Map<number, Pending>();

  async connect(serverUrl: string, token: string): Promise<void> {
    const ws = new WebSocket(buildSocketUrl(serverUrl, token));
    this.ws = ws;
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new OpenRTCError('connection_failed', `cannot connect to ${serverUrl}`));
      ws.onclose = (ev) => reject(new OpenRTCError('connection_failed', ev.reason || `connection closed (${ev.code})`));
    });
    ws.onerror = null;
    ws.onmessage = (ev) => this.onMessage(ev.data);
    ws.onclose = (ev) => {
      this.failAll(new OpenRTCError('connection_closed', ev.reason || 'connection closed'));
      this.emit('close', ev.code, ev.reason);
    };
  }

  request<M extends Method>(method: M, data: RequestMap[M]['req']): Promise<RequestMap[M]['res']> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new OpenRTCError('connection_closed', 'not connected'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new OpenRTCError('timeout', `${method} timed out`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve: resolve as (d: unknown) => void, reject, timer });
      ws.send(JSON.stringify({ id, method, data }));
    });
  }

  close(): void {
    this.failAll(new OpenRTCError('connection_closed', 'closed by client'));
    this.ws?.close(1000);
    this.ws = undefined;
  }

  private onMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let frame: ServerFrame;
    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }
    if (isEventFrame(frame)) {
      this.emit('event', frame);
      return;
    }
    const p = this.pending.get(frame.id);
    if (!p) return;
    this.pending.delete(frame.id);
    clearTimeout(p.timer);
    if (frame.ok) p.resolve(frame.data);
    else p.reject(new OpenRTCError(frame.error.code, frame.error.message));
  }

  private failAll(err: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }
}

export type { EventMap, EventName };
