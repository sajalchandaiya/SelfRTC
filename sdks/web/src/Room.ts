import { Device, type types as msTypes } from 'mediasoup-client';
import {
  PROTOCOL_VERSION,
  CloseCode,
  type EventFrame,
  type KickReason,
  type PeerInfo,
  type ProducerInfo,
  type TransportInfo,
} from '@openrtc/protocol';
import { Emitter } from './Emitter.js';
import { OpenRTCError } from './errors.js';
import { LocalParticipant, RemoteParticipant } from './Participant.js';
import { SignalingClient } from './SignalingClient.js';
import { RemoteTrack, type LocalTrack } from './tracks.js';

export type DisconnectReason = KickReason | 'left' | 'connection_lost' | 'server_shutdown';

export type RoomEvents = {
  participantJoined: (participant: RemoteParticipant) => void;
  participantLeft: (participant: RemoteParticipant) => void;
  trackSubscribed: (track: RemoteTrack, participant: RemoteParticipant) => void;
  trackUnsubscribed: (track: RemoteTrack, participant: RemoteParticipant) => void;
  trackMuted: (track: RemoteTrack, participant: RemoteParticipant) => void;
  trackUnmuted: (track: RemoteTrack, participant: RemoteParticipant) => void;
  localTrackPublished: (track: LocalTrack) => void;
  localTrackUnpublished: (track: LocalTrack) => void;
  activeSpeakerChanged: (participant: RemoteParticipant | LocalParticipant | null) => void;
  connectionStateChanged: (state: RoomState) => void;
  disconnected: (reason: DisconnectReason) => void;
  error: (error: Error) => void;
};

export type RoomState = 'connecting' | 'connected' | 'disconnected';

export interface JoinRoomOptions {
  token: string;
  displayName?: string;
  /** Automatically subscribe to every published track (default true). */
  autoSubscribe?: boolean;
  /** Force media through TURN (useful for testing TURN). */
  forceRelay?: boolean;
}

/** Simulcast layers for camera video; the SFU picks a layer per subscriber based on bandwidth. */
const CAMERA_SIMULCAST: RTCRtpEncodingParameters[] = [
  { rid: 'q', scaleResolutionDownBy: 4, maxBitrate: 150_000 },
  { rid: 'h', scaleResolutionDownBy: 2, maxBitrate: 500_000 },
  { rid: 'f', scaleResolutionDownBy: 1, maxBitrate: 1_500_000 },
];

/** Screen share: one high-quality layer, low frame rate is fine for text. */
const SCREEN_ENCODING: RTCRtpEncodingParameters[] = [{ maxBitrate: 2_500_000, maxFramerate: 15 }];

export class Room extends Emitter<RoomEvents> {
  name = '';
  state: RoomState = 'connecting';
  readonly participants = new Map<string, RemoteParticipant>();
  localParticipant!: LocalParticipant;

  private signaling = new SignalingClient();
  private device?: Device;
  private iceServers: RTCIceServer[] = [];
  private iceTransportPolicy: RTCIceTransportPolicy = 'all';
  private sendTransport?: msTypes.Transport;
  private sendTransportPromise?: Promise<msTypes.Transport>;
  private recvTransport?: msTypes.Transport;
  private producers = new Map<string, msTypes.Producer>();
  private consumers = new Map<string, { consumer: msTypes.Consumer; track: RemoteTrack; participant: RemoteParticipant }>();
  private autoSubscribe = true;
  /** Server events received before setup finished; replayed in order afterwards. */
  private bufferedEvents: EventFrame[] | null = [];
  private subscribing = new Set<string>();

  /** Use `OpenRTC.joinRoom()` instead of calling this directly. */
  static async join(serverUrl: string, opts: JoinRoomOptions): Promise<Room> {
    const room = new Room();
    try {
      await room.connect(serverUrl, opts);
    } catch (err) {
      room.teardown();
      throw err;
    }
    return room;
  }

