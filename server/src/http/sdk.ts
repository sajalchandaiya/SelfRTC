import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Serves the browser build of the Web SDK, so plain HTML/JS sites can use it without a bundler:
 *   import { SelfRTC } from 'https://rtc.example.com/sdk/selfrtc.js';
 * Also serves the service worker for download (it must be copied to the site's own origin to work).
 * Always on (not only in dev mode), CORS-open: these are public, static files.
 */
const FILES: Record<string, { file: string; type: string }> = {
  '/sdk/selfrtc.js': { file: 'browser/selfrtc.js', type: 'text/javascript; charset=utf-8' },
  '/sdk/selfrtc.js.map': { file: 'browser/selfrtc.js.map', type: 'application/json' },
  '/sdk/selfrtc-sw.js': { file: 'sw/selfrtc-sw.js', type: 'text/javascript; charset=utf-8' },
};

export async function serveSdk(sdkDir: string, req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
  const entry = FILES[pathname];
  if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const file = path.join(sdkDir, entry.file);
  try {
    const s = await stat(file);
    res.writeHead(200, {
      'content-type': entry.type,
      'content-length': s.size,
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=300',
    });
    if (req.method === 'HEAD') res.end();
    else createReadStream(file).pipe(res);
    return true;
  } catch {
    return false; // SDK not built: falls through to 404
  }
}
