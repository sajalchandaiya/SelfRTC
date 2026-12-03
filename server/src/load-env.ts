import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads `.env` from the current directory (or SELFRTC_ENV_FILE) into process.env, if present.
 * Variables already set in the environment win, so Docker/systemd settings are never overridden.
 * Imported first by the server and the CLI.
 */
const file = path.resolve(process.env.SELFRTC_ENV_FILE ?? '.env');
if (existsSync(file)) {
  try {
    process.loadEnvFile(file);
  } catch (err) {
    console.error(`[selfrtc] could not read ${file}: ${String(err)}`);
  }
}
