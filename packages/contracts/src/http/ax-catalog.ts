import { z } from 'zod';
import { axBatchIdSchema } from './ax-integration';

const revision = z.number().int().nonnegative();
export const axCatalogControlSchema = z.object({
  enabled: z.boolean(),
  startAt: z.string().datetime().nullable(),
  revision,
});
export const axCatalogSettingsSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('new'), revision }).strict(),
  z.object({ action: z.literal('from'), batchId: axBatchIdSchema, revision }).strict(),
  z.object({ action: z.literal('pause'), revision }).strict(),
  z.object({ action: z.literal('resume'), revision }).strict(),
]);
export const axCatalogCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview'), batchId: axBatchIdSchema }).strict(),
  z
    .object({
      action: z.literal('apply'),
      batchId: axBatchIdSchema,
      token: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
]);
export const axCatalogOutcomeSchema = z.object({
  status: z.enum(['CREADO', 'ACTUALIZADO', 'SIN_CAMBIOS', 'ANTIGUO', 'CONFLICTO', 'RECHAZADO']),
  reason: z.string().nullable(),
});
export const axCatalogSummarySchema = z.object({
  created: revision,
  updated: revision,
  review: revision,
  processedAt: z.string().datetime(),
});
export const axCatalogResponseSchema = z.object({
  batchId: axBatchIdSchema,
  applied: z.boolean(),
  token: z.string().nullable(),
  rows: z.array(axCatalogOutcomeSchema.extend({ sku: z.string() })),
});
export type AxCatalogCommand = z.infer<typeof axCatalogCommandSchema>;
export type AxCatalogSettings = z.infer<typeof axCatalogSettingsSchema>;
export type AxCatalogControl = z.infer<typeof axCatalogControlSchema>;
export type AxCatalogOutcome = z.infer<typeof axCatalogOutcomeSchema>;
export type AxCatalogResponse = z.infer<typeof axCatalogResponseSchema>;
