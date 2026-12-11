import { z } from 'zod';
import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  createIdentityUserSchema,
  identityEnrollmentCompleteSchema,
  identityEnrollmentRequestSchema,
  updateIdentityUserSchema,
} from '@cdr/contracts';
import { RateLimit } from '../../../shared/http/rate-limit';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { ManagedIdentityUseCases } from '../application/managed-identity.use-cases';
import { type AuthenticatedActor, Capability } from '../domain/entities/role';
import { CurrentActor, Public, RequireCapabilities } from './decorators/auth.decorators';

@Controller('identity/users')
@RequireCapabilities(Capability.AdministrationManage)
export class IdentityUsersController {
  constructor(private readonly identity: ManagedIdentityUseCases) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  list() {
    return this.identity.list();
  }

  @Post()
  @Header('Cache-Control', 'no-store')
  create(
    @Body(new ZodValidationPipe(createIdentityUserSchema))
    body: z.infer<typeof createIdentityUserSchema>,
    @CurrentActor() actor: AuthenticatedActor,
  ) {
    return this.identity.create(body, actor.id);
  }

  @Patch(':id')
  update(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @Body(new ZodValidationPipe(updateIdentityUserSchema))
    body: z.infer<typeof updateIdentityUserSchema>,
    @CurrentActor() actor: AuthenticatedActor,
  ) {
    return this.identity.setActive(id, body.active, actor.id);
  }

  @Post(':id/reset-enrollment')
  @Header('Cache-Control', 'no-store')
  reset(
    @Param('id', new ZodValidationPipe(z.uuid())) id: string,
    @CurrentActor() actor: AuthenticatedActor,
  ) {
    return this.identity.reset(id, actor.id);
  }
}

@Controller('auth')
export class IdentityEnrollmentController {
  constructor(private readonly identity: ManagedIdentityUseCases) {}

  @Public()
  @Get('mode')
  @Header('Cache-Control', 'no-store')
  mode() {
    return this.identity.mode();
  }

  @Public()
  @RateLimit('login')
  @Post('enrollment/prepare')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  prepare(
    @Body(new ZodValidationPipe(identityEnrollmentRequestSchema))
    body: z.infer<typeof identityEnrollmentRequestSchema>,
  ) {
    return this.identity.prepare(body);
  }

  @Public()
  @RateLimit('login')
  @Post('enrollment/complete')
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  complete(
    @Body(new ZodValidationPipe(identityEnrollmentCompleteSchema))
    body: z.infer<typeof identityEnrollmentCompleteSchema>,
  ) {
    return this.identity.complete(body);
  }
}
