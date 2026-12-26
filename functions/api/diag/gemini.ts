// TEMPORARY diagnostic, enabled only while DIAG_ENABLED = '1'. Times one tiny call to one model.
// ?model=<id>&level=<low|minimal> or &budget=<n>. Never returns the key. Remove after setup.
import type { Ctx } from '../../_lib/env';
import { json } from '../../_lib/http';

export const onRequestGet = async ({ env, request }: Ctx) => {
  if (env.DIAG_ENABLED !== '1') return json({ error: { code: 'not_found', message: 'Not found.' } }, 404);
  const key = env.GEMINI_API_KEY;
  if (!key) return json({ keySet: false });
  const u = new URL(request.url);
  const model = u.searchParams.get('model') ?? 'gemini-3.5-flash-lite';
  const level = u.searchParams.get('level');
  const budget = u.searchParams.get('budget');
  const generationConfig: Record<string, unknown> = { temperature: 0 };
  if (level) generationConfig.thinkingConfig = { thinkingLevel: level };
  if (budget !== null) generationConfig.thinkingConfig = { thinkingBudget: Number(budget) };
  const t = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 40_000);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', signal: ctrl.signal, headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with the word ok.' }] }], generationConfig }),
    });
    const body = await r.text();
    return json({ model, level, budget, status: r.status, ms: Date.now() - t, body: body.slice(0, 200) });
  } catch (e) {
    return json({ model, level, budget, error: String(e), ms: Date.now() - t });
  } finally {
    clearTimeout(timer);
  }
};
