import { type JobEnvelope, JobType, aiEmbeddingPayloadSchema } from '@cdr/contracts';
import { createEmbeddingRuntime, type EmbeddingRuntime } from '@cdr/api/embedding-worker';
import type { WorkerEnv } from '@cdr/config';
import type { Logger } from '@cdr/shared';

import type { JobContext, JobHandler } from '../runtime/job-handler';
import { PermanentJobError, RetryableJobError } from '../runtime/job-handler';

export type AiEmbeddingPayload = { productId: string; force: boolean };

export class AiEmbeddingHandler implements JobHandler<AiEmbeddingPayload> {
  readonly type = JobType.AI_EMBEDDING;
  private runtime: EmbeddingRuntime | undefined;
  private refreshTimer: NodeJS.Timeout | undefined;
  private activeRefresh: Promise<void> | undefined;

  constructor(
    private readonly env: WorkerEnv,
    private readonly createRuntime = createEmbeddingRuntime,
  ) {}

  parse(payload: Record<string, unknown>): AiEmbeddingPayload {
    const result = aiEmbeddingPayloadSchema.safeParse(payload);
    if (!result.success) {
      throw new PermanentJobError('AI_EMBEDDING payload does not match its contract', {
        issues: result.error.issues.map((issue) => issue.message),
      });
    }
    return result.data;
  }

  async handle(
    payload: AiEmbeddingPayload,
    _envelope: JobEnvelope,
    context: JobContext,
  ): Promise<void> {
    const result = await this.getRuntime().processProduct(payload.productId, payload.force);
    if (result === 'busy') throw new RetryableJobError('Embedding index is busy', 30);
    context.logger.info('Product embedding job settled', { productId: payload.productId, result });
  }

  startRefresh(logger: Logger): void {
    const batchSize = this.env.AI_EMBEDDING_REFRESH_BATCH_SIZE;
    if (!batchSize || this.refreshTimer) return;
    this.refreshTimer = setInterval(() => {
      if (this.activeRefresh) return;
      this.activeRefresh = this.refresh(batchSize, logger).finally(() => {
        this.activeRefresh = undefined;
      });
    }, 60_000).unref();
  }

  stopRefresh(): void {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  async close(): Promise<void> {
    this.stopRefresh();
    await this.runtime?.close();
    await this.activeRefresh;
  }

  private async refresh(batchSize: number, logger: Logger): Promise<void> {
    try {
      const count = await this.getRuntime().refresh(batchSize);
      if (count) logger.info('Catalog embeddings refreshed', { count });
    } catch (error) {
      logger.error('Catalog embedding refresh failed', { error });
    }
  }

  private getRuntime(): EmbeddingRuntime {
    if (!this.env.DATABASE_URL) throw new Error('AI_EMBEDDING requires a worker database');
    this.runtime ??= this.createRuntime(
      {
        url: this.env.DATABASE_URL,
        poolMax: 1,
        ssl: this.env.DATABASE_SSL,
        sslCaFile: this.env.DATABASE_SSL_CA_FILE,
      },
      this.env,
    );
    return this.runtime;
  }
}