  private async connect(serverUrl: string, opts: JoinRoomOptions): Promise<void> {
    this.autoSubscribe = opts.autoSubscribe !== false;
    if (opts.forceRelay) this.iceTransportPolicy = 'relay';

    await this.signaling.connect(serverUrl, opts.token);
    this.signaling.on('event', (frame) => {
      if (this.bufferedEvents) this.bufferedEvents.push(frame);
      else this.onServerEvent(frame);
    });
    this.signaling.on('close', (code) => this.onSocketClosed(code));

    const { routerRtpCapabilities } = await this.signaling.request('getRouterRtpCapabilities', {});
    this.device = await Device.factory();
    await this.device.load({ routerRtpCapabilities: routerRtpCapabilities as unknown as msTypes.RtpCapabilities });

    const joined = await this.signaling.request('join', {
      protocolVersion: PROTOCOL_VERSION,
      rtpCapabilities: this.device.recvRtpCapabilities as unknown as Record<string, unknown>,
      displayName: opts.displayName,
    });
    this.name = joined.room;
    this.iceServers = joined.iceServers as RTCIceServer[];
    this.localParticipant = new LocalParticipant(joined.identity, opts.displayName ?? joined.identity, {
      publish: (t) => this.publish(t),
      unpublish: (t) => this.unpublish(t),
      setTrackMuted: (t, m) => this.setTrackMuted(t, m),
    });
    this.localParticipant.peerId = joined.peerId;

    await this.createRecvTransport().catch((err: unknown) => {
      // Tokens without the subscribe grant can't receive; that's fine.
      if (!(err instanceof OpenRTCError && err.code === 'forbidden')) throw err;
    });

    for (const peer of joined.peers) this.addParticipant(peer);
    this.setState('connected');
    if (this.autoSubscribe) {
      for (const peer of joined.peers) {
        for (const producer of peer.producers) void this.subscribe(peer.peerId, producer);
      }
    }
    // Now that transports exist, process events that arrived during setup.
    const buffered = this.bufferedEvents ?? [];
    this.bufferedEvents = null;
    for (const frame of buffered) this.onServerEvent(frame);
  }

  // ---------------------------------------------------------------- publish

  async publish(tracks: LocalTrack | LocalTrack[]): Promise<void> {
    for (const track of Array.isArray(tracks) ? tracks : [tracks]) {
      if (track.producerId) continue;
      const transport = await this.ensureSendTransport();
      const producer = await transport.produce({
        track: track.mediaStreamTrack,
        encodings: track.source === 'camera' ? CAMERA_SIMULCAST : track.source === 'screen' ? SCREEN_ENCODING : undefined,
        codecOptions: track.kind === 'audio' ? { opusStereo: false, opusDtx: true, opusFec: true } : undefined,
        stopTracks: false,
        appData: { source: track.source },
      });
      track.producerId = producer.id;
      this.producers.set(producer.id, producer);
      this.localParticipant.tracks.set(producer.id, track);
      producer.on('trackended', () => void this.unpublish(track));
      if (track.muted) await this.setTrackMuted(track, true);
      this.emit('localTrackPublished', track);
    }
  }

  async unpublish(track: LocalTrack, stop = true): Promise<void> {
    const id = track.producerId;
    if (!id) return;
    const producer = this.producers.get(id);
    this.producers.delete(id);
    this.localParticipant.tracks.delete(id);
    track.producerId = undefined;
    producer?.close();
    if (stop) track.stop();
    await this.signaling.request('closeProducer', { producerId: id }).catch(() => {});
    this.emit('localTrackUnpublished', track);
  }

  private async setTrackMuted(track: LocalTrack, muted: boolean): Promise<void> {
    track.muted = muted;
    const id = track.producerId;
    const producer = id ? this.producers.get(id) : undefined;
    if (!id || !producer) return;
    if (muted) {
      producer.pause();
      await this.signaling.request('pauseProducer', { producerId: id });
    } else {
      producer.resume();
      await this.signaling.request('resumeProducer', { producerId: id });
    }
  }

  // -------------------------------------------------------------- subscribe

