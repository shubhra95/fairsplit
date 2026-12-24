export type ErrorCode =
  | 'not_found' | 'forbidden' | 'too_large' | 'unsupported_type' | 'rate_limited'
  | 'ai_unavailable' | 'not_a_bill' | 'invalid_state' | 'conflict' | 'photo_expired' | 'bad_request';

const STATUS: Record<ErrorCode, number> = {
  not_found: 404, forbidden: 403, too_large: 413, unsupported_type: 415, rate_limited: 429,
  ai_unavailable: 503, not_a_bill: 422, invalid_state: 409, conflict: 409, photo_expired: 410, bad_request: 400,
};

const BASE_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
};

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...BASE_HEADERS, ...extra } });
}

export class ApiError extends Error {
  constructor(public code: ErrorCode, message: string, public headers: Record<string, string> = {}) {
    super(message);
  }
}

export function errorResponse(e: unknown): Response {
  if (e instanceof ApiError) {
    return json({ error: { code: e.code, message: e.message } }, STATUS[e.code], e.headers);
  }
  console.error('unhandled', e instanceof Error ? e.stack : e);
  return json({ error: { code: 'internal', message: 'Something went wrong on our side.' } }, 500);
}

/** Wrap a handler so thrown ApiErrors become JSON responses. */
export function handle<T extends (...args: any[]) => Promise<Response>>(fn: T): T {
  return (async (...args: any[]) => {
    try {
      return await fn(...args);
    } catch (e) {
      return errorResponse(e);
    }
  }) as T;
}

export async function readJson<T>(request: Request, maxBytes = 512 * 1024): Promise<T> {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (len > maxBytes) throw new ApiError('too_large', 'Request too large.');
  try {
    return (await request.json()) as T;
  } catch {
    throw new ApiError('bad_request', 'Invalid JSON.');
  }
}
