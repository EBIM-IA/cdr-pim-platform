import { Module } from '@nestjs/common';
import { EmailModule } from '../../shared/email/email.module';

import {
  GetAxBatchStatusUseCase,
  ReceiveAxBatchUseCase,
} from './application/receive-ax-batch.use-case';
import { AX_INBOX_REPOSITORY } from './domain/ports/ax-inbox.repository.port';
import { AX_ALERTS } from './domain/ports/ax-alerts.port';
import { DispatchAxAlertsUseCase } from './application/dispatch-ax-alerts.use-case';
import { AxAlertDispatcher } from './infrastructure/ax-alert-dispatcher';
import { PostgresAxAlerts } from './infrastructure/persistence/postgres-ax-alerts.adapter';
import { DrizzleAxInboxRepository } from './infrastructure/persistence/drizzle-ax-inbox.repository';
import { AxSyncController } from './presentation/ax-sync.controller';
import { AxIntegrationAuthGuard } from './presentation/guards/ax-integration-auth.guard';

/**
 * Bounded context for the Sismetic / Dynamics AX PUSH integration (contract v1.1).
 *
 * The confirmed direction is AX -> PIM. This module stores an immutable inbox and exposes
 * its reception state; it deliberately does not mutate catalog products until field-level
 * overwrite and stale-update rules are approved.
 *
 * Distinct from `integrations`, which still holds the earlier PULL design (ADR-008).
 */
@Module({
  imports: [EmailModule],
  controllers: [AxSyncController],
  providers: [
    ReceiveAxBatchUseCase,
    GetAxBatchStatusUseCase,
    AxIntegrationAuthGuard,
    AxAlertDispatcher,
    DispatchAxAlertsUseCase,
    { provide: AX_ALERTS, useClass: PostgresAxAlerts },
    { provide: AX_INBOX_REPOSITORY, useClass: DrizzleAxInboxRepository },
  ],
  exports: [AX_ALERTS],
})
export class AxIntegrationModule {}
