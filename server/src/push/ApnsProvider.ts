import http2 from 'node:http2';
import { SignJWT, importPKCS8 } from 'jose';
import { createLogger } from '../logger.js';
import type { PushConfig, SendResult } from './types.js';

const log = createLogger('apns');

type ApnsConfig = NonNullable<PushConfig['apns']>;

/**
 * Apple Push Notification service (HTTP/2, token-based auth) — used for PushKit VoIP pushes,
 * the only reliable way to ring a killed/backgrounded iOS app. FCM cannot send VoIP pushes.
 */
export class ApnsProvider {
  private session?: http2.ClientHttp2Session;
  private jwt?: { value: string; issuedAt: number };
  private readonly origin: string;

  constructor(private readonly cfg: ApnsConfig) {
    this.origin =
      process.env.OPENRTC_APNS_ENDPOINT ?? (cfg.production ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com');
  }

  private async providerToken(): Promise<string> {
    // Apple: refresh no more than once every 20 minutes, and at least once an hour.
    if (this.jwt && Date.now() - this.jwt.issuedAt < 40 * 60_000) return this.jwt.value;
    const key = await importPKCS8(this.cfg.keyP8, 'ES256');
    const value = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: this.cfg.keyId }).setIssuer(this.cfg.teamId).setIssuedAt().sign(key);
    this.jwt = { value, issuedAt: Date.now() };
    return value;
  }

  private getSession(): http2.ClientHttp2Session {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    const session = http2.connect(this.origin);
    session.on('error', (err) => log.warn('session error', { error: String(err) }));
    session.on('goaway', () => session.close());
    session.unref();
    this.session = session;
    return session;
  }

  /** Sends a VoIP push. `payload` keys are delivered at the top level of the PushKit dictionary. */
  async sendVoip(deviceToken: string, payload: Record<string, unknown>, ttlSeconds: number): Promise<SendResult> {
    try {
      const token = await this.providerToken();
      const body = JSON.stringify({ aps: {}, ...payload });
      const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
        const req = this.getSession().request({
          ':method': 'POST',
          ':path': `/3/device/${deviceToken}`,
          authorization: `bearer ${token}`,
          'apns-topic': `${this.cfg.bundleId}.voip`,
          'apns-push-type': 'voip',
          'apns-priority': '10',
          'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds),
          'content-type': 'application/json',
        });
        let status = 0;
        let text = '';
        req.setEncoding('utf8');
        req.on('response', (h) => (status = Number(h[':status'])));
        req.on('data', (c) => (text += c));
        req.on('end', () => resolve({ status, text }));
        req.on('error', reject);
        req.setTimeout(10_000, () => req.close(http2.constants.NGHTTP2_CANCEL));
        req.end(body);
      });
      if (status === 200) return 'ok';
      if (status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(text)) return 'invalid_token';
      log.warn('send failed', { status, body: text.slice(0, 300) });
      return 'error';
    } catch (err) {
      log.warn('send error', { error: String(err) });
      this.session?.destroy();
      this.session = undefined;
      return 'error';
    }
  }

  close(): void {
    this.session?.close();
  }
}
