// POST /api/bills/:id/approve { total } — "My share looks right" (PRD R9).
// DELETE — take it back. The check is tied to the share it was given for: if the share changes, it no longer counts.
import { isCreator, validBillId } from '../../../_lib/auth';
import { billView, currentShare, getBillRow, getDraft, getRoom, participantFor, toPersons } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';
import { roomStatus } from '../../../../core';

async function load(ctx: Ctx) {
  const id = String(ctx.params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(ctx.env, id);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', 'The person who paid is editing the bill. Try again in a minute.');
  const { people, claims } = await getRoom(ctx.env, id);
  const me = await participantFor(ctx.request, people);
  if (!me) throw new ApiError('forbidden', 'Join the bill with your name first.');
  return { id, bill, people, claims, me };
}

export const onRequestPost = handle(async (ctx: Ctx) => {
  const { id, bill, people, claims, me } = await load(ctx);
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is already published.');
  const body = await readJson<{ total?: unknown }>(ctx.request);
  const draft = await getDraft(ctx.env, bill);
  const st = roomStatus(draft, toPersons(people), claims, bill.head_count);
  if (!st.itemsOk) throw new ApiError('invalid_state', 'Some items are not claimed yet, so shares can still change. Check again once every item is claimed.');
  const total = currentShare(draft, people, claims, me.id);
  if (body.total !== total) throw new ApiError('conflict', 'Your share changed a moment ago. Check it again.');
  await ctx.env.DB.prepare('UPDATE participants SET approved_total=?, approved_at=?, updated_at=? WHERE id=?')
    .bind(total, Date.now(), Date.now(), me.id).run();
  const creator = await isCreator(ctx.request, bill.creator_token_hash);
  return json(await billView(ctx.env, await getBillRow(ctx.env, id), creator, ctx.request));
});

export const onRequestDelete = handle(async (ctx: Ctx) => {
  const { id, bill, me } = await load(ctx);
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is already published.');
  await ctx.env.DB.prepare('UPDATE participants SET approved_total=NULL, approved_at=NULL, updated_at=? WHERE id=?').bind(Date.now(), me.id).run();
  const creator = await isCreator(ctx.request, bill.creator_token_hash);
  return json(await billView(ctx.env, await getBillRow(ctx.env, id), creator, ctx.request));
});
