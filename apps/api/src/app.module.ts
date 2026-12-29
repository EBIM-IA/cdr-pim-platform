import { AxCatalogModule } from './modules/ax-catalog/ax-catalog.module';
import { QualityModule } from './modules/quality/quality.module';
import { FileMaintenanceModule } from './modules/file-maintenance/file-maintenance.module';
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { ApiEnv } from '@cdr/config';

import { DatabaseModule } from './database/database.module';
import { AiModule } from './modules/ai/ai.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { AuditModule } from './modules/audit/audit.module';
import { AxIntegrationModule } from './modules/ax-integration/ax-integration.module';
import { AxAlertAdministrationModule } from './modules/ax-alert-administration/ax-alert-administration.module';
import { CatalogModule } from './modules/catalog/catalog.module';
import { CatalogSchemaModule } from './modules/catalog-schema/catalog-schema.module';
import { CodeAffixesModule } from './modules/code-affixes/code-affixes.module';
import { EquivalencesModule } from './modules/equivalences/equivalences.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { JwtAuthGuard } from './modules/identity/presentation/guards/jwt-auth.guard';
import { RolesGuard } from './modules/identity/presentation/guards/roles.guard';
import { ImportsModule } from './modules/imports/imports.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { ProductCatalogsModule } from './modules/product-catalogs/product-catalogs.module';
import { ProductAssetsModule } from './modules/product-assets/product-assets.module';
import { SearchModule } from './modules/search/search.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';
import { ConfigModule } from './shared/config/config.module';
import { AllExceptionsFilter } from './shared/http/all-exceptions.filter';
import { ApiThrottlerGuard } from './shared/http/api-throttler.guard';
import { CorrelationIdMiddleware } from './shared/http/correlation-id.middleware';
import {
  actorOrIpTracker,
  globalRateLimitKey,
  hasRateLimitProfile,
  loginAccountTracker,
} from './shared/http/rate-limit';
import { LoggerModule } from './shared/logging/logger.module';
import { PlatformModule } from './shared/platform.module';
import { API_ENV } from './shared/tokens';

/**
 * Composition root of the modular monolith.
 *
 * Every entry in `imports` is a bounded context. They are assembled in one process today
 * and could be extracted into separate deployables later without rewriting them, because
 * none of them reaches into another's internals — the only shared surface is the small set
 * of ports each module explicitly exports (ADR-001).
 *
 * Category templates and typed attributes are composed through `CatalogSchemaModule`.
 * The older `categories` and `attributes` folders retain domain types for compatibility,
 * but are not separate runtime modules.
 *
 * Authentication is fail-closed: both guards are global and the small set of public routes
 * must opt out explicitly with `@Public()`. QAS/PRD reject the temporary local credential
 * adapter at configuration time until the customer's identity provider is implemented.
 */
@Module({
  imports: [
    // Cross-cutting infrastructure
    ConfigModule,
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [API_ENV],
      useFactory: (env: ApiEnv) => ({
        throttlers: [
          {
            name: 'global',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_GLOBAL,
            getTracker: actorOrIpTracker,
            generateKey: globalRateLimitKey,
            // The AX receiver has its own, larger budget (see the 'ax' throttler below).
            skipIf: (context) => hasRateLimitProfile(context, 'ax'),
          },
          {
            name: 'default',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_DEFAULT,
            getTracker: actorOrIpTracker,
            skipIf: (context) => hasRateLimitProfile(context, 'ax'),
          },
          {
            name: 'login-account',
            ttl: env.RATE_LIMIT_LOGIN_WINDOW_MS,
            limit: env.RATE_LIMIT_LOGIN,
            blockDuration: env.RATE_LIMIT_LOGIN_BLOCK_MS,
            getTracker: loginAccountTracker,
            skipIf: (context) => !hasRateLimitProfile(context, 'login'),
          },
          {
            name: 'login-ip',
            ttl: env.RATE_LIMIT_LOGIN_WINDOW_MS,
            limit: env.RATE_LIMIT_LOGIN,
            blockDuration: env.RATE_LIMIT_LOGIN_BLOCK_MS,
            skipIf: (context) => !hasRateLimitProfile(context, 'login'),
          },
          {
            name: 'ai',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_AI,
            getTracker: actorOrIpTracker,
            skipIf: (context) => !hasRateLimitProfile(context, 'ai'),
          },
          {
            name: 'index',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_INDEX,
            getTracker: actorOrIpTracker,
            skipIf: (context) => !hasRateLimitProfile(context, 'index'),
          },
          {
            name: 'integration',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_INTEGRATION,
            getTracker: actorOrIpTracker,
            skipIf: (context) => !hasRateLimitProfile(context, 'integration'),
          },
          {
            name: 'ax',
            ttl: env.RATE_LIMIT_WINDOW_MS,
            limit: env.RATE_LIMIT_AX,
            getTracker: actorOrIpTracker,
            skipIf: (context) => !hasRateLimitProfile(context, 'ax'),
          },
        ],
      }),
    }),
    LoggerModule,
    DatabaseModule,
    PlatformModule,
    AuditModule,
    // Bounded contexts
    HealthModule,
    IdentityModule,
    CatalogModule,
    CatalogSchemaModule,
    CodeAffixesModule,
    ApplicationsModule,
    EquivalencesModule,
    AiModule,
    QualityModule,
    SearchModule,
    ImportsModule,
    IntegrationsModule,
    ProductAssetsModule,
    ProductCatalogsModule,
    FileMaintenanceModule,
    AxIntegrationModule,
    AxCatalogModule,
    AxAlertAdministrationModule,
    WorkspacesModule,
  ],
  providers: [
    // The single translator from internal failures to HTTP responses, registered globally
    // so no controller can accidentally leak a stack trace.
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Order matters: establish the actor before checking its role.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: ApiThrottlerGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // Applied to every route, including health, so even a failed probe is traceable.
    // Express 5 (NestJS 11) requires named wildcards; '{*splat}' also matches the root path.
    consumer.apply(CorrelationIdMiddleware).forRoutes('{*splat}');
  }
}
