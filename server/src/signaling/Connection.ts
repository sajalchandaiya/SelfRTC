import type { WebSocket } from 'ws';
import type { types } from 'mediasoup';
import {
  CloseCode,
  PROTOCOL_VERSION,
  type AccessTokenClaims,
  type EventMap,
  type EventName,
  type KickReason,
  type RoomMethod as Method,
  type RequestMap,
  type TrackSource,
} from '@openrtc/protocol';
import type { ServerConfig } from '../config.js';
import { buildIceServers } from '../auth/turn.js';
import { createLogger } from '../logger.js';
import { RpcError } from '../rooms/errors.js';
import { Peer, type ProducerAppData } from '../rooms/Peer.js';
import type { Room } from '../rooms/Room.js';
import { asObject, oneOf, optStr, str } from './validate.js';

const log = createLogger('signaling');

const TRACK_SOURCES: readonly TrackSource[] = ['microphone', 'camera', 'screen', 'screen_audio', 'unknown'];
const MAX_TRANSPORTS_PER_DIRECTION = 2;
const MAX_PRODUCERS_PER_PEER = 8;

type Handler<M extends Method> = (data: Record<string, unknown>) => Promise<RequestMap[M]['res']>;

/** Handles one authenticated WebSocket: parses frames, runs requests in order, pushes events. */
export class Connection {
  readonly peer: Peer;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(
    private readonly ws: WebSocket,
    private readonly room: Room,
    claims: AccessTokenClaims,
    private readonly config: ServerConfig,
    earlyFrames: string[] = [],
  ) {
    this.peer = new Peer(claims, {
      notify: (event, data) => this.notify(event, data),
      kick: (reason) => this.kick(reason),
    });
    room.addPeer(this.peer);

    for (const text of earlyFrames) this.enqueue(text);
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return this.protocolViolation('binary frames are not supported');
      this.enqueue(raw.toString());
    });
    ws.on('close', () => this.cleanup());
    ws.on('error', (err) => log.warn('socket error', { peerId: this.peer.id, error: String(err) }));
  }

  /** Requests are processed strictly in order (mediasoup-client relies on it). */
  private enqueue(text: string): void {
    this.queue = this.queue.then(() => this.handleFrame(text));
  }

  private async handleFrame(text: string): Promise<void> {
    let frame: { id?: unknown; method?: unknown; data?: unknown };
    try {
      frame = JSON.parse(text);
    } catch {
      return this.protocolViolation('invalid JSON');
    }
    if (typeof frame.id !== 'number' || typeof frame.method !== 'string') {
      return this.protocolViolation('frame must have numeric id and string method');
    }
    const id = frame.id;
    const method = frame.method;
    try {
      const handler = this.handlers[method as Method] as Handler<Method> | undefined;
      if (!handler) throw new RpcError('bad_request', `unknown method "${method}"`);
      if (method !== 'getRouterRtpCapabilities' && method !== 'join' && !this.peer.joined) {
        throw new RpcError('not_joined', 'call join first');
      }
      const data = await handler(asObject(frame.data ?? {}));
      this.send({ id, ok: true, data });
    } catch (err) {
      const rpc = err instanceof RpcError ? err : new RpcError('internal', 'internal error');
      if (!(err instanceof RpcError)) log.error('request failed', { method, peerId: this.peer.id, error: String(err) });
      this.send({ id, ok: false, error: { code: rpc.code, message: rpc.message } });
    }
  }

  private readonly handlers: { [M in Method]: Handler<M> } = {
    getRouterRtpCapabilities: async () => ({
      routerRtpCapabilities: this.room.router.rtpCapabilities as Record<string, unknown>,
    }),

    join: async (data) => {
      if (this.peer.joined) throw new RpcError('bad_request', 'already joined');
      if (data.protocolVersion !== PROTOCOL_VERSION) {
        throw new RpcError('unsupported_protocol_version', `server speaks protocol v${PROTOCOL_VERSION}`);
      }
      const rtpCapabilities = asObject(data.rtpCapabilities, 'rtpCapabilities');
      const displayName = optStr(data, 'displayName');
      if (this.room.joinedPeers().length >= this.config.maxPeersPerRoom) {
        throw new RpcError('forbidden', 'room is full');
      }
      // Same identity joining again (e.g. reconnect from a new socket or second tab): replace the old session.
      const previous = this.room.findPeerByIdentity(this.peer.identity);
      if (previous) {
        previous.connection.kick('duplicate_identity');
        this.room.removePeer(previous);
      }

      this.peer.rtpCapabilities = rtpCapabilities as unknown as types.RtpCapabilities;
      if (displayName) this.peer.displayName = displayName;
      const others = this.room.joinedPeers().map((p) => p.info());
      this.peer.joined = true;
      this.room.broadcast('peerJoined', { peer: this.peer.info() }, this.peer.id);
      log.info('peer joined', { room: this.room.name, peerId: this.peer.id, identity: this.peer.identity });

      return {
        peerId: this.peer.id,
        room: this.room.name,
        identity: this.peer.identity,
        peers: others,
        iceServers: buildIceServers(this.config, this.peer.identity),
      };
    },

    createTransport: async (data) => {
      const direction = oneOf(data, 'direction', ['send', 'recv'] as const);
      if (direction === 'send' && !this.peer.canPublish) throw new RpcError('forbidden', 'token has no publish grant');
      if (direction === 'recv' && !this.peer.canSubscribe) throw new RpcError('forbidden', 'token has no subscribe grant');
      if (this.peer.transportsByDirection(direction).length >= MAX_TRANSPORTS_PER_DIRECTION) {
        throw new RpcError('forbidden', `too many ${direction} transports`);
      }
      const { rtc } = this.config;
      const listenInfos: types.TransportListenInfo[] = [];
      const portRange = { min: rtc.minPort, max: rtc.maxPort };
      if (rtc.enableUdp) listenInfos.push({ protocol: 'udp', ip: rtc.listenIp, announcedAddress: rtc.announcedAddress, portRange });
      if (rtc.enableTcp) listenInfos.push({ protocol: 'tcp', ip: rtc.listenIp, announcedAddress: rtc.announcedAddress, portRange });

      const transport = await this.room.router.createWebRtcTransport({
        listenInfos,
        enableUdp: rtc.enableUdp,
        enableTcp: rtc.enableTcp,
        preferUdp: true,
        initialAvailableOutgoingBitrate: 1_000_000,
        appData: { direction, peerId: this.peer.id },
      });
      if (this.peer.closed) {
        transport.close();
        throw new RpcError('not_joined', 'peer left');
      }
      if (direction === 'send') await transport.setMaxIncomingBitrate(3_000_000).catch(() => {});
      const tag = { room: this.room?.name, identity: this.peer.identity, direction };
      transport.on('dtlsstatechange', (state) => {
        if (state === 'connected') log.info('media connected', tag);
        if (state === 'failed') log.warn('media DTLS failed', tag);
      });
      transport.on('icestatechange', (state) => {
        if (state === 'disconnected') log.warn('media ICE disconnected (network change / device asleep?)', tag);
      });
      transport.on('iceselectedtuplechange', (t) => {
        log.info('media path', { ...tag, remote: `${t.remoteIp}:${t.remotePort}`, protocol: t.protocol, local: `${t.localAddress ?? t.localIp}:${t.localPort}` });
      });
      // Nothing reached us: the device can't reach the RTC ports (different network, no TURN, firewall).
      const stuck = setTimeout(() => {
        if (!transport.closed && transport.iceState === 'new') {
          log.warn('media NOT connecting after 10s: device cannot reach the server\'s RTC ports (different network? needs TURN)', tag);
        }
      }, 10_000);
      stuck.unref();
      transport.observer.once('close', () => clearTimeout(stuck));
      this.peer.transports.set(transport.id, transport);

      return {
        transportId: transport.id,
        iceParameters: transport.iceParameters as unknown as Record<string, unknown>,
        iceCandidates: transport.iceCandidates as unknown as Record<string, unknown>[],
        dtlsParameters: transport.dtlsParameters as unknown as Record<string, unknown>,
      };
    },

    connectTransport: async (data) => {
      const transport = this.getTransport(str(data, 'transportId'));
      await transport.connect({ dtlsParameters: asObject(data.dtlsParameters, 'dtlsParameters') as unknown as types.DtlsParameters });
      return {};
    },

    restartIce: async (data) => {
      const transport = this.getTransport(str(data, 'transportId'));
      const iceParameters = await transport.restartIce();
      return { iceParameters: iceParameters as unknown as Record<string, unknown> };
    },

    produce: async (data) => {
      if (!this.peer.canPublish) throw new RpcError('forbidden', 'token has no publish grant');
      const transport = this.getTransport(str(data, 'transportId'));
      if (transport.appData.direction !== 'send') throw new RpcError('bad_request', 'not a send transport');
      if (this.peer.producers.size >= MAX_PRODUCERS_PER_PEER) throw new RpcError('forbidden', 'too many producers');
      const kind = oneOf(data, 'kind', ['audio', 'video'] as const);
      const source = data.source === undefined ? 'unknown' : oneOf(data, 'source', TRACK_SOURCES);
      const rtpParameters = asObject(data.rtpParameters, 'rtpParameters') as unknown as types.RtpParameters;

      let producer: types.Producer<ProducerAppData>;
      try {
        producer = await transport.produce<ProducerAppData>({ kind, rtpParameters, appData: { peerId: this.peer.id, source } });
      } catch (err) {
        throw new RpcError('bad_request', `cannot produce: ${(err as Error).message}`);
      }
      this.peer.producers.set(producer.id, producer);
      producer.on('transportclose', () => this.peer.producers.delete(producer.id));
      await this.room.observeAudioProducer(producer);

      this.room.broadcast(
        'newProducer',
        { peerId: this.peer.id, producer: { producerId: producer.id, kind, source, paused: producer.paused } },
        this.peer.id,
      );
      return { producerId: producer.id };
    },

    pauseProducer: async (data) => {
      const producer = this.getOwnProducer(str(data, 'producerId'));
      await producer.pause();
      this.room.broadcast('producerPaused', { peerId: this.peer.id, producerId: producer.id }, this.peer.id);
      return {};
    },

    resumeProducer: async (data) => {
      const producer = this.getOwnProducer(str(data, 'producerId'));
      await producer.resume();
      this.room.broadcast('producerResumed', { peerId: this.peer.id, producerId: producer.id }, this.peer.id);
      return {};
    },

    closeProducer: async (data) => {
      const producer = this.getOwnProducer(str(data, 'producerId'));
      producer.close();
      this.peer.producers.delete(producer.id);
      this.room.broadcast('producerClosed', { peerId: this.peer.id, producerId: producer.id }, this.peer.id);
      return {};
    },

    consume: async (data) => {
      if (!this.peer.canSubscribe) throw new RpcError('forbidden', 'token has no subscribe grant');
      const producerId = str(data, 'producerId');
      const found = this.room.findProducer(producerId);
      if (!found || found.producer.closed) throw new RpcError('not_found', 'producer not found');
      if (found.peer.id === this.peer.id) throw new RpcError('bad_request', 'cannot consume own producer');
      const rtpCapabilities = this.peer.rtpCapabilities;
      if (!rtpCapabilities || !this.room.router.canConsume({ producerId, rtpCapabilities })) {
        throw new RpcError('cannot_consume', 'client cannot decode this producer');
      }
      const transport = this.peer.transportsByDirection('recv')[0];
      if (!transport) throw new RpcError('bad_request', 'create a recv transport first');

      // Start paused; the client resumes once its consumer is ready (avoids losing the first keyframe).
      const consumer = await transport.consume({ producerId, rtpCapabilities, paused: true, appData: { peerId: found.peer.id } });
      this.peer.consumers.set(consumer.id, consumer);
      consumer.on('transportclose', () => this.peer.consumers.delete(consumer.id));
      consumer.on('producerclose', () => {
        this.peer.consumers.delete(consumer.id);
        this.notify('consumerClosed', { consumerId: consumer.id, producerId });
      });

      return {
        consumerId: consumer.id,
        producerId,
        peerId: found.peer.id,
        kind: consumer.kind,
        source: found.producer.appData.source,
        rtpParameters: consumer.rtpParameters as unknown as Record<string, unknown>,
        producerPaused: consumer.producerPaused,
      };
    },

    resumeConsumer: async (data) => {
      const consumer = this.getConsumer(str(data, 'consumerId'));
      await consumer.resume();
      if (consumer.kind === 'video') await consumer.requestKeyFrame().catch(() => {});
      return {};
    },

    closeConsumer: async (data) => {
      const consumer = this.getConsumer(str(data, 'consumerId'));
      consumer.close();
      this.peer.consumers.delete(consumer.id);
      return {};
    },

    leave: async () => {
      // Respond first, then close the socket.
      setImmediate(() => this.ws.close(1000, 'left'));
      return {};
    },
  };

  private getTransport(id: string): types.WebRtcTransport {
    const t = this.peer.transports.get(id);
    if (!t || t.closed) throw new RpcError('not_found', 'transport not found');
    return t;
  }

  private getOwnProducer(id: string): types.Producer<ProducerAppData> {
    const p = this.peer.producers.get(id);
    if (!p || p.closed) throw new RpcError('not_found', 'producer not found');
    return p;
  }

  private getConsumer(id: string): types.Consumer {
    const c = this.peer.consumers.get(id);
    if (!c || c.closed) throw new RpcError('not_found', 'consumer not found');
    return c;
  }

  notify<E extends EventName>(event: E, data: EventMap[E]): void {
    this.send({ event, data });
  }

  kick(reason: KickReason): void {
    if (this.closed) return;
    this.notify('kicked', { reason });
    this.ws.close(CloseCode.Kicked, reason);
    this.cleanup();
  }

  private protocolViolation(message: string): void {
    log.warn('protocol violation', { peerId: this.peer.id, message });
    this.ws.close(CloseCode.ProtocolError, message.slice(0, 120));
  }

  private send(frame: unknown): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(frame));
  }

  private cleanup(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.peer.joined) log.info('peer left', { room: this.room.name, peerId: this.peer.id });
    this.room.removePeer(this.peer);
    this.room.detachConnection();
  }
}
