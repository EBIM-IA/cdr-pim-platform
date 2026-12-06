import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import { DependencyUnavailableError, NotFoundError, type Uuid, assertUuid } from '@cdr/shared';

import {
  EMBEDDING_PROVIDER,
  type EmbeddingProviderPort,
} from '../../ai/domain/ports/embedding-provider.port';
import {
  PRODUCT_REPOSITORY,
  type ProductRepositoryPort,
} from '../../catalog/domain/ports/product-repository.port';
import type { Product } from '../../catalog/domain/entities/product';
import {
  PRODUCT_VECTOR_INDEX,
  type ProductVectorIndexPort,
} from '../domain/ports/product-vector-index.port';

export interface IndexProductResult {
  readonly productId: Uuid;
  readonly model: string;
  readonly indexed: boolean;
  readonly reason?: 'unchanged';
}

/**
 * Computes and stores the embedding for one product.
 *
 * Cross-module access to the catalog happens through the *published port*
 * (`PRODUCT_REPOSITORY`, exported by `CatalogModule`) — never by reading the `products`
 * table from here. That rule is what keeps the modules extractable later (ADR-001).
 *
 * The `sourceHash` short-circuit is the cost control: re-running the indexer over all
 * 45k SKU only pays the provider for the products whose text actually changed.
 */
@Injectable()
export class IndexProductUseCase {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepositoryPort,
    @Inject(EMBEDDING_PROVIDER) private readonly embeddings: EmbeddingProviderPort,
    @Inject(PRODUCT_VECTOR_INDEX) private readonly index: ProductVectorIndexPort,
  ) {}

  async execute(rawProductId: string, force = false): Promise<IndexProductResult> {
    const productId = assertUuid(rawProductId, 'productId');
    const product = await this.products.findById(productId);
    if (!product) throw new NotFoundError('Product', rawProductId);

    const [result] = await this.indexProducts([product], force);
    return (
      result ?? { productId, model: this.embeddings.model, indexed: false, reason: 'unchanged' }
    );
  }

  async executeBatch(productIds: readonly Uuid[]): Promise<number> {
    const snapshots = await Promise.all(productIds.map((id) => this.products.findById(id)));
    const products = snapshots.filter((product): product is Product => product !== null);
    return (await this.indexProducts(products, false)).filter((result) => result.indexed).length;
  }

  private async indexProducts(products: readonly Product[], force: boolean) {
    const sources = await Promise.all(
      products.map(async (product) => {
        const text = product.toEmbeddableText();
        const hash = createHash('sha256').update(text).digest('hex');
        const stored = force
          ? null
          : await this.index.currentSourceHash(product.id, this.embeddings.model);
        return stored === hash ? null : { productId: product.id, text, hash };
      }),
    );
    const changed = sources.filter((source) => source !== null);
    if (changed.length === 0) return [];

    const embeddings = await this.embeddings.embed(changed.map((source) => source.text));
    if (embeddings.length !== changed.length) {
      throw new DependencyUnavailableError('product-embeddings');
    }

    return Promise.all(
      changed.map(async (source, index): Promise<IndexProductResult> => {
        const embedding = embeddings[index]!;
        await this.index.upsert({
          productId: source.productId,
          model: embedding.model,
          dimensions: embedding.dimensions,
          vector: embedding.vector,
          sourceHash: source.hash,
        });
        return { productId: source.productId, model: embedding.model, indexed: true };
      }),
    );
  }
}
