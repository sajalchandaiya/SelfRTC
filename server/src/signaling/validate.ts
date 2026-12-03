import { RpcError } from '../rooms/errors.js';

export function asObject(v: unknown, name = 'data'): Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new RpcError('bad_request', `${name} must be an object`);
  return v as Record<string, unknown>;
}

export function str(obj: Record<string, unknown>, key: string): string {
  const v = obj[key];
  if (typeof v !== 'string' || v.length === 0 || v.length > 256) throw new RpcError('bad_request', `${key} must be a non-empty string`);
  return v;
}

export function optStr(obj: Record<string, unknown>, key: string, max = 128): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string' || v.length > max) throw new RpcError('bad_request', `${key} must be a string (max ${max} chars)`);
  return v;
}

export function oneOf<T extends string>(obj: Record<string, unknown>, key: string, allowed: readonly T[]): T {
  const v = obj[key];
  if (typeof v !== 'string' || !allowed.includes(v as T)) throw new RpcError('bad_request', `${key} must be one of ${allowed.join(', ')}`);
  return v as T;
}
