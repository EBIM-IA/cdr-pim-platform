import { ForbiddenError } from '@cdr/shared';
import type { ApiEnv } from '@cdr/config';
import { API_ENV } from '../../../shared/tokens';
import { Inject, Body, Controller, HttpCode, Post, Put } from '@nestjs/common';
import {
  axCatalogCommandSchema,
  axCatalogSettingsSchema,
  type AxCatalogCommand,
  type AxCatalogSettings,
} from '@cdr/contracts';
import { CurrentActor } from '../../../shared/http/current-actor.decorator';
import { RequireCapabilities } from '../../../shared/http/capability.decorator';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { Capability, type AuthenticatedActor } from '../../identity/domain/entities/role';
import { ProcessAxCatalog } from '../application/process-ax-catalog.use-case';

@Controller('integrations/ax/catalog')
@RequireCapabilities(
  Capability.AdministrationManage,
  Capability.IntegrationsManage,
  Capability.CatalogWrite,
)
export class AxCatalogController {
  constructor(
    private readonly process: ProcessAxCatalog,
    @Inject(API_ENV) private readonly env: ApiEnv,
  ) {}
  private checkInbound() {
    if (this.env.AX_INTEGRATION_MODE !== 'inbound')
      throw new ForbiddenError('La recepción de AX está desactivada en este entorno.');
  }
  @Post()
  @HttpCode(200)
  apply(
    @Body(new ZodValidationPipe(axCatalogCommandSchema)) input: AxCatalogCommand,
    @CurrentActor() actor: AuthenticatedActor,
  ) {
    this.checkInbound();
    return this.process.execute(input, actor.id);
  }
  @Put()
  configure(
    @Body(new ZodValidationPipe(axCatalogSettingsSchema)) input: AxCatalogSettings,
    @CurrentActor() actor: AuthenticatedActor,
  ) {
    this.checkInbound();
    return this.process.configure(input, actor.id);
  }
}
