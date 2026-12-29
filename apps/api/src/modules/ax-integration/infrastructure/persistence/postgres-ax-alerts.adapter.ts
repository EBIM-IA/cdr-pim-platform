import { Inject, Injectable } from '@nestjs/common';
import { ConflictError, DependencyUnavailableError, isDomainError } from '@cdr/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Database, Sql } from '../../../../database/drizzle.client';
import { DATABASE, DATABASE_SQL } from '../../../../shared/tokens';
import type {
  AxAlertDelivery,
  AxAlertPreferences,
  AxAlertsPort,
} from '../../domain/ports/ax-alerts.port';
import { axAlertOutbox, axAlertSettings } from './ax-alerts.tables';

@Injectable()
export class PostgresAxAlerts implements AxAlertsPort {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(DATABASE_SQL) private readonly client: Sql,
  ) {}

  async preferences(): Promise<AxAlertPreferences> {
    return this.persist(() => this.readPreferences(this.db));
  }

  async saveRecipients(
    recipients: readonly string[],
    expectedRevision: number,
    actorId: string,
    now: Date,
  ): Promise<AxAlertPreferences> {
    return this.persist(() =>
      this.db.transaction(async (tx) => {
        const [updated] = await tx
          .update(axAlertSettings)
          .set({
            recipients: [...recipients],
            revision: expectedRevision + 1,
            updatedBy: actorId,
            updatedAt: now,
          })
          .where(
            and(eq(axAlertSettings.id, 'default'), eq(axAlertSettings.revision, expectedRevision)),
          )
          .returning();
        if (!updated)
          throw new ConflictError('Otra persona cambió las alertas. Recarga antes de guardar.');
        return {
          recipients: updated.recipients,
          revision: updated.revision,
          delivery: await this.readDelivery(tx),
        };
      }),
    );
  }

  async undispatched(
    limit: number,
  ): Promise<readonly { batchId: string; correlationId: string }[]> {
    return this.persist(
      () => this.client<{ batchId: string; correlationId: string }[]>`
      SELECT outbox.batch_id AS "batchId", batches.correlation_id AS "correlationId"
      FROM ax_alert_outbox outbox JOIN ax_inbound_batches batches ON batches.id = outbox.batch_id
      WHERE outbox.dispatched_at IS NULL AND outbox.sent_at IS NULL AND outbox.failed_at IS NULL
      ORDER BY outbox.queued_at, outbox.batch_id
      LIMIT ${limit}
    `,
    );
  }

  async markDispatched(batchId: string, now: Date): Promise<void> {
    return this.persist(async () => {
      await this.db
        .update(axAlertOutbox)
        .set({ dispatchedAt: now })
        .where(and(eq(axAlertOutbox.batchId, batchId), isNull(axAlertOutbox.dispatchedAt)));
    });
  }

  async claim(
    batchId: string,
    leaseId: string,
    now: Date,
    leaseUntil: Date,
    retryDeadline: Date,
  ): Promise<AxAlertDelivery | 'busy' | null> {
    return this.persist(() =>
      this.client.begin(async (tx) => {
        const [outbox] = await tx<{ busy: boolean | null; expired: boolean | null }[]>`
        SELECT lease_until > ${now.toISOString()}::timestamptz AS busy,
          first_attempt_at < ${retryDeadline.toISOString()}::timestamptz AS expired
        FROM ax_alert_outbox
        WHERE batch_id = ${batchId}::uuid AND sent_at IS NULL AND failed_at IS NULL FOR UPDATE
      `;
        if (!outbox) return null;
        if (outbox.busy) return 'busy' as const;
        if (outbox.expired) {
          await tx`UPDATE ax_alert_outbox SET failed_at = ${now.toISOString()}::timestamptz, lease_id = NULL, lease_until = NULL WHERE batch_id = ${batchId}::uuid`;
          return null;
        }
        const [delivery] = await tx<
          (Omit<AxAlertDelivery, 'receivedAt' | 'itemCodes'> & { receivedAtMs: number })[]
        >`
        UPDATE ax_alert_outbox outbox
        SET first_attempt_at = COALESCE(first_attempt_at, ${now.toISOString()}::timestamptz),
          lease_id = ${leaseId}::uuid, lease_until = ${leaseUntil.toISOString()}::timestamptz
        FROM ax_inbound_batches batch
        WHERE batch.id = outbox.batch_id AND outbox.batch_id = ${batchId}::uuid
        RETURNING batch.external_batch_id AS "externalBatchId", batch.correlation_id AS "correlationId",
          (extract(epoch FROM batch.received_at) * 1000)::double precision AS "receivedAtMs",
          batch.record_count AS "recordCount",
          batch.warning_record_count AS "warningRecordCount", batch.contract_warnings AS warnings, outbox.recipients
      `;
        if (!delivery) return null;
        const { receivedAtMs, ...alert } = delivery;
        const rows = await tx<{ code: string }[]>`
          SELECT item_code AS code FROM ax_inbound_records
          WHERE batch_id = ${batchId}::uuid ORDER BY row_number
        `;
        return {
          ...alert,
          receivedAt: new Date(receivedAtMs),
          itemCodes: rows.map((row) => row.code),
        };
      }),
    );
  }

  async settle(
    batchId: string,
    leaseId: string,
    now: Date,
    result: 'sent' | 'retry' | 'failed',
  ): Promise<void> {
    return this.persist(async () => {
      await this.db
        .update(axAlertOutbox)
        .set({
          leaseId: null,
          leaseUntil: null,
          ...(result === 'sent' ? { sentAt: now } : {}),
          ...(result === 'failed' ? { failedAt: now } : {}),
        })
        .where(and(eq(axAlertOutbox.batchId, batchId), eq(axAlertOutbox.leaseId, leaseId)));
    });
  }

  private async readPreferences(db: Pick<Database, 'select'>): Promise<AxAlertPreferences> {
    const [settings] = await db
      .select()
      .from(axAlertSettings)
      .where(eq(axAlertSettings.id, 'default'));
    if (!settings) throw new Error('Missing AX alert settings row');
    return {
      recipients: settings.recipients,
      revision: settings.revision,
      delivery: await this.readDelivery(db),
    };
  }

  private async readDelivery(
    db: Pick<Database, 'select'>,
  ): Promise<AxAlertPreferences['delivery']> {
    const [delivery] = await db
      .select({
        pending: sql<number>`count(*) FILTER (WHERE sent_at IS NULL AND failed_at IS NULL)::int`,
        sent: sql<number>`count(*) FILTER (WHERE sent_at IS NOT NULL)::int`,
        failed: sql<number>`count(*) FILTER (WHERE failed_at IS NOT NULL)::int`,
      })
      .from(axAlertOutbox);
    return delivery ?? { pending: 0, sent: 0, failed: 0 };
  }

  private async persist<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (isDomainError(error)) throw error;
      throw new DependencyUnavailableError('ax-alerts-database', error);
    }
  }
}
