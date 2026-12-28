// PUT /api/bills/:id/claims — replace your own ticks; { submit: true } also marks them as submitted (PRD C1, C3, R3).
import { checkClaims, type ItemClaim } from '../../../../core';
import { isCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getDraft, getRoom, participantFor } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';

interface Body { claims?: { itemId?: unknown; units?: unknown }[]; submit?: unknown }

export const onRequestPut = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', 'The person who paid is editing the bill. Your picks are kept; try again in a minute.');
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is published. Ask the person who paid to reopen claims if something needs to change.');
  const { people } = await getRoom(env, id);
  const me = await participantFor(request, people);
  if (!me) throw new ApiError('forbidden', 'Join the bill with your name first.');

  const body = await readJson<Body>(request);
  if (!Array.isArray(body.claims) || body.claims.length > 200) throw new ApiError('bad_request', 'Invalid claims.');
  const mine: ItemClaim[] = body.claims.map((c) => ({
    participantId: me.id,
    itemId: typeof c.itemId === 'string' ? c.itemId.slice(0, 40) : '',
  }));
  if (mine.some((c) => !c.itemId)) throw new ApiError('bad_request', 'Invalid claims.');

  const draft = await getDraft(env, bill);
  const problem = checkClaims(draft, mine);
  if (problem) throw new ApiError('conflict', problem);

  const now = Date.now();
  const submit = body.submit === true;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM claims WHERE participant_id = ?').bind(me.id),
    ...mine.map((c) => env.DB.prepare('INSERT INTO claims (bill_id, participant_id, item_id, units, updated_at) VALUES (?,?,?,?,?)')
      .bind(id, me.id, c.itemId, null, now)),
    env.DB.prepare(`UPDATE participants SET updated_at=?, submitted_at=${submit ? '?' : 'submitted_at'} WHERE id=?`)
      .bind(...(submit ? [now, now, me.id] : [now, me.id])),
  ]);
  const creator = await isCreator(request, bill.creator_token_hash);
  return json(await billView(env, await getBillRow(env, id), creator, request));
});