  private async subscribe(peerId: string, info: ProducerInfo): Promise<void> {
    const participant = this.participants.get(peerId);
    if (!participant || !this.recvTransport || participant.tracks.has(info.producerId)) return;
    if (this.subscribing.has(info.producerId)) return;
    this.subscribing.add(info.producerId);
    try {
      const c = await this.signaling.request('consume', { producerId: info.producerId });
      const consumer = await this.recvTransport.consume({
        id: c.consumerId,
        producerId: c.producerId,
        kind: c.kind,
        rtpParameters: c.rtpParameters as unknown as msTypes.RtpParameters,
      });
      const track = new RemoteTrack(c.kind, c.source, consumer.track, c.producerId, c.consumerId, c.producerPaused);
      // Participant may have left while we were negotiating.
      if (!this.participants.has(peerId)) {
        consumer.close();
        return;
      }
      this.consumers.set(c.consumerId, { consumer, track, participant });
      participant.tracks.set(c.producerId, track);
      await this.signaling.request('resumeConsumer', { consumerId: c.consumerId });
      this.emit('trackSubscribed', track, participant);
    } catch (err) {
      // The producer may have closed meanwhile; only surface unexpected errors.
      if (this.state === 'connected' && !(err instanceof OpenRTCError && err.code === 'not_found')) this.emit('error', err as Error);
    } finally {
      this.subscribing.delete(info.producerId);
    }
  }

  private removeConsumerByProducer(producerId: string): void {
    for (const [consumerId, entry] of this.consumers) {
      if (entry.track.producerId !== producerId) continue;
      this.consumers.delete(consumerId);
      entry.consumer.close();
      entry.participant.tracks.delete(producerId);
      entry.track.detach();
      this.emit('trackUnsubscribed', entry.track, entry.participant);
    }
  }

  // -------------------------------------------------------------- transports

  private async createTransportInfo(direction: 'send' | 'recv'): Promise<TransportInfo> {
    return this.signaling.request('createTransport', { direction });
  }

  private wireTransport(transport: msTypes.Transport): void {
    transport.on('connect', ({ dtlsParameters }, callback, errback) => {
      this.signaling
        .request('connectTransport', { transportId: transport.id, dtlsParameters: dtlsParameters as unknown as Record<string, unknown> })
        .then(() => callback())
        .catch(errback);
    });
    transport.on('connectionstatechange', (state) => {
      if (state === 'failed' && this.state === 'connected') void this.restartIce(transport);
    });
  }

  private async restartIce(transport: msTypes.Transport): Promise<void> {
    try {
      const { iceParameters } = await this.signaling.request('restartIce', { transportId: transport.id });
      await transport.restartIce({ iceParameters: iceParameters as unknown as msTypes.IceParameters });
    } catch (err) {
      this.emit('error', err as Error);
    }
  }

  private transportOptions(info: TransportInfo): msTypes.TransportOptions {
    return {
      id: info.transportId,
      iceParameters: info.iceParameters as unknown as msTypes.IceParameters,
      iceCandidates: info.iceCandidates as unknown as msTypes.IceCandidate[],
      dtlsParameters: info.dtlsParameters as unknown as msTypes.DtlsParameters,
      iceServers: this.iceServers,
      iceTransportPolicy: this.iceTransportPolicy,
    };
  }

  private async createRecvTransport(): Promise<void> {
    const info = await this.createTransportInfo('recv');
    this.recvTransport = this.device!.createRecvTransport(this.transportOptions(info));
    this.wireTransport(this.recvTransport);
  }

