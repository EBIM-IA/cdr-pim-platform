import { Inject, Injectable } from '@nestjs/common';
import { NotFoundError, assertUuid, type Uuid } from '@cdr/shared';

import { ProductStatus, type Product } from '../domain/entities/product';
import {
  PRODUCT_REPOSITORY,
  type ProductRepositoryPort,
} from '../domain/ports/product-repository.port';

/**
 * Walking-skeleton use case.
 *
 * It depends on the PORT, never on the Drizzle adapter — which is exactly why its unit
 * test runs in milliseconds with an in-memory fake and no database.
 */
@Injectable()
export class GetProductByIdUseCase {
  constructor(@Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepositoryPort) {}

  async execute(rawId: string, ecommerceProductIds?: readonly Uuid[]): Promise<Product> {
    const id = assertUuid(ecommerceProductIds ? rawId.toLowerCase() : rawId, 'productId');
    if (ecommerceProductIds && !ecommerceProductIds.includes(id)) {
      throw new NotFoundError('Product', rawId);
    }
    const product = await this.products.findById(id);
    if (!product || (ecommerceProductIds && product.status !== ProductStatus.Published)) {
      throw new NotFoundError('Product', rawId);
    }
    return product;
  }
}
