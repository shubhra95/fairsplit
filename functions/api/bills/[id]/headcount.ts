// PUT /api/bills/:id/headcount — the payer says how many people are paying, themselves included (PRD R1).
import { MAX_PEOPLE } from '../../../../core';
import { requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, logEvent } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';

export const onRequestPut = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', 'Confirm the bill first.');
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is published. Reopen claims to change the head count.');
  const body = await readJson<{ headCount?: unknown }>(request);
  const n = body.headCount;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_PEOPLE) {
    throw new ApiError('bad_request', `Enter how many people are paying: 1 to ${MAX_PEOPLE}.`);
  }
  await env.DB.prepare('UPDATE bills SET head_count=?, updated_at=? WHERE id=?').bind(n, Date.now(), id).run();
  await logEvent(env, id, 'head_count_set', { n });
  return json(await billView(env, await getBillRow(env, id), true, request));
});
