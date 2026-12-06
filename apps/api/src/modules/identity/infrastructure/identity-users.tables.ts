import {
  bigint,
  boolean,
  check,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const identityUsers = pgTable(
  'identity_users',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull().unique('identity_users_email_key'),
    role: text('role').notNull(),
    active: boolean('active').notNull().default(true),
    passwordDigest: text('password_digest'),
    totpCiphertext: text('totp_ciphertext').notNull(),
    lastTotpStep: bigint('last_totp_step', { mode: 'number' }),
    enrollmentHash: text('enrollment_hash').unique('identity_users_enrollment_hash_key'),
    enrollmentExpiresAt: timestamp('enrollment_expires_at', { withTimezone: true }),
    sessionVersion: integer('session_version').notNull().default(1),
  },
  (table) => [
    check('identity_users_email_check', sql`${table.email} = lower(${table.email})`),
    check(
      'identity_users_role_check',
      sql`${table.role} IN ('ADMINISTRADOR', 'COMPRAS', 'VENTAS')`,
    ),
    check('identity_users_session_version_check', sql`${table.sessionVersion} > 0`),
    check(
      'identity_users_enrollment_shape',
      sql`(${table.passwordDigest} IS NOT NULL AND ${table.enrollmentHash} IS NULL AND ${table.enrollmentExpiresAt} IS NULL)
        OR (${table.passwordDigest} IS NULL AND ${table.enrollmentHash} IS NOT NULL AND ${table.enrollmentExpiresAt} IS NOT NULL)`,
    ),
  ],
);
