export interface Env {
  DB: D1Database;
  /** Workers KV namespace holding bill photos (no card needed, unlike R2). Entries expire after 30 days. */
  PHOTOS: KVNamespace;
  /** 'gemini' (default) or 'mock' for local development. */
  AI_PROVIDER?: string;
  GEMINI_API_KEY?: string;
  /** Comma-separated model IDs, tried in order when one is rate-limited or unavailable. */
  GEMINI_MODELS?: string;
  /** 'files' (default, no base64 in the Worker) or 'inline'. */
  GEMINI_UPLOAD_MODE?: string;
  /** Optional thinking level for Gemini 3+ models, e.g. 'low'. */
  GEMINI_THINKING?: string;
  /** Temporary: '1' enables /api/diag. */
  DIAG_ENABLED?: string;
}

export type Ctx = EventContext<Env, string, Record<string, unknown>>;