  private ensureSendTransport(): Promise<msTypes.Transport> {
    if (this.sendTransport) return Promise.resolve(this.sendTransport);
    this.sendTransportPromise ??= (async () => {
      const info = await this.createTransportInfo('send');
      const transport = this.device!.createSendTransport(this.transportOptions(info));
      this.wireTransport(transport);
      transport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
        this.signaling
          .request('produce', {
            transportId: transport.id,
            kind,
            rtpParameters: rtpParameters as unknown as Record<string, unknown>,
            source: (appData.source as LocalTrack['source']) ?? 'unknown',
          })
          .then(({ producerId }) => callback({ id: producerId }))
          .catch(errback);
      });
      this.sendTransport = transport;
      return transport;
    })().finally(() => {
      this.sendTransportPromise = undefined;
    });
    return this.sendTransportPromise;
  }

  // ------------------------------------------------------------ server events

  private onServerEvent(frame: EventFrame): void {
    switch (frame.event) {
      case 'peerJoined': {
        const { peer } = frame.data as EventFrame<'peerJoined'>['data'];
        const participant = this.addParticipant(peer);
        this.emit('participantJoined', participant);
        if (this.autoSubscribe) for (const p of peer.producers) void this.subscribe(peer.peerId, p);
        break;
      }
      case 'peerLeft': {
        const { peerId } = frame.data as EventFrame<'peerLeft'>['data'];
        const participant = this.participants.get(peerId);
        if (!participant) break;
        for (const producerId of [...participant.tracks.keys()]) this.removeConsumerByProducer(producerId);
        this.participants.delete(peerId);
        this.emit('participantLeft', participant);
        break;
      }
      case 'newProducer': {
        const { peerId, producer } = frame.data as EventFrame<'newProducer'>['data'];
        if (this.autoSubscribe) void this.subscribe(peerId, producer);
        break;
      }
      case 'producerClosed':
      case 'consumerClosed': {
        const { producerId } = frame.data as { producerId: string };
        this.removeConsumerByProducer(producerId);
        break;
      }
      case 'producerPaused':
      case 'producerResumed': {
        const { peerId, producerId } = frame.data as EventFrame<'producerPaused'>['data'];
        const participant = this.participants.get(peerId);
        const track = participant?.tracks.get(producerId);
        if (!participant || !track) break;
        track.muted = frame.event === 'producerPaused';
        this.emit(track.muted ? 'trackMuted' : 'trackUnmuted', track, participant);
        break;
      }
      case 'activeSpeaker': {
        const { peerId } = frame.data as EventFrame<'activeSpeaker'>['data'];
        const who = peerId === this.localParticipant?.peerId ? this.localParticipant : peerId ? this.participants.get(peerId) ?? null : null;
        this.emit('activeSpeakerChanged', who);
        break;
      }
      case 'kicked': {
        const { reason } = frame.data as EventFrame<'kicked'>['data'];
        this.disconnect(reason);
        break;
      }
    }
  }

  private addParticipant(peer: PeerInfo): RemoteParticipant {
    let p = this.participants.get(peer.peerId);
    if (!p) {
      p = new RemoteParticipant(peer.peerId, peer.identity, peer.displayName);
      this.participants.set(peer.peerId, p);
    }
    return p;
  }

  private onSocketClosed(code: number): void {
    if (this.state === 'disconnected') return;
    this.disconnect(code === CloseCode.ServerShutdown ? 'server_shutdown' : code === CloseCode.Kicked ? 'room_closed' : 'connection_lost');
  }

  // ---------------------------------------------------------------- leaving

  /** Leaves the room and stops all local tracks. */
  async leave(): Promise<void> {
    if (this.state === 'disconnected') return;
    await this.signaling.request('leave', {}).catch(() => {});
    this.disconnect('left');
  }

  private disconnect(reason: DisconnectReason): void {
    if (this.state === 'disconnected') return;
    this.teardown();
    this.emit('disconnected', reason);
  }

  private teardown(): void {
    this.setState('disconnected');
    for (const track of this.localParticipant?.tracks.values() ?? []) track.stop();
    for (const { track } of this.consumers.values()) track.detach();
    this.consumers.clear();
    this.producers.clear();
    this.sendTransport?.close();
    this.recvTransport?.close();
    this.signaling.close();
  }

  private setState(state: RoomState): void {
    if (this.state === state) return;
    this.state = state;
    this.emit('connectionStateChanged', state);
  }
}
