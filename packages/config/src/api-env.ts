import { z } from 'zod';

import { aiEnvSchema, resolveAiCapabilityProviders } from './ai';
import {
  awsEnvSchema,
  baseEnvSchema,
  booleanEnv,
  queueDriverSchema,
  storageDriverSchema,
} from './common';
import { parseEnv } from './env-error';

const apiOnlySchema = z.object({
  SERVICE_NAME: z.string().default('cdr-pim-api'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3001),

  DATABASE_URL: z.string().url(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  DATABASE_SSL: booleanEnv(false),
  /**
   * PEM bundle of the certificate authorities trusted for the database connection. With
   * DATABASE_SSL=true the server certificate chain AND hostname are verified (verify-full)
   * against exactly this bundle. The API image ships the AWS RDS global bundle and points
   * this variable at it; QAS/PRD refuse to start without it.
   */
  DATABASE_SSL_CA_FILE: z.string().min(1).optional(),
  /**
   * Number of trusted reverse-proxy hops in front of the API. Keep at zero when connecting
   * directly. QAS/PRD have exactly one: the ALB, or the web BFF that forwards the client
   * address it received from the ALB.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

  /** Comma-separated list of allowed browser origins. Never `*` in QAS/PRD. */
  CORS_ORIGINS: z.string().default('http://localhost:3100'),
  SWAGGER_ENABLED: booleanEnv(false),

  /**
   * Local credentials are an intentionally temporary source until CDR chooses its real
   * identity provider. When AUTH_MODE=local they are required environment values: no
   * credential is embedded in source code or silently invented by a default.
   *
   * local/test: allowed. qas: allowed only with ALLOW_LOCAL_AUTH_IN_QAS=true, a temporary
   * and explicit opt-in until the corporate IdP exists. prd: never, whatever the flag says.
   */
  AUTH_MODE: z.enum(['local', 'managed']).default('local'),
  AUTH_TOTP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-f]{64}$/iu)
    .optional(),
  AUTH_MANAGED_CORPORATE_DOMAINS: z
    .string()
    .transform((value) => [
      ...new Set(
        value
          .split(',')
          .map((domain) => domain.trim().toLowerCase())
          .filter(Boolean),
      ),
    ])
    .pipe(
      z.array(z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/u)).min(1),
    )
    .optional(),
  ALLOW_LOCAL_AUTH_IN_QAS: booleanEnv(false),
  AUTH_LOCAL_USER_ID: z.string().min(1).max(120).optional(),
  AUTH_LOCAL_EMAIL: z.string().email().max(254).optional(),
  AUTH_LOCAL_PASSWORD: z.string().min(12).max(1_024).optional(),
  AUTH_LOCAL_ROLES: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((role) => role.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(z.enum(['ADMINISTRADOR', 'COMPRAS', 'VENTAS', 'ADMIN', 'EDITOR', 'VIEWER'])).min(1),
    )
    .optional(),

  JWT_ACCESS_SECRET: z.string().min(32),
  // `<number><unit>` (ms format). Constrained here so the JWT adapter can rely on the
  // shape instead of hoping the operator typed something the signing library accepts.
  JWT_ACCESS_TTL: z
    .string()
    .regex(/^\d+(ms|s|m|h|d|w|y)$/, 'must be a duration such as "15m" or "7d"')
    .default('15m'),
  JWT_ISSUER: z.string().min(1).max(200).default('cdr-pim-api'),
  JWT_AUDIENCE: z.string().min(1).max(200).default('cdr-pim-web'),
  JWT_ALGORITHM: z.literal('HS256').default('HS256'),

  /** Application-layer limits complement, but do not replace, an edge WAF/rate limiter. */
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  RATE_LIMIT_GLOBAL: z.coerce.number().int().min(1).max(100_000).default(120),
  RATE_LIMIT_DEFAULT: z.coerce.number().int().min(1).max(100_000).default(60),
  RATE_LIMIT_LOGIN: z.coerce.number().int().min(1).max(1_000).default(5),
  RATE_LIMIT_LOGIN_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(300_000),
  RATE_LIMIT_LOGIN_BLOCK_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(300_000),
  RATE_LIMIT_AI: z.coerce.number().int().min(1).max(10_000).default(10),
  RATE_LIMIT_INDEX: z.coerce.number().int().min(1).max(10_000).default(5),
  RATE_LIMIT_INTEGRATION: z.coerce.number().int().min(1).max(10_000).default(30),
  // Sismetic sends a full AX sync as a burst of consecutive batches from one IP (31+ in ~5 s
  // on 2026-12-14). The AX receiver therefore has its own per-IP budget and is not counted
  // against the generic per-route/global limits meant for human traffic.
  RATE_LIMIT_AX: z.coerce.number().int().min(1).max(10_000).default(300),

  /**
   * Local-only simulator for the still-unapproved Sismetic / Dynamics AX PUSH contract.
   * It is deliberately impossible to enable in hosted environments.
   */
  AX_MOCK_MODE: z.enum(['disabled', 'local']).default('disabled'),
  AX_MOCK_SHARED_SECRET: z.string().min(32).max(1_024).optional(),

  /** One-way Sismetic / Dynamics AX -> PIM persistent inbox. */
  AX_INTEGRATION_MODE: z.enum(['disabled', 'inbound']).default('disabled'),
  AX_INTEGRATION_AUTH_MODE: z.enum(['disabled', 'static_bearer']).default('disabled'),
  AX_INTEGRATION_TOKEN: z.string().min(43).max(512).optional(),

  /** Read-only Narviz bridge for the initial PIM image migration. */
  ECOMMERCE_IMAGES_BASE_URL: z
    .string()
    .url()
    .regex(
      /^https:\/\/[^/?#@\\\s]+\/pim-bridge\/v1$/u,
      'must be an HTTPS base URL ending in /pim-bridge/v1, without credentials, query or fragment',
    )
    .optional(),
  ECOMMERCE_IMAGES_TOKEN: z
    .string()
    .regex(/^[A-Za-z0-9._~+/-]+=*$/u, 'must be a valid Bearer token')
    .optional(),

  /** Technical consumer for an explicitly approved catalog subset in QAS. */
  ECOMMERCE_QAS_EMAIL: z.email().max(254).toLowerCase().optional(),
  ECOMMERCE_QAS_PASSWORD: z.string().min(32).max(1_024).optional(),
  ECOMMERCE_QAS_PRODUCT_IDS: z
    .string()
    .transform((value) => [...new Set(value.split(',').map((id) => id.trim().toLowerCase()))])
    .pipe(z.array(z.uuid()).min(1))
    .optional(),

  QUEUE_DRIVER: queueDriverSchema.default('memory'),
  SQS_JOBS_QUEUE_URL: z.string().optional(),

  STORAGE_DRIVER: storageDriverSchema.default('memory'),
  S3_BUCKET_ASSETS: z.string().optional(),
  S3_PRESIGN_TTL_SECONDS: z.coerce.number().int().positive().max(3_600).default(900),

  /** Hosted uploads fail closed unless the real ClamAV persistence gate is configured. */
  MALWARE_SCAN_DRIVER: z.enum(['disabled', 'clamav']).default('disabled'),
  CLAMAV_HOST: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9._:-]+$/u)
    .optional(),
  CLAMAV_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  CLAMAV_TIMEOUT_MS: z.coerce.number().int().min(1).max(30_000).default(20_000),

  FILE_CLEANUP_ENABLED: booleanEnv(false),
  FILE_CLEANUP_INTERVAL_MS: z.coerce.number().int().min(60_000).max(86_400_000).default(3_600_000),
  FILE_CLEANUP_PAGE_SIZE: z.coerce.number().int().min(1).max(100).default(50),
  FILE_CLEANUP_MAX_PAGES: z.coerce.number().int().min(1).max(100).default(20),
});

