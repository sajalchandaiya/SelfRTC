import { randomUUID } from 'node:crypto';
import type { CallEndReason, CallInfo, CallPushPayload, CallUser, RejectReason } from '@selfrtc/protocol';
import { createAccessToken, createCallTicket } from '../auth/tokens.js';
import { createLogger } from '../logger.js';
import type { PushService } from '../push/PushService.js';
import { RpcError } from '../rooms/errors.js';
import type { Store } from '../store/Store.js';
import type { SessionRegistry } from './SessionRegistry.js';

const log = createLogger('calls');

export const CALL_ROOM_PREFIX = 'call-';
/** Max people invited to one call (besides the caller). */
const MAX_CALLEES = 16;
const ENDED_RETENTION_MS = 60_000;

export interface CallManagerOptions {
  apiKeys: Map<string, string>;
  ringTimeoutSeconds: number;
  /**
   * A ringing call is cancelled (caller_offline) when the caller has had no live session and is
   * not in the call's room for this long (app crashed / killed / network gone). Default 10 s.
   */
  callerGraceSeconds?: number;
  /** Public URL of this server, put into push payloads. */
  publicUrl: string;
}

interface ActiveCall {
  appKey: string;
  info: CallInfo;
  ringTimer?: NodeJS.Timeout;
  /** Pending caller_offline check after the caller's last session closed. */
  callerGoneTimer?: NodeJS.Timeout;
  answeredAt?: number;
  /** Caller and accepted callees that have not left. */
  inCall: Set<string>;
}

/**
 * Call state machine (single node, in memory; history persisted in the Store).
 *
 *  ringing ──accept──▶ active ──hangup──▶ ended
 *     ├── every callee rejected/busy ──▶ ended (rejected | busy)
 *     ├── ring timeout, nobody accepted ──▶ ended (no_answer)
 *     └── caller cancel ──▶ ended (cancelled)
 */
export class CallManager {
  private calls = new Map<string, ActiveCall>();
  /** Whether `identity` is connected to media room `room` (set by the server once rooms exist). */
  private inRoom: (room: string, identity: string) => boolean = () => false;

  constructor(
    private readonly opts: CallManagerOptions,
    private readonly registry: SessionRegistry,
    private readonly store: Store,
    private readonly push: PushService,
  ) {}

  // ───────────────────────────────────────────── queries

  get(callId: string, appKey: string): ActiveCall {
    const call = this.calls.get(callId);
    if (!call || call.appKey !== appKey) throw new RpcError('call_not_found', 'call not found');
    return call;
  }

  /** Non-ended calls this user is part of (and still relevant to them). */
  callsFor(appKey: string, identity: string): CallInfo[] {
    const out: CallInfo[] = [];
    for (const c of this.calls.values()) {
      if (c.appKey !== appKey || c.info.state === 'ended') continue;
      if (c.info.caller.identity === identity && c.inCall.has(identity)) out.push(c.info);
      const me = c.info.callees.find((x) => x.identity === identity);
      if (me && ['pending', 'ringing', 'accepted'].includes(me.state)) out.push(c.info);
    }
    return out;
  }

  /** In an active call right now (used for busy detection). */
  isBusy(appKey: string, identity: string): boolean {
    for (const c of this.calls.values()) {
      if (c.appKey === appKey && c.info.state === 'active' && c.inCall.has(identity)) return true;
    }
    return false;
  }

  private displayName(appKey: string, identity: string): string {
    return this.registry.displayName(appKey, identity) ?? this.store.lastDisplayName(appKey, identity) ?? identity;
  }

  private roomToken(call: ActiveCall, user: CallUser): Promise<string> {
    const secret = this.opts.apiKeys.get(call.appKey);
    if (!secret) throw new RpcError('internal', 'app key no longer configured');
    return createAccessToken({
      apiKey: call.appKey,
      apiSecret: secret,
      identity: user.identity,
      name: user.displayName,
      room: call.info.room,
      ttlSeconds: 4 * 3600,
    });
  }

  // ───────────────────────────────────────────── actions

