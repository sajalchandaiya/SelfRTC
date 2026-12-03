import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CallInfo, Platform } from '@openrtc/protocol';
import type { PushConfig } from '../push/types.js';

export interface DeviceRow {
  appKey: string;
  deviceId: string;
  identity: string;
  platform: Platform;
  displayName: string | null;
  pushToken: string | null;
  voipToken: string | null;
  updatedAt: number;
}

/** Persistent state: push configs, registered devices, call history. SQLite via node:sqlite (no deps). */
export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS push_configs (
        app_key TEXT PRIMARY KEY,
        config  TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS devices (
        app_key      TEXT NOT NULL,
        device_id    TEXT NOT NULL,
        identity     TEXT NOT NULL,
        platform     TEXT NOT NULL,
        display_name TEXT,
        push_token   TEXT,
        voip_token   TEXT,
        updated_at   INTEGER NOT NULL,
        PRIMARY KEY (app_key, device_id)
      );
      CREATE INDEX IF NOT EXISTS devices_by_identity ON devices (app_key, identity);
      CREATE TABLE IF NOT EXISTS calls (
        call_id    TEXT PRIMARY KEY,
        app_key    TEXT NOT NULL,
        info       TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        ended_at   INTEGER
      );
      CREATE TABLE IF NOT EXISTS call_members (
        call_id  TEXT NOT NULL,
        app_key  TEXT NOT NULL,
        identity TEXT NOT NULL,
        PRIMARY KEY (call_id, identity)
      );
      CREATE INDEX IF NOT EXISTS call_members_by_identity ON call_members (app_key, identity);
    `);
  }

  // ── server settings ─────────────────────────────────────────
  getSetting(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ── push config ─────────────────────────────────────────────
  getPushConfig(appKey: string): PushConfig | undefined {
    const row = this.db.prepare('SELECT config FROM push_configs WHERE app_key = ?').get(appKey) as { config: string } | undefined;
    return row ? (JSON.parse(row.config) as PushConfig) : undefined;
  }

  setPushConfig(appKey: string, config: PushConfig): void {
    this.db
      .prepare('INSERT INTO push_configs (app_key, config) VALUES (?, ?) ON CONFLICT(app_key) DO UPDATE SET config = excluded.config')
      .run(appKey, JSON.stringify(config));
  }

  // ── devices ─────────────────────────────────────────────────
  upsertDevice(d: Omit<DeviceRow, 'updatedAt'>): void {
    // A device id belongs to one identity at a time (user logged out and another logged in).
    this.db
      .prepare(
        `INSERT INTO devices (app_key, device_id, identity, platform, display_name, push_token, voip_token, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(app_key, device_id) DO UPDATE SET identity = excluded.identity, platform = excluded.platform,
           display_name = excluded.display_name, push_token = excluded.push_token, voip_token = excluded.voip_token,
           updated_at = excluded.updated_at`,
      )
      .run(d.appKey, d.deviceId, d.identity, d.platform, d.displayName, d.pushToken, d.voipToken, Date.now());
    // The same push token must not stay registered for a different device/identity.
    if (d.pushToken) {
      this.db.prepare('UPDATE devices SET push_token = NULL WHERE app_key = ? AND push_token = ? AND device_id != ?').run(d.appKey, d.pushToken, d.deviceId);
    }
    if (d.voipToken) {
      this.db.prepare('UPDATE devices SET voip_token = NULL WHERE app_key = ? AND voip_token = ? AND device_id != ?').run(d.appKey, d.voipToken, d.deviceId);
    }
  }

  getDevice(appKey: string, deviceId: string): DeviceRow | undefined {
    const row = this.db.prepare('SELECT * FROM devices WHERE app_key = ? AND device_id = ?').get(appKey, deviceId);
    return row ? toDevice(row) : undefined;
  }

  devicesFor(appKey: string, identity: string): DeviceRow[] {
    return this.db.prepare('SELECT * FROM devices WHERE app_key = ? AND identity = ?').all(appKey, identity).map(toDevice);
  }

  deleteDevice(appKey: string, deviceId: string): void {
    this.db.prepare('DELETE FROM devices WHERE app_key = ? AND device_id = ?').run(appKey, deviceId);
  }

  clearToken(appKey: string, kind: 'push' | 'voip', token: string): void {
    const col = kind === 'push' ? 'push_token' : 'voip_token';
    this.db.prepare(`UPDATE devices SET ${col} = NULL WHERE app_key = ? AND ${col} = ?`).run(appKey, token);
  }

  lastDisplayName(appKey: string, identity: string): string | undefined {
    const row = this.db
      .prepare('SELECT display_name FROM devices WHERE app_key = ? AND identity = ? AND display_name IS NOT NULL ORDER BY updated_at DESC LIMIT 1')
      .get(appKey, identity) as { display_name: string } | undefined;
    return row?.display_name;
  }

  // ── call history ────────────────────────────────────────────
  saveCall(appKey: string, call: CallInfo, endedAt?: number): void {
    this.db
      .prepare(
        `INSERT INTO calls (call_id, app_key, info, created_at, ended_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(call_id) DO UPDATE SET info = excluded.info, ended_at = excluded.ended_at`,
      )
      .run(call.callId, appKey, JSON.stringify(call), call.createdAt, endedAt ?? null);
    const insert = this.db.prepare('INSERT OR IGNORE INTO call_members (call_id, app_key, identity) VALUES (?, ?, ?)');
    for (const identity of [call.caller.identity, ...call.callees.map((c) => c.identity)]) insert.run(call.callId, appKey, identity);
  }

  callHistory(appKey: string, identity: string, limit = 50, before?: number): CallInfo[] {
    const rows = this.db
      .prepare(
        `SELECT c.info FROM calls c JOIN call_members m ON m.call_id = c.call_id
         WHERE m.app_key = ? AND m.identity = ? AND c.created_at < ?
         ORDER BY c.created_at DESC LIMIT ?`,
      )
      .all(appKey, identity, before ?? Number.MAX_SAFE_INTEGER, Math.min(Math.max(limit, 1), 200)) as { info: string }[];
    return rows.map((r) => JSON.parse(r.info) as CallInfo);
  }

  close(): void {
    this.db.close();
  }
}

function toDevice(row: Record<string, unknown>): DeviceRow {
  return {
    appKey: row.app_key as string,
    deviceId: row.device_id as string,
    identity: row.identity as string,
    platform: row.platform as Platform,
    displayName: (row.display_name as string | null) ?? null,
    pushToken: (row.push_token as string | null) ?? null,
    voipToken: (row.voip_token as string | null) ?? null,
    updatedAt: row.updated_at as number,
  };
}
