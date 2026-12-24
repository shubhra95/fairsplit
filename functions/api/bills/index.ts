// POST /api/bills — create a draft bill (or a ready-made sample bill).
import { normalizeExtraction, SAMPLE_READING } from '../../../core';
import { randomId, randomToken, sha256 } from '../../_lib/auth';
import { BILL_TTL, logEvent, saveDraft } from '../../_lib/db';
import type { Ctx } from '../../_lib/env';
import { handle, json, readJson } from '../../_lib/http';
import { checkLimit } from '../../_lib/ratelimit';

export const onRequestPost = handle(async ({ request, env }: Ctx) => {
  await checkLimit(env, request, 'create');
  const body = await readJson<{ sample?: boolean }>(request).catch(() => ({} as { sample?: boolean }));
  const id = randomId();
  const token = randomToken();
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO bills (id, creator_token_hash, status, is_sample, created_at, updated_at, expires_at)
     VALUES (?, ?, 'draft', ?, ?, ?, ?)`,
  ).bind(id, await sha256(token), body.sample ? 1 : 0, now, now, now + BILL_TTL).run();

  if (body.sample) {
    const r = normalizeExtraction(SAMPLE_READING);
    if (r.ok) await saveDraft(env, id, r.bill, { status: 'review' });
  }
  await logEvent(env, id, body.sample ? 'sample_started' : 'bill_created');
  return json({ id, creatorToken: token }, 201);
});
