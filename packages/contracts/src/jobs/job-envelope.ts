import { z } from 'zod';

/**
 * The set of asynchronous jobs the platform knows about.
 *
 * Adding a value here is a deliberate architectural act: it needs a handler in
 * `apps/worker`, a queue in `cdr-pim-infrastructure`, and a DLQ alarm.
 * See `docs/architecture/INTEGRATION_ARCHITECTURE.md`.
 */
export const JobType = {
  AX_SYNC: 'AX_SYNC',
  AX_ALERT: 'AX_ALERT',
  AI_EMBEDDING: 'AI_EMBEDDING',
  DOCUMENT_EXTRACTION: 'DOCUMENT_EXTRACTION',
  IMPORT_BATCH: 'IMPORT_BATCH',
  CHANNEL_PUBLISH: 'CHANNEL_PUBLISH',
  /** Walking-skeleton probe. Proves API -> QueuePort -> adapter -> worker end to end. */
  SKELETON_PING: 'SKELETON_PING',
} as const;

export type JobType = (typeof JobType)[keyof typeof JobType];

export const jobTypeSchema = z.nativeEnum(JobType);

/**
 * Every message on every queue is wrapped in this envelope.
 *
 * `idempotencyKey` is the contract that makes SQS at-least-once delivery safe: a handler
 * must be able to receive the same key twice and produce the same end state. Handlers that
 * cannot guarantee that must record processed keys themselves.
 */
export const jobEnvelopeSchema = z.object({
  /** Envelope schema version — lets a worker reject a payload it cannot understand. */
  schemaVersion: z.literal(1),
  jobId: z.string().uuid(),
  type: jobTypeSchema,
  /** Propagated from the originating HTTP request, so logs stitch together. */
  correlationId: z.string(),
  idempotencyKey: z.string().min(1).max(200),
  occurredAt: z.string().datetime(),
  /** Producer name, e.g. `api` or `eventbridge:ax-delta-sync`. */
  source: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
});

export type JobEnvelope = z.infer<typeof jobEnvelopeSchema>;

/** Typed payload schemas, resolved by the worker's handler registry. */
export const skeletonPingPayloadSchema = z.object({
  message: z.string().min(1).max(500),
  productId: z.string().uuid().optional(),
});
export type SkeletonPingPayload = z.infer<typeof skeletonPingPayloadSchema>;

export const aiEmbeddingPayloadSchema = z.object({
  productId: z.string().uuid(),
  /** Forces re-embedding even if a vector for the current model already exists. */
  force: z.boolean().default(false),
});
export type AiEmbeddingPayload = z.infer<typeof aiEmbeddingPayloadSchema>;

/** The durable execution row owns the actor and target; messages carry identity only. */
export const importBatchPayloadSchema = z.object({ batchId: z.string().uuid() }).strict();
export type ImportBatchPayload = z.infer<typeof importBatchPayloadSchema>;

/** Warning and recipient details stay in the PIM database. */
export const axAlertPayloadSchema = z.object({ batchId: z.string().uuid() }).strict();
export type AxAlertPayload = z.infer<typeof axAlertPayloadSchema>;
