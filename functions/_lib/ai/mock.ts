import { SAMPLE_READING } from '../../../core';
import type { Provider } from './types';

/** Local development provider: no network, returns the sample reading after a short delay. */
export const mockProvider: Provider = {
  name: 'mock',
  async readBill(_photos, { signal }) {
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, 1200);
      signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('aborted')); });
    });
    return { raw: structuredClone(SAMPLE_READING), provider: 'mock', model: 'mock-sample' };
  },
};
