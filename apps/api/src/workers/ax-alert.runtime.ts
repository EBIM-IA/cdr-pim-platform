import 'reflect-metadata';
import { SystemClock } from '@cdr/shared';
import { createDatabase, type DatabaseOptions } from '../database/drizzle.client';
import { DeliverAxAlertUseCase } from '../modules/ax-integration/application/deliver-ax-alert.use-case';
import { PostgresAxAlerts } from '../modules/ax-integration/infrastructure/persistence/postgres-ax-alerts.adapter';
import { EmailDeliveryError } from '../shared/email/email-sender.port';
import {
  TransactionalEmailAdapter,
  type EmailConfiguration,
} from '../shared/email/transactional-email.adapter';

export function createAxAlertRuntime(database: DatabaseOptions, email: EmailConfiguration) {
  const connection = createDatabase(database);
  const delivery = new DeliverAxAlertUseCase(
    new PostgresAxAlerts(connection.db, connection.sql),
    new TransactionalEmailAdapter(email),
    SystemClock,
  );
  return {
    async deliver(batchId: string) {
      try {
        await delivery.execute(batchId);
        return { status: 'settled' as const };
      } catch (error) {
        if (!(error instanceof EmailDeliveryError)) throw error;
        return error.retryable
          ? { status: 'retry' as const, delaySeconds: error.retryAfterSeconds ?? 60 }
          : { status: 'rejected' as const };
      }
    },
    close: () => connection.sql.end({ timeout: 5 }),
  };
}

export type AxAlertRuntime = ReturnType<typeof createAxAlertRuntime>;
