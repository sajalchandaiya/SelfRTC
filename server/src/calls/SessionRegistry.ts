import type { SessionEventMap } from '@selfrtc/protocol';

export interface LiveSession {
  appKey: string;
  identity: string;
  deviceId: string;
  displayName: string;
  notify<E extends keyof SessionEventMap>(event: E, data: SessionEventMap[E]): void;
}

/** Live session sockets, per (app, identity). One user may be online on several devices. */
export class SessionRegistry {
  private byUser = new Map<string, Set<LiveSession>>();

  private key(appKey: string, identity: string): string {
    return `${appKey}\u0000${identity}`;
  }

  add(s: LiveSession): void {
    const k = this.key(s.appKey, s.identity);
    let set = this.byUser.get(k);
    if (!set) this.byUser.set(k, (set = new Set()));
    set.add(s);
  }

  remove(s: LiveSession): void {
    const k = this.key(s.appKey, s.identity);
    const set = this.byUser.get(k);
    set?.delete(s);
    if (set?.size === 0) this.byUser.delete(k);
  }

  sessions(appKey: string, identity: string): LiveSession[] {
    return [...(this.byUser.get(this.key(appKey, identity)) ?? [])];
  }

  liveDeviceIds(appKey: string, identity: string): Set<string> {
    return new Set(this.sessions(appKey, identity).map((s) => s.deviceId));
  }

  notifyUser<E extends keyof SessionEventMap>(appKey: string, identity: string, event: E, data: SessionEventMap[E], exceptDeviceId?: string): void {
    for (const s of this.sessions(appKey, identity)) if (s.deviceId !== exceptDeviceId) s.notify(event, data);
  }

  displayName(appKey: string, identity: string): string | undefined {
    return this.sessions(appKey, identity)[0]?.displayName;
  }

  get size(): number {
    let n = 0;
    for (const s of this.byUser.values()) n += s.size;
    return n;
  }
}
