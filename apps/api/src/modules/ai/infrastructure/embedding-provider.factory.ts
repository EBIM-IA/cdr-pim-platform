import { resolveAiCapabilityProviders, type ApiEnv } from '@cdr/config';

import type { EmbeddingProviderPort } from '../domain/ports/embedding-provider.port';
import { FakeEmbeddingAdapter } from './fake/fake-embedding.adapter';
import { OpenAiEmbeddingAdapter } from './openai/openai-embedding.adapter';
import { createOpenAiClient } from './openai/openai.client';

export type EmbeddingProviderEnv = Pick<
  ApiEnv,
  | 'AI_PROVIDER'
  | 'AI_EMBEDDING_PROVIDER'
  | 'AI_EMBEDDING_MODEL'
  | 'AI_EMBEDDING_DIMENSIONS'
  | 'OPENAI_API_KEY'
  | 'OPENAI_BASE_URL'
  | 'OPENAI_TIMEOUT_MS'
  | 'OPENAI_MAX_RETRIES'
>;

export function createEmbeddingProvider(env: EmbeddingProviderEnv): EmbeddingProviderPort {
  if (resolveAiCapabilityProviders(env).embeddings === 'fake') {
    return new FakeEmbeddingAdapter('fake-embedding-v1', env.AI_EMBEDDING_DIMENSIONS);
  }
  return new OpenAiEmbeddingAdapter(
    createOpenAiClient({
      apiKey: env.OPENAI_API_KEY as string,
      ...(env.OPENAI_BASE_URL ? { baseUrl: env.OPENAI_BASE_URL } : {}),
      timeoutMs: env.OPENAI_TIMEOUT_MS,
      maxRetries: env.OPENAI_MAX_RETRIES,
    }),
    env.AI_EMBEDDING_MODEL,
    env.AI_EMBEDDING_DIMENSIONS,
  );
}