const durationUnitMs = {
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  y: 31_536_000_000,
} as const;

const LOCAL_JWT_PLACEHOLDER = 'local-development-only-access-secret-change-me';

function durationMilliseconds(value: string): number {
  const match = /^(\d+)(ms|s|m|h|d|w|y)$/.exec(value);
  if (!match) return Number.POSITIVE_INFINITY;
  return Number(match[1]) * durationUnitMs[match[2] as keyof typeof durationUnitMs];
}

export const apiEnvSchema = baseEnvSchema
  .merge(awsEnvSchema)
  .merge(aiEnvSchema)
  .merge(apiOnlySchema)
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production' && env.APP_ENV !== 'qas' && env.APP_ENV !== 'prd') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['APP_ENV'],
        message: 'must be qas or prd when NODE_ENV=production',
      });
    }
    if (durationMilliseconds(env.JWT_ACCESS_TTL) > 3_600_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_ACCESS_TTL'],
        message: 'must not exceed one hour',
      });
    }
    if (env.QUEUE_DRIVER === 'sqs' && !env.SQS_JOBS_QUEUE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SQS_JOBS_QUEUE_URL'],
        message: 'is required when QUEUE_DRIVER=sqs',
      });
    }
    if (env.STORAGE_DRIVER === 's3' && !env.S3_BUCKET_ASSETS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['S3_BUCKET_ASSETS'],
        message: 'is required when STORAGE_DRIVER=s3',
      });
    }
    if (env.MALWARE_SCAN_DRIVER === 'clamav') {
      if (!env.CLAMAV_HOST)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CLAMAV_HOST'],
          message: 'is required when MALWARE_SCAN_DRIVER=clamav',
        });
      if (!env.CLAMAV_PORT)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CLAMAV_PORT'],
          message: 'is required when MALWARE_SCAN_DRIVER=clamav',
        });
    }
    if (
      Object.values(resolveAiCapabilityProviders(env)).includes('openai') &&
      !env.OPENAI_API_KEY
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_API_KEY'],
        message: 'is required when any AI capability provider is openai',
      });
    }
    if (env.OPENAI_TIMEOUT_MS * (env.OPENAI_MAX_RETRIES + 1) > 35_000) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['OPENAI_TIMEOUT_MS'],
        message: 'times total attempts must not exceed the 35000ms provider budget',
      });
    }
    if (env.AX_MOCK_MODE === 'local' && !env.AX_MOCK_SHARED_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_MOCK_SHARED_SECRET'],
        message: 'is required when AX_MOCK_MODE=local',
      });
    }
    if ((env.APP_ENV === 'qas' || env.APP_ENV === 'prd') && env.AX_MOCK_MODE !== 'disabled') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_MOCK_MODE'],
        message: 'must be "disabled" in qas/prd because the mock contract is not production API',
      });
    }
    if (env.AX_INTEGRATION_AUTH_MODE === 'static_bearer' && !env.AX_INTEGRATION_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_INTEGRATION_TOKEN'],
        message: 'is required when AX_INTEGRATION_AUTH_MODE=static_bearer',
      });
    }
    if (env.AX_INTEGRATION_MODE === 'inbound' && env.AX_INTEGRATION_AUTH_MODE === 'disabled') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_INTEGRATION_AUTH_MODE'],
        message: 'must not be "disabled" when AX_INTEGRATION_MODE=inbound',
      });
    }
    if (env.APP_ENV === 'prd' && env.AX_INTEGRATION_MODE !== 'disabled') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_INTEGRATION_MODE'],
        message: 'must remain "disabled" in prd until the final M2M mechanism is approved',
      });
    }
    if (env.APP_ENV === 'prd' && env.AX_INTEGRATION_AUTH_MODE !== 'disabled') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_INTEGRATION_AUTH_MODE'],
        message: 'must remain "disabled" in prd until the final M2M mechanism is approved',
      });
    }
    if (env.APP_ENV === 'prd' && env.AX_INTEGRATION_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AX_INTEGRATION_TOKEN'],
        message: 'must not be set in prd',
      });
    }
    if (env.ECOMMERCE_IMAGES_BASE_URL && !env.ECOMMERCE_IMAGES_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ECOMMERCE_IMAGES_TOKEN'],
        message: 'is required when ECOMMERCE_IMAGES_BASE_URL is configured',
      });
    }
    if (env.ECOMMERCE_IMAGES_TOKEN && !env.ECOMMERCE_IMAGES_BASE_URL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ECOMMERCE_IMAGES_BASE_URL'],
        message: 'is required when ECOMMERCE_IMAGES_TOKEN is configured',
      });
    }
    const ecommerceQasKeys = [
      'ECOMMERCE_QAS_EMAIL',
      'ECOMMERCE_QAS_PASSWORD',
      'ECOMMERCE_QAS_PRODUCT_IDS',
    ] as const;
    if (ecommerceQasKeys.some((key) => env[key] !== undefined)) {
      for (const key of ecommerceQasKeys) {
        if (env.APP_ENV !== 'qas' || env[key] === undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message:
              env.APP_ENV !== 'qas'
                ? 'is only allowed in qas'
                : 'is required for QAS ecommerce access',
          });
        }
      }
      if (
        env.ECOMMERCE_QAS_EMAIL &&
        env.ECOMMERCE_QAS_EMAIL === env.AUTH_LOCAL_EMAIL?.toLowerCase()
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ECOMMERCE_QAS_EMAIL'],
          message: 'must differ from the configured QAS human account',
        });
      }
    }
    // One variable per check, in this exact shape: cdr-pim-infrastructure derives its
    // conditional requirements from it (scripts/check-platform-contract.py).
    if (env.AUTH_MODE === 'local' && !env.AUTH_LOCAL_USER_ID) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_LOCAL_USER_ID'],
        message: 'is required when AUTH_MODE=local',
      });
    }
    if (env.AUTH_MODE === 'local' && !env.AUTH_LOCAL_EMAIL) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_LOCAL_EMAIL'],
        message: 'is required when AUTH_MODE=local',
      });
    }
    if (env.AUTH_MODE === 'local' && !env.AUTH_LOCAL_PASSWORD) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_LOCAL_PASSWORD'],
        message: 'is required when AUTH_MODE=local',
      });
    }
    if (env.AUTH_MODE === 'local' && !env.AUTH_LOCAL_ROLES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_LOCAL_ROLES'],
        message: 'is required when AUTH_MODE=local',
      });
    }
    if (env.AUTH_MODE === 'managed' && !env.AUTH_TOTP_ENCRYPTION_KEY) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_TOTP_ENCRYPTION_KEY'],
        message: 'is required when AUTH_MODE=managed',
      });
    }
    if (env.AUTH_MODE === 'managed' && !env.AUTH_MANAGED_CORPORATE_DOMAINS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_MANAGED_CORPORATE_DOMAINS'],
        message: 'is required when AUTH_MODE=managed',
      });
    }
    // Local static credentials are only a development bridge. PRD refuses them outright; QAS
    // accepts them only behind an explicit, temporary opt-in. Anything else fails closed.
    if (env.APP_ENV === 'prd' && env.AUTH_MODE === 'local') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_MODE'],
        message: '"local" is never allowed in prd',
      });
    }
    if (!env.ALLOW_LOCAL_AUTH_IN_QAS && env.APP_ENV === 'qas' && env.AUTH_MODE === 'local') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['AUTH_MODE'],
        message: '"local" requires ALLOW_LOCAL_AUTH_IN_QAS=true in qas',
      });
    }
    if (env.APP_ENV === 'prd' && env.ALLOW_LOCAL_AUTH_IN_QAS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ALLOW_LOCAL_AUTH_IN_QAS'],
        message: 'must not be set in prd',
      });
    }
    // Guard-rails that only apply once we are outside a developer laptop.
    if (env.APP_ENV === 'qas' || env.APP_ENV === 'prd') {
      if (env.MALWARE_SCAN_DRIVER !== 'clamav') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['MALWARE_SCAN_DRIVER'],
          message: 'must be "clamav" in qas/prd — uploaded files require real malware scanning',
        });
      }
      if (env.NODE_ENV !== 'production') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['NODE_ENV'],
          message: 'must be production in qas/prd',
        });
      }
      if (env.JWT_ACCESS_SECRET === LOCAL_JWT_PLACEHOLDER) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_ACCESS_SECRET'],
          message: 'must not use the local-development placeholder in qas/prd',
        });
      }
      if (env.QUEUE_DRIVER !== 'sqs') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['QUEUE_DRIVER'],
          message: 'must be "sqs" in qas/prd — the in-memory queue loses messages on restart',
        });
      }
      if (!env.DATABASE_SSL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_SSL'],
          message: 'must be true in qas/prd',
        });
      }
      // The public trust store does not contain the RDS CAs: without an explicit bundle a
      // verify-full connection cannot succeed, and nothing may fall back to "require".
      if (!env.DATABASE_SSL_CA_FILE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DATABASE_SSL_CA_FILE'],
          message: 'must point at the database CA bundle in qas/prd',
        });
      }
      // Exactly one hop. Zero would rate-limit every user as the proxy's address; more than
      // one would let a client choose its own address by prepending X-Forwarded-For entries.
      if (env.TRUST_PROXY_HOPS !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['TRUST_PROXY_HOPS'],
          message: 'must be exactly 1 (the load balancer or web BFF hop) in qas/prd',
        });
      }
      if (env.AWS_ENDPOINT_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['AWS_ENDPOINT_URL'],
          message: 'must be unset in qas/prd',
        });
      }
      if (env.OPENAI_BASE_URL) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['OPENAI_BASE_URL'],
          message: 'must be unset in qas/prd',
        });
      }
      if (env.STORAGE_DRIVER !== 's3') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['STORAGE_DRIVER'],
          message: 'must be "s3" in qas/prd',
        });
      }
      if (env.SWAGGER_ENABLED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SWAGGER_ENABLED'],
          message: 'must be false in qas/prd',
        });
      }
      if (env.CORS_ORIGINS.trim() === '*') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: 'wildcard CORS is not allowed in qas/prd',
        });
      }
      for (const origin of parseCorsOrigins(env.CORS_ORIGINS)) {
        if (!origin.startsWith('https://')) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['CORS_ORIGINS'],
            message: 'every origin must use https in qas/prd',
          });
          break;
        }
      }
    }
  });

export type ApiEnv = z.infer<typeof apiEnvSchema>;

export function loadApiEnv(source: NodeJS.ProcessEnv = process.env): ApiEnv {
  return parseEnv(apiEnvSchema, source);
}

export function parseCorsOrigins(value: string): string[] {
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}
