import { type Clock, newUuid } from '@cdr/shared';
import { EmailDeliveryError, type EmailSenderPort } from '../../../shared/email/email-sender.port';
import type { AxAlertDelivery, AxAlertsPort } from '../domain/ports/ax-alerts.port';

const LEASE_SECONDS = 30;
// The transport contract requires an idempotency window of at least 24 hours.
const RETRY_HORIZON_HOURS = 23;

export class DeliverAxAlertUseCase {
  constructor(
    private readonly alerts: AxAlertsPort,
    private readonly email: EmailSenderPort,
    private readonly clock: Clock,
  ) {}

  async execute(batchId: string): Promise<void> {
    if (!this.email.configured) throw new EmailDeliveryError(true, 900);

    const now = this.clock.now();
    const leaseId = newUuid();
    const alert = await this.alerts.claim(
      batchId,
      leaseId,
      now,
      new Date(now.getTime() + LEASE_SECONDS * 1_000),
      new Date(now.getTime() - RETRY_HORIZON_HOURS * 3_600_000),
    );
    if (alert === 'busy') throw new EmailDeliveryError(true, LEASE_SECONDS);
    if (!alert) return;

    try {
      await this.email.send({
        idempotencyKey: `ax-alert:${batchId}`,
        to: alert.recipients,
        subject: 'PIM · Advertencias en un lote de AX',
        text: buildAlertText(alert),
      });
    } catch (error) {
      const permanent = error instanceof EmailDeliveryError && !error.retryable;
      await this.alerts.settle(batchId, leaseId, this.clock.now(), permanent ? 'failed' : 'retry');
      throw error;
    }
    await this.alerts.settle(batchId, leaseId, this.clock.now(), 'sent');
  }
}

function buildAlertText(alert: AxAlertDelivery): string {
  const warningRate = new Intl.NumberFormat('es-EC', {
    style: 'percent',
    maximumFractionDigits: 1,
  }).format(alert.warningRecordCount / alert.recordCount);
  return [
    'El PIM recibió un lote de Sismetic / Dynamics AX con advertencias de recepción.',
    '',
    `Lote: ${alert.externalBatchId}`,
    `Fecha de recepción (UTC): ${alert.receivedAt.toISOString()}`,
    `Registros recibidos: ${alert.recordCount}`,
    `Registros con advertencias: ${alert.warningRecordCount} (${warningRate})`,
    `Identificador de correlación: ${alert.correlationId}`,
    '',
    ...alert.warnings.map((warning) => `${warning.code}: ${warning.count}`),
    '',
    'Consulta Integraciones → Monitor de integraciones en el PIM para revisar el lote.',
  ].join('\n');
}
