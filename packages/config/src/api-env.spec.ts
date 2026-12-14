import { describe, expect, it } from 'vitest';

import { loadApiEnv } from './api-env';
import { resolveAiCapabilityProviders } from './ai';
import { EnvironmentValidationError } from './env-error';

const minimal = {
  DATABASE_URL: 'postgres://cdr:cdr@localhost:5432/cdr_pim',
  AUTH_MODE: 'local',
  AUTH_LOCAL_USER_ID: 'local-admin',
  AUTH_LOCAL_EMAIL: 'admin@casadelruliman.com',
  AUTH_LOCAL_PASSWORD: 'a-safe-local-password',
  AUTH_LOCAL_ROLES: 'ADMIN',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
} as NodeJS.ProcessEnv;

/** A QAS configuration that satisfies every hosted guard-rail except the auth opt-in. */
const hostedQas = {
  ...minimal,
  NODE_ENV: 'production',
  APP_ENV: 'qas',
  JWT_ACCESS_SECRET: 'q'.repeat(48),
  DATABASE_SSL: 'true',
  DATABASE_SSL_CA_FILE: '/app/certs/rds-global-bundle.pem',
  TRUST_PROXY_HOPS: '1',
  QUEUE_DRIVER: 'sqs',
  SQS_JOBS_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/1/cdr-pim-qas-jobs',
  STORAGE_DRIVER: 's3',
  S3_BUCKET_ASSETS: 'cdr-pim-qas-assets',
  MALWARE_SCAN_DRIVER: 'clamav',
  CLAMAV_HOST: '127.0.0.1',
  CLAMAV_PORT: '3310',
  CORS_ORIGINS: 'https://pim-qas.example.test',
} as NodeJS.ProcessEnv;

describe('QAS ecommerce consumer configuration', () => {
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const qas = { ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS: 'true' };
  const consumer = {
    ECOMMERCE_QAS_EMAIL: 'Test-consumer@example.test',
    ECOMMERCE_QAS_PASSWORD: 'x'.repeat(32),
    ECOMMERCE_QAS_PRODUCT_IDS: `${id.toUpperCase()}, ${id}`,
  };

  it('requires a configured set of approved UUIDs and a separate account', () => {
    const env = loadApiEnv({ ...qas, ...consumer });
    expect(env.ECOMMERCE_QAS_EMAIL).toBe('test-consumer@example.test');
    expect(env.ECOMMERCE_QAS_PRODUCT_IDS).toEqual([id]);
    expect(() => loadApiEnv({ ...qas, ECOMMERCE_QAS_EMAIL: consumer.ECOMMERCE_QAS_EMAIL })).toThrow(
      /ECOMMERCE_QAS_PRODUCT_IDS.*is required/s,
    );
    expect(() =>
      loadApiEnv({ ...qas, ...consumer, ECOMMERCE_QAS_EMAIL: 'admin@casadelruliman.com' }),
    ).toThrow(/ECOMMERCE_QAS_EMAIL.*must differ/s);
    expect(() => loadApiEnv({ ...qas, ...consumer, ECOMMERCE_QAS_PRODUCT_IDS: '' })).toThrow(
      /ECOMMERCE_QAS_PRODUCT_IDS/s,
    );
  });

  it.each(['local', 'test', 'prd'])('refuses configuration in %s', (APP_ENV) => {
    expect(() => loadApiEnv({ ...minimal, ...consumer, APP_ENV })).toThrow(
      /ECOMMERCE_QAS_EMAIL.*only allowed in qas/s,
    );
  });
});