  async invite(
    appKey: string,
    caller: CallUser,
    to: string[],
    video: boolean,
    metadata: Record<string, string>,
  ): Promise<{ call: CallInfo; roomToken: string }> {
    const callees = [...new Set(to)].filter((id) => id && id !== caller.identity);
    if (callees.length === 0) throw new RpcError('bad_request', '"to" must contain at least one other user');
    if (callees.length > MAX_CALLEES) throw new RpcError('bad_request', `at most ${MAX_CALLEES} callees`);
    if (this.isBusy(appKey, caller.identity)) throw new RpcError('invalid_call_state', 'you are already in a call');

    const now = Date.now();
    const callId = randomUUID();
    const info: CallInfo = {
      callId,
      caller,
      callees: callees.map((identity) => ({
        identity,
        displayName: this.displayName(appKey, identity),
        state: this.isBusy(appKey, identity) ? 'busy' : 'pending',
      })),
      video,
      state: 'ringing',
      room: `${CALL_ROOM_PREFIX}${callId}`,
      createdAt: now,
      ringUntil: now + this.opts.ringTimeoutSeconds * 1000,
      metadata,
    };
    const call: ActiveCall = { appKey, info, inCall: new Set([caller.identity]) };
    this.calls.set(callId, call);
    log.info('call invite', { callId, caller: caller.identity, callees });

    const roomToken = await this.roomToken(call, caller);

    if (info.callees.every((c) => c.state === 'busy')) {
      this.end(call, 'busy');
      return { call: info, roomToken };
    }

    call.ringTimer = setTimeout(() => this.onRingTimeout(callId), this.opts.ringTimeoutSeconds * 1000);
    for (const callee of info.callees) this.ringCallee(call, callee, caller.identity);
    this.store.saveCall(appKey, info);
    return { call: info, roomToken };
  }

  /** Rings one callee (or reports them busy to whoever invited them). */
  private ringCallee(call: ActiveCall, callee: CallInfo['callees'][number], invitedBy: string): void {
    if (callee.state === 'busy') {
      for (const id of new Set([invitedBy, ...call.inCall])) {
        this.registry.notifyUser(call.appKey, id, 'call.rejected', { call: call.info, by: callee.identity, reason: 'busy' });
      }
      return;
    }
    this.registry.notifyUser(call.appKey, callee.identity, 'call.incoming', { call: call.info });
    void this.pushTo(call, callee.identity, 'call.incoming');
  }

  /**
   * Group calls: ring more people into a call that is ringing or active.
   * Anyone currently in the call may add. People who declined, missed or left can be re-invited.
   */
  add(appKey: string, callId: string, identity: string, to: string[]): CallInfo {
    const call = this.get(callId, appKey);
    if (call.info.state === 'ended') throw new RpcError('invalid_call_state', 'call already ended');
    if (!call.inCall.has(identity)) throw new RpcError('forbidden', 'only people in the call can add others');

    const added: CallInfo['callees'] = [];
    for (const id of new Set(to)) {
      if (!id || id === call.info.caller.identity || call.inCall.has(id)) continue;
      let callee = call.info.callees.find((c) => c.identity === id);
      if (callee && (callee.state === 'pending' || callee.state === 'ringing')) continue; // already ringing
      const state = this.isBusy(appKey, id) ? 'busy' : 'pending';
      if (callee) callee.state = state;
      else {
        if (call.info.callees.length >= MAX_CALLEES) throw new RpcError('bad_request', `at most ${MAX_CALLEES} people per call`);
        callee = { identity: id, displayName: this.displayName(appKey, id), state };
        call.info.callees.push(callee);
      }
      added.push(callee);
    }
    if (added.length === 0) return call.info;
    log.info('call add', { callId, by: identity, added: added.map((c) => c.identity) });

    // Restart the ring window for the new people.
    if (added.some((c) => c.state === 'pending')) {
      this.clearRing(call);
      call.info.ringUntil = Date.now() + this.opts.ringTimeoutSeconds * 1000;
      call.ringTimer = setTimeout(() => this.onRingTimeout(callId), this.opts.ringTimeoutSeconds * 1000);
    }
    for (const callee of added) this.ringCallee(call, callee, identity);
    this.broadcastUpdate(call);
    this.store.saveCall(appKey, call.info);
    return call.info;
  }

  /** Tells everyone in the call that the participant list changed. */
  private broadcastUpdate(call: ActiveCall, except?: string): void {
    for (const id of call.inCall) if (id !== except) this.registry.notifyUser(call.appKey, id, 'call.updated', { call: call.info });
  }

  ringing(appKey: string, callId: string, identity: string): void {
    const call = this.get(callId, appKey);
    const me = call.info.callees.find((c) => c.identity === identity);
    if (!me || call.info.state === 'ended') return;
    if (me.state === 'pending') {
      me.state = 'ringing';
      for (const other of call.inCall) this.registry.notifyUser(appKey, other, 'call.ringing', { call: call.info, by: identity });
    }
  }

