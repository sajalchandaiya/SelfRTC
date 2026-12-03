#!/usr/bin/env node
/**
 * Dev server reachable from other devices on your network (phones, tablets, other laptops).
 * Browsers only allow camera/mic on HTTPS (or localhost), so this creates a self-signed
 * certificate for your LAN IP and serves HTTPS/WSS.  Usage:  npm run dev:lan
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const port = process.env.OPENRTC_PORT ?? '7880';
const lanIp =
  process.env.OPENRTC_ANNOUNCED_ADDRESS ??
  Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
if (!lanIp) {
  console.error('No LAN IPv4 address found. Are you connected to a network?');
  process.exit(1);
}

const dir = path.resolve('data/dev-cert');
const cert = path.join(dir, 'cert.pem');
const key = path.join(dir, 'key.pem');
const ipFile = path.join(dir, 'ip.txt');
if (!existsSync(cert) || !existsSync(ipFile) || readFileSync(ipFile, 'utf8') !== lanIp) {
  mkdirSync(dir, { recursive: true });
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825',
    '-keyout', key, '-out', cert,
    '-subj', `/CN=OpenRTC dev ${lanIp}`,
    '-addext', `subjectAltName=IP:${lanIp},IP:127.0.0.1,DNS:localhost`,
    '-addext', 'extendedKeyUsage=serverAuth',
  ], { stdio: 'ignore' });
  writeFileSync(ipFile, lanIp);
  console.log(`Created self-signed certificate for ${lanIp} in ${dir}`);
}

const base = `https://${lanIp}:${port}`;
console.log(`
OpenRTC dev server on your network
  Calling demo : ${base}/call.html
  Room demo    : ${base}/
  This machine : https://localhost:${port}/call.html

On each device: open the URL, accept the certificate warning
(Chrome: "Advanced → Proceed", Safari: "Show Details → visit this website"), then allow camera/mic.
All devices must be on the same network. Media uses UDP/TCP ports 40000-49999 on ${lanIp}.
`);

const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/dist/index.js'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    OPENRTC_DEV_MODE: 'true',
    OPENRTC_PORT: port,
    OPENRTC_ANNOUNCED_ADDRESS: lanIp,
    OPENRTC_TLS_CERT: cert,
    OPENRTC_TLS_KEY: key,
    OPENRTC_PUBLIC_URL: process.env.OPENRTC_PUBLIC_URL ?? base,
  },
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));
