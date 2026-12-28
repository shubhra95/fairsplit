// All calls to the backend go through here (frontend doc: "State, data flow and API usage").
import type { BillDraft, ItemClaim, Reconciliation, RoomPerson, RoomStatus } from '@core';

export interface BillView {
  id: string;
  status: 'draft' | 'reading' | 'review' | 'confirmed' | 'failed';
  rev: number;
  isCreator: boolean;
  isSample: boolean;
  restaurant: string | null;
  createdAt: number;
  confirmedAt: number | null;
  photos: { position: number; expired: boolean }[];
  draft: BillDraft | null;
  reconciliation: Reconciliation | null;
  room: {
    headCount: number | null;
    publishedAt: number | null;
    people: RoomPerson[];
    claims: ItemClaim[];
    me: string | null;
    status: RoomStatus | null;
  } | null;
}

export class ApiErr extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* private mode: token lives for this page only */ }
}

const memoryTokens = new Map<string, string>();

export function deviceId(): string {
  let id = safeGet('device-id');
  if (!id) {
    id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    safeSet('device-id', id);
  }
  return id;
}

export function tokenFor(billId: string): string | null {
  return memoryTokens.get(billId) ?? safeGet(`bill:${billId}:token`);
}

export function saveToken(billId: string, token: string) {
  memoryTokens.set(billId, token);
  safeSet(`bill:${billId}:token`, token);
}

/** Local photo copies so the creator doesn't download what they just uploaded. */
export const localPhotos = new Map<string, string[]>();

/** This device's place in a bill room: the token that lets it edit its own claims. */
export function participantToken(billId: string): string | null {
  return memoryTokens.get(`p:${billId}`) ?? safeGet(`bill:${billId}:participant`);
}
export function saveParticipantToken(billId: string, token: string) {
  memoryTokens.set(`p:${billId}`, token);
  safeSet(`bill:${billId}:participant`, token);
}

function headers(billId?: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { 'x-device-id': deviceId(), ...extra };
  const t = billId ? tokenFor(billId) : null;
  if (t) h['x-creator-token'] = t;
  const p = billId ? participantToken(billId) : null;
  if (p) h['x-participant-token'] = p;
  return h;
}

async function call<T>(method: string, path: string, opts: { billId?: string; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      signal: opts.signal,
      headers: headers(opts.billId, { ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}), ...opts.headers }),
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new ApiErr('offline', "You're offline. Check your connection and try again.", 0);
  }
  const data: any = await res.json().catch(() => null);
  if (!res.ok) {
    const err = data?.error;
    throw new ApiErr(err?.code ?? 'internal', err?.message ?? 'Something went wrong.', res.status);
  }
  return data as T;
}

export const api = {
  createBill: (sample = false) => call<{ id: string; creatorToken: string }>('POST', '/api/bills', { body: { sample } }),
  getBill: (id: string) => call<BillView>('GET', `/api/bills/${id}`, { billId: id }),
  extract: (id: string, signal?: AbortSignal) => call<BillView>('POST', `/api/bills/${id}/extract`, { billId: id, signal }),
  save: (id: string, draft: BillDraft, rev?: number) =>
    call<{ rev: number }>('PUT', `/api/bills/${id}`, { billId: id, body: draft, headers: rev ? { 'if-match': String(rev) } : {} }),
  confirm: (id: string) => call<BillView>('POST', `/api/bills/${id}/confirm`, { billId: id }),
  reopen: (id: string) => call<BillView>('POST', `/api/bills/${id}/reopen`, { billId: id }),
  remove: (id: string) => call<{ deleted: boolean }>('DELETE', `/api/bills/${id}`, { billId: id }),
  setHeadCount: (id: string, headCount: number) => call<BillView>('PUT', `/api/bills/${id}/headcount`, { billId: id, body: { headCount } }),
  async join(id: string, name: string): Promise<BillView> {
    const r = await call<{ participantToken: string; bill: BillView }>('POST', `/api/bills/${id}/join`, { billId: id, body: { name } });
    saveParticipantToken(id, r.participantToken);
    return r.bill;
  },
  saveClaims: (id: string, itemIds: string[], submit = false) =>
    call<BillView>('PUT', `/api/bills/${id}/claims`, { billId: id, body: { claims: itemIds.map((itemId) => ({ itemId })), submit } }),
  approve: (id: string, total: number) => call<BillView>('POST', `/api/bills/${id}/approve`, { billId: id, body: { total } }),
  unapprove: (id: string) => call<BillView>('DELETE', `/api/bills/${id}/approve`, { billId: id }),
  publish: (id: string, force = false) => call<BillView>('POST', `/api/bills/${id}/publish`, { billId: id, body: { force } }),
  unpublish: (id: string) => call<BillView>('DELETE', `/api/bills/${id}/publish`, { billId: id }),
  photoUrl: (id: string, pos: number) => `/api/bills/${id}/photos/${pos}`,

  /** Upload one photo as raw bytes, reporting progress; retries twice on network errors (PRD R5). */
  uploadPhoto(id: string, pos: number, blob: Blob, onProgress: (sent: number) => void): Promise<void> {
    const once = () => new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `/api/bills/${id}/photos/${pos}`);
      for (const [k, v] of Object.entries(headers(id, { 'content-type': blob.type || 'image/jpeg' }))) xhr.setRequestHeader(k, v);
      xhr.upload.onprogress = (e) => onProgress(e.loaded);
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let msg = 'Upload failed.', code = 'internal';
        try { const d = JSON.parse(xhr.responseText); msg = d.error.message; code = d.error.code; } catch { /* keep defaults */ }
        reject(new ApiErr(code, msg, xhr.status));
      };
      xhr.onerror = () => reject(new ApiErr('offline', "You're offline. Your photos are saved here.", 0));
      xhr.send(blob);
    });
    return (async () => {
      for (let attempt = 0; ; attempt++) {
        try { return await once(); } catch (e) {
          if (!(e instanceof ApiErr) || e.code !== 'offline' || attempt >= 2) throw e;
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
    })();
  },
};
