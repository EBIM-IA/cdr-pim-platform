import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  saveAxAlertSettingsSchema,
  type AxAlertSettings,
  type SaveAxAlertSettings,
} from '@cdr/contracts';
import { CurrentActor } from '../../../shared/http/current-actor.decorator';
import { RequireCapabilities } from '../../../shared/http/capability.decorator';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { Capability, type AuthenticatedActor } from '../../identity/domain/entities/role';
import { ManageAxAlertSettings } from '../application/manage-ax-alert-settings.use-cases';

@Controller('integrations/ax/alert-settings')
@RequireCapabilities(Capability.AdministrationManage)
export class AxAlertSettingsController {
  constructor(private readonly settings: ManageAxAlertSettings) {}

  @Get()
  read(): Promise<AxAlertSettings> {
    return this.settings.read();
  }

  @Put()
  save(
    @Body(new ZodValidationPipe(saveAxAlertSettingsSchema)) input: SaveAxAlertSettings,
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<AxAlertSettings> {
    return this.settings.save(input, actor.id);
  }
}
