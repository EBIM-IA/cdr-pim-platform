import { boolean, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { axInboundBatches } from '../../ax-integration/infrastructure/persistence/ax-integration.tables';
import { products } from '../../catalog/infrastructure/persistence/catalog.tables';

export const axCatalogControl = pgTable('ax_catalog_control', {
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  startAt: timestamp('start_at', { withTimezone: true }),
  revision: integer('revision').notNull().default(0),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});
export const axCatalogResults = pgTable('ax_catalog_results', {
  batchId: uuid('batch_id')
    .primaryKey()
    .references(() => axInboundBatches.id, { onDelete: 'cascade' }),
  processedAt: timestamp('processed_at', { withTimezone: true }).notNull().defaultNow(),
  processedBy: text('processed_by').notNull(),
  automatic: boolean('automatic').notNull(),
  createdCount: integer('created_count').notNull(),
  updatedCount: integer('updated_count').notNull(),
  reviewCount: integer('review_count').notNull(),
  outcomes: jsonb('outcomes').notNull(),
});
export const axCatalogVersions = pgTable('ax_catalog_versions', {
  productId: uuid('product_id')
    .primaryKey()
    .references(() => products.id, { onDelete: 'cascade' }),
  batchId: uuid('batch_id')
    .notNull()
    .references(() => axCatalogResults.batchId, { onDelete: 'cascade' }),
  modifiedAt: timestamp('modified_at', { withTimezone: true }).notNull(),
  fingerprint: text('fingerprint').notNull(),
  managedBrand: text('managed_brand'),
  managedDescription: text('managed_description'),
});
