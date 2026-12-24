import { ApiError } from './http';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Random base62 string. 22 chars ≈ 131 bits. */
export function randomId(length = 22): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
  let out = '';
  for (const b of bytes) {
    if (b < 248) out += ALPHABET[b % 62]; // 248 = 4 × 62, avoids modulo bias
    if (out.length === length) break;
  }
  return out.length === length ? out : randomId(length);
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function isCreator(request: Request, tokenHash: string): Promise<boolean> {
  const token = request.headers.get('x-creator-token');
  if (!token || token.length > 100) return false;
  return safeEqual(await sha256(token), tokenHash);
}

export async function requireCreator(request: Request, tokenHash: string): Promise<void> {
  if (!(await isCreator(request, tokenHash))) throw new ApiError('forbidden', 'Only the person who created this bill can change it.');
}

export function validBillId(id: string): boolean {
  return /^[A-Za-z0-9]{22}$/.test(id);
}
