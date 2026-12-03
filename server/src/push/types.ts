import type { ClientConfig } from '@selfrtc/protocol';

/** Per-app push credentials, set with `selfrtc app set-push`. Secrets never leave the server. */
export interface PushConfig {
  fcm?: {
    /** Contents of the Firebase service-account JSON. */
    serviceAccount: { project_id: string; client_email: string; private_key: string; token_uri?: string };
  };
  apns?: {
    /** Contents of the AuthKey_XXXX.p8 file. */
    keyP8: string;
    keyId: string;
    teamId: string;
    bundleId: string;
    /** true → api.push.apple.com, false → api.sandbox.push.apple.com (debug builds). */
    production: boolean;
  };
  /** Public Firebase client options handed to SDKs via GET /v1/client-config. */
  firebaseClient?: NonNullable<ClientConfig['firebase']>;
}

export type SendResult = 'ok' | 'invalid_token' | 'error';
