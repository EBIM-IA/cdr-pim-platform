import { Body, Controller, Get, Header, HttpCode, Inject, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type AuthMeResponse,
  type AuthenticatedActorDto,
  type LoginRequest,
  type LoginResponse,
  authMeResponseSchema,
  loginRequestSchema,
  loginResponseSchema,
} from '@cdr/contracts';

import { openApiSchema } from '../../../shared/http/openapi';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { RateLimit } from '../../../shared/http/rate-limit';
import { AllowEcommerceRead } from '../../../shared/http/ecommerce-read.decorator';
import { ModulePolicyUseCase } from '../application/module-policy.use-case';
import { AuthenticateUseCase } from '../application/authenticate.use-case';
import { type AuthenticatedActor, Capability, capabilitiesForActor } from '../domain/entities/role';
import { ECOMMERCE_ACCESS, type EcommerceAccessPort } from '../domain/ports/ecommerce-access.port';
import { CurrentActor, Public, RequireCapabilities } from './decorators/auth.decorators';

@ApiTags('identity')
@Controller('auth')
@RequireCapabilities(Capability.IdentitySelfRead)
export class AuthController {
  constructor(
    private readonly authenticate: AuthenticateUseCase,
    private readonly policies: ModulePolicyUseCase,
    @Inject(ECOMMERCE_ACCESS) private readonly ecommerceAccess?: EcommerceAccessPort,
  ) {}

  @Public()
  @RateLimit('login')
  @Post('login')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Authenticate with the configured identity provider' })
  @ApiOkResponse({ schema: openApiSchema(loginResponseSchema) })
  async login(
    @Body(new ZodValidationPipe(loginRequestSchema)) body: LoginRequest,
  ): Promise<LoginResponse> {
    const ecommerce = await this.ecommerceAccess?.authenticate(body);
    if (ecommerce) return { ...ecommerce, actor: toActorDto(ecommerce.actor) };
    const result = await this.authenticate.execute(body);
    return { ...result, actor: toActorDto(await this.policies.resolve(result.actor)) };
  }

  @Get('me')
  @AllowEcommerceRead()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Return the actor represented by the access token' })
  @ApiOkResponse({ schema: openApiSchema(authMeResponseSchema) })
  me(@CurrentActor() actor: AuthenticatedActor): AuthMeResponse {
    return { actor: toActorDto(actor) };
  }
}

function toActorDto(actor: AuthenticatedActor): AuthenticatedActorDto {
  return {
    id: actor.id,
    email: actor.email,
    roles: [...actor.roles],
    capabilities: capabilitiesForActor(actor),
  };
}
