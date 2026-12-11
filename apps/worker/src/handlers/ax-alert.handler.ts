import { createAxAlertRuntime, type AxAlertRuntime } from '@cdr/api/ax-alert-worker';
import type { WorkerEnv } from '@cdr/config';
import {
  axAlertPayloadSchema,
  JobType,
  type AxAlertPayload,
  type JobEnvelope,
} from '@cdr/contracts';
import {
  PermanentJobError,
  RetryableJobError,
  type JobContext,
  type JobHandler,
} from '../runtime/job-handler';

export class AxAlertHandler implements JobHandler<AxAlertPayload> {
  readonly type = JobType.AX_ALERT;
  private runtime: AxAlertRuntime | undefined;

  constructor(
    private readonly env: WorkerEnv,
    private readonly createRuntime = createAxAlertRuntime,
  ) {}

  parse(payload: Record<string, unknown>): AxAlertPayload {
    const result = axAlertPayloadSchema.safeParse(payload);
    if (!result.success)
      throw new PermanentJobError('AX_ALERT payload does not match its contract');
    return result.data;
  }

  async handle(
    payload: AxAlertPayload,
    _envelope: JobEnvelope,
    context: JobContext,
  ): Promise<void> {
    if (!this.env.DATABASE_URL)
      throw new RetryableJobError('AX alerts require the worker database', 60);
    this.runtime ??= this.createRuntime(
      {
        url: this.env.DATABASE_URL,
        poolMax: this.env.DATABASE_POOL_MAX,
        ssl: this.env.DATABASE_SSL,
        sslCaFile: this.env.DATABASE_SSL_CA_FILE,
      },
      this.env,
    );
    const outcome = await this.runtime.deliver(payload.batchId);
    if (outcome.status === 'retry')
      throw new RetryableJobError('AX alert delivery will be retried', outcome.delaySeconds);
    if (outcome.status === 'rejected')
      context.logger.warn('AX alert delivery rejected', { batchId: payload.batchId });
  }

  async close(): Promise<void> {
    await this.runtime?.close();
  }
}
