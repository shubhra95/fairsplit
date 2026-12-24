import type { RawExtraction } from '../../../core';

export interface PhotoInput {
  bytes: ArrayBuffer;
  mime: string;
}

export interface ReadResult {
  raw: RawExtraction;
  provider: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
}

/** Thrown by providers; `kind` decides whether to retry or fall back. */
export class ProviderError extends Error {
  constructor(public kind: 'rate_limited' | 'timeout' | 'unavailable' | 'invalid_output' | 'bad_config', message: string) {
    super(message);
  }
}

export interface Provider {
  name: string;
  readBill(photos: PhotoInput[], opts: { signal: AbortSignal }): Promise<ReadResult>;
}
