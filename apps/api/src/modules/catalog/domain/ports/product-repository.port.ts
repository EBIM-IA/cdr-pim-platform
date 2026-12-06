import type { Uuid } from '@cdr/shared';

import type { Product, ProductStatus } from '../entities/product';

export interface ProductListOptions {
  readonly page: number;
  readonly pageSize: number;
  readonly q?: string;
  readonly brand?: string;
  readonly status?: ProductStatus;
  /** When supplied, constrain reads to those published products and their visible base fields. */
  readonly ecommerceProductIds?: readonly Uuid[];
}

/**
 * Outbound port for catalog persistence.
 *
 * Owned by the DOMAIN, implemented by INFRASTRUCTURE. The interface speaks only in terms
 * of domain types — no rows, no Drizzle, no SQL — so swapping PostgreSQL for anything else
 * is an adapter change, not a domain change.
 *
 * Deliberately narrow: methods are added when a use case needs them, never speculatively.
 */
export interface ProductRepositoryPort {
  findById(id: Uuid): Promise<Product | null>;
  findBySku(sku: string): Promise<Product | null>;
  /** Insert-or-update of the whole aggregate, including its identifiers. */
  save(product: Product): Promise<void>;
  list(options: ProductListOptions): Promise<{ items: Product[]; total: number }>;
}

/** Nest DI token. Lives beside the port so adapters and modules cannot invent their own. */
export const PRODUCT_REPOSITORY = Symbol('ProductRepositoryPort');
