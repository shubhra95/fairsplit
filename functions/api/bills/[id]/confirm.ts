// POST /api/bills/:id/confirm — creator locks the bill; reconciliation is re-run here and stored.
import { reconcile } from '../../../../core';
import { requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getDraft, logEvent } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json } from '../../../_lib/http';

export const onRequestPost = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status !== 'review') throw new ApiError('invalid_state', 'Only a bill in review can be confirmed.');
  const draft = await getDraft(env, bill);
  const recon = reconcile(draft);
  if (recon.state === 'empty') throw new ApiError('bad_request', 'Add at least one item before confirming.');
  const now = Date.now();
  await env.DB.prepare(
    `UPDATE bills SET status='confirmed', reconciliation=?, gap_paise=?, confirmed_at=?, updated_at=?, rev=rev+1 WHERE id=?`,
  ).bind(recon.state, recon.gap, now, now, id).run();
  await logEvent(env, id, 'bill_confirmed', {
    reconciliation: recon.state,
    editedLines: draft.items.filter((i) => i.edited).length + draft.charges.filter((c) => c.edited).length,
    seconds: Math.round((now - bill.created_at) / 1000),
  });
  return json(await billView(env, await getBillRow(env, id), true, request));
});