  async accept(appKey: string, callId: string, identity: string, deviceId?: string): Promise<{ call: CallInfo; roomToken: string }> {
    const call = this.get(callId, appKey);
    const me = call.info.callees.find((c) => c.identity === identity);
    if (!me) throw new RpcError('forbidden', 'you are not invited to this call');
    if (call.info.state === 'ended') throw new RpcError('invalid_call_state', `call already ended (${call.info.endReason})`);
    if (!['pending', 'ringing'].includes(me.state)) throw new RpcError('invalid_call_state', `cannot accept in state ${me.state}`);

    me.state = 'accepted';
    call.inCall.add(identity);
    if (call.info.state === 'ringing') {
      call.info.state = 'active';
      call.answeredAt = Date.now();
    }
    if (!call.info.callees.some((c) => c.state === 'pending' || c.state === 'ringing')) this.clearRing(call);
    log.info('call accepted', { callId, by: identity });

    this.registry.notifyUser(appKey, identity, 'call.handledElsewhere', { call: call.info }, deviceId);
    void this.pushTo(call, identity, 'call.handledElsewhere');
    for (const other of call.inCall) {
      if (other !== identity) this.registry.notifyUser(appKey, other, 'call.accepted', { call: call.info, by: identity });
    }
    this.store.saveCall(appKey, call.info);
    return { call: call.info, roomToken: await this.roomToken(call, { identity, displayName: me.displayName }) };
  }

  reject(appKey: string, callId: string, identity: string, reason: RejectReason = 'declined', deviceId?: string): void {
    const call = this.get(callId, appKey);
    const me = call.info.callees.find((c) => c.identity === identity);
    if (!me) throw new RpcError('forbidden', 'you are not invited to this call');
    if (call.info.state === 'ended' || !['pending', 'ringing'].includes(me.state)) return; // idempotent
    me.state = reason === 'busy' ? 'busy' : 'rejected';
    log.info('call rejected', { callId, by: identity, reason });

    this.registry.notifyUser(appKey, identity, 'call.handledElsewhere', { call: call.info }, deviceId);
    void this.pushTo(call, identity, 'call.handledElsewhere');
    for (const other of call.inCall) this.registry.notifyUser(appKey, other, 'call.rejected', { call: call.info, by: identity, reason });

    const stillRinging = call.info.callees.some((c) => c.state === 'pending' || c.state === 'ringing');
    const anyoneIn = call.info.callees.some((c) => c.state === 'accepted');
    if (!stillRinging) this.clearRing(call);
    if (!stillRinging && !anyoneIn) {
      this.end(call, call.info.callees.every((c) => c.state === 'busy') ? 'busy' : 'rejected');
    } else {
      this.store.saveCall(appKey, call.info);
    }
  }

  cancel(appKey: string, callId: string, identity: string): void {
    const call = this.get(callId, appKey);
    if (call.info.caller.identity !== identity) throw new RpcError('forbidden', 'only the caller can cancel');
    if (call.info.state === 'ended') return;
    if (call.info.state === 'active') return this.hangup(appKey, callId, identity);
    this.end(call, 'cancelled', identity);
  }

  hangup(appKey: string, callId: string, identity: string): void {
    const call = this.get(callId, appKey);
    if (call.info.state === 'ended') return;
    const isCaller = call.info.caller.identity === identity;
    const me = call.info.callees.find((c) => c.identity === identity);
    if (!isCaller && !me) throw new RpcError('forbidden', 'not part of this call');
    if (call.info.state === 'ringing' && isCaller) return this.end(call, 'cancelled', identity);
    if (me && (me.state === 'pending' || me.state === 'ringing')) return this.reject(appKey, callId, identity);

    call.inCall.delete(identity);
    if (me) me.state = 'left';
    const stillRinging = call.info.callees.some((c) => c.state === 'pending' || c.state === 'ringing');
    // 1:1 (or last two people): the call is over. Group: continue while ≥2 remain (or others still ringing with caller present).
    if (call.inCall.size < 2 && !(stillRinging && call.inCall.has(call.info.caller.identity))) {
      this.end(call, 'hangup', identity);
      return;
    }
    this.registry.notifyUser(appKey, identity, 'call.ended', { call: call.info, reason: 'hangup', by: identity });
    this.broadcastUpdate(call);
    this.store.saveCall(appKey, call.info);
  }

  /** Lets caller_offline detection see the caller's presence in the call's media room. */
  setRoomPresence(fn: (room: string, identity: string) => boolean): void {
    this.inRoom = fn;
  }

