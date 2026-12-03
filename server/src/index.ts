#!/usr/bin/env node
import './load-env.js';
import { loadConfig } from './config.js';
import { startServer } from './server.js';
import { createLogger } from './logger.js';

const log = createLogger('main');

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.devMode) log.warn('DEV MODE: /dev/token and the example app are exposed. Do not use in production.');

  const server = await startServer(config, {
    onFatal: () => {
      // A dead mediasoup worker leaves its rooms unusable; let the supervisor (docker/systemd) restart us.
      setTimeout(() => process.exit(1), 2000);
    },
  });

  const shutdown = async (signal: string) => {
    log.info('shutting down', { signal });
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error('failed to start', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
