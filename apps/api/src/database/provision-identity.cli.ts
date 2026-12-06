/* eslint-disable no-console -- stdout is the interface for this interactive CLI */
import { createIdentityUserSchema } from '@cdr/contracts';
import { loadApiEnv } from '@cdr/config';
import { DomainError, SystemClock } from '@cdr/shared';

import { ManagedIdentityUseCases } from '../modules/identity/application/managed-identity.use-cases';
import { ManagedIdentityCryptoAdapter } from '../modules/identity/infrastructure/managed-identity-crypto.adapter';
import { PostgresManagedIdentityAdapter } from '../modules/identity/infrastructure/postgres-managed-identity.adapter';
import { TransactionalEmailAdapter } from '../shared/email/transactional-email.adapter';
import { createDatabase } from './drizzle.client';

async function main(): Promise<void> {
  const [name, email, ...extra] = process.argv.slice(2);
  const parsed = createIdentityUserSchema.safeParse({ name, email, role: 'ADMINISTRADOR' });
  if (!parsed.success || extra.some((argument) => argument !== '--renew') || extra.length > 1) {
    throw new Error('Uso: provision-identity.cli <nombre> <correo corporativo> [--renew]');
  }

  const env = loadApiEnv();
  if (env.AUTH_MODE !== 'managed')
    throw new Error('Configura AUTH_MODE=managed para provisionar usuarios.');
  const sender = new TransactionalEmailAdapter(env);
  if (!sender.configured && !process.stdout.isTTY) {
    throw new Error('Se requiere un terminal privado o el transporte de correo configurado.');
  }

  const { sql } = createDatabase({
    url: env.DATABASE_URL,
    poolMax: 1,
    ssl: env.DATABASE_SSL,
    sslCaFile: env.DATABASE_SSL_CA_FILE,
  });
  try {
    const repository = new PostgresManagedIdentityAdapter(sql);
    const useCases = new ManagedIdentityUseCases(
      env,
      SystemClock,
      repository,
      new ManagedIdentityCryptoAdapter(env),
      sender,
    );
    const existing = extra.length ? await repository.findAccount(parsed.data.email) : null;
    if (extra.length && !existing) throw new Error('No hay una cuenta pendiente con ese correo.');
    const receipt = existing
      ? await useCases.reset(existing.id, null)
      : await useCases.create(parsed.data, null);
    if (receipt.delivery === 'email') {
      console.log('Código enviado al correo corporativo.');
    } else {
      if (!process.stdout.isTTY)
        throw new Error(
          'El correo falló. Usa --renew en un terminal privado para generar otro código.',
        );
      console.log(`Código de un solo uso (vence ${receipt.expiresAt}): ${receipt.code}`);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error(
    error instanceof DomainError
      ? error.message
      : error instanceof Error
        ? error.message
        : 'No se pudo provisionar la cuenta.',
  );
  process.exitCode = 1;
});