  /**
   * A session closed. If it was the user's last one, their ringing outgoing calls are cancelled
   * after a short grace period unless they reconnect (or are in the call's room) meanwhile.
   */
  onSessionClosed(appKey: string, identity: string): void {
    if (this.registry.sessions(appKey, identity).length > 0) return;
    const graceMs = (this.opts.callerGraceSeconds ?? 10) * 1000;
    for (const call of this.calls.values()) {
      if (call.appKey !== appKey || call.info.state !== 'ringing' || call.info.caller.identity !== identity) continue;
      if (call.callerGoneTimer) clearTimeout(call.callerGoneTimer);
      call.callerGoneTimer = setTimeout(() => {
        call.callerGoneTimer = undefined;
        if (call.info.state !== 'ringing') return;
        if (this.registry.sessions(appKey, identity).length > 0) return;
        if (this.inRoom(call.info.room, identity)) return;
        log.info('caller went offline while ringing', { callId: call.info.callId, caller: identity });
        this.end(call, 'caller_offline');
      }, graceMs);
      call.callerGoneTimer.unref?.();
    }
  }

  /** The call's media room closed (everyone disconnected). */
  onRoomClosed(roomName: string): void {
    if (!roomName.startsWith(CALL_ROOM_PREFIX)) return;
    const call = this.calls.get(roomName.slice(CALL_ROOM_PREFIX.length));
    if (!call || call.info.state === 'ended') return;
    // Caller left the room while still ringing (app crashed / closed): stop ringing everyone.
    if (call.info.state === 'ringing') this.end(call, 'caller_offline');
    else this.end(call, 'hangup');
  }

  private onRingTimeout(callId: string): void {
    const call = this.calls.get(callId);
    if (!call || call.info.state === 'ended') return;
    call.ringTimer = undefined;
    if (call.info.state === 'ringing') {
      this.end(call, 'no_answer');
      return;
    }
    const missed = call.info.callees.filter((c) => c.state === 'pending' || c.state === 'ringing');
    for (const c of missed) c.state = 'missed';
    // Group call already active: just tell the missed people.
    for (const c of missed) {
      this.registry.notifyUser(call.appKey, c.identity, 'call.ended', { call: call.info, reason: 'no_answer' });
      void this.pushTo(call, c.identity, 'call.missed');
    }
    this.broadcastUpdate(call);
    this.store.saveCall(call.appKey, call.info);
  }

  private end(call: ActiveCall, reason: CallEndReason, by?: string): void {
    if (call.info.state === 'ended') return;
    this.clearRing(call);
    // Anyone still ringing when the call ends missed it.
    const wasRinging = call.info.callees.filter((c) => c.state === 'pending' || c.state === 'ringing');
    for (const c of wasRinging) c.state = 'missed';
    call.info.state = 'ended';
    call.info.endReason = reason;
    log.info('call ended', { callId: call.info.callId, reason, by });

    const everyone = [call.info.caller.identity, ...call.info.callees.map((c) => c.identity)];
    for (const identity of everyone) this.registry.notifyUser(call.appKey, identity, 'call.ended', { call: call.info, reason, by });
    // Devices without a live socket that may still be ringing.
    for (const c of wasRinging) {
      void this.pushTo(call, c.identity, reason === 'no_answer' || reason === 'caller_offline' ? 'call.missed' : 'call.cancelled');
    }
    this.store.saveCall(call.appKey, call.info, Date.now());
    setTimeout(() => this.calls.delete(call.info.callId), ENDED_RETENTION_MS).unref();
  }

  private clearRing(call: ActiveCall): void {
    if (call.ringTimer) clearTimeout(call.ringTimer);
    call.ringTimer = undefined;
    if (call.callerGoneTimer) clearTimeout(call.callerGoneTimer);
    call.callerGoneTimer = undefined;
  }

  private async pushTo(call: ActiveCall, identity: string, type: CallPushPayload['type']): Promise<void> {
    try {
      const secret = this.opts.apiKeys.get(call.appKey);
      if (!secret) return;
      const ticket = await createCallTicket(call.appKey, secret, identity, call.info.callId, call.info.ringUntil + 5 * 60_000);
      const payload: CallPushPayload = {
        type,
        callId: call.info.callId,
        callerIdentity: call.info.caller.identity,
        callerName: call.info.caller.displayName,
        video: call.info.video ? 'true' : 'false',
        ringUntil: String(call.info.ringUntil),
        metadata: JSON.stringify(call.info.metadata),
        ticket,
        serverUrl: this.opts.publicUrl,
      };
      const sent = await this.push.sendCallPush(call.appKey, identity, payload, this.registry.liveDeviceIds(call.appKey, identity));
      log.info(sent > 0 ? 'push sent' : 'push: no offline devices to notify', { callId: call.info.callId, identity, type, devices: sent });
    } catch (err) {
      log.warn('push failed', { callId: call.info.callId, identity, type, error: String(err) });
    }
  }

  close(): void {
    for (const c of this.calls.values()) this.clearRing(c);
    this.calls.clear();
  }
}
