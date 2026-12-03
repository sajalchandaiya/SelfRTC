import type { types } from 'mediasoup';
import type { EventMap, EventName } from '@selfrtc/protocol';
import { mediaCodecs } from '../media/codecs.js';
import { createLogger } from '../logger.js';
import type { Peer, ProducerAppData } from './Peer.js';

const log = createLogger('room');

/**
 * A room = one mediasoup Router + its joined peers.
 * `connections` counts attached sockets (joined or not); the room closes when it reaches zero.
 */
export class Room {
  readonly peers = new Map<string, Peer>();
  private connections = 0;
  closed = false;
  private onClose?: () => void;

  private constructor(
    readonly name: string,
    readonly router: types.Router,
    private readonly speakerObserver: types.ActiveSpeakerObserver,
  ) {
    speakerObserver.on('dominantspeaker', ({ producer }) => {
      const peerId = (producer.appData as ProducerAppData).peerId;
      this.broadcast('activeSpeaker', { peerId });
    });
  }

  static async create(name: string, worker: types.Worker): Promise<Room> {
    const router = await worker.createRouter({ mediaCodecs, appData: { room: name } });
    const speakerObserver = await router.createActiveSpeakerObserver({ interval: 300 });
    log.info('room created', { room: name, workerPid: worker.pid });
    return new Room(name, router, speakerObserver);
  }

  setOnClose(cb: () => void): void {
    this.onClose = cb;
  }

  attachConnection(): void {
    this.connections++;
  }

  detachConnection(): void {
    this.connections--;
    if (this.connections <= 0) this.close();
  }

  joinedPeers(): Peer[] {
    return [...this.peers.values()].filter((p) => p.joined && !p.closed);
  }

  findPeerByIdentity(identity: string): Peer | undefined {
    return this.joinedPeers().find((p) => p.identity === identity);
  }

  findProducer(producerId: string): { peer: Peer; producer: types.Producer<ProducerAppData> } | undefined {
    for (const peer of this.peers.values()) {
      const producer = peer.producers.get(producerId);
      if (producer) return { peer, producer };
    }
    return undefined;
  }

  addPeer(peer: Peer): void {
    this.peers.set(peer.id, peer);
  }

  async observeAudioProducer(producer: types.Producer): Promise<void> {
    if (producer.kind !== 'audio' || this.speakerObserver.closed) return;
    await this.speakerObserver.addProducer({ producerId: producer.id }).catch(() => {});
  }

  /** Removes a peer, closes its media and notifies the others. */
  removePeer(peer: Peer): void {
    if (!this.peers.has(peer.id)) return;
    const wasJoined = peer.joined;
    this.peers.delete(peer.id);
    peer.close();
    if (wasJoined) this.broadcast('peerLeft', { peerId: peer.id });
  }

  broadcast<E extends EventName>(event: E, data: EventMap[E], exceptPeerId?: string): void {
    for (const peer of this.joinedPeers()) {
      if (peer.id !== exceptPeerId) peer.connection.notify(event, data);
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const peer of this.peers.values()) {
      peer.connection.kick('room_closed');
      peer.close();
    }
    this.peers.clear();
    this.router.close();
    log.info('room closed', { room: this.name });
    this.onClose?.();
  }
}
