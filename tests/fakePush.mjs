import http from 'node:http';
import http2 from 'node:http2';
import { generateKeyPairSync } from 'node:crypto';

/** Fake Google OAuth + FCM HTTP v1 endpoint. Records every message sent. */
export async function startFakeFcm() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const messages = [];
  const invalidTokens = new Set();
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/token') {
        const params = new URLSearchParams(body);
        if (params.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer' || !params.get('assertion')) {
          res.writeHead(400).end('bad grant');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: 'fake-access-token', expires_in: 3600 }));
        return;
      }
      if (req.url?.startsWith('/v1/projects/') && req.headers.authorization === 'Bearer fake-access-token') {
        const { message } = JSON.parse(body);
        if (invalidTokens.has(message.token)) {
          res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }));
          return;
        }
        messages.push(message);
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"name":"projects/p/messages/1"}');
        return;
      }
      res.writeHead(401).end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url,
    messages,
    invalidTokens,
    serviceAccount: {
      project_id: 'test-project',
      client_email: 'svc@test-project.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      token_uri: `${url}/token`,
    },
    close: () => new Promise((r) => server.close(r)),
  };
}

/** Fake APNs (HTTP/2 cleartext). Records requests with headers. */
export async function startFakeApns() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const requests = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    let body = '';
    stream.on('data', (c) => (body += c));
    stream.on('end', () => {
      requests.push({ headers, body: JSON.parse(body || '{}') });
      stream.respond({ ':status': 200 });
      stream.end();
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    publicKey,
    keyP8: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    close: () => new Promise((r) => server.close(r)),
  };
}
