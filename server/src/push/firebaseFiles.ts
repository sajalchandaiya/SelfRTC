import type { PushConfig } from './types.js';

type FirebaseClient = NonNullable<PushConfig['firebaseClient']>;

/** Extracts client options from Android's google-services.json (optionally for one package name). */
export function parseGoogleServicesJson(text: string, packageName?: string): Partial<FirebaseClient> {
  const j = JSON.parse(text) as {
    project_info: { project_number: string; project_id: string; storage_bucket?: string };
    client: { client_info: { mobilesdk_app_id: string; android_client_info?: { package_name: string } }; api_key: { current_key: string }[] }[];
  };
  const client = packageName ? j.client.find((c) => c.client_info.android_client_info?.package_name === packageName) : j.client[0];
  if (!client) throw new Error(`no client for package ${packageName} in google-services.json`);
  return {
    projectId: j.project_info.project_id,
    messagingSenderId: j.project_info.project_number,
    storageBucket: j.project_info.storage_bucket,
    android: { apiKey: client.api_key[0]?.current_key ?? '', appId: client.client_info.mobilesdk_app_id },
  };
}

/** Extracts client options from iOS GoogleService-Info.plist (simple XML plist). */
export function parseGoogleServiceInfoPlist(text: string): Partial<FirebaseClient> {
  const get = (key: string) => new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(text)?.[1];
  const apiKey = get('API_KEY');
  const appId = get('GOOGLE_APP_ID');
  if (!apiKey || !appId) throw new Error('GoogleService-Info.plist is missing API_KEY or GOOGLE_APP_ID');
  return {
    projectId: get('PROJECT_ID'),
    messagingSenderId: get('GCM_SENDER_ID'),
    storageBucket: get('STORAGE_BUCKET'),
    ios: { apiKey, appId, iosBundleId: get('BUNDLE_ID') },
  };
}

/** Web config object as shown in the Firebase console ({ apiKey, authDomain, projectId, appId, messagingSenderId, ... }). */
export function parseFirebaseWebConfig(text: string, vapidKey?: string): Partial<FirebaseClient> {
  const j = JSON.parse(text) as Record<string, string>;
  if (!j.apiKey || !j.appId) throw new Error('web config needs apiKey and appId');
  return {
    projectId: j.projectId,
    messagingSenderId: j.messagingSenderId,
    storageBucket: j.storageBucket,
    web: { apiKey: j.apiKey, appId: j.appId, authDomain: j.authDomain, vapidKey },
  };
}

export function mergeFirebaseClient(parts: Partial<FirebaseClient>[]): FirebaseClient | undefined {
  const merged: Partial<FirebaseClient> = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p)) if (v !== undefined) (merged as Record<string, unknown>)[k] = v;
  }
  if (!merged.projectId || !merged.messagingSenderId) return undefined;
  return merged as FirebaseClient;
}
