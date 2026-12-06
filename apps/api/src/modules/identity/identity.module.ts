import { ModulePolicyUseCase } from './application/module-policy.use-case';
import { MODULE_POLICY_RESOLVER, MODULE_POLICY } from './domain/ports/module-policy.port';
import { PostgresModulePolicyAdapter } from './infrastructure/postgres-module-policy.adapter';
import { ModulePolicyController } from './presentation/module-policy.controller';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import type { ApiEnv } from '@cdr/config';

import { EmailModule } from '../../shared/email/email.module';
import { API_ENV } from '../../shared/tokens';
import { AuthenticateUseCase } from './application/authenticate.use-case';
import { ManagedIdentityUseCases } from './application/managed-identity.use-cases';
import { CREDENTIAL_VERIFIER } from './domain/ports/credential-verifier.port';
import { ECOMMERCE_ACCESS } from './domain/ports/ecommerce-access.port';
import {
  MANAGED_IDENTITY_CRYPTO,
  MANAGED_IDENTITY_REPOSITORY,
} from './domain/ports/managed-identity.port';
import { TOKEN_SERVICE } from './domain/ports/token-service.port';
import { EcommerceQasAccessAdapter } from './infrastructure/ecommerce-qas-access.adapter';
import { EnvironmentCredentialVerifier } from './infrastructure/environment-credential-verifier.adapter';
import { JwtTokenService } from './infrastructure/jwt-token.service';
import { ManagedIdentityCryptoAdapter } from './infrastructure/managed-identity-crypto.adapter';
import { PostgresManagedIdentityAdapter } from './infrastructure/postgres-managed-identity.adapter';
import { AuthController } from './presentation/auth.controller';
import { JwtAuthGuard } from './presentation/guards/jwt-auth.guard';
import { RolesGuard } from './presentation/guards/roles.guard';
import {
  IdentityEnrollmentController,
  IdentityUsersController,
} from './presentation/managed-identity.controller';

/**
 * Authentication and authorisation foundation.
 *
 * The development account and the managed user directory share the credential and token ports.
 */
@Module({
  imports: [JwtModule.register({}), EmailModule],
  controllers: [
    AuthController,
    ModulePolicyController,
    IdentityUsersController,
    IdentityEnrollmentController,
  ],
  providers: [
    ModulePolicyUseCase,
    { provide: MODULE_POLICY_RESOLVER, useExisting: ModulePolicyUseCase },
    { provide: MODULE_POLICY, useClass: PostgresModulePolicyAdapter },
    EnvironmentCredentialVerifier,
    ManagedIdentityUseCases,
    {
      provide: CREDENTIAL_VERIFIER,
      inject: [API_ENV, EnvironmentCredentialVerifier, ManagedIdentityUseCases],
      useFactory: (
        env: ApiEnv,
        local: EnvironmentCredentialVerifier,
        managed: ManagedIdentityUseCases,
      ) => (env.AUTH_MODE === 'managed' ? managed : local),
    },
    { provide: MANAGED_IDENTITY_REPOSITORY, useClass: PostgresManagedIdentityAdapter },
    { provide: MANAGED_IDENTITY_CRYPTO, useClass: ManagedIdentityCryptoAdapter },
    { provide: ECOMMERCE_ACCESS, useClass: EcommerceQasAccessAdapter },
    { provide: TOKEN_SERVICE, useClass: JwtTokenService },
    AuthenticateUseCase,
    JwtAuthGuard,
    RolesGuard,
  ],
  exports: [
    MODULE_POLICY_RESOLVER,
    ModulePolicyUseCase,
    CREDENTIAL_VERIFIER,
    ECOMMERCE_ACCESS,
    TOKEN_SERVICE,
    JwtAuthGuard,
    RolesGuard,
  ],
})
export class IdentityModule {}
