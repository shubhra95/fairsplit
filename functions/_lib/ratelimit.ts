import { ApiError } from './http';
import { sha256 } from './auth';
import type { Env } from './env';

export const SCAN_LIMITS = { device: 10, ip: 30 };
export const CREATE_LIMITS = { device: 40, ip: 120 };
export const JOIN_LIMITS = { device: 30, ip: 150 };

function todayKey(): { day: string; resetsAt: number } {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const resetsAt = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return { day, resetsAt };
}

/** Fixed daily window counters per device and per IP. Throws rate_limited when over. */
export async function checkLimit(env: Env, request: Request, kind: 'scan' | 'create' | 'join'): Promise<void> {
  const limits = kind === 'scan' ? SCAN_LIMITS : kind === 'join' ? JOIN_LIMITS : CREATE_LIMITS;
  const { day, resetsAt } = todayKey();
  const device = (request.headers.get('x-device-id') ?? 'none').slice(0, 64);
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const keys = [
    { key: `${kind}:dev:${(await sha256(device)).slice(0, 24)}:${day}`, max: limits.device },
    { key: `${kind}:ip:${(await sha256(ip)).slice(0, 24)}:${day}`, max: limits.ip },
  ];
  const results = await env.DB.batch(
    keys.map((k) =>
      env.DB.prepare(
        `INSERT INTO rate_limits (key, count, expires_at) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET count = count + 1 RETURNING count`,
      ).bind(k.key, resetsAt),
    ),
  );
  results.forEach((r, i) => {
    const count = (r.results[0] as { count: number } | undefined)?.count ?? 0;
    if (count > keys[i].max) {
      const retry = Math.max(60, Math.round((resetsAt - Date.now()) / 1000));
      throw new ApiError(
        'rate_limited',
        kind === 'scan' ? "You've reached today's scan limit. You can still type a bill in." : kind === 'join' ? 'Too many joins from this phone today. Try again tomorrow.' : 'Too many bills today. Try again tomorrow.',
        { 'retry-after': String(retry) },
      );
    }
  });
}
