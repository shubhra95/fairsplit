// POST /api/bills/:id/extract — creator asks the AI to read the uploaded photos.
import { normalizeExtraction, reconcile } from '../../../../core';
import { PROMPT_VERSION } from '../../../../prompts/extract-v2';
import { getProvider, ProviderError, readWithRetry } from '../../../_lib/ai';
import { lastTrace } from '../../../_lib/ai/gemini';
import { randomId, requireCreator, validBillId } from '../../../_lib/auth';
import { billView, getBillRow, getPhotos, logEvent, saveDraft, setStatus } from '../../../_lib/db';
import type { Ctx } from '../../../_lib/env';
import { ApiError, handle, json } from '../../../_lib/http';
import { checkLimit } from '../../../_lib/ratelimit';

export const onRequestPost = handle(async ({ request, env, params }: Ctx) => {
  const id = String(params.id);
  if (!validBillId(id)) throw new ApiError('not_found', "This bill doesn't exist or was deleted.");
  const bill = await getBillRow(env, id);
  await requireCreator(request, bill.creator_token_hash);
  if (bill.status !== 'draft' && bill.status !== 'failed') {
    throw new ApiError('invalid_state', bill.status === 'reading' ? 'This bill is already being read.' : 'This bill has already been read.');
  }
  const photos = await getPhotos(env, id);
  if (photos.length === 0) throw new ApiError('bad_request', 'Add at least one photo first.');
  await checkLimit(env, request, 'scan');

  // Claim the bill so two taps can't run two extractions.
  const claim = await env.DB.prepare(`UPDATE bills SET status='reading', updated_at=? WHERE id=? AND status IN ('draft','failed')`)
    .bind(Date.now(), id).run();
  if (claim.meta.changes === 0) throw new ApiError('invalid_state', 'This bill is already being read.');

  const inputs = [];
  for (const p of photos) {
    const bytes = await env.PHOTOS.get(p.r2_key, 'arrayBuffer');
    if (bytes) inputs.push({ bytes, mime: p.mime });
  }

  const provider = getProvider(env);
  const started = Date.now();
  const log = async (status: string, extra: { model?: string; tokensIn?: number; tokensOut?: number; error?: string; raw?: unknown } = {}) => {
    await env.DB.prepare(
      `INSERT INTO extractions (id, bill_id, provider, model, prompt_version, photo_count, status, latency_ms, tokens_in, tokens_out, error, raw_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(
      randomId(16), id, provider.name, extra.model ?? 'unknown', PROMPT_VERSION, inputs.length, status, Date.now() - started,
      extra.tokensIn ?? null, extra.tokensOut ?? null, extra.error ?? null,
      extra.raw ? JSON.stringify(extra.raw).slice(0, 100_000) : null, Date.now(),
    ).run();
  };

  try {
    const result = await readWithRetry(provider, inputs);
    const norm = normalizeExtraction(result.raw);
    if (!norm.ok) {
      await log('not_a_bill', { ...result, raw: result.raw, error: norm.reason });
      await setStatus(env, id, 'failed');
      await logEvent(env, id, 'scan_finished', { status: 'not_a_bill', latency: Date.now() - started });
      throw new ApiError('not_a_bill', norm.reason);
    }
    await saveDraft(env, id, norm.bill, { status: 'review' });
    const recon = reconcile(norm.bill);
    await log('ok', { ...result, raw: result.raw });
    await logEvent(env, id, 'scan_finished', {
      status: 'ok', latency: Date.now() - started, reconciliation: recon.state, items: norm.bill.items.length, dropped: norm.dropped.length,
    });
    const fresh = await getBillRow(env, id);
    return json(await billView(env, fresh, true));
  } catch (e) {
    if (e instanceof ApiError) throw e;
    await setStatus(env, id, 'failed');
    if (e instanceof ProviderError) {
      await log(e.kind === 'invalid_output' ? 'invalid_output' : e.kind, { error: `${e.message} | ${lastTrace.steps.join(' > ')}` });
      await logEvent(env, id, 'scan_finished', { status: e.kind, latency: Date.now() - started });
      if (e.kind === 'bad_config') console.error('AI config problem:', e.message);
      const msg = e.kind === 'timeout'
        ? 'This is taking too long. Try again, or type the bill in.'
        : e.kind === 'invalid_output'
          ? "We couldn't make sense of this photo. Try again, or type the bill in."
          : 'Our free AI is busy right now. Typing it in takes about a minute.';
      throw new ApiError('ai_unavailable', msg);
    }
    await log('error', { error: `${String(e)} | ${lastTrace.steps.join(' > ')}` });
    throw e;
  }
});
