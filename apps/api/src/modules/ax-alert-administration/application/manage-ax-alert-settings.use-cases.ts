import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import type { AxAlertSettings, SaveAxAlertSettings } from '@cdr/contracts';
import type { Clock } from '@cdr/shared';
import { EMAIL_SENDER, type EmailSenderPort } from '../../../shared/email/email-sender.port';
import { API_ENV, CLOCK } from '../../../shared/tokens';
import { AX_ALERTS, type AxAlertsPort } from '../../ax-integration/domain/ports/ax-alerts.port';

@Injectable()
export class ManageAxAlertSettings {
  constructor(
    @Inject(AX_ALERTS) private readonly alerts: AxAlertsPort,
    @Inject(EMAIL_SENDER) private readonly email: EmailSenderPort,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async read(): Promise<AxAlertSettings> {
    return this.describe(await this.alerts.preferences());
  }

  async save(input: SaveAxAlertSettings, actorId: string): Promise<AxAlertSettings> {
    const preferences = await this.alerts.saveRecipients(
      input.recipients,
      input.expectedRevision,
      actorId,
      this.clock.now(),
    );
    return this.describe(preferences);
  }

  private describe(preferences: Awaited<ReturnType<AxAlertsPort['preferences']>>): AxAlertSettings {
    return {
      ...preferences,
      recipients: [...preferences.recipients],
      transportConfigured: this.email.configured && this.env.QUEUE_DRIVER === 'sqs',
    };
  }
}
