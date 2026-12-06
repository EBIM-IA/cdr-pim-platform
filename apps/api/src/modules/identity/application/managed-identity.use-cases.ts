import { Inject, Injectable } from '@nestjs/common';
import type { ApiEnv } from '@cdr/config';
import type { CreateIdentityUser } from '@cdr/contracts';
import {
  ForbiddenError,
  UnauthorizedError,
  ValidationError,
  type Clock,
  newUuid,
} from '@cdr/shared';

import { EMAIL_SENDER, type EmailSenderPort } from '../../../shared/email/email-sender.port';
import { API_ENV, CLOCK } from '../../../shared/tokens';
import type { AuthenticatedActor } from '../domain/entities/role';
import type { LoginCredentials } from '../domain/ports/credential-verifier.port';
import {
  MANAGED_IDENTITY_CRYPTO,
  MANAGED_IDENTITY_REPOSITORY,
  type ManagedIdentityCrypto,
  type ManagedIdentityRepository,
  type ManagedUser,
} from '../domain/ports/managed-identity.port';

const ENROLLMENT_TTL_MS = 24 * 60 * 60 * 1_000;

interface EnrollmentRequest {
  readonly email: string;
  readonly code: string;
}

export function normalizeCorporateEmail(email: string, domains: readonly string[]): string {
  const normalized = email.trim().toLowerCase();
  if (!domains.includes(normalized.split('@').at(-1) ?? '')) {
    throw new ValidationError('Usa un correo de uno de los dominios corporativos autorizados.');
  }
  return normalized;
}

@Injectable()
export class ManagedIdentityUseCases {
  constructor(
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(MANAGED_IDENTITY_REPOSITORY) private readonly users: ManagedIdentityRepository,
    @Inject(MANAGED_IDENTITY_CRYPTO) private readonly crypto: ManagedIdentityCrypto,
    @Inject(EMAIL_SENDER) private readonly email: EmailSenderPort,
  ) {}

  mode() {
    return { mode: this.env.AUTH_MODE };
  }

  async list() {
    return {
      ...this.mode(),
      users: this.env.AUTH_MODE === 'managed' ? await this.users.list() : [],
    };
  }

  async create(input: CreateIdentityUser, actorId: string | null) {
    this.requireManagedMode();
    const email = normalizeCorporateEmail(
      input.email,
      this.env.AUTH_MANAGED_CORPORATE_DOMAINS ?? [],
    );
    const id = newUuid();
    const enrollment = this.newEnrollment(id);
    const user = await this.users.create({ ...input, id, email }, enrollment, actorId);
    return this.deliver(user, enrollment.code, enrollment.expiresAt);
  }

  setActive(id: string, active: boolean, actorId: string) {
    this.requireManagedMode();
    return this.users.setActive(id, active, actorId);
  }

  async reset(id: string, actorId: string | null) {
    this.requireManagedMode();
    const enrollment = this.newEnrollment(id);
    const user = await this.users.reset(id, enrollment, actorId);
    return this.deliver(user, enrollment.code, enrollment.expiresAt);
  }

  async prepare(input: EnrollmentRequest) {
    const { account } = await this.eligibleEnrollment(input);
    return { authenticatorKey: this.crypto.authenticatorKey(account.id, account.totpCiphertext) };
  }

  async complete(input: EnrollmentRequest & { password: string; totpCode: string }) {
    const { account, hash } = await this.eligibleEnrollment(input);
    const step = this.crypto.verifyTotp(
      account.id,
      account.totpCiphertext,
      input.totpCode,
      this.clock.now(),
    );
    if (step === null) throw new UnauthorizedError('El código de la aplicación no es válido.');
    const digest = await this.crypto.hashPassword(input.password);
    if (!(await this.users.enroll(account.id, hash, this.clock.now(), digest, step))) {
      throw new UnauthorizedError('El código de activación ya no es válido.');
    }
    return { completed: true as const };
  }

  async verify(credentials: LoginCredentials): Promise<AuthenticatedActor | null> {
    const email = credentials.email.trim().toLowerCase();
    const account = await this.users.findAccount(email);
    const passwordMatches = await this.crypto.verifyPassword(
      credentials.password,
      account?.passwordDigest ?? null,
    );
    if (!account?.active || !passwordMatches || !credentials.totpCode) return null;
    const step = this.crypto.verifyTotp(
      account.id,
      account.totpCiphertext,
      credentials.totpCode,
      this.clock.now(),
    );
    if (step === null || !(await this.users.consumeTotp(account.id, account.sessionVersion, step)))
      return null;
    return {
      id: account.id,
      email: account.email,
      roles: [account.role],
      sessionVersion: account.sessionVersion,
    };
  }

  private requireManagedMode(): void {
    if (this.env.AUTH_MODE !== 'managed') {
      throw new ForbiddenError('Este entorno usa una cuenta local de desarrollo.');
    }
  }

  private async eligibleEnrollment(input: EnrollmentRequest) {
    this.requireManagedMode();
    const hash = this.crypto.hashEnrollment(input.code);
    const account = await this.users.findEnrollment(
      input.email.trim().toLowerCase(),
      hash,
      this.clock.now(),
    );
    if (!account) throw new UnauthorizedError('El código de activación no es válido o ha vencido.');
    return { account, hash };
  }

  private newEnrollment(id: string) {
    return {
      ...this.crypto.generateEnrollment(id),
      expiresAt: new Date(this.clock.now().getTime() + ENROLLMENT_TTL_MS),
    };
  }

  private async deliver(user: ManagedUser, code: string, expiresAt: Date) {
    const metadata = { user, expiresAt: expiresAt.toISOString() };
    if (this.email.configured) {
      try {
        await this.email.send({
          idempotencyKey: newUuid(),
          to: [user.email],
          subject: 'Activación de tu cuenta en el PIM de Casa del Rulimán',
          text: [
            'En la pantalla de inicio de sesión del PIM, elige «Activar o recuperar acceso».',
            'Ingresa tu correo corporativo y el código siguiente. Podrás definir tu contraseña y configurar un autenticador.',
            code,
            'Este código vence en 24 horas y sólo se puede usar una vez.',
          ].join('\n\n'),
        });
        return { ...metadata, delivery: 'email' as const, code: null };
      } catch {
        // Retain a manual recovery path when the account changed but delivery failed.
      }
    }
    return { ...metadata, delivery: 'manual' as const, code };
  }
}
