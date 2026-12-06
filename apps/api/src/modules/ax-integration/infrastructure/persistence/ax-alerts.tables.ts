import { sql } from 'drizzle-orm';
import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { axInboundBatches } from './ax-integration.tables';

export const axAlertSettings = pgTable('ax_alert_settings', {
  id: text('id').primaryKey(),
  recipients: text('recipients')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  revision: integer('revision').notNull().default(0),
  updatedBy: text('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }),
});

export const axAlertOutbox = pgTable(
  'ax_alert_outbox',
  {
    batchId: uuid('batch_id')
      .primaryKey()
      .references(() => axInboundBatches.id, { onDelete: 'cascade' }),
    queuedAt: timestamp('queued_at', { withTimezone: true }).notNull(),
    recipients: text('recipients').array().notNull(),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }),
    firstAttemptAt: timestamp('first_attempt_at', { withTimezone: true }),
    leaseId: uuid('lease_id'),
    leaseUntil: timestamp('lease_until', { withTimezone: true }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    failedAt: timestamp('failed_at', { withTimezone: true }),
  },
  (table) => [
    index('ax_alert_outbox_dispatch_idx')
      .on(table.queuedAt)
      .where(
        sql`${table.dispatchedAt} IS NULL AND ${table.sentAt} IS NULL AND ${table.failedAt} IS NULL`,
      ),
  ],
);
