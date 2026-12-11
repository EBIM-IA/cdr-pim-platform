import { loadApiEnv } from '@cdr/config';
import {
  authMeResponseSchema,
  loginResponseSchema,
  semanticSearchResponseSchema,
} from '@cdr/contracts';
import { assertUuid } from '@cdr/shared';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppModule } from '../../src/app.module';
import { Product, ProductStatus } from '../../src/modules/catalog/domain/entities/product';
import { ProductIdentifier } from '../../src/modules/catalog/domain/entities/product-identifier';
import { PRODUCT_REPOSITORY } from '../../src/modules/catalog/domain/ports/product-repository.port';
import { MODULE_POLICY } from '../../src/modules/identity/domain/ports/module-policy.port';
import { configureBodyParsers } from '../../src/shared/http/body-parser';
import { API_ENV } from '../../src/shared/tokens';
import { InMemoryProductRepository } from '../fakes/in-memory-product.repository';

const email = 'qas-consumer@example.test';
const password = 'x'.repeat(32);
const fixturePrivateDescription = 'fixture-private-description';
const approvedId = assertUuid('a0000000-0000-4000-8000-000000000001');
const outsideScopeId = assertUuid('a0000000-0000-4000-8000-000000000002');
const draftId = assertUuid('a0000000-0000-4000-8000-000000000003');
const tokenActor = {
  id: 'ecommerce-qas',
  email,
  roles: [],
  capabilities: ['catalog:read', 'identity:self:read'],
};

function product(id: typeof approvedId, sku: string, status: ProductStatus): Product {
  const value = Product.create({
    id,
    sku,
    name: 'Rodamiento de ejemplo',
    description: fixturePrivateDescription,
    brand: 'MARCA QAS',
    now: new Date('2026-12-01T12:00:00Z'),
  });
  value.addIdentifier(
    ProductIdentifier.create('internal_legacy', 'unpublished-identifier'),
    value.updatedAt,
  );
  return Product.rehydrate({ ...value.toSnapshot(), status });
}

