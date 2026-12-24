// PUT /api/bills/:id/photos/:pos — creator uploads raw image bytes (1–3).
// GET — anyone with the link streams the photo.
import { randomId, requireCreator, validBillId } from '../../../../_lib/auth';
import { getBillRow, PHOTO_TTL } from '../../../../_lib/db';
import type { Ctx } from '../../../../_lib/env';
import { ApiError, handle, json } from '../../../../_lib/http';

const MAX_PHOTO_BYTES = 1.5 * 1024 * 1024;

function parse(params: Ctx['params']): { id: string; pos: number } {
  const id = String(params.id);
  const pos = Number(params.pos);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  if (![1, 2, 3].includes(pos)) throw new ApiError('bad_request', 'Photo position must be 1, 2 or 3.');
  return { id, pos };
}

/** Identify the image from its first bytes, not the declared type. */
function sniff(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  return null;
}

export const onRequestPut = handle(async ({ request, env, params }: Ctx) => {
  const { id, pos } = parse(params);
  const bill = await getBillRow(env, id);
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status !== 'draft' && bill.status !== 'failed') {
    throw new ApiError('invalid_state', 'Photos can only be added before the bill is read.');
  }
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_PHOTO_BYTES) throw new ApiError('too_large', 'Photo is larger than 1.5 MB.');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) throw new ApiError('bad_request', 'Empty photo.');
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new ApiError('too_large', 'Photo is larger than 1.5 MB.');
  const mime = sniff(new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength)));
  if (!mime) throw new ApiError('unsupported_type', "This photo format isn't supported.");

  const photoId = randomId(12);
  const key = `bills/${id}/${photoId}`;
  await env.PHOTOS.put(key, bytes, { expirationTtl: PHOTO_TTL / 1000, metadata: { mime } });
  const old = await env.DB.prepare('SELECT r2_key FROM photos WHERE bill_id = ? AND position = ?').bind(id, pos).first<{ r2_key: string }>();
  await env.DB.prepare(
    `INSERT INTO photos (id, bill_id, position, r2_key, bytes, mime, created_at) VALUES (?,?,?,?,?,?,?)
     ON CONFLICT(bill_id, position) DO UPDATE SET id=excluded.id, r2_key=excluded.r2_key, bytes=excluded.bytes,
       mime=excluded.mime, created_at=excluded.created_at, deleted_at=NULL`,
  ).bind(photoId, id, pos, key, bytes.byteLength, mime, Date.now()).run();
  if (old) await env.PHOTOS.delete(old.r2_key);
  return json({ position: pos, bytes: bytes.byteLength }, 201);
});

export const onRequestGet = handle(async ({ env, params }: Ctx) => {
  const { id, pos } = parse(params);
  await getBillRow(env, id);
  const row = await env.DB.prepare('SELECT r2_key, mime, deleted_at FROM photos WHERE bill_id = ? AND position = ?')
    .bind(id, pos).first<{ r2_key: string; mime: string; deleted_at: number | null }>();
  if (!row) throw new ApiError('not_found', 'No photo here.');
  if (row.deleted_at) throw new ApiError('photo_expired', 'Photo deleted after 30 days.');
  const obj = await env.PHOTOS.get(row.r2_key, 'stream');
  if (!obj) throw new ApiError('photo_expired', 'Photo deleted after 30 days.');
  return new Response(obj, {
    headers: { 'content-type': row.mime, 'cache-control': 'private, max-age=3600', 'x-robots-tag': 'noindex' },
  });
});
