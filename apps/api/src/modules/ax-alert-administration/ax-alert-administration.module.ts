import { Module } from '@nestjs/common';
import { EmailModule } from '../../shared/email/email.module';
import { AxIntegrationModule } from '../ax-integration/ax-integration.module';
import { ManageAxAlertSettings } from './application/manage-ax-alert-settings.use-cases';
import { AxAlertSettingsController } from './presentation/ax-alert-settings.controller';

@Module({
  imports: [AxIntegrationModule, EmailModule],
  controllers: [AxAlertSettingsController],
  providers: [ManageAxAlertSettings],
})
export class AxAlertAdministrationModule {}
