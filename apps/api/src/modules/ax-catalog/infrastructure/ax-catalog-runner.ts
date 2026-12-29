import {
  Injectable,
  Inject,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import { API_ENV } from '../../../shared/tokens';
import { ProcessAxCatalog } from '../application/process-ax-catalog.use-case';

/** A transaction claims exactly one persisted batch. Never block the AX request or overlap ticks. */
@Injectable()
export class AxCatalogRunner implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AxCatalogRunner.name);
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private delay = 5000;
  constructor(
    private readonly catalog: ProcessAxCatalog,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}
  onModuleInit() {
    if (this.env.AX_INTEGRATION_MODE === 'inbound' && this.env.APP_ENV !== 'test') this.schedule();
  }
  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }
  private schedule() {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.tick();
    }, this.delay);
    this.timer.unref();
  }
  private async tick() {
    try {
      this.delay = (await this.catalog.next()) ? 100 : 5000;
    } catch {
      this.delay = Math.min(Math.max(5000, this.delay * 2), 60000);
      this.logger.warn(
        'No se pudo procesar el lote AX. Se reintentará sin confirmar cambios parciales.',
      );
    } finally {
      this.schedule();
    }
  }
}
