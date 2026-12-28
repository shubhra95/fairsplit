// POST /api/bills/:id/join — enter the bill room with your name (PRD C10, C15, R2).
// Returns a participant token that this device keeps; it is how the person edits their own claims later.
import { cleanName, MAX_PEOPLE, nameKey } from '../../../../core';
import { isCreator, randomId, randomToken, sha256, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getRoom, logEvent } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json, readJson } from '../../../_lib/http';
import { checkLimit } from '../../../_lib/ratelimit';

export const onRequestPost = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  if (bill.status !== 'confirmed') throw new ApiError('invalid_state', "The person who paid is still editing this bill. Try again in a minute.");
  const body = await readJson<{ name?: unknown }>(request);
  const name = cleanName(body.name);
  if (!name) throw new ApiError('bad_request', 'Enter your name: up to 20 letters.');
  const creator = await isCreator(request, bill.creator_token_hash);

  const { people } = await getRoom(env, id);
  if (creator && people.some((p) => p.is_owner)) throw new ApiError('conflict', "You've already joined this bill.");
  const key = nameKey(name);
  if (people.some((p) => p.name_key === key)) {
    throw new ApiError('conflict', `Someone called ${name} has already joined. If that's not you, add an initial, like "${name.split(' ')[0]} K".`);
  }
  if (people.length >= MAX_PEOPLE) throw new ApiError('invalid_state', `This bill already has ${MAX_PEOPLE} people, the most one bill can have.`);
  await checkLimit(env, request, 'join');

  const pid = randomId(16);
  const token = randomToken();
  const now = Date.now();
  try {
    await env.DB.prepare(
      `INSERT INTO participants (id, bill_id, name, name_key, token_hash, is_owner, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
    ).bind(pid, id, name, key, await sha256(token), creator ? 1 : 0, now, now).run();
  } catch {
    throw new ApiError('conflict', `Someone called ${name} has just joined. Add an initial to tell you apart.`);
  }
  await logEvent(env, id, 'joined', { owner: creator });
  const headers = new Headers(request.headers);
  headers.set('x-participant-token', token);
  const view = await billView(env, await getBillRow(env, id), creator, new Request(request.url, { headers }));
  return json({ participantId: pid, participantToken: token, bill: view }, 201);
});
