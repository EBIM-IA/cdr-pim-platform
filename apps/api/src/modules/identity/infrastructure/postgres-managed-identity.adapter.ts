import { Inject, Injectable } from '@nestjs/common';
import {
  ConflictError,
  DependencyUnavailableError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  getCorrelationId,
  newUuid,
} from '@cdr/shared';
import type { TransactionSql } from 'postgres';

import type { Sql } from '../../../database/drizzle.client';
import { DATABASE_SQL } from '../../../shared/tokens';
import type {
  Enrollment,
  ManagedAccount,
  ManagedIdentityRepository,
  ManagedUser,
} from '../domain/ports/managed-identity.port';

type UserChanges = Record<string, { before: string | boolean | null; after: string | boolean }>;

async function recordAudit(
  tx: TransactionSql,
  id: string,
  action: 'created' | 'updated',
  actorId: string | null,
  changes: UserChanges,
): Promise<void> {
  const auditId = newUuid();
  await tx`INSERT INTO audit_entries
    (id, resource_type, resource_id, action, actor_id, source, correlation_id, changes, occurred_at)
    VALUES (${auditId}::uuid, 'identity_user', ${id}, ${action}, ${actorId}, ${actorId ? 'api' : 'identity-cli'},
      ${getCorrelationId() ?? newUuid()}, ${JSON.stringify(changes)}::jsonb, now())`;
  for (const [field, value] of Object.entries(changes)) {
    const [previous] = await tx<{ occurredAt: Date | string }[]>`
      SELECT a.occurred_at AS "occurredAt" FROM audit_change_items AS c
      JOIN audit_entries AS a ON a.id = c.audit_entry_id
      WHERE a.resource_type = 'identity_user' AND a.resource_id = ${id} AND c.field_name = ${field}
      ORDER BY a.occurred_at DESC, a.id DESC LIMIT 1`;
    await tx`INSERT INTO audit_change_items
      (id, audit_entry_id, field_name, before_value, after_value, previous_value_valid_from)
      VALUES (${newUuid()}::uuid, ${auditId}::uuid, ${field}, ${JSON.stringify(value.before)}::jsonb,
        ${JSON.stringify(value.after)}::jsonb, ${previous ? new Date(previous.occurredAt).toISOString() : null}::timestamptz)`;
  }
}

@Injectable()
export class PostgresManagedIdentityAdapter implements ManagedIdentityRepository {
  constructor(@Inject(DATABASE_SQL) private readonly sql: Sql) {}

  list(): Promise<ManagedUser[]> {
    return this.query(
      () => this.sql<ManagedUser[]>`
      SELECT ${this.userColumns()} FROM identity_users ORDER BY email`,
    );
  }

  create(
    user: Omit<ManagedUser, 'active' | 'enrolled'>,
    enrollment: Enrollment,
    actorId: string | null,
  ): Promise<ManagedUser> {
    return this.query(() =>
      this.sql.begin(async (tx) => {
        if (actorId) await this.lockAdministration(tx, actorId);
        const [created] = await tx<ManagedUser[]>`INSERT INTO identity_users
        (id, name, email, role, totp_ciphertext, enrollment_hash, enrollment_expires_at)
        VALUES (${user.id}::uuid, ${user.name}, ${user.email}, ${user.role}, ${enrollment.totpCiphertext},
          ${enrollment.hash}, ${enrollment.expiresAt.toISOString()}::timestamptz) ON CONFLICT (email) DO NOTHING
        RETURNING ${this.userColumns()}`;
        if (!created) throw new ConflictError('Ya existe una cuenta con este correo.');
        await recordAudit(tx, user.id, 'created', actorId, {
          name: { before: null, after: user.name },
          email: { before: null, after: user.email },
          role: { before: null, after: user.role },
          active: { before: null, after: true },
          enrolled: { before: null, after: false },
        });
        return created;
      }),
    );
  }

  setActive(id: string, active: boolean, actorId: string): Promise<ManagedUser> {
    return this.query(() =>
      this.sql.begin(async (tx) => {
        // Serialize administration changes so two operators cannot disable each other.
        await this.lockAdministration(tx, actorId);
        const user = await this.lockUser(tx, id);
        if (user.active === active) return user;
        if (id === actorId && !active)
          throw new ForbiddenError('No puedes desactivar tu propia cuenta.');
        const [updated] = await tx<ManagedUser[]>`UPDATE identity_users
        SET active = ${active}, session_version = session_version + 1 WHERE id = ${id}::uuid
        RETURNING ${this.userColumns()}`;
        await recordAudit(tx, id, 'updated', actorId, {
          active: { before: user.active, after: active },
        });
        return updated!;
      }),
    );
  }

