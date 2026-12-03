import * as webpush from 'web-push';
import { createLogger } from '../logger.js';
import type { SendResult } from './types.js';

const log = createLogger('webpush');

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

/**
 * Standard Web Push (RFC 8030 + VAPID). Works in Chrome, Edge, Firefox and Safari 16.4+
 * without Firebase. The device's pushToken is the JSON PushSubscription from the browser.
 */
export class WebPushProvider {
  constructor(
    private readonly vapid: VapidKeys,
    private readonly subject: string,
  ) {}

  static generateKeys(): VapidKeys {
    return webpush.generateVAPIDKeys();
  }

  static isSubscription(token: string): boolean {
    return token.startsWith('{');
  }

  async send(subscriptionJson: string, payload: Record<string, string>, ttlSeconds: number): Promise<SendResult> {
    let subscription: webpush.PushSubscription;
    try {
      subscription = JSON.parse(subscriptionJson);
      if (!subscription.endpoint || !subscription.keys?.p256dh || !subscription.keys?.auth) return 'invalid_token';
    } catch {
      return 'invalid_token';
    }
    try {
      // Encrypt + sign with web-push, send with fetch (lets tests use a plain-http fake push service).
      const details = webpush.generateRequestDetails(subscription, JSON.stringify(payload), {
        vapidDetails: { subject: this.subject, publicKey: this.vapid.publicKey, privateKey: this.vapid.privateKey },
        TTL: ttlSeconds,
        urgency: 'high',
      });
      const res = await fetch(details.endpoint, {
        method: details.method,
        headers: details.headers as Record<string, string>,
        body: details.body ? new Uint8Array(details.body) : undefined,
      });
      if (res.ok) return 'ok';
      if (res.status === 404 || res.status === 410) return 'invalid_token';
      log.warn('send failed', { status: res.status, body: (await res.text()).slice(0, 300) });
      return 'error';
    } catch (err) {
      log.warn('send error', { error: String(err) });
      return 'error';
    }
  }
}
