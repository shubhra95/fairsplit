// POST /api/bills/:id/publish { force? } — the payer publishes the final split and claims lock (PRD R10, R11).
// DELETE — reopen claims so people can fix their ticks (PRD R12).
import { roomStatus } from '../../../../core';
import { requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getDraft, getRoom, logEvent, toPersons } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';

async function load(ctx: Ctx) {
  const id = String(ctx.params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(ctx.env, id);
  await requireCreator(ctx.request, bill.creator_token_hash);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', 'Confirm the bill first.');
  return { id, bill };
}

export const onRequestPost = handle(async (ctx: Ctx) => {
  const { id, bill } = await load(ctx);
  if (bill.published_at) throw new ApiError('invalid_state', 'The final split is already published.');
  const body = await readJson<{ force?: unknown }>(ctx.request);
  const { people, claims } = await getRoom(ctx.env, id);
  const draft = await getDraft(ctx.env, bill);
  const st = roomStatus(draft, toPersons(people), claims, bill.head_count);
  // Never publish with items nobody pays for.
  if (!st.itemsOk) throw new ApiError('invalid_state', `${st.unclaimed.length} item${st.unclaimed.length === 1 ? ' is' : 's are'} not claimed yet. Everything must be claimed before publishing.`);
  // Fewer people than expected, or shares not checked: allowed, but only when the payer says so.
  if ((!st.peopleOk || st.checked < st.joined) && body.force !== true) {
    throw new ApiError('conflict', 'Not everyone has submitted or checked their share. Publish anyway?');
  }
  await ctx.env.DB.prepare('UPDATE bills SET published_at=?, updated_at=? WHERE id=?').bind(Date.now(), Date.now(), id).run();
  await logEvent(ctx.env, id, 'published', { people: st.joined, head: bill.head_count, checked: st.checked, forced: body.force === true });
  return json(await billView(ctx.env, await getBillRow(ctx.env, id), true, ctx.request));
});

export const onRequestDelete = handle(async (ctx: Ctx) => {
  const { id, bill } = await load(ctx);
  if (!bill.published_at) throw new ApiError('invalid_state', 'The split is not published.');
  await ctx.env.DB.prepare('UPDATE bills SET published_at=NULL, updated_at=? WHERE id=?').bind(Date.now(), id).run();
  await logEvent(ctx.env, id, 'unpublished');
  return json(await billView(ctx.env, await getBillRow(ctx.env, id), true, ctx.request));
});
