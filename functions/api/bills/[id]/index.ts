// GET /api/bills/:id — anyone with the link.  PUT — creator saves edits.  DELETE — creator deletes the bill.
import { validateDraft, type BillDraft } from '../../../../core';
import { isCreator, requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getPhotos, logEvent, saveDraft } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';

function billId(params: Ctx['params']): string {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  return id;
}

export const onRequestGet = handle(async ({ request, env, params }: Ctx) => {
  const bill = await getBillRow(env, billId(params));
  const creator = await isCreator(request, bill.creator_token_hash);
  return json(await billView(env, bill, creator, request));
});

export const onRequestPut = handle(async ({ request, env, params }: Ctx) => {
  const bill = await getBillRow(env, billId(params));
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status === 'confirmed') throw new ApiError('invalid_state', 'This bill is confirmed. Reopen it to edit.');
  if (bill.status === 'reading') throw new ApiError('invalid_state', 'The bill is still being read.');
  const ifMatch = request.headers.get('if-match');
  const expectRev = ifMatch ? Number(ifMatch) : undefined;
  const draft = await readJson<BillDraft>(request);
  const problem = validateDraft(draft);
  if (problem) throw new ApiError('bad_request', problem);
  const rev = await saveDraft(env, bill.id, draft, { expectRev, status: 'review' });
  return json({ rev });
});

export const onRequestDelete = handle(async ({ request, env, params }: Ctx) => {
  const bill = await getBillRow(env, billId(params));
  await requireCreator(request, bill.creator_token_hash);
  const photos = await getPhotos(env, bill.id);
  await Promise.all(photos.map((p) => env.PHOTOS.delete(p.r2_key)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM claims WHERE bill_id = ?').bind(bill.id),
    env.DB.prepare('DELETE FROM participants WHERE bill_id = ?').bind(bill.id),
    env.DB.prepare('DELETE FROM items WHERE bill_id = ?').bind(bill.id),
    env.DB.prepare('DELETE FROM charges WHERE bill_id = ?').bind(bill.id),
    env.DB.prepare('DELETE FROM photos WHERE bill_id = ?').bind(bill.id),
    env.DB.prepare('DELETE FROM bills WHERE id = ?').bind(bill.id),
  ]);
  await logEvent(env, null, 'bill_deleted');
  return json({ deleted: true });
});
