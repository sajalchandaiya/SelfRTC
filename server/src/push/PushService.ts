import type { CallPushPayload } from '@selfrtc/protocol';
import { createLogger } from '../logger.js';
import type { DeviceRow, Store } from '../store/Store.js';
import { ApnsProvider } from './ApnsProvider.js';
import { FcmProvider } from './FcmProvider.js';
import { WebPushProvider, type VapidKeys } from './WebPushProvider.js';
import type { PushConfig } from './types.js';

const log = createLogger('push');

interface Providers {
  key: string;
  fcm?: FcmProvider;
  apns?: ApnsProvider;
}

/**
 * Decides which push to send to which device:
 *   android / web → FCM data message (all call events)
 *   ios           → APNs VoIP push for incoming calls (CallKit). Other events can't use VoIP
 *                   (iOS requires every VoIP push to show a call), so cancel/answered-elsewhere are
 *                   reconciled by the SDK when the app connects; missed calls use an FCM alert.
 */
export class PushService {
  private providers = new Map<string, Providers>();
  readonly vapid: VapidKeys;
  private readonly webPush: WebPushProvider;

  constructor(
    private readonly store: Store,
    vapidSubject: string,
  ) {
    // VAPID keys are generated once per server and persisted: zero configuration for web push.
    const saved = store.getSetting('vapid');
    this.vapid = saved ? (JSON.parse(saved) as VapidKeys) : WebPushProvider.generateKeys();
    if (!saved) store.setSetting('vapid', JSON.stringify(this.vapid));
    this.webPush = new WebPushProvider(this.vapid, vapidSubject);
  }

  private providersFor(appKey: string): Providers | undefined {
    const cfg = this.store.getPushConfig(appKey);
    if (!cfg) return undefined;
    const key = JSON.stringify(cfg);
    const cached = this.providers.get(appKey);
    if (cached?.key === key) return cached;
    cached?.apns?.close();
    const p: Providers = {
      key,
      fcm: cfg.fcm ? new FcmProvider(cfg.fcm.serviceAccount) : undefined,
      apns: cfg.apns ? new ApnsProvider(cfg.apns) : undefined,
    };
    this.providers.set(appKey, p);
    return p;
  }

  isConfigured(appKey: string): { fcm: boolean; apns: boolean; webPush: boolean } {
    const cfg: PushConfig | undefined = this.store.getPushConfig(appKey);
    return { fcm: !!cfg?.fcm, apns: !!cfg?.apns, webPush: true };
  }

  /** Sends a call push to every device of `identity` except `excludeDeviceIds` (those with a live socket). */
  async sendCallPush(appKey: string, identity: string, payload: CallPushPayload, excludeDeviceIds: Set<string>): Promise<number> {
    const providers = this.providersFor(appKey) ?? { key: '' };
    const ttlSeconds = Math.max(5, Math.ceil((Number(payload.ringUntil) - Date.now()) / 1000));
    const devices = this.store.devicesFor(appKey, identity).filter((d) => !excludeDeviceIds.has(d.deviceId));
    const results = await Promise.all(devices.map((d) => this.sendToDevice(appKey, providers, d, payload, ttlSeconds)));
    return results.filter(Boolean).length;
  }

  private async sendToDevice(appKey: string, p: Providers, d: DeviceRow, payload: CallPushPayload, ttlSeconds: number): Promise<boolean> {
    const data = { ...payload } as unknown as Record<string, string>;
    if (d.platform === 'web' && d.pushToken && WebPushProvider.isSubscription(d.pushToken)) {
      const r = await this.webPush.send(d.pushToken, data, payload.type === 'call.missed' ? 24 * 3600 : ttlSeconds);
      if (r === 'invalid_token') this.store.clearToken(appKey, 'push', d.pushToken);
      return r === 'ok';
    }
    if (d.platform === 'ios') {
      if (payload.type === 'call.incoming' && d.voipToken && p.apns) {
        const r = await p.apns.sendVoip(d.voipToken, data, ttlSeconds);
        if (r === 'invalid_token') this.store.clearToken(appKey, 'voip', d.voipToken);
        return r === 'ok';
      }
      if (payload.type === 'call.missed' && d.pushToken && p.fcm) {
        const r = await p.fcm.send({
          token: d.pushToken,
          data,
          notification: { title: 'Missed call', body: `${payload.callerName} called you` },
          ttlSeconds: 24 * 3600,
        });
        if (r === 'invalid_token') this.store.clearToken(appKey, 'push', d.pushToken);
        return r === 'ok';
      }
      return false;
    }
    if (d.pushToken && p.fcm) {
      const r = await p.fcm.send({ token: d.pushToken, data, ttlSeconds: payload.type === 'call.missed' ? 24 * 3600 : ttlSeconds });
      if (r === 'invalid_token') {
        log.info('dropping invalid FCM token', { deviceId: d.deviceId });
        this.store.clearToken(appKey, 'push', d.pushToken);
      }
      return r === 'ok';
    }
    return false;
  }

  close(): void {
    for (const p of this.providers.values()) p.apns?.close();
    this.providers.clear();
  }
}
