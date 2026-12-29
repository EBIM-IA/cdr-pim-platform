import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { type ApiEnv, loadApiEnv } from '@cdr/config';
import { axSyncRequestSchema } from '@cdr/contracts';
import { ConflictError, type Logger } from '@cdr/shared';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import {
  AX_INBOX_REPOSITORY,
  type AxInboxBatch,
  type AxInboxReceipt,
  type AxInboxRepositoryPort,
} from '../../src/modules/ax-integration/domain/ports/ax-inbox.repository.port';
import { Role } from '../../src/modules/identity/domain/entities/role';
import {
  TOKEN_SERVICE,
  type TokenServicePort,
} from '../../src/modules/identity/domain/ports/token-service.port';
import { configureBodyParsers } from '../../src/shared/http/body-parser';
import { API_ENV, LOGGER } from '../../src/shared/tokens';

const AX_TOKEN = 'ax-bootstrap-test-token-'.padEnd(64, '0');
const TEST_ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  APP_ENV: 'test',
  LOG_LEVEL: 'debug',
  DATABASE_URL: 'postgres://cdr:not-used@127.0.0.1:5432/cdr_pim_bootstrap',
  DATABASE_SSL: 'false',
  AUTH_MODE: 'local',
  AUTH_LOCAL_USER_ID: 'bootstrap-admin',
  AUTH_LOCAL_EMAIL: 'bootstrap-admin@casadelruliman.com',
  AUTH_LOCAL_PASSWORD: 'bootstrap-local-password',
  AUTH_LOCAL_ROLES: 'ADMIN',
  JWT_ACCESS_SECRET: 'bootstrap-test-access-secret-32-chars-min',
  QUEUE_DRIVER: 'memory',
  STORAGE_DRIVER: 'memory',
  AI_PROVIDER: 'fake',
  SWAGGER_ENABLED: 'false',
  AX_INTEGRATION_MODE: 'inbound',
  AX_INTEGRATION_AUTH_MODE: 'static_bearer',
  AX_INTEGRATION_TOKEN: AX_TOKEN,
  // Production defaults for the generic limits: the AX receiver must not be capped by them.
  RATE_LIMIT_GLOBAL: '120',
  RATE_LIMIT_DEFAULT: '60',
  RATE_LIMIT_INTEGRATION: '30',
  RATE_LIMIT_AX: '80',
};

const PATH = '/api/v1/productos/sincronizar';
const batch = {
  idLote: 'AX-20260928-000001',
  fechaEnvio: '2026-09-28T15:30:00Z',
  sistemaOrigen: 'SISMETIC_AX',
  productos: [
    {
      codigoArticulo: '000123',
      codigoProveedor: 'PRV-01',
      codigoUnificador: 'UNI-9',
      codigoLinea: 'RODAMIENTOS',
      tipoAplicacion: 'AUTOMOTRIZ',
      marca: 'SKF',
      fechaModificacion: '2026-09-28T15:00:00Z',
    },
  ],
};
const sismeticBatch = {
  fechaEnvio: '2026-09-07T09:30:00.000',
  productos: [
    {
      codigoArticulo: 'ART-000123',
      categorizacion: 'RODAMIENTOS Y AFINES -> RODAMIENTO -> DE BOLAS RIGIDO',
      frecuencia: 'NINGUNO',
      ecommerce: '0',
      bloqueadoVenta: true,
      bloqueadoCompra: '1',
      especificacionObservacion: 'CANASTILLA DE POLIAMIDA',
      fechaModificacion: '2026-09-01T10:12:24.000',
    },
  ],
} as const;

class MemoryInbox implements AxInboxRepositoryPort {
  batches: AxInboxBatch[] = [];

  clear(): void {
    this.batches = [];
  }

  async receive(input: AxInboxBatch): Promise<AxInboxReceipt> {
    const existing = this.batches.find((item) => item.idLote === input.idLote);
    if (existing) {
      if (existing.requestHash !== input.requestHash) throw new ConflictError('different payload');
      return receipt(existing);
    }
    this.batches.push(input);
    return receipt(input);
  }

  async findByExternalId(idLote: string): Promise<AxInboxReceipt | null> {
    const found = this.batches.find((item) => item.idLote === idLote);
    return found ? receipt(found) : null;
  }
}

