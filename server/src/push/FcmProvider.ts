import { SignJWT, importPKCS8 } from 'jose';
import { createLogger } from '../logger.js';
import type { PushConfig, SendResult } from './types.js';

const log = createLogger('fcm');
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

type ServiceAccount = NonNullable<PushConfig['fcm']>['serviceAccount'];

export interface FcmMessage {
  token: string;
  /** Data payload (string values). Delivered to the app even when killed (Android high priority). */
  data: Record<string, string>;
  /** Optional visible notification (used for missed-call alerts on iOS). */
  notification?: { title: string; body: string };
  ttlSeconds: number;
}

/** Firebase Cloud Messaging HTTP v1 sender using a service account (OAuth2 JWT bearer flow). */
export class FcmProvider {
  private accessToken?: { value: string; expiresAt: number };

  constructor(
    private readonly account: ServiceAccount,
    private readonly endpoint = process.env.SELFRTC_FCM_ENDPOINT ?? 'https://fcm.googleapis.com',
  ) {}

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && this.accessToken.expiresAt > Date.now() + 60_000) return this.accessToken.value;
    const tokenUri = this.account.token_uri ?? 'https://oauth2.googleapis.com/token';
    const key = await importPKCS8(this.account.private_key, 'RS256');
    const assertion = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(this.account.client_email)
      .setAudience(tokenUri)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(key);
    const res = await fetch(tokenUri, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    });
    if (!res.ok) throw new Error(`FCM OAuth failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.accessToken = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }

  async send(msg: FcmMessage): Promise<SendResult> {
    try {
      const accessToken = await this.getAccessToken();
      const ttl = `${msg.ttlSeconds}s`;
      const message: Record<string, unknown> = {
        token: msg.token,
        data: msg.data,
        android: { priority: 'HIGH', ttl },
        webpush: { headers: { Urgency: 'high', TTL: String(msg.ttlSeconds) } },
        apns: {
          headers: { 'apns-priority': msg.notification ? '10' : '5', 'apns-expiration': String(Math.floor(Date.now() / 1000) + msg.ttlSeconds) },
          payload: { aps: msg.notification ? { sound: 'default' } : { 'content-available': 1 } },
        },
      };
      if (msg.notification) message.notification = msg.notification;
      const res = await fetch(`${this.endpoint}/v1/projects/${this.account.project_id}/messages:send`, {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      if (res.ok) return 'ok';
      const text = await res.text();
      // UNREGISTERED (404) or invalid token format → drop the token.
      if (res.status === 404 || /UNREGISTERED|registration-token-not-registered|INVALID_ARGUMENT.*token/i.test(text)) return 'invalid_token';
      log.warn('send failed', { status: res.status, body: text.slice(0, 300) });
      return 'error';
    } catch (err) {
      log.warn('send error', { error: String(err) });
      return 'error';
    }
  }
}
