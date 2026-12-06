import { createHmac, randomBytes } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { loadApiEnv } from '@cdr/config';
import { FixedClock, newUuid } from '@cdr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ManagedIdentityUseCases } from '../../src/modules/identity/application/managed-identity.use-cases';
import { JwtTokenService } from '../../src/modules/identity/infrastructure/jwt-token.service';
import { ManagedIdentityCryptoAdapter } from '../../src/modules/identity/infrastructure/managed-identity-crypto.adapter';
import { PostgresManagedIdentityAdapter } from '../../src/modules/identity/infrastructure/postgres-managed-identity.adapter';
import { createTestDatabase, type TestDatabase } from './database.helper';

const config = loadApiEnv({
  APP_ENV: 'test',
  DATABASE_URL: 'postgres://placeholder/identity_test',
  JWT_ACCESS_SECRET: randomBytes(32).toString('hex'),
  AUTH_MODE: 'managed',
  AUTH_TOTP_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  AUTH_MANAGED_CORPORATE_DOMAINS: 'example.test',
});
const password = randomBytes(20).toString('base64url');

function authenticatorCode(key: string, at: Date): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const keyBits = [...key]
    .map((digit) => alphabet.indexOf(digit).toString(2).padStart(5, '0'))
    .join('');
  const secret = Buffer.from(keyBits.match(/.{8}/gu)!.map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at.getTime() / 30_000)));
  const hash = createHmac('sha1', secret).update(counter).digest();
  const value = hash.readUInt32BE(hash[19]! & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, '0');
}

describe('Managed identity with PostgreSQL', () => {
  let database: TestDatabase;
  let repository: PostgresManagedIdentityAdapter;
  let tokens: JwtTokenService;
  let identity: ManagedIdentityUseCases;
  let clock: FixedClock;

  beforeAll(async () => {
    database = await createTestDatabase();
    repository = new PostgresManagedIdentityAdapter(database.sql);
    tokens = new JwtTokenService(new JwtService(), config, repository);
  });

  beforeEach(async () => {
    await database.truncateAll();
    await database.sql`TRUNCATE TABLE identity_users`;
    clock = new FixedClock(new Date('2026-12-06T14:00:00Z'));
    identity = new ManagedIdentityUseCases(
      config,
      clock,
      repository,
      new ManagedIdentityCryptoAdapter(config),
      {
        configured: false,
        async send() {
          throw new Error('unexpected send');
        },
      },
    );
  });

  afterAll(() => database?.close());

  async function enroll(email: string, code: string) {
    const { authenticatorKey } = await identity.prepare({ email, code });
    await expect(
      identity.complete({
        email,
        code,
        password,
        totpCode: authenticatorCode(authenticatorKey, clock.now()),
      }),
    ).resolves.toEqual({ completed: true });
    return authenticatorKey;
  }

  it('provisions, enrolls once, denies replay, and revokes active sessions on deactivation', async () => {
    const initial = await identity.create(
      { name: 'Sistemas', email: 'admin@example.test', role: 'ADMINISTRADOR' },
      null,
    );
    expect(initial).toMatchObject({ delivery: 'manual', user: { active: true, enrolled: false } });
    await enroll(initial.user.email, initial.code!);
    const receipt = await identity.create(
      { name: 'Usuario', email: 'Usuario@EXAMPLE.test', role: 'COMPRAS' },
      initial.user.id,
    );
    expect(receipt.user.email).toBe('usuario@example.test');
    const key = await enroll(receipt.user.email, receipt.code!);
    await expect(
      identity.prepare({ email: receipt.user.email, code: receipt.code! }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(identity.verify({ email: receipt.user.email, password })).resolves.toBeNull();

    clock.advance(30_000);
    const credentials = {
      email: receipt.user.email,
      password,
      totpCode: authenticatorCode(key, clock.now()),
    };
    const results = await Promise.all([identity.verify(credentials), identity.verify(credentials)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const actor = results.find((candidate) => candidate !== null)!;
    const session = await tokens.issue(actor);
    await expect(tokens.verifyAccessToken(session.accessToken)).resolves.toMatchObject({
      roles: ['COMPRAS'],
    });

    await identity.setActive(receipt.user.id, false, initial.user.id);
    await expect(tokens.verifyAccessToken(session.accessToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await identity.setActive(receipt.user.id, true, initial.user.id);
    await expect(tokens.verifyAccessToken(session.accessToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(identity.setActive(initial.user.id, false, initial.user.id)).rejects.toMatchObject(
      { code: 'FORBIDDEN' },
    );
    await expect(
      identity.create(
        { name: 'Externo', email: 'test@other.test', role: 'VENTAS' },
        initial.user.id,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

    const audit = await database.sql<{ count: string; payload: string }[]>`
      SELECT count(*) AS "count", string_agg(changes::text, ' ') AS payload
      FROM audit_entries WHERE resource_type = 'identity_user' AND resource_id = ${receipt.user.id}`;
    expect(Number(audit[0]?.count)).toBe(4);
    expect(audit[0]?.payload).not.toContain(receipt.code);
    expect(audit[0]?.payload).not.toContain(key);
    expect(audit[0]?.payload).not.toContain(password);
  });

  it('rotates expired or replaced setup codes without overwriting a provisioned administrator', async () => {
    const initial = await identity.create(
      { name: 'Junior', email: 'first@example.test', role: 'ADMINISTRADOR' },
      null,
    );
    const second = await identity.create(
      { name: 'Sistemas', email: 'second@example.test', role: 'ADMINISTRADOR' },
      null,
    );
    await enroll(initial.user.email, initial.code!);
    await expect(identity.reset(initial.user.id, null)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      identity.create(
        { name: 'Duplicado', email: initial.user.email, role: 'ADMINISTRADOR' },
        null,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
    clock.advance(24 * 60 * 60 * 1_000);
    await expect(
      identity.prepare({ email: second.user.email, code: second.code! }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const renewed = await identity.reset(second.user.id, initial.user.id);
    await enroll(renewed.user.email, renewed.code!);
    expect((await identity.list()).users.every((user) => user.enrolled)).toBe(true);
    await expect(repository.activeSession(newUuid(), 1)).resolves.toBeNull();
  });
});
