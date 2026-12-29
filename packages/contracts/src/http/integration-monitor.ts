import {
  axCatalogControlSchema,
  axCatalogOutcomeSchema,
  axCatalogSummarySchema,
} from './ax-catalog';
import { z } from 'zod';

export const axInboxBatchSchema = z.object({
  id: z.string().uuid(),
  externalId: z.string(),
  sentAt: z.string().datetime(),
  receivedAt: z.string().datetime(),
  sourceSystem: z.string().nullable(),
  correlationId: z.string(),
  status: z.literal('received'),
  application: axCatalogSummarySchema.nullable().optional(),
  recordCount: z.number().int().nonnegative(),
});

const axContractWarningSchema = z.object({
  code: z.string(),
  count: z.number().int().positive(),
  productIndexes: z.array(z.number().int().nonnegative()),
});

const axInboxBatchDetailSchema = axInboxBatchSchema.extend({
  contractWarnings: z.array(axContractWarningSchema).default([]),
  warningRecordCount: z.number().int().nonnegative().default(0),
});

/** Catalog processing is independent of the original transport receipt. */
export const axInboxMonitorSchema = z.object({
  totalBatches: z.number().int().nonnegative(),
  totalRecords: z.number().int().nonnegative(),
  catalogComparison: z
    .object({
      distinctCodes: z.number().int().nonnegative(),
      repeatedRecords: z.number().int().nonnegative(),
      matchingCodes: z.number().int().nonnegative(),
      missingCodes: z.number().int().nonnegative(),
    })
    .optional(),
  recentBatches: z.array(axInboxBatchSchema),
  selectedBatch: axInboxBatchDetailSchema.nullable(),
  records: z.array(
    z.object({
      id: z.string().uuid(),
      rowNumber: z.number().int().positive(),
      itemCode: z.string(),
      outcome: axCatalogOutcomeSchema.nullable().optional(),
      inCatalog: z.boolean().optional(),
      missingFields: z.array(z.string()).optional(),
      preservedFields: z.array(z.string()).optional(),
      supplierCode: z.string().nullable(),
      sourceModifiedAt: z.string().datetime().nullable(),
      payload: z.record(z.string(), z.union([z.string(), z.boolean(), z.null()])).default({}),
    }),
  ),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  catalogApplicationEnabled: z.boolean(),
  catalogControl: axCatalogControlSchema.optional(),
});
export type AxInboxMonitorDto = z.infer<typeof axInboxMonitorSchema>;

export const integrationExecutionSchema = z.object({
  id: z.string(),
  system: z.enum(['ax', 'import']),
  operation: z.string(),
  status: z.enum([
    'received',
    'previewed',
    'queued',
    'processing',
    'confirmed',
    'completed',
    'failed',
  ]),
  records: z.number().int().nonnegative(),
  succeededRecords: z.number().int().nonnegative().nullable(),
  failedRecords: z.number().int().nonnegative().nullable(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime().nullable(),
  durationMs: z.number().nonnegative().nullable(),
  actor: z.string().nullable(),
  correlationId: z.string().nullable(),
  error: z.string().nullable(),
});
export const integrationExecutionMonitorSchema = z.object({
  summary: z.object({
    axBatches: z.number().int().nonnegative(),
    axRecords: z.number().int().nonnegative(),
    axWarningRecords: z.number().int().nonnegative().default(0),
    importsProcessing: z.number().int().nonnegative(),
    importsFailed: z.number().int().nonnegative(),
    importsConfirmed: z.number().int().nonnegative(),
    importRowsApplied: z.number().int().nonnegative(),
    aiGenerations: z.number().int().nonnegative(),
  }),
  executions: z.array(integrationExecutionSchema),
});
export type IntegrationExecutionMonitorDto = z.infer<typeof integrationExecutionMonitorSchema>;
