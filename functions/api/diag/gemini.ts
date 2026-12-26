// TEMPORARY diagnostic, enabled only while DIAG_ENABLED = '1'. Lists available Flash models and times a tiny call.
// Never returns the key. Remove after setup.
import type { Ctx } from '../../_lib/env';
import { json } from '../../_lib/http';

export const onRequestGet = async ({ env }: Ctx) => {
  if (env.DIAG_ENABLED !== '1') return json({ error: { code: 'not_found', message: 'Not found.' } }, 404);
  const key = env.GEMINI_API_KEY;
  if (!key) return json({ keySet: false });
  const t0 = Date.now();
  const list = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
  const listBody: any = await list.json().catch(() => ({}));
  const models = (listBody.models ?? [])
    .filter((m: any) => /flash/i.test(m.name) && (m.supportedGenerationMethods ?? []).includes('generateContent'))
    .map((m: any) => m.name.replace('models/', ''));
  const listMs = Date.now() - t0;
  const results: Record<string, unknown> = {};
  const configured = (env.GEMINI_MODELS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const m of configured) {
    const t = Date.now();
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Reply with the word ok.' }] }] }),
    });
    const body = await r.text();
    results[m] = { status: r.status, ms: Date.now() - t, body: body.slice(0, 300) };
  }
  return json({ keySet: true, listStatus: list.status, listMs, flashModels: models, configured: results });
};
