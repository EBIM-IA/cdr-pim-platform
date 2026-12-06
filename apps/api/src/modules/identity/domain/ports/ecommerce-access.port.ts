import type { AuthenticatedActor } from '../entities/role';
import type { LoginCredentials } from './credential-verifier.port';
import type { IssuedAccessToken } from './token-service.port';

export interface EcommerceAccessPort {
  /** Returns null for other email addresses so the human login can continue. */
  authenticate(
    input: LoginCredentials,
  ): Promise<(IssuedAccessToken & { actor: AuthenticatedActor }) | null>;
  /** Returns null for a missing configuration or a token outside this account's audience. */
  verify(token: string): Promise<AuthenticatedActor | null>;
}

export const ECOMMERCE_ACCESS = Symbol('EcommerceAccessPort');