const logLines: string[] = [];
const recordingLogger: Logger = {
  debug: (message, meta) => logLines.push(JSON.stringify({ message, ...meta })),
  info: (message, meta) => logLines.push(JSON.stringify({ message, ...meta })),
  warn: (message, meta) => logLines.push(JSON.stringify({ message, ...meta })),
  error: (message, meta) => logLines.push(JSON.stringify({ message, ...meta })),
  child: () => recordingLogger,
};

let ipCounter = 0;
const nextIp = () => `198.51.100.${(ipCounter += 1)}`;

async function createApp(inbox: AxInboxRepositoryPort, env?: ApiEnv) {
  let builder = Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(LOGGER)
    .useValue(recordingLogger)
    .overrideProvider(AX_INBOX_REPOSITORY)
    .useValue(inbox);
  if (env) builder = builder.overrideProvider(API_ENV).useValue(env);
  const app = (await builder.compile()).createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  configureBodyParsers(app);
  (app.getHttpAdapter().getInstance() as { set(setting: string, value: number): void }).set(
    'trust proxy',
    1,
  );
  app.setGlobalPrefix('/api/v1');
  await app.init();
  return app;
}

describe('AX -> PIM inbound HTTP pipeline', () => {
  let app: INestApplication;
  const inbox = new MemoryInbox();

  beforeAll(async () => {
    Object.assign(process.env, TEST_ENV);
    app = await createApp(inbox);
  }, 30_000);

  afterAll(async () => app?.close());
  beforeEach(() => inbox.clear());

  const post = () => request(app.getHttpServer()).post(PATH).set('x-forwarded-for', nextIp());
  const postFromAx = () => post().set('authorization', `Bearer ${AX_TOKEN}`);

  it('stores a valid batch and exposes its status', async () => {
    const response = await post()
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .set('x-correlation-id', 'sismetic-trace-0001')
      .send(batch)
      .expect(202);

    expect(response.body).toMatchObject({
      idLote: batch.idLote,
      estado: 'RECIBIDO',
      registrosRecibidos: 1,
      correlationId: 'sismetic-trace-0001',
    });
    expect(response.headers['x-cdr-ax-inbound']).toBe('true');
    expect(inbox.batches).toHaveLength(1);

    const status = await request(app.getHttpServer())
      .get(`/api/v1/productos/sincronizaciones/${batch.idLote}`)
      .set('x-forwarded-for', nextIp())
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .expect(200);
    expect(status.body).toMatchObject({
      idLote: batch.idLote,
      estado: 'RECIBIDO',
      sistemaOrigen: 'SISMETIC_AX',
      requestHash: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
    });
  });

  it('receives the published v1.2 example as-is and keeps all fields', async () => {
    const example = await readFile(
      path.resolve(process.cwd(), '../../docs/integrations/ax/CDR_PIM_AX_v1.2_ejemplo_lote.json'),
      'utf8',
    );
    const parsed = axSyncRequestSchema.parse(JSON.parse(example));
    const response = await postFromAx().type('json').send(example).expect(202);

    expect(response.body).toMatchObject({
      idLote: parsed.idLote,
      estado: 'RECIBIDO',
      registrosRecibidos: parsed.productos.length,
    });
    expect(inbox.batches[0]?.productos).toEqual(parsed.productos);
  });

  it('is idempotent and rejects a changed retry', async () => {
    await post().set('authorization', `Bearer ${AX_TOKEN}`).send(batch).expect(202);
    await post().set('authorization', `Bearer ${AX_TOKEN}`).send(batch).expect(202);
    expect(inbox.batches).toHaveLength(1);
    await post()
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .send({ ...batch, productos: [{ ...batch.productos[0], marca: 'OTHER' }] })
      .expect(409);
  });

  it('requires the machine token and rejects a human JWT', async () => {
    await post().send(batch).expect(401);
    const { accessToken } = await app.get<TokenServicePort>(TOKEN_SERVICE).issue({
      id: 'bootstrap-admin',
      email: 'bootstrap-admin@casadelruliman.com',
      roles: [Role.Admin],
    });
    await post().set('authorization', `Bearer ${accessToken}`).send(batch).expect(401);
  });

  it('validates the contract and never logs product values or the token', async () => {
    logLines.length = 0;
    await post()
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .send({ ...batch, productos: [{ ...batch.productos[0], codigoArticulo: 123 }] })
      .expect(400);
    await post().set('authorization', `Bearer ${AX_TOKEN}`).send(batch).expect(202);
    const logged = logLines.join('\n');
    expect(logged).not.toContain(AX_TOKEN);
    expect(logged).not.toContain('000123');
    expect(logged).not.toContain('PRV-01');
  });

  it.each([
    ['categoriaNivel1', 1],
    ['categoriaNivel2', false],
    ['frecuencia', 1],
    ['ecommerce', 'SI'],
    ['bloqueadoVenta', 'NO'],
    ['bloqueadoCompra', 0],
    ['especificacionTecnica', {}],
    ['descripcion', []],
    ['fechaModificacion', '2026-09-28T15:00:00'],
  ])('identifies %s when the product field is invalid', async (field, value) => {
    const response = await postFromAx()
      .send({ ...batch, productos: [{ ...batch.productos[0], [field]: value }] })
      .expect(400);

    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [expect.objectContaining({ path: `productos.0.${field}` })] },
    });
    expect(inbox.batches).toHaveLength(0);
  });

  it('receives the published Sismetic example and exposes the inbox receipt by its generated ID', async () => {
    const example = await readFile(
      path.resolve(
        process.cwd(),
        '../../docs/integrations/ax/CDR_PIM_AX_sismetic_ejemplo_lote.json',
      ),
      'utf8',
    );
    const sent: { productos: unknown[] } = JSON.parse(example);
    const response = await postFromAx().type('json').send(example).expect(202);

    expect(response.body).toMatchObject({
      idLote: expect.stringMatching(/^AX-AUTO-[0-9a-f]{64}$/),
      estado: 'RECIBIDO',
      registrosRecibidos: sent.productos.length,
    });
    expect(inbox.batches[0]?.productos).toEqual(sent.productos);
    expect(inbox.batches[0]?.fechaEnvio.toISOString()).toBe('2026-09-07T14:30:00.000Z');

    const idLote: string = response.body.idLote;
    const status = await request(app.getHttpServer())
      .get(`/api/v1/productos/sincronizaciones/${idLote}`)
      .set('x-forwarded-for', nextIp())
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .expect(200);
    expect(status.body).toMatchObject({
      idLote,
      estado: 'RECIBIDO',
      registrosRecibidos: sent.productos.length,
      fechaEnvio: '2026-09-07T14:30:00.000Z',
      fechaRecepcion: response.body.fechaRecepcion,
      requestHash: `sha256:${idLote.slice('AX-AUTO-'.length)}`,
    });
  });

  it('returns the same generated ID for a reordered retry and a different ID for changed data', async () => {
    const initial = await postFromAx().send(sismeticBatch).expect(202);
    const product = sismeticBatch.productos[0];
    const retry = {
      productos: [Object.fromEntries(Object.entries(product).reverse())],
      fechaEnvio: sismeticBatch.fechaEnvio,
    };
    const repeated = await postFromAx()
      .type('json')
      .send(JSON.stringify(retry, null, 2))
      .expect(202);
    expect(repeated.body).toMatchObject({
      idLote: initial.body.idLote,
      fechaRecepcion: initial.body.fechaRecepcion,
    });
    expect(inbox.batches).toHaveLength(1);
    expect(inbox.batches[0]?.productos).toEqual(sismeticBatch.productos);

    const changed = await postFromAx()
      .send({ ...sismeticBatch, productos: [{ ...product, ecommerce: '1' }] })
      .expect(202);
    expect(changed.body.idLote).not.toBe(initial.body.idLote);
    expect(inbox.batches).toHaveLength(2);
  });

  it('keeps an explicit Sismetic lot ID and rejects changes to the same lot', async () => {
    const explicit = {
      ...sismeticBatch,
      idLote: 'SISMETIC-123',
      fechaEnvio: '2026-09-07T09:30:00.000+02:00',
    };
    const initial = await postFromAx().send(explicit).expect(202);
    const repeated = await postFromAx().send(explicit).expect(202);
    expect(initial.body.idLote).toBe(explicit.idLote);
    expect(repeated.body.fechaRecepcion).toBe(initial.body.fechaRecepcion);
    expect(inbox.batches[0]?.fechaEnvio.toISOString()).toBe('2026-09-07T07:30:00.000Z');

    const changed = await postFromAx()
      .send({ ...explicit, productos: [{ ...explicit.productos[0], ecommerce: false }] })
      .expect(409);
    expect(changed.body.error.code).toBe('CONFLICT');
    expect(inbox.batches).toHaveLength(1);
  });

  it.each([
    ['a flag with SI', { ecommerce: 'SI' }, 'productos.0.ecommerce'],
    [
      'a missing modification date',
      { fechaModificacion: undefined },
      'productos.0.fechaModificacion',
    ],
    ['an unknown key', { especificacionObservaciones: 'Incorrect' }, 'productos.0'],
  ] as const)('rejects %s in the Sismetic format', async (_case, fields, issuePath) => {
    const response = await postFromAx()
      .send({ ...sismeticBatch, productos: [{ ...sismeticBatch.productos[0], ...fields }] })
      .expect(400);

    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [expect.objectContaining({ path: issuePath })] },
    });
    expect(inbox.batches).toHaveLength(0);
  });

  it('requires fechaEnvio in the Sismetic format', async () => {
    const response = await postFromAx().send({ productos: sismeticBatch.productos }).expect(400);
    expect(response.body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [expect.objectContaining({ path: 'fechaEnvio' })] },
    });
    expect(inbox.batches).toHaveLength(0);
  });

  it.each([
    {
      format: 'canonical',
      fields: {
        categoriaNivel1: 'RODAMIENTOS Y AFINES',
        categoriaNivel2: 'RODAMIENTO',
        categoriaNivel3: 'DE BOLAS RIGIDO',
        especificacionTecnica: null,
      },
    },
    {
      format: 'Sismetic',
      fields: {
        categorizacion: 'RODAMIENTOS Y AFINES -> RODAMIENTO -> DE BOLAS RIGIDO',
        especificacionObservacion: null,
      },
    },
  ])(
    'accepts the $format category path and alerts on a null specification, not an omitted line',
    async ({ fields }) => {
      const incoming = {
        ...batch,
        productos: [
          {
            ...batch.productos[0],
            codigoLinea: undefined,
            frecuencia: 'X',
            ecommerce: false,
            bloqueadoVenta: false,
            bloqueadoCompra: false,
            ...fields,
          },
        ],
      };
      const response = await postFromAx().send(incoming).expect(202);

      expect(response.body).toMatchObject({ estado: 'RECIBIDO', registrosRecibidos: 1 });
      expect(inbox.batches[0]?.productos[0]).not.toHaveProperty('codigoLinea');
      expect(inbox.batches[0]).toMatchObject({
        warningRecordCount: 1,
        contractWarnings: [
          { code: 'AX_ESPECIFICACION_TECNICA_MISSING', count: 1, productIndexes: [0] },
        ],
      });
    },
  );

  it('returns the issue path for a duplicate article and rejects a batch of 1001 products', async () => {
    const product = batch.productos[0];
    const duplicate = await postFromAx()
      .send({ ...batch, productos: [product, product] })
      .expect(400);
    expect(duplicate.body.error.details.issues).toEqual([
      expect.objectContaining({ path: 'productos.1.codigoArticulo' }),
    ]);

    const oversized = await postFromAx()
      .send({
        ...batch,
        productos: Array.from({ length: 1001 }, (_, index) => ({
          ...product,
          codigoArticulo: String(index),
        })),
      })
      .expect(400);
    expect(oversized.body.error.details.issues).toEqual([
      expect.objectContaining({ path: 'productos' }),
    ]);
    expect(inbox.batches).toHaveLength(0);
  });

  const completeProduct = {
    codigoProveedor: 'PRV-01',
    codigoUnificador: 'UNI-9',
    tipoAplicacion: 'AUTOMOTRIZ',
    marca: 'PRUEBA AX',
    frecuencia: 'X',
    ecommerce: false,
    bloqueadoVenta: true,
    bloqueadoCompra: true,
  };
  it.each([
    {
      format: 'v1.2',
      envelope: batch,
      fields: {
        ...completeProduct,
        categoriaNivel1: 'LUBRICANTES',
        categoriaNivel2: 'ACEITES',
        categoriaNivel3: 'MOTORES GASOLINA',
        fechaModificacion: batch.fechaEnvio,
        especificacionTecnica: 'A'.repeat(1000),
      },
    },
    {
      format: 'Sismetic',
      envelope: sismeticBatch,
      fields: {
        ...completeProduct,
        ...sismeticBatch.productos[0],
        frecuencia: 'X',
        especificacionObservacion: 'A'.repeat(1000),
      },
    },
  ])(
    'stores a valid $format batch of 1000 products above 512 KiB',
    async ({ envelope, fields }) => {
      const largeBatch = {
        ...envelope,
        productos: Array.from({ length: 1000 }, (_, index) => ({
          ...fields,
          codigoArticulo: String(index).padStart(6, '0'),
        })),
      };
      expect(Buffer.byteLength(JSON.stringify(largeBatch))).toBeGreaterThan(512 * 1024);

      const response = await postFromAx().send(largeBatch).expect(202);
      expect(response.body).toMatchObject({ estado: 'RECIBIDO', registrosRecibidos: 1000 });
      expect(inbox.batches[0]?.productos).toEqual(largeBatch.productos);
      expect(inbox.batches[0]).toMatchObject({ warningRecordCount: 0, contractWarnings: [] });
    },
  );

  it('rejects a JSON body one byte above 5 MiB with a correlated 413', async () => {
    const maxBytes = 5 * 1024 * 1024;
    const json = JSON.stringify(batch);
    const response = await postFromAx()
      .set('x-correlation-id', 'ax-body-limit-test')
      .type('json')
      .send(json.padEnd(maxBytes + 1))
      .expect(413);

    expect(response.headers['x-correlation-id']).toBe('ax-body-limit-test');
    expect(response.body.error).toMatchObject({
      code: 'PAYLOAD_TOO_LARGE',
      details: { limitBytes: maxBytes },
      correlationId: 'ax-body-limit-test',
      path: PATH,
    });
    expect(inbox.batches).toHaveLength(0);
  });

  // Regression (QAS 2026-12-14): Sismetic sends a full sync as one burst from a single IP; the
  // 31st batch got 429 because the receiver shared the 30/min integration and 60/min default caps.
  it('accepts a burst above the generic limits and returns Retry-After past RATE_LIMIT_AX', async () => {
    const ip = nextIp();
    const repeat = () =>
      request(app.getHttpServer())
        .post(PATH)
        .set('x-forwarded-for', ip)
        .set('authorization', `Bearer ${AX_TOKEN}`)
        .send(batch);

    for (let attempt = 0; attempt < 80; attempt += 1) await repeat().expect(202);
    const response = await repeat().expect(429);
    expect(response.headers['retry-after']).toMatch(/^\d+$/);
    expect(response.body.error.code).toBe('TOO_MANY_REQUESTS');
  });
});

describe('AX receiver disabled', () => {
  let app: INestApplication;

  beforeAll(async () => {
    Object.assign(process.env, TEST_ENV);
    app = await createApp(
      new MemoryInbox(),
      loadApiEnv({
        ...TEST_ENV,
        AX_INTEGRATION_MODE: 'disabled',
        AX_INTEGRATION_AUTH_MODE: 'disabled',
        AX_INTEGRATION_TOKEN: undefined,
      }),
    );
  });

  afterAll(async () => app?.close());

  it('answers 404 like an unavailable route', async () => {
    await request(app.getHttpServer())
      .post(PATH)
      .set('authorization', `Bearer ${AX_TOKEN}`)
      .send(batch)
      .expect(404);
  });
});

function receipt(input: AxInboxBatch): AxInboxReceipt {
  return {
    idLote: input.idLote,
    fechaEnvio: input.fechaEnvio,
    sistemaOrigen: input.sistemaOrigen,
    requestHash: input.requestHash,
    receivedAt: input.receivedAt,
    correlationId: input.correlationId,
    recordCount: input.productos.length,
  };
}
