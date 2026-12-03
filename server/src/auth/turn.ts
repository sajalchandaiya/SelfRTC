import { createHmac } from 'node:crypto';
import type { IceServer } from '@selfrtc/protocol';
import type { ServerConfig } from '../config.js';

/**
 * Builds the ICE server list for a client. TURN credentials follow the
 * "TURN REST API" scheme supported by coturn (`use-auth-secret`):
 *   username   = "<expiryUnixSeconds>:<identity>"
 *   credential = base64(HMAC-SHA1(secret, username))
 */
export function buildIceServers(config: ServerConfig, identity: string, now = Date.now()): IceServer[] {
  const servers: IceServer[] = [];
  if (config.ice.stunUrls.length > 0) servers.push({ urls: config.ice.stunUrls });
  if (config.ice.turnUrls.length > 0 && config.ice.turnSecret) {
    const expiry = Math.floor(now / 1000) + config.ice.turnCredentialTtlSeconds;
    const username = `${expiry}:${identity}`;
    const credential = createHmac('sha1', config.ice.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.ice.turnUrls, username, credential });
  }
  return servers;
}
