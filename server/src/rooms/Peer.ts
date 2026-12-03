import { randomUUID } from 'node:crypto';
import type { types } from 'mediasoup';
import type { AccessTokenClaims, EventMap, EventName, KickReason, PeerInfo, TrackSource } from '@selfrtc/protocol';

export interface PeerConnectionHandle {
  notify<E extends EventName>(event: E, data: EventMap[E]): void;
  kick(reason: KickReason): void;
}

export interface ProducerAppData extends types.AppData {
  peerId: string;
  source: TrackSource;
}

/** A participant in a room. Owns its transports, producers and consumers. */
export class Peer {
  readonly id = randomUUID();
  readonly identity: string;
  displayName: string;
  readonly canPublish: boolean;
  readonly canSubscribe: boolean;

  joined = false;
  closed = false;
  rtpCapabilities?: types.RtpCapabilities;

  readonly transports = new Map<string, types.WebRtcTransport>();
  readonly producers = new Map<string, types.Producer<ProducerAppData>>();
  readonly consumers = new Map<string, types.Consumer>();

  constructor(
    claims: AccessTokenClaims,
    readonly connection: PeerConnectionHandle,
  ) {
    this.identity = claims.sub;
    this.displayName = claims.name ?? claims.sub;
    this.canPublish = claims.grants?.publish !== false;
    this.canSubscribe = claims.grants?.subscribe !== false;
  }

  info(): PeerInfo {
    return {
      peerId: this.id,
      identity: this.identity,
      displayName: this.displayName,
      producers: [...this.producers.values()].map((p) => ({
        producerId: p.id,
        kind: p.kind,
        source: p.appData.source,
        paused: p.paused,
      })),
    };
  }

  transportsByDirection(direction: 'send' | 'recv'): types.WebRtcTransport[] {
    return [...this.transports.values()].filter((t) => t.appData.direction === direction);
  }

  /** Closes all media. Closing transports also closes their producers/consumers. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const t of this.transports.values()) t.close();
    this.transports.clear();
    this.producers.clear();
    this.consumers.clear();
  }
}
