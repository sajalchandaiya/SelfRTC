import { Device, FakeHandler, testFakeParameters } from 'mediasoup-client';
import { loadConfig } from '../server/dist/config.js';
import { startServer } from '../server/dist/server.js';
import { createAccessToken } from '../server/dist/auth/tokens.js';
import { setLogLevel } from '../server/dist/logger.js';

export const API_KEY = 'testkey';
export const API_SECRET = 'test-secret-test-secret-test-secret-0123';

export async function startTestServer(extraEnv = {}) {
  setLogLevel('error');
  const config = loadConfig({
    SELFRTC_PORT: '0',
    SELFRTC_HOST: '127.0.0.1',
    SELFRTC_NUM_WORKERS: '1',
    SELFRTC_ANNOUNCED_ADDRESS: '127.0.0.1',
    SELFRTC_RTC_LISTEN_IP: '127.0.0.1',
    SELFRTC_API_KEYS: `${API_KEY}:${API_SECRET}`,
    SELFRTC_DB_PATH: ':memory:',
    ...extraEnv,
  });
  const server = await startServer(config);
  return { server, config, baseUrl: `http://127.0.0.1:${server.port}`, wsUrl: `ws://127.0.0.1:${server.port}/ws` };
}

export function token(identity, room, extra = {}) {
  return createAccessToken({ apiKey: API_KEY, apiSecret: API_SECRET, identity, room, ...extra });
}

/** Raw protocol client: request/response + recorded events. */
export class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.events = [];
    this.waiters = [];
    this.closed = new Promise((resolve) => ws.addEventListener('close', (e) => resolve({ code: e.code, reason: e.reason })));
    ws.addEventListener('message', (e) => {
      const frame = JSON.parse(e.data);
      if (frame.event) {
        this.events.push(frame);
        for (const w of [...this.waiters]) w(frame);
      } else {
        this.pending.get(frame.id)?.(frame);
        this.pending.delete(frame.id);
      }
    });
  }

  static async connect(wsUrl, tok) {
    const ws = new WebSocket(`${wsUrl}?token=${encodeURIComponent(tok)}`);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return new TestClient(ws);
  }

  /** Resolves with the raw response frame ({ ok, data } or { ok:false, error }). */
  request(method, data = {}) {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.ws.send(JSON.stringify({ id, method, data }));
    });
  }

  /** Like request() but throws on error responses. */
  async call(method, data = {}) {
    const res = await this.request(method, data);
    if (!res.ok) throw new Error(`${method} failed: ${res.error.code} ${res.error.message}`);
    return res.data;
  }

  waitEvent(name, predicate = () => true, timeoutMs = 3000) {
    const found = this.events.find((f) => f.event === name && predicate(f.data));
    if (found) return Promise.resolve(found.data);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for "${name}"`)), timeoutMs);
      const waiter = (frame) => {
        if (frame.event !== name || !predicate(frame.data)) return;
        clearTimeout(timer);
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        resolve(frame.data);
      };
      this.waiters.push(waiter);
    });
  }

  close() {
    this.ws.close();
  }
}

/** Connects, loads a mediasoup-client Device with the fake handler and joins. */
export async function joinWithFakeDevice(wsUrl, identity, room = 'test-room') {
  const client = await TestClient.connect(wsUrl, await token(identity, room));
  const { routerRtpCapabilities } = await client.call('getRouterRtpCapabilities');
  const device = new Device({ handlerFactory: FakeHandler.createFactory(testFakeParameters) });
  await device.load({ routerRtpCapabilities });
  const joined = await client.call('join', { protocolVersion: 1, rtpCapabilities: device.recvRtpCapabilities, displayName: identity });
  return { client, device, joined };
}

/** Creates a send transport wired to the signaling client. */
export async function createSendTransport(client, device) {
  const info = await client.call('createTransport', { direction: 'send' });
  const transport = device.createSendTransport({
    id: info.transportId,
    iceParameters: info.iceParameters,
    iceCandidates: info.iceCandidates,
    dtlsParameters: info.dtlsParameters,
  });
  transport.on('connect', ({ dtlsParameters }, cb, eb) =>
    client.call('connectTransport', { transportId: transport.id, dtlsParameters }).then(() => cb(), eb),
  );
  transport.on('produce', ({ kind, rtpParameters, appData }, cb, eb) =>
    client.call('produce', { transportId: transport.id, kind, rtpParameters, source: appData.source }).then(({ producerId }) => cb({ id: producerId }), eb),
  );
  return transport;
}

export const delay = (ms) => new Promise((r) => setTimeout(r, ms));
