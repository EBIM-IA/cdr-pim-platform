import { FixedClock, newUuid } from '@cdr/shared';
import type { QueuePort } from '@cdr/messaging';
import { describe, expect, it, vi } from 'vitest';
import { EmailDeliveryError } from '../../../shared/email/email-sender.port';
import type { AxAlertDelivery, AxAlertsPort } from '../domain/ports/ax-alerts.port';
import { DeliverAxAlertUseCase } from './deliver-ax-alert.use-case';
import { DispatchAxAlertsUseCase } from './dispatch-ax-alerts.use-case';

const now = new Date('2026-12-02T14:15:00Z');
const batchId = newUuid();
const alert: AxAlertDelivery = {
  recipients: ['sistemas@example.test'],
  externalBatchId: 'AX-2026-12-02',
  correlationId: 'trace-1',
  receivedAt: now,
  recordCount: 10,
  warningRecordCount: 2,
  itemCodes: ['SKU-OK', '000052', 'AZ-09'],
  warnings: [{ code: 'AX_MARCA_MISSING', count: 2, productIndexes: [1, 2] }],
};

function makeAlerts() {
  return {
    preferences: vi.fn<AxAlertsPort['preferences']>(),
    saveRecipients: vi.fn<AxAlertsPort['saveRecipients']>(),
    undispatched: vi
      .fn<AxAlertsPort['undispatched']>()
      .mockResolvedValue([{ batchId, correlationId: 'trace-1' }]),
    markDispatched: vi.fn<AxAlertsPort['markDispatched']>(),
    claim: vi.fn<AxAlertsPort['claim']>().mockResolvedValue(alert),
    settle: vi.fn<AxAlertsPort['settle']>(),
  } satisfies AxAlertsPort;
}

describe('dispatching AX alerts', () => {
  it('keeps the outbox entry pending if SQS fails and publishes only the durable identity', async () => {
    const alerts = makeAlerts();
    const publish = vi.fn<QueuePort['publish']>().mockRejectedValueOnce(new Error('unavailable'));
    const dispatch = new DispatchAxAlertsUseCase(alerts, { publish }, new FixedClock(now));
    await expect(dispatch.execute()).rejects.toThrow('unavailable');
    expect(alerts.markDispatched).not.toHaveBeenCalled();
    await dispatch.execute();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'AX_ALERT',
        payload: { batchId },
        correlationId: 'trace-1',
        idempotencyKey: `ax-alert:${batchId}`,
      }),
    );
    expect(alerts.markDispatched).toHaveBeenCalledWith(batchId, now);
  });
});

describe('delivering AX alerts', () => {
  it('sends counts without exposing raw records and skips redelivery after settlement', async () => {
    const alerts = makeAlerts();
    alerts.claim.mockResolvedValueOnce(alert).mockResolvedValue(null);
    const send = vi.fn();
    const deliver = new DeliverAxAlertUseCase(
      alerts,
      { configured: true, send },
      new FixedClock(now),
    );
    await deliver.execute(batchId);
    await deliver.execute(batchId);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: alert.recipients,
        idempotencyKey: `ax-alert:${batchId}`,
        text: expect.stringContaining('AX_MARCA_MISSING: 2'),
      }),
    );
    expect(send.mock.calls[0]?.[0]?.text).toMatch(/Registros con advertencias: 2 \(20\s*%\)/u);
    expect(send.mock.calls[0]?.[0]?.text).toContain('Falta el dato «Marca»');
    expect(send.mock.calls[0]?.[0]?.text).toContain('Artículos: 000052, AZ-09');
    expect(send.mock.calls[0]?.[0]?.text).not.toContain('SKU-OK');
    expect(alerts.settle).toHaveBeenCalledWith(batchId, expect.any(String), now, 'sent');
  });

  it('allows broker retry with the same key after a temporary failure', async () => {
    const alerts = makeAlerts();
    const send = vi.fn().mockRejectedValueOnce(new EmailDeliveryError(true, 10));
    const deliver = new DeliverAxAlertUseCase(
      alerts,
      { configured: true, send },
      new FixedClock(now),
    );
    await expect(deliver.execute(batchId)).rejects.toMatchObject({
      retryable: true,
      retryAfterSeconds: 10,
    });
    expect(alerts.settle).toHaveBeenCalledWith(batchId, expect.any(String), now, 'retry');
    await deliver.execute(batchId);
    expect(send.mock.calls[0]).toEqual(send.mock.calls[1]);
  });

  it('records a definitive provider rejection', async () => {
    const alerts = makeAlerts();
    const deliver = new DeliverAxAlertUseCase(
      alerts,
      {
        configured: true,
        send: vi.fn().mockRejectedValue(new EmailDeliveryError(false)),
      },
      new FixedClock(now),
    );
    await expect(deliver.execute(batchId)).rejects.toMatchObject({ retryable: false });
    expect(alerts.settle).toHaveBeenCalledWith(batchId, expect.any(String), now, 'failed');
  });
});
