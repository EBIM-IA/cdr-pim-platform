import { Inject, Injectable } from '@nestjs/common';
import type { Uuid } from '@cdr/shared';

import {
  PRODUCT_REPOSITORY,
  type ProductRepositoryPort,
} from '../../catalog/domain/ports/product-repository.port';
import type { SemanticSearchResult } from './semantic-search.use-case';

@Injectable()
export class SearchEcommerceCatalogUseCase {
  constructor(@Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepositoryPort) {}

  async execute(
    query: string,
    limit: number,
    productIds: readonly Uuid[],
  ): Promise<SemanticSearchResult> {
    // The internal vector index and ranking use information outside the QAS consumer's scope.
    const { items } = await this.products.list({
      page: 1,
      pageSize: limit,
      q: query,
      ecommerceProductIds: productIds,
    });
    return {
      model: 'catalog-text',
      dimensions: 0,
      hits: items.map((product) => ({
        productId: product.id,
        sku: product.sku,
        name: product.name,
        score: 1,
      })),
    };
  }
}