describe('QAS ecommerce API contract', () => {
  let app: NestExpressApplication;
  let accessToken: string;

  beforeAll(async () => {
    const baseEnv = {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'error',
      DATABASE_URL: 'postgres://cdr:not-used@127.0.0.1:5432/cdr_pim_bootstrap',
      AUTH_MODE: 'local',
      AUTH_LOCAL_USER_ID: 'test-admin',
      AUTH_LOCAL_EMAIL: 'test-admin@example.test',
      AUTH_LOCAL_PASSWORD: 'x'.repeat(24),
      AUTH_LOCAL_ROLES: 'ADMINISTRADOR',
      JWT_ACCESS_SECRET: 'x'.repeat(40),
    };
    for (const [name, value] of Object.entries(baseEnv)) vi.stubEnv(name, value);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(API_ENV)
      // Use QAS authorization without hosted drivers; never contacts AWS or a real database.
      .useValue({
        ...loadApiEnv(baseEnv),
        APP_ENV: 'qas',
        ECOMMERCE_QAS_EMAIL: email,
        ECOMMERCE_QAS_PASSWORD: password,
        ECOMMERCE_QAS_PRODUCT_IDS: [approvedId, draftId],
      })
      .overrideProvider(MODULE_POLICY)
      .useValue({ read: async () => [] })
      .overrideProvider(PRODUCT_REPOSITORY)
      .useValue(
        new InMemoryProductRepository([
          product(approvedId, 'QAS-APPROVED', ProductStatus.Published),
          product(outsideScopeId, 'QAS-MUST-STAY-PRIVATE', ProductStatus.Published),
          product(draftId, 'QAS-DRAFT', ProductStatus.Draft),
        ]),
      )
      .compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureBodyParsers(app);
    app.setGlobalPrefix('/api/v1');
    await app.listen(0, '127.0.0.1');
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const body = loginResponseSchema.parse(login.body);
    expect(body).toMatchObject({ actor: tokenActor, expiresIn: '15m' });
    accessToken = body.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  it('validates the account and rejects ordinary browser or write routes', async () => {
    const server = app.getHttpServer();
    const identity = await request(server)
      .get('/api/v1/auth/me')
      .auth(accessToken, { type: 'bearer' })
      .expect(200);
    expect(authMeResponseSchema.parse(identity.body)).toEqual({ actor: tokenActor });
    await request(server)
      .post('/api/v1/auth/login')
      .send({ email, password: 'invalid' })
      .expect(401);
    await request(server).get('/api/v1/assets').auth(accessToken, { type: 'bearer' }).expect(401);
    await request(server)
      .get(`/api/v1/catalog/products/${approvedId}`)
      .auth(accessToken, { type: 'bearer' })
      .expect(401);
    await request(server)
      .get(`/api/v1/product-experience/${approvedId}`)
      .auth(accessToken, { type: 'bearer' })
      .expect(401);
    await request(server)
      .post('/api/v1/products')
      .auth(accessToken, { type: 'bearer' })
      .expect(401);
    await request(server)
      .post(`/api/v1/search/index/${approvedId}`)
      .auth(accessToken, { type: 'bearer' })
      .expect(401);
    await request(server)
      .get('/api/v1/products')
      .auth(`${accessToken}invalid`, { type: 'bearer' })
      .expect(401);
  });

  it('bounds both list and direct reads to published approved products and omits private fields', async () => {
    const server = app.getHttpServer();
    const bearer = { type: 'bearer' } as const;
    const list = await request(server)
      .get('/api/v1/products')
      .auth(accessToken, bearer)
      .expect(200);
    expect(list.body).toMatchObject({ items: [{ id: approvedId }], total: 1 });
    const detail = await request(server)
      .get(`/api/v1/products/${approvedId}`)
      .auth(accessToken, bearer)
      .expect(200);
    expect(detail.body).toEqual(list.body.items[0]);
    expect(detail.body).toMatchObject({
      description: null,
      identifiers: [{ type: 'sku', value: 'QAS-APPROVED' }],
    });
    await request(server)
      .get(`/api/v1/products/${outsideScopeId}`)
      .auth(accessToken, bearer)
      .expect(404);
    await request(server).get(`/api/v1/products/${draftId}`).auth(accessToken, bearer).expect(404);
    const privateMatch = await request(server)
      .get('/api/v1/products')
      .query({ q: fixturePrivateDescription })
      .auth(accessToken, bearer)
      .expect(200);
    expect(privateMatch.body).toMatchObject({ items: [], total: 0 });
  });

  it('keeps the shared search response shape without ranking on private information', async () => {
    const server = app.getHttpServer();
    const bearer = { type: 'bearer' } as const;
    const matching = await request(server)
      .get('/api/v1/search/semantic')
      .query({ q: 'rodamiento' })
      .auth(accessToken, bearer)
      .expect(200);
    expect(semanticSearchResponseSchema.parse(matching.body)).toEqual({
      query: 'rodamiento',
      model: 'catalog-text',
      dimensions: 0,
      hits: [
        { productId: approvedId, sku: 'QAS-APPROVED', name: 'Rodamiento de ejemplo', score: 1 },
      ],
    });
    const privateMatch = await request(server)
      .get('/api/v1/search/semantic')
      .query({ q: fixturePrivateDescription })
      .auth(accessToken, bearer)
      .expect(200);
    expect(privateMatch.body.hits).toEqual([]);
  });

  it('rejects a technical access token after its 15-minute lifetime', async () => {
    const later = Date.now() + 16 * 60 * 1_000;
    const now = vi.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await request(app.getHttpServer())
        .get('/api/v1/products')
        .auth(accessToken, { type: 'bearer' })
        .expect(401);
    } finally {
      now.mockRestore();
    }
  });
});
