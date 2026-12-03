import type { CallEndReason, CallInfo, RejectReason } from '@openrtc/protocol';
import { Emitter } from '../Emitter.js';
import type { Room } from '../Room.js';

export type CallDirection = 'incoming' | 'outgoing';
/** ringing → connecting (joining media) → active → ended */
export type CallStatus = 'ringing' | 'connecting' | 'active' | 'ended';
/** Server reasons plus local ones. */
export type CallEndedReason = CallEndReason | 'handled_elsewhere' | 'failed';

export type CallEvents = {
  statusChanged: (status: CallStatus) => void;
  /** A callee's device is ringing (outgoing calls). */
  ringing: (by: string) => void;
  accepted: (by: string) => void;
  rejected: (by: string, reason: RejectReason) => void;
  /** Media room joined; render `call.room` participants. */
  roomJoined: (room: Room) => void;
  ended: (reason: CallEndedReason) => void;
  /** `call.info` changed (people added, ringing, joined, declined, left). */
  updated: (info: CallInfo) => void;
};

export interface CallActions {
  accept(call: Call): Promise<Room>;
  reject(call: Call, reason?: RejectReason): Promise<void>;
  cancel(call: Call): Promise<void>;
  hangup(call: Call): Promise<void>;
  add(call: Call, identities: string[]): Promise<void>;
}

/** One call, incoming or outgoing. Created by `client.calls`. */
export class Call extends Emitter<CallEvents> {
  status: CallStatus = 'ringing';
  room?: Room;
  endReason?: CallEndedReason;
  /** Identities whose devices are ringing (outgoing calls). */
  readonly ringingAt = new Set<string>();

  constructor(
    public info: CallInfo,
    readonly direction: CallDirection,
    private readonly actions: CallActions,
  ) {
    super();
  }

  get id(): string {
    return this.info.callId;
  }
  get video(): boolean {
    return this.info.video;
  }
  /** The other party for 1:1 calls (caller for incoming, first callee for outgoing). */
  get remoteUser(): { identity: string; displayName: string } {
    return this.direction === 'incoming' ? this.info.caller : (this.info.callees[0] ?? this.info.caller);
  }

  /** Answer: joins the media room and publishes mic (+ camera for video calls). */
  accept(): Promise<Room> {
    return this.actions.accept(this);
  }
  reject(reason: RejectReason = 'declined'): Promise<void> {
    return this.actions.reject(this, reason);
  }
  /** Caller stops ringing before anyone answered. */
  cancel(): Promise<void> {
    return this.actions.cancel(this);
  }
  /** Leave the call (ends it for everyone in 1:1). */
  hangup(): Promise<void> {
    return this.actions.hangup(this);
  }
  /** True when more than two people are (or were invited to be) in the call. */
  get isGroup(): boolean {
    return this.info.callees.length > 1;
  }
  /** Ring more people into this call (group call). Allowed once you are in the call. */
  addParticipants(identities: string | string[]): Promise<void> {
    return this.actions.add(this, Array.isArray(identities) ? identities : [identities]);
  }

  /** Convenience: cancel/reject/hangup depending on state. */
  end(): Promise<void> {
    if (this.status === 'ended') return Promise.resolve();
    if (this.status === 'ringing') return this.direction === 'outgoing' ? this.cancel() : this.reject();
    return this.hangup();
  }

  /** @internal */
  _setStatus(status: CallStatus): void {
    if (this.status === status || this.status === 'ended') return;
    this.status = status;
    this.emit('statusChanged', status);
  }
  /** @internal */
  _emit<E extends keyof CallEvents>(event: E, ...args: Parameters<CallEvents[E]>): void {
    this.emit(event, ...args);
  }
  /** @internal */
  _end(reason: CallEndedReason): void {
    if (this.status === 'ended') return;
    this.endReason = reason;
    this.status = 'ended';
    this.emit('statusChanged', 'ended');
    this.emit('ended', reason);
  }
}
