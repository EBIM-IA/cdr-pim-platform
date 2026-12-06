import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import { EMAIL_SENDER, type EmailSenderPort } from '../../../shared/email/email-sender.port';
import { API_ENV } from '../../../shared/tokens';
import { DispatchAxAlertsUseCase } from '../application/dispatch-ax-alerts.use-case';

@Injectable()
export class AxAlertDispatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AxAlertDispatcher.name);
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;
  private delay = 5_000;

  constructor(
    private readonly dispatch: DispatchAxAlertsUseCase,
    @Inject(EMAIL_SENDER) private readonly email: EmailSenderPort,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}

  onModuleInit(): void {
    if (this.email.configured && this.env.QUEUE_DRIVER === 'sqs') this.schedule();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  private schedule(): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick();
    }, this.delay);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    try {
      await this.dispatch.execute();
      this.delay = 5_000;
    } catch {
      this.delay = Math.min(this.delay * 2, 60_000);
      this.logger.warn('Las alertas AX pendientes se volverán a despachar a SQS.');
    } finally {
      this.schedule();
    }
  }
}