describe('loadApiEnv', () => {
  it('applies safe local defaults', () => {
    const env = loadApiEnv(minimal);
    expect(env.APP_ENV).toBe('local');
    expect(env.QUEUE_DRIVER).toBe('memory');
    expect(env.AI_PROVIDER).toBe('fake');
    expect(env.AI_GENERATION_MODEL).toBe('gpt-6-luna');
    expect(env.AI_EMBEDDING_MODEL).toBe('text-embedding-3-small');
    expect(env.AI_EMBEDDING_DIMENSIONS).toBe(1536);
    expect(env.AI_DOCUMENT_MAX_BYTES).toBe(5 * 1_024 * 1_024);
    expect(env.OPENAI_TIMEOUT_MS).toBe(25_000);
    expect(env.OPENAI_MAX_RETRIES).toBe(0);
    expect(resolveAiCapabilityProviders(env)).toEqual({
      embeddings: 'fake',
      generation: 'fake',
      documentExtraction: 'fake',
    });
    expect(env.AUTH_LOCAL_ROLES).toEqual(['ADMIN']);
    expect(env.SWAGGER_ENABLED).toBe(false);
    expect(env.AX_MOCK_MODE).toBe('disabled');
  });

  it('rejects a short JWT secret', () => {
    expect(() => loadApiEnv({ ...minimal, JWT_ACCESS_SECRET: 'short' })).toThrow(
      EnvironmentValidationError,
    );
  });

  it('caps access tokens at one hour', () => {
    expect(() => loadApiEnv({ ...minimal, JWT_ACCESS_TTL: '61m' })).toThrow(
      /JWT_ACCESS_TTL.*one hour/s,
    );
  });

  it('refuses production mode with local defaults', () => {
    expect(() => loadApiEnv({ ...minimal, NODE_ENV: 'production' })).toThrow(
      /APP_ENV.*qas or prd/s,
    );
  });

  it('enables managed production identity only with explicit corporate domains and a TOTP key', () => {
    const managed = { ...hostedQas, APP_ENV: 'prd', AUTH_MODE: 'managed' };
    expect(() => loadApiEnv(managed)).toThrow(
      /AUTH_TOTP_ENCRYPTION_KEY.*AUTH_MANAGED_CORPORATE_DOMAINS/s,
    );
    const env = loadApiEnv({
      ...managed,
      AUTH_LOCAL_PASSWORD: undefined,
      AUTH_TOTP_ENCRYPTION_KEY: 'ab'.repeat(32),
      AUTH_MANAGED_CORPORATE_DOMAINS: ' Example.test, SECOND.example.test ,example.test ',
    });
    expect(env.AUTH_MODE).toBe('managed');
    expect(env.AUTH_MANAGED_CORPORATE_DOMAINS).toEqual(['example.test', 'second.example.test']);
    expect(env.AUTH_LOCAL_PASSWORD).toBeUndefined();
  });

  it('refuses the in-memory queue outside local development', () => {
    expect(() => loadApiEnv({ ...minimal, APP_ENV: 'prd', QUEUE_DRIVER: 'memory' })).toThrow(
      /must be "sqs" in qas\/prd/,
    );
  });

  it('requires all local credentials from the environment', () => {
    const { AUTH_LOCAL_PASSWORD: _omitted, ...withoutPassword } = minimal;
    expect(() => loadApiEnv(withoutPassword)).toThrow(
      /AUTH_LOCAL_PASSWORD.*required when AUTH_MODE=local/s,
    );
    expect(() => loadApiEnv({ ...minimal, AUTH_LOCAL_ROLES: 'SUPERUSER' })).toThrow(
      /AUTH_LOCAL_ROLES/,
    );
  });

  it('accepts the business roles while legacy local roles are migrated', () => {
    expect(
      loadApiEnv({ ...minimal, AUTH_LOCAL_ROLES: 'ADMINISTRADOR,COMPRAS,VENTAS' }).AUTH_LOCAL_ROLES,
    ).toEqual(['ADMINISTRADOR', 'COMPRAS', 'VENTAS']);
  });

  describe('local authentication by environment', () => {
    it.each(['local', 'test'])('allows local authentication in %s', (APP_ENV) => {
      expect(loadApiEnv({ ...minimal, APP_ENV }).AUTH_MODE).toBe('local');
    });

    it('allows local authentication in qas only with the explicit opt-in', () => {
      const env = loadApiEnv({ ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS: 'true' });
      expect(env.AUTH_MODE).toBe('local');
      expect(env.ALLOW_LOCAL_AUTH_IN_QAS).toBe(true);
    });

    it.each([undefined, 'false', '0'])(
      'fails closed in qas when ALLOW_LOCAL_AUTH_IN_QAS=%s',
      (ALLOW_LOCAL_AUTH_IN_QAS) => {
        expect(() => loadApiEnv({ ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS })).toThrow(
          /AUTH_MODE.*"local" requires ALLOW_LOCAL_AUTH_IN_QAS=true in qas/s,
        );
      },
    );

    it('always refuses local authentication in prd, even with the qas opt-in', () => {
      expect(() => loadApiEnv({ ...hostedQas, APP_ENV: 'prd' })).toThrow(
        /AUTH_MODE.*never allowed in prd/s,
      );
    });

    it('reports both production violations when the qas opt-in leaks into prd', () => {
      expect(() =>
        loadApiEnv({ ...hostedQas, APP_ENV: 'prd', ALLOW_LOCAL_AUTH_IN_QAS: 'true' }),
      ).toThrow(/AUTH_MODE.*never allowed in prd.*ALLOW_LOCAL_AUTH_IN_QAS.*must not be set/s);
    });

    it('rejects an unknown authentication mode instead of falling back', () => {
      expect(() => loadApiEnv({ ...minimal, AUTH_MODE: 'none' })).toThrow(/AUTH_MODE/);
    });
  });

  it('requires the database CA bundle in hosted environments', () => {
    const { DATABASE_SSL_CA_FILE: _omitted, ...withoutCa } = hostedQas;
    expect(() => loadApiEnv({ ...withoutCa, ALLOW_LOCAL_AUTH_IN_QAS: 'true' })).toThrow(
      /DATABASE_SSL_CA_FILE.*database CA bundle/s,
    );
  });

  it.each(['0', '2'])('requires exactly one trusted proxy hop in qas (got %s)', (hops) => {
    expect(() =>
      loadApiEnv({ ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS: 'true', TRUST_PROXY_HOPS: hops }),
    ).toThrow(/TRUST_PROXY_HOPS.*exactly 1/s);
  });

  it('refuses Swagger in hosted environments', () => {
    expect(() =>
      loadApiEnv({ ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS: 'true', SWAGGER_ENABLED: 'true' }),
    ).toThrow(/SWAGGER_ENABLED.*must be false/s);
  });

  it('refuses the documented local JWT placeholder in hosted environments', () => {
    expect(() =>
      loadApiEnv({
        ...minimal,
        NODE_ENV: 'production',
        APP_ENV: 'prd',
        JWT_ACCESS_SECRET: 'local-development-only-access-secret-change-me',
      }),
    ).toThrow(/JWT_ACCESS_SECRET.*local-development placeholder/s);
  });

  it('refuses wildcard CORS in prd', () => {
    expect(() =>
      loadApiEnv({
        ...minimal,
        APP_ENV: 'prd',
        QUEUE_DRIVER: 'sqs',
        SQS_JOBS_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/1/cdr-pim-prd-jobs',
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/wildcard CORS/);
  });

  it('reports every hosted-environment security guardrail that is not satisfied', () => {
    expect(() =>
      loadApiEnv({
        ...minimal,
        NODE_ENV: 'production',
        APP_ENV: 'prd',
        QUEUE_DRIVER: 'sqs',
        SQS_JOBS_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/1/cdr-pim-prd-jobs',
        STORAGE_DRIVER: 'memory',
        DATABASE_SSL: 'false',
        TRUST_PROXY_HOPS: '0',
        SWAGGER_ENABLED: 'true',
        AWS_ENDPOINT_URL: 'http://localhost:4566',
        OPENAI_BASE_URL: 'https://proxy.example.test',
        CORS_ORIGINS: 'http://pim.example.test',
      }),
    ).toThrow(
      /DATABASE_SSL.*DATABASE_SSL_CA_FILE.*TRUST_PROXY_HOPS.*AWS_ENDPOINT_URL.*OPENAI_BASE_URL.*STORAGE_DRIVER.*SWAGGER_ENABLED.*CORS_ORIGINS/s,
    );
  });

  it('requires an OpenAI key only when OpenAI is actually selected', () => {
    expect(() => loadApiEnv({ ...minimal, AI_PROVIDER: 'openai' })).toThrow(/OPENAI_API_KEY/);
    expect(() => loadApiEnv({ ...minimal, AI_PROVIDER: 'openai', OPENAI_API_KEY: '   ' })).toThrow(
      /OPENAI_API_KEY/,
    );
    expect(
      loadApiEnv({ ...minimal, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test' }).AI_PROVIDER,
    ).toBe('openai');
    expect(() => loadApiEnv({ ...minimal, AI_GENERATION_PROVIDER: 'openai' })).toThrow(
      /OPENAI_API_KEY/,
    );
    expect(() => loadApiEnv({ ...minimal, AI_DOCUMENT_EXTRACTION_PROVIDER: 'openai' })).toThrow(
      /OPENAI_API_KEY/,
    );
  });

  it('does not enable generation or document uploads through the legacy embedding opt-in', () => {
    const env = loadApiEnv({ ...minimal, AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test' });
    expect(resolveAiCapabilityProviders(env)).toEqual({
      embeddings: 'openai',
      generation: 'fake',
      documentExtraction: 'fake',
    });
  });

  it('requires the embedding width implemented by the current database schema', () => {
    expect(() => loadApiEnv({ ...minimal, AI_EMBEDDING_DIMENSIONS: '3072' })).toThrow(
      /AI_EMBEDDING_DIMENSIONS.*1536/s,
    );
  });

  it('keeps an interactive OpenAI attempt below the BFF deadline', () => {
    expect(() => loadApiEnv({ ...minimal, OPENAI_TIMEOUT_MS: '45000' })).toThrow(
      /OPENAI_TIMEOUT_MS/,
    );
    expect(() => loadApiEnv({ ...minimal, OPENAI_MAX_RETRIES: '2' })).toThrow(/OPENAI_MAX_RETRIES/);
    expect(() =>
      loadApiEnv({ ...minimal, OPENAI_TIMEOUT_MS: '20000', OPENAI_MAX_RETRIES: '1' }),
    ).toThrow(/OPENAI_TIMEOUT_MS.*35000ms provider budget/s);
    expect(
      loadApiEnv({ ...minimal, OPENAI_TIMEOUT_MS: '17000', OPENAI_MAX_RETRIES: '1' })
        .OPENAI_MAX_RETRIES,
    ).toBe(1);
  });

  describe('Dynamics AX mock isolation', () => {
    it('requires a dedicated secret when the local mock is enabled', () => {
      expect(() => loadApiEnv({ ...minimal, AX_MOCK_MODE: 'local' })).toThrow(
        /AX_MOCK_SHARED_SECRET.*required when AX_MOCK_MODE=local/s,
      );
      expect(
        loadApiEnv({
          ...minimal,
          AX_MOCK_MODE: 'local',
          AX_MOCK_SHARED_SECRET: 'local-ax-mock-secret-at-least-32-chars',
        }).AX_MOCK_MODE,
      ).toBe('local');
    });

    it.each(['qas', 'prd'])('refuses the mock in %s', (APP_ENV) => {
      expect(() =>
        loadApiEnv({
          ...hostedQas,
          APP_ENV,
          ALLOW_LOCAL_AUTH_IN_QAS: APP_ENV === 'qas' ? 'true' : undefined,
          AX_MOCK_MODE: 'local',
          AX_MOCK_SHARED_SECRET: 'hosted-ax-mock-secret-at-least-32-chars',
        }),
      ).toThrow(/AX_MOCK_MODE.*must be "disabled" in qas\/prd/s);
    });
  });

  it('never includes a secret value in the error message', () => {
    try {
      loadApiEnv({ ...minimal, JWT_ACCESS_SECRET: 'leak-me' });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain('leak-me');
    }
  });
});

describe('AX inbound integration', () => {
  // Test-only filler of the minimum length; never a real credential.
  const token = 't'.repeat(64);
  const qas = { ...hostedQas, ALLOW_LOCAL_AUTH_IN_QAS: 'true' } as NodeJS.ProcessEnv;
  const prdWithoutLocalAuth = { ...hostedQas, APP_ENV: 'prd' } as NodeJS.ProcessEnv;

  it('is disabled by default, with no credential', () => {
    const env = loadApiEnv(minimal);
    expect(env.AX_INTEGRATION_MODE).toBe('disabled');
    expect(env.AX_INTEGRATION_AUTH_MODE).toBe('disabled');
    expect(env.AX_INTEGRATION_TOKEN).toBeUndefined();
    expect(env.RATE_LIMIT_INTEGRATION).toBe(30);
    expect(env.RATE_LIMIT_AX).toBe(300);
  });

  it('runs the receiver in qas with the static bearer token', () => {
    const env = loadApiEnv({
      ...qas,
      AX_INTEGRATION_MODE: 'inbound',
      AX_INTEGRATION_AUTH_MODE: 'static_bearer',
      AX_INTEGRATION_TOKEN: token,
    });
    expect(env.AX_INTEGRATION_MODE).toBe('inbound');
    expect(env.AX_INTEGRATION_AUTH_MODE).toBe('static_bearer');
  });

  it('fails closed when the static bearer mode has no token', () => {
    expect(() =>
      loadApiEnv({
        ...qas,
        AX_INTEGRATION_MODE: 'inbound',
        AX_INTEGRATION_AUTH_MODE: 'static_bearer',
      }),
    ).toThrow(/AX_INTEGRATION_TOKEN.*required when AX_INTEGRATION_AUTH_MODE=static_bearer/s);
  });

  it('refuses the receiver without an authentication mode', () => {
    expect(() => loadApiEnv({ ...qas, AX_INTEGRATION_MODE: 'inbound' })).toThrow(
      /AX_INTEGRATION_AUTH_MODE.*must not be "disabled" when AX_INTEGRATION_MODE=inbound/s,
    );
  });

  it('rejects a token shorter than 256 bits of base64url', () => {
    expect(() =>
      loadApiEnv({
        ...qas,
        AX_INTEGRATION_MODE: 'inbound',
        AX_INTEGRATION_AUTH_MODE: 'static_bearer',
        AX_INTEGRATION_TOKEN: 'short-token',
      }),
    ).toThrow(/AX_INTEGRATION_TOKEN/);
  });

  it('hard-fails prd with the receiver, the static bearer mode or the token', () => {
    expect(() => loadApiEnv({ ...prdWithoutLocalAuth, AX_INTEGRATION_MODE: 'inbound' })).toThrow(
      /AX_INTEGRATION_MODE.*must remain "disabled" in prd/s,
    );
    expect(() =>
      loadApiEnv({ ...prdWithoutLocalAuth, AX_INTEGRATION_AUTH_MODE: 'static_bearer' }),
    ).toThrow(/AX_INTEGRATION_AUTH_MODE.*must remain "disabled" in prd/s);
    expect(() => loadApiEnv({ ...prdWithoutLocalAuth, AX_INTEGRATION_TOKEN: token })).toThrow(
      /AX_INTEGRATION_TOKEN.*must not be set in prd/s,
    );
  });

  it('never echoes the token in a validation error', () => {
    try {
      loadApiEnv({ ...prdWithoutLocalAuth, AX_INTEGRATION_TOKEN: token });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect((error as Error).message).not.toContain(token);
    }
  });
});

describe('Narviz ecommerce images', () => {
  const baseUrl = 'https://store.example.test/pim-bridge/v1';
  const token = 'fixture-token';

  it('leaves the connector unconfigured by default', () => {
    const env = loadApiEnv(minimal);
    expect(env.ECOMMERCE_IMAGES_BASE_URL).toBeUndefined();
    expect(env.ECOMMERCE_IMAGES_TOKEN).toBeUndefined();
  });

  it('accepts the bridge and Bearer credential together', () => {
    const env = loadApiEnv({
      ...minimal,
      ECOMMERCE_IMAGES_BASE_URL: baseUrl,
      ECOMMERCE_IMAGES_TOKEN: token,
    });
    expect(env.ECOMMERCE_IMAGES_BASE_URL).toBe(baseUrl);
    expect(env.ECOMMERCE_IMAGES_TOKEN).toBe(token);
  });

  it('requires the endpoint and credential to be set together', () => {
    expect(() => loadApiEnv({ ...minimal, ECOMMERCE_IMAGES_BASE_URL: baseUrl })).toThrow(
      /ECOMMERCE_IMAGES_TOKEN.*is required/,
    );
    expect(() => loadApiEnv({ ...minimal, ECOMMERCE_IMAGES_TOKEN: token })).toThrow(
      /ECOMMERCE_IMAGES_BASE_URL.*is required/,
    );
  });

  it.each([
    'http://store.example.test/pim-bridge/v1',
    'https://store.example.test/pim-bridge/v1/',
    'https://store.example.test/v1',
    'https://user@store.example.test/pim-bridge/v1',
    'https://store.example.test/pim-bridge/v1?option=1',
    'https://store.example.test/pim-bridge/v1#fragment',
  ])('rejects an invalid bridge URL (%s)', (invalidUrl) => {
    expect(() =>
      loadApiEnv({
        ...minimal,
        ECOMMERCE_IMAGES_BASE_URL: invalidUrl,
        ECOMMERCE_IMAGES_TOKEN: token,
      }),
    ).toThrow(/ECOMMERCE_IMAGES_BASE_URL/);
  });

  it('rejects malformed credentials without echoing their value', () => {
    const invalidToken = 'Bearer fixture-token';
    try {
      loadApiEnv({
        ...minimal,
        ECOMMERCE_IMAGES_BASE_URL: baseUrl,
        ECOMMERCE_IMAGES_TOKEN: invalidToken,
      });
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(EnvironmentValidationError);
      expect((error as Error).message).toContain('ECOMMERCE_IMAGES_TOKEN');
      expect((error as Error).message).not.toContain(invalidToken);
    }
  });
});

describe('boolean environment variables', () => {
  it('treats the string "false" as false, not as a truthy string', () => {
    // Regression guard: z.coerce.boolean() gets this wrong and would enable TLS against a
    // plaintext database.
    expect(loadApiEnv({ ...minimal, DATABASE_SSL: 'false' }).DATABASE_SSL).toBe(false);
    expect(loadApiEnv({ ...minimal, DATABASE_SSL: '0' }).DATABASE_SSL).toBe(false);
    expect(loadApiEnv({ ...minimal, DATABASE_SSL: 'true' }).DATABASE_SSL).toBe(true);
    expect(loadApiEnv({ ...minimal, SWAGGER_ENABLED: 'false' }).SWAGGER_ENABLED).toBe(false);
  });

  it('rejects an ambiguous value instead of guessing', () => {
    expect(() => loadApiEnv({ ...minimal, DATABASE_SSL: 'maybe' })).toThrow(
      EnvironmentValidationError,
    );
  });
});

describe('file malware protection and cleanup configuration', () => {
  it('permits disabled scanning only in local/test and applies bounded cleanup defaults', () => {
    for (const APP_ENV of ['local', 'test']) {
      const env = loadApiEnv({ ...minimal, APP_ENV });
      expect(env.MALWARE_SCAN_DRIVER).toBe('disabled');
      expect(env.FILE_CLEANUP_ENABLED).toBe(false);
      expect(env.FILE_CLEANUP_INTERVAL_MS).toBe(3_600_000);
      expect(env.FILE_CLEANUP_PAGE_SIZE).toBe(50);
      expect(env.FILE_CLEANUP_MAX_PAGES).toBe(20);
    }
  });
  it.each(['qas', 'prd'])('requires the real malware driver in %s', (APP_ENV) => {
    expect(() => loadApiEnv({ ...hostedQas, APP_ENV, MALWARE_SCAN_DRIVER: 'disabled' })).toThrow(
      /MALWARE_SCAN_DRIVER.*must be "clamav"/s,
    );
  });
  it('requires an explicit engine host and port instead of silently bypassing an absent engine', () => {
    expect(() => loadApiEnv({ ...minimal, MALWARE_SCAN_DRIVER: 'clamav' })).toThrow(
      /CLAMAV_HOST.*required.*CLAMAV_PORT.*required/s,
    );
    const env = loadApiEnv({
      ...hostedQas,
      ALLOW_LOCAL_AUTH_IN_QAS: 'true',
      CLAMAV_TIMEOUT_MS: '30000',
    });
    expect(env.MALWARE_SCAN_DRIVER).toBe('clamav');
    expect(env.CLAMAV_HOST).toBe('127.0.0.1');
    expect(env.CLAMAV_PORT).toBe(3310);
    expect(env.CLAMAV_TIMEOUT_MS).toBe(30_000);
  });
  it.each([
    ['CLAMAV_TIMEOUT_MS', '30001'],
    ['CLAMAV_TIMEOUT_MS', '0'],
    ['CLAMAV_PORT', '0'],
    ['CLAMAV_HOST', 'host with spaces'],
    ['FILE_CLEANUP_INTERVAL_MS', '59999'],
    ['FILE_CLEANUP_INTERVAL_MS', '86400001'],
    ['FILE_CLEANUP_PAGE_SIZE', '0'],
    ['FILE_CLEANUP_PAGE_SIZE', '101'],
    ['FILE_CLEANUP_MAX_PAGES', '0'],
    ['FILE_CLEANUP_MAX_PAGES', '101'],
  ])('rejects invalid %s=%s', (key, value) => {
    expect(() => loadApiEnv({ ...minimal, [key]: value })).toThrow(new RegExp(key));
  });
});
