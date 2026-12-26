// Gemini adapter. Photos are streamed to Gemini's file upload as raw bytes (no base64 in the Worker,
// to stay inside the free plan's 10 ms CPU budget). Inline base64 is a fallback via GEMINI_UPLOAD_MODE=inline.
import { EXTRACT_PROMPT, RESPONSE_SCHEMA } from '../../../prompts/extract-v1';
import type { Env } from '../env';
import { ProviderError, type PhotoInput, type Provider, type ReadResult } from './types';

const BASE = 'https://generativelanguage.googleapis.com';
const DEFAULT_MODELS = 'gemini-3.5-flash-lite,gemini-3.1-flash-lite,gemini-3.5-flash';

function classify(status: number, body: string): ProviderError {
  if (status === 429) return new ProviderError('rate_limited', 'Gemini rate limit');
  if (status === 401 || status === 403) return new ProviderError('bad_config', `Gemini auth error ${status}`);
  if (status === 404) return new ProviderError('unavailable', `Gemini model not found: ${body.slice(0, 200)}`);
  if (status === 400) return new ProviderError('bad_config', `Gemini rejected the request: ${body.slice(0, 300)}`);
  return new ProviderError('unavailable', `Gemini error ${status}`);
}

async function uploadFile(key: string, photo: PhotoInput, signal: AbortSignal): Promise<string> {
  const start = await fetch(`${BASE}/upload/v1beta/files`, {
    method: 'POST',
    signal,
    headers: {
      'x-goog-api-key': key,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(photo.bytes.byteLength),
      'X-Goog-Upload-Header-Content-Type': photo.mime,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: 'bill-photo' } }),
  });
  if (!start.ok) throw classify(start.status, await start.text());
  const uploadUrl = start.headers.get('x-goog-upload-url');
  if (!uploadUrl) throw new ProviderError('unavailable', 'Gemini upload URL missing');
  const up = await fetch(uploadUrl, {
    method: 'POST',
    signal,
    headers: {
      'Content-Length': String(photo.bytes.byteLength),
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
    },
    body: photo.bytes,
  });
  if (!up.ok) throw classify(up.status, await up.text());
  const info = (await up.json()) as { file?: { uri?: string } };
  if (!info.file?.uri) throw new ProviderError('unavailable', 'Gemini upload returned no file');
  return info.file.uri;
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function generate(key: string, model: string, parts: unknown[], signal: AbortSignal, thinking?: string) {
  const generationConfig: Record<string, unknown> = { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA };
  // Reading a bill needs no long reasoning; a low thinking level keeps latency down on models that think by default.
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
  const res = await fetch(`${BASE}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    signal,
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
  });
  if (!res.ok) throw classify(res.status, await res.text());
  return (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
}

/** Step timings for the extraction log, so a slow call says where it was slow. */
export const lastTrace: { steps: string[] } = { steps: [] };

export function geminiProvider(env: Env): Provider {
  return {
    name: 'gemini',
    async readBill(photos, { signal }): Promise<ReadResult> {
      const t0 = Date.now();
      const mark = (s: string) => lastTrace.steps.push(`${s}@${Date.now() - t0}ms`);
      lastTrace.steps = [];
      const key = env.GEMINI_API_KEY;
      if (!key) throw new ProviderError('bad_config', 'GEMINI_API_KEY is not set');
      const models = (env.GEMINI_MODELS || DEFAULT_MODELS).split(',').map((m) => m.trim()).filter(Boolean);

      let imageParts: unknown[];
      if ((env.GEMINI_UPLOAD_MODE ?? 'files') === 'inline') {
        imageParts = photos.map((p) => ({ inline_data: { mime_type: p.mime, data: toBase64(p.bytes) } }));
      } else {
        mark('upload-start');
        const uris = await Promise.all(photos.map((p) => uploadFile(key, p, signal)));
        mark('upload-done');
        imageParts = uris.map((uri, i) => ({ file_data: { mime_type: photos[i].mime, file_uri: uri } }));
      }
      const parts = [...imageParts, { text: EXTRACT_PROMPT }];

      let lastError: ProviderError | null = null;
      for (const model of models) {
        try {
          mark(`generate-start:${model}`);
          const out = await generate(key, model, parts, signal, env.GEMINI_THINKING || undefined);
          mark('generate-done');
          const text = out.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
          let raw;
          try {
            raw = JSON.parse(text.replace(/^```(json)?|```$/g, '').trim());
          } catch {
            throw new ProviderError('invalid_output', 'Model did not return JSON');
          }
          return {
            raw,
            provider: 'gemini',
            model,
            tokensIn: out.usageMetadata?.promptTokenCount,
            tokensOut: out.usageMetadata?.candidatesTokenCount,
          };
        } catch (e) {
          if (!(e instanceof ProviderError)) throw e;
          lastError = e;
          mark(`fail:${e.kind}:${e.message.slice(0, 120)}`);
          // Try the next model only for errors another model could fix.
          if (e.kind !== 'rate_limited' && e.kind !== 'unavailable') throw e;
        }
      }
      throw lastError ?? new ProviderError('unavailable', 'No Gemini model available');
    },
  };
}
