import 'reflect-metadata';
import { sql } from 'drizzle-orm';
import { NotFoundError, type Uuid } from '@cdr/shared';

import { createDatabase, type DatabaseOptions } from '../database/drizzle.client';
import {
  createEmbeddingProvider,
  type EmbeddingProviderEnv,
} from '../modules/ai/infrastructure/embedding-provider.factory';
import { DrizzleProductRepository } from '../modules/catalog/infrastructure/persistence/drizzle-product.repository';
import { IndexProductUseCase } from '../modules/search/application/index-product.use-case';
import { DrizzleProductVectorIndex } from '../modules/search/infrastructure/persistence/drizzle-product-vector-index.adapter';
import type { DatabaseTransaction } from '../shared/persistence/record-audit-within-transaction';

export function createEmbeddingRuntime(database: DatabaseOptions, env: EmbeddingProviderEnv) {
  const embeddings = createEmbeddingProvider(env);
  const connection = createDatabase(database);
  let cursor: Uuid | undefined;

  async function withIndex<T>(
    run: (useCase: IndexProductUseCase, index: DrizzleProductVectorIndex) => Promise<T>,
  ): Promise<T | null> {
    return connection.db.transaction(async (tx: DatabaseTransaction) => {
      // One worker per model can call the provider at a time, including SQS redeliveries.
      const [row] = await tx.execute<{ acquired: boolean }>(
        sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${embeddings.model}, 6194921)) AS acquired`,
      );
      if (!row?.acquired) return null;
      const index = new DrizzleProductVectorIndex(tx);
      const useCase = new IndexProductUseCase(new DrizzleProductRepository(tx), embeddings, index);
      return run(useCase, index);
    });
  }

  return {
    async processProduct(productId: string, force: boolean) {
      try {
        return (await withIndex((useCase) => useCase.execute(productId, force))) === null
          ? 'busy'
          : 'settled';
      } catch (error) {
        if (error instanceof NotFoundError) return 'deleted';
        throw error;
      }
    },
    refresh(limit: number) {
      return withIndex(async (useCase, index) => {
        const productIds = await index.findStaleProductIds(embeddings.model, limit, cursor);
        // A failed page is reconsidered next sweep without starving later SKU.
        cursor = productIds.length === limit ? productIds.at(-1) : undefined;
        return useCase.executeBatch(productIds);
      });
    },
    close: () => connection.sql.end({ timeout: 5 }),
  };
}

export type EmbeddingRuntime = ReturnType<typeof createEmbeddingRuntime>;
