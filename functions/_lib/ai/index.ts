import type { Env } from '../env';
import { geminiProvider } from './gemini';
import { mockProvider } from './mock';
import { ProviderError, type PhotoInput, type Provider, type ReadResult } from './types';

export { ProviderError };
export const TIMEOUT_MS = 25_000;

export function getProvider(env: Env): Provider {
  return env.AI_PROVIDER === 'mock' ? mockProvider : geminiProvider(env);
}

/** Read a bill with a timeout and one retry on rate limits or server errors (PRD R1, R3). */
export async function readWithRetry(provider: Provider, photos: PhotoInput[]): Promise<ReadResult> {
  const attempt = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      return await provider.readBill(photos, { signal: ctrl.signal });
    } catch (e) {
      if (ctrl.signal.aborted) throw new ProviderError('timeout', 'The AI took too long.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    return await attempt();
  } catch (e) {
    if (e instanceof ProviderError && (e.kind === 'rate_limited' || e.kind === 'unavailable')) {
      await new Promise((r) => setTimeout(r, 2000));
      return attempt();
    }
    throw e;
  }
}
