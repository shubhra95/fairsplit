// POST /api/bills/:id/reopen — creator moves a confirmed bill back to review.
import { requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json } from '../../../_lib/http';

export const onRequestPost = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', 'Only a confirmed bill can be reopened.');
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is published. Reopen claims first, then edit the bill.');
  await env.DB.prepare(`UPDATE bills SET status='review', confirmed_at=NULL, updated_at=?, rev=rev+1 WHERE id=?`).bind(Date.now(), id).run();
  return json(await billView(env, await getBillRow(env, id), true, request));
});
