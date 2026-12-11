import { Inject, Injectable } from '@nestjs/common';
import { JobType } from '@cdr/contracts';
import { buildJobEnvelope, QUEUE_PORT, type QueuePort } from '@cdr/messaging';
import type { Clock } from '@cdr/shared';
import { CLOCK } from '../../../shared/tokens';
import { AX_ALERTS, type AxAlertsPort } from '../domain/ports/ax-alerts.port';

@Injectable()
export class DispatchAxAlertsUseCase {
  constructor(
    @Inject(AX_ALERTS) private readonly alerts: AxAlertsPort,
    @Inject(QUEUE_PORT) private readonly queue: Pick<QueuePort, 'publish'>,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async execute(): Promise<void> {
    for (const { batchId, correlationId } of await this.alerts.undispatched(25)) {
      await this.queue.publish(
        buildJobEnvelope({
          type: JobType.AX_ALERT,
          payload: { batchId },
          idempotencyKey: `ax-alert:${batchId}`,
          correlationId,
          source: 'api:ax-alert',
        }),
      );
      await this.alerts.markDispatched(batchId, this.clock.now());
    }
  }
}
