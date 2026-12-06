import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { ApiEnv } from '@cdr/config';
import { ECOMMERCE_QAS_ACTOR_ID } from '@cdr/contracts';
import { UnauthorizedError, assertUuid, newUuid } from '@cdr/shared';

import { API_ENV } from '../../../shared/tokens';
import { Capability, type AuthenticatedActor } from '../domain/entities/role';
import type { LoginCredentials } from '../domain/ports/credential-verifier.port';
import type { EcommerceAccessPort } from '../domain/ports/ecommerce-access.port';

const ACCESS_TTL = '15m';

@Injectable()
export class EcommerceQasAccessAdapter implements EcommerceAccessPort {
  private readonly account;

  constructor(
    private readonly jwt: JwtService,
    @Inject(API_ENV) env: ApiEnv,
  ) {
    const email = env.ECOMMERCE_QAS_EMAIL;
    const password = env.ECOMMERCE_QAS_PASSWORD;
    const approvedIds = env.ECOMMERCE_QAS_PRODUCT_IDS;
    if (env.APP_ENV === 'qas' && email && password && approvedIds?.length) {
      const actor: AuthenticatedActor = {
        id: ECOMMERCE_QAS_ACTOR_ID,
        email,
        roles: [],
        capabilities: [Capability.CatalogRead, Capability.IdentitySelfRead],
        ecommerceProductIds: approvedIds.map((id) => assertUuid(id)),
      };
      // Account rotation also invalidates already issued technical tokens.
      const secret = createHmac('sha256', env.JWT_ACCESS_SECRET)
        .update(JSON.stringify([ECOMMERCE_QAS_ACTOR_ID, email, password]))
        .digest();
      this.account = {
        actor,
        passwordHash: digestPassword(password),
        jwtOptions: {
          secret,
          issuer: env.JWT_ISSUER,
          audience: `${env.JWT_AUDIENCE}:ecommerce-qas`,
        },
      };
    }
  }

  async authenticate(input: LoginCredentials) {
    const account = this.account;
    if (!account || input.email.toLowerCase() !== account.actor.email) return null;
    if (!timingSafeEqual(digestPassword(input.password), account.passwordHash)) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const accessToken = await this.jwt.signAsync(
      {},
      {
        ...account.jwtOptions,
        subject: account.actor.id,
        jwtid: newUuid(),
        expiresIn: ACCESS_TTL,
        algorithm: 'HS256',
      },
    );
    return { accessToken, expiresIn: ACCESS_TTL, actor: account.actor };
  }

  async verify(token: string): Promise<AuthenticatedActor | null> {
    const account = this.account;
    if (!account) return null;

    try {
      const payload = await this.jwt.verifyAsync<{ exp?: number; jti?: string }>(token, {
        ...account.jwtOptions,
        subject: account.actor.id,
        algorithms: ['HS256'],
      });
      return Number.isInteger(payload.exp) && payload.jti ? account.actor : null;
    } catch {
      return null;
    }
  }
}

function digestPassword(password: string): Buffer {
  return createHash('sha256').update(password).digest();
}