  reset(id: string, enrollment: Enrollment, actorId: string | null): Promise<ManagedUser> {
    return this.query(() =>
      this.sql.begin(async (tx) => {
        if (actorId) await this.lockAdministration(tx, actorId);
        const user = await this.lockUser(tx, id);
        if (!actorId && (user.role !== 'ADMINISTRADOR' || user.enrolled)) {
          throw new ForbiddenError('El CLI sólo renueva el acceso pendiente de un administrador.');
        }
        if (!user.active) throw new ConflictError('Habilita la cuenta antes de renovar su código.');
        if (id === actorId)
          throw new ForbiddenError('Otro administrador debe restablecer tu acceso.');
        const [updated] = await tx<ManagedUser[]>`UPDATE identity_users
        SET password_digest = NULL, totp_ciphertext = ${enrollment.totpCiphertext}, last_totp_step = NULL,
          enrollment_hash = ${enrollment.hash}, enrollment_expires_at = ${enrollment.expiresAt.toISOString()}::timestamptz,
          session_version = session_version + 1 WHERE id = ${id}::uuid
        RETURNING ${this.userColumns()}`;
        await recordAudit(tx, id, 'updated', actorId, {
          enrolled: { before: user.enrolled, after: false },
          enrollmentRenewed: { before: null, after: true },
        });
        return updated!;
      }),
    );
  }

  async findAccount(email: string): Promise<ManagedAccount | null> {
    const [account] = await this.query(
      () => this.sql<ManagedAccount[]>`
      SELECT ${this.accountColumns()} FROM identity_users WHERE email = ${email}`,
    );
    return account ?? null;
  }

  async findEnrollment(email: string, hash: string, at: Date): Promise<ManagedAccount | null> {
    const [account] = await this.query(
      () => this.sql<ManagedAccount[]>`
      SELECT ${this.accountColumns()} FROM identity_users
      WHERE email = ${email} AND active AND enrollment_hash = ${hash} AND enrollment_expires_at > ${at.toISOString()}::timestamptz`,
    );
    return account ?? null;
  }

  enroll(
    id: string,
    hash: string,
    at: Date,
    passwordDigest: string,
    totpStep: number,
  ): Promise<boolean> {
    return this.query(() =>
      this.sql.begin(async (tx) => {
        const result = await tx`UPDATE identity_users
        SET password_digest = ${passwordDigest}, last_totp_step = ${String(totpStep)}::bigint,
          enrollment_hash = NULL, enrollment_expires_at = NULL
        WHERE id = ${id}::uuid AND active AND enrollment_hash = ${hash} AND enrollment_expires_at > ${at.toISOString()}::timestamptz`;
        if (!result.count) return false;
        await recordAudit(tx, id, 'updated', id, { enrolled: { before: false, after: true } });
        return true;
      }),
    );
  }

  async consumeTotp(id: string, sessionVersion: number, step: number): Promise<boolean> {
    const result = await this.query(
      () => this.sql`UPDATE identity_users SET last_totp_step = ${String(step)}::bigint
      WHERE id = ${id}::uuid AND active AND password_digest IS NOT NULL
        AND session_version = ${sessionVersion} AND (last_totp_step IS NULL OR last_totp_step < ${String(step)}::bigint)`,
    );
    return result.count === 1;
  }

  async activeSession(id: string, sessionVersion: number): Promise<ManagedUser | null> {
    const [user] = await this.query(
      () => this.sql<ManagedUser[]>`
      SELECT ${this.userColumns()} FROM identity_users WHERE id = ${id}::uuid
        AND active AND password_digest IS NOT NULL AND session_version = ${sessionVersion}`,
    );
    return user ?? null;
  }

  private userColumns() {
    return this.sql`id, name, email, role, active, (password_digest IS NOT NULL) AS enrolled`;
  }

  private accountColumns() {
    return this.sql`${this.userColumns()}, password_digest AS "passwordDigest",
      totp_ciphertext AS "totpCiphertext", session_version AS "sessionVersion"`;
  }

  private async lockUser(tx: TransactionSql, id: string): Promise<ManagedUser> {
    const [user] = await tx<ManagedUser[]>`
      SELECT ${this.userColumns()} FROM identity_users WHERE id = ${id}::uuid FOR UPDATE`;
    if (!user) throw new NotFoundError('Cuenta PIM', id);
    return user;
  }

  private async lockAdministration(tx: TransactionSql, actorId: string): Promise<void> {
    await tx`SELECT pg_advisory_xact_lock(hashtext('cdr:identity-administration'))`;
    const result = await tx`SELECT id FROM identity_users WHERE id = ${actorId}::uuid
      AND active AND password_digest IS NOT NULL AND role = 'ADMINISTRADOR'`;
    if (!result.count)
      throw new ForbiddenError('La cuenta de administración ya no está habilitada.');
  }

  private async query<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof DomainError) throw error;
      // Driver errors may contain SQL and credentials. Keep them outside the error envelope.
      throw new DependencyUnavailableError('identity-database');
    }
  }
}
