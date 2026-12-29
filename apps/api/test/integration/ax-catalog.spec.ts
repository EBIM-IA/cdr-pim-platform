import { DrizzleDynamicCatalogRepository } from '../../src/modules/catalog-schema/infrastructure/persistence/drizzle-dynamic-catalog.repository';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newUuid, FixedClock, silentLogger, ConflictError } from '@cdr/shared';
import { type AxProduct, axInboxMonitorSchema } from '@cdr/contracts';
import { createTestDatabase, type TestDatabase } from './database.helper';
import { PostgresAxCatalog } from '../../src/modules/ax-catalog/infrastructure/postgres-ax-catalog.adapter';
import { ProcessAxCatalog } from '../../src/modules/ax-catalog/application/process-ax-catalog.use-case';
import { DrizzleAxInboxRepository } from '../../src/modules/ax-integration/infrastructure/persistence/drizzle-ax-inbox.repository';
import { ReceiveAxBatchUseCase } from '../../src/modules/ax-integration/application/receive-ax-batch.use-case';
import { PostgresAxInboxReadModel } from '../../src/modules/workspaces/infrastructure/postgres-ax-inbox-read-model';

const actor = newUuid();
const product = {
  codigoArticulo: '00001',
  codigoProveedor: 'PRV',
  marca: 'FAG',
  descripcion: 'Rodamiento',
  categoriaNivel1: 'MECÁNICA',
  categoriaNivel2: 'Rodamientos',
  categoriaNivel3: 'Bolas',
  ecommerce: false,
  frecuencia: 'X',
  fechaModificacion: '2026-10-01T12:00:00Z',
};
describe('AX catalog processing', () => {
  let database: TestDatabase;
  let process: ProcessAxCatalog;
  let index = 0;
  beforeAll(async () => {
    database = await createTestDatabase();
    process = new ProcessAxCatalog(new PostgresAxCatalog(database.sql));
  });
  beforeEach(async () => {
    await database.truncateAll();
    index = 0;
    const category = newUuid(),
      template = newUuid();
    const sql = database.sql;
    await sql`INSERT INTO catalog_categories(id,slug,name,path) VALUES (${category},'bolas','Bolas','Mecanica > Rodamientos > BOLAS')`;
    await sql`INSERT INTO attribute_templates(id,category_id,name,status,version,variant_key) VALUES(${template},${category},'Rodamientos','active',1,'1')`;
    for (const [key, type, authority] of [
      ['marca', 'text', 'erp'],
      ['ecommerce', 'boolean', 'erp'],
      ['codigo_proveedor', 'text', 'erp'],
      ['frecuencia_articulo', 'text', 'pim'],
    ] as const) {
      const id = newUuid();
      await sql`INSERT INTO attribute_definitions(id,key,label,data_type,source_authority) VALUES(${id},${key},${key},${type},${authority})`;
      await sql`INSERT INTO template_attribute_assignments(template_id,attribute_definition_id) VALUES(${template},${id})`;
    }
  });
  afterAll(async () => {
    await database.close();
  });

  async function receive(idLote: string, productos: AxProduct[]) {
    const now = new Date(Date.UTC(2026, 11, 1, 12, 0, ++index));
    const useCase = new ReceiveAxBatchUseCase(
      new DrizzleAxInboxRepository(database.db),
      new FixedClock(now),
      silentLogger,
    );
    await useCase.execute({ idLote, fechaEnvio: now.toISOString(), productos });
  }
  async function apply(batchId: string) {
    const preview = await process.execute({ action: 'preview', batchId }, actor);
    expect(preview.token).toBeTruthy();
    return process.execute({ action: 'apply', batchId, token: preview.token! }, actor);
  }
  it('previews without writing and atomically creates visible drafts, identifiers, assignments and only ERP attributes', async () => {
    const sql = database.sql;
    await receive('A', [
      product,
      { ...product, codigoArticulo: '1', categoriaNivel1: 'Sin coincidencia' },
    ]);
    const preview = await process.execute({ action: 'preview', batchId: 'A' }, actor);
    expect(preview.rows).toMatchObject([
      { status: 'CREADO', reason: null },
      { status: 'CREADO', reason: 'Sin plantilla activa para la ruta' },
    ]);
    expect(await sql`SELECT * FROM products`).toHaveLength(0);
    expect(await sql`SELECT * FROM ax_catalog_results`).toHaveLength(0);
    const command = { action: 'apply' as const, batchId: 'A', token: preview.token! };
    const result = await process.execute(command, actor);
    expect(await process.execute(command, actor)).toEqual(result);
    expect(await sql`SELECT sku,status,name FROM products ORDER BY sku`).toMatchObject([
      { sku: '00001', status: 'draft', name: 'Rodamiento' },
      { sku: '1' },
    ]);
    expect(await sql`SELECT * FROM product_identifiers`).toHaveLength(4);
    expect(await sql`SELECT * FROM product_template_assignments`).toHaveLength(1);
    expect(
      await sql`SELECT d.key,v.value_boolean,v.source FROM product_attribute_values v JOIN attribute_definitions d ON d.id=v.attribute_definition_id ORDER BY d.key`,
    ).toMatchObject([
      { key: 'codigo_proveedor' },
      { key: 'ecommerce', value_boolean: false, source: 'erp' },
      { key: 'marca' },
    ]);
    expect(await sql`SELECT * FROM audit_entries WHERE source='ax:catalog'`).toHaveLength(2);
    const catalog = await new DrizzleDynamicCatalogRepository(database.db).listWorkbook({
      roles: ['ADMINISTRADOR'],
      page: 1,
      pageSize: 10,
      filters: [],
    });
    expect(catalog.total).toBe(2);
    expect(catalog.items.map((item) => item.sku).sort()).toEqual(['00001', '1']);
    const monitor = axInboxMonitorSchema.parse(
      await new PostgresAxInboxReadModel(sql).read({ axBatchId: 'A' }),
    );
    expect(monitor.catalogComparison?.matchingCodes).toBe(2);
    expect(monitor.selectedBatch?.application).toMatchObject({ created: 2, review: 1 });
    expect(monitor.records[1]?.outcome?.status).toBe('CREADO');
  });
  it('preserves blanks and PIM data, skips stale records and quarantines conflicting replays', async () => {
    const sql = database.sql;
    await receive('A', [product]);
    await apply('A');
    await receive('B', [
      {
        ...product,
        fechaModificacion: '2026-10-02T12:00:00Z',
        marca: '   ',
        descripcion: null,
        ecommerce: true,
      },
    ]);
    expect((await apply('B')).rows[0]?.status).toBe('ACTUALIZADO');
    expect(await sql`SELECT brand,description FROM products`).toMatchObject([
      { brand: 'FAG', description: 'Rodamiento' },
    ]);
    expect(
      await sql`SELECT version,value_boolean FROM product_attribute_values WHERE value_boolean IS NOT NULL`,
    ).toMatchObject([{ version: 2, value_boolean: true }]);
    await receive('C', [product]);
    expect((await apply('C')).rows[0]?.status).toBe('ANTIGUO');
    await receive('D', [{ ...product, fechaModificacion: '2026-10-02T12:00:00Z', marca: 'OTRA' }]);
    expect((await apply('D')).rows[0]?.status).toBe('CONFLICTO');
    await receive('E', [{ ...product, fechaModificacion: '2026-10-03T12:00:00Z', marca: 'OTRA' }]);
    const preview = await process.execute({ action: 'preview', batchId: 'E' }, actor);
    await sql`UPDATE products SET brand='Local'`;
    await expect(
      process.execute({ action: 'apply', batchId: 'E', token: preview.token! }, actor),
    ).rejects.toBeInstanceOf(ConflictError);
    expect((await apply('E')).rows[0]?.status).toBe('CONFLICTO');
    expect(await sql`SELECT brand FROM products`).toMatchObject([{ brand: 'Local' }]);
  });
  it('starts at an explicit cutoff, pauses, resumes and processes each new delivery only once', async () => {
    await receive('old', [{ ...product, codigoArticulo: 'OLD' }]);
    await receive('start', [product]);
    expect(await process.next()).toBe(false);
    const control = await process.configure(
      { action: 'from', batchId: 'start', revision: 0 },
      actor,
    );
    expect(control.enabled).toBe(true);
    expect(await process.next()).toBe(true);
    await process.configure({ action: 'pause', revision: 1 }, actor);
    await receive('next', [product, { ...product, codigoArticulo: 'NEW' }]);
    expect(await process.next()).toBe(false);
    await expect(
      process.configure({ action: 'resume', revision: 1 }, actor),
    ).rejects.toBeInstanceOf(ConflictError);
    await process.configure({ action: 'resume', revision: 2 }, actor);
    expect(await process.next()).toBe(true);
    expect(await process.next()).toBe(false);
    expect(await database.sql`SELECT sku FROM products ORDER BY sku`).toEqual([
      { sku: '00001' },
      { sku: 'NEW' },
    ]);
    expect(await database.sql`SELECT * FROM audit_entries WHERE source='ax:catalog'`).toHaveLength(
      2,
    );
  });
  it('only consumes new deliveries after activation and prevents competing polls from applying a batch twice', async () => {
    await receive('prior', [{ ...product, codigoArticulo: 'OLD' }]);
    await database.sql`UPDATE ax_inbound_batches SET received_at=now()-interval '1 hour'`;
    await process.configure({ action: 'new', revision: 0 }, actor);
    expect(await process.next()).toBe(false);
    await receive('fresh', [product]);
    await database.sql`UPDATE ax_inbound_batches SET received_at=clock_timestamp() WHERE external_batch_id='fresh'`;
    const polls = await Promise.all([process.next(), process.next()]);
    expect(polls.filter(Boolean)).toHaveLength(1);
    expect(await database.sql`SELECT sku FROM products`).toEqual([{ sku: '00001' }]);
    expect(await database.sql`SELECT * FROM ax_catalog_results`).toHaveLength(1);
  });
  it('handles a complete 1000 row batch and rolls back the whole transaction on failure', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      ...product,
      codigoArticulo: String(i).padStart(6, '0'),
    }));
    await receive('large', rows);
    const sql = database.sql;
    await sql`ALTER TABLE products ADD CONSTRAINT test_reject_sku CHECK(sku<>'000999')`;
    try {
      await expect(apply('large')).rejects.toThrow('ax-catalog');
      expect(await sql`SELECT * FROM products`).toHaveLength(0);
      expect(await sql`SELECT * FROM ax_catalog_results`).toHaveLength(0);
    } finally {
      await sql`ALTER TABLE products DROP CONSTRAINT test_reject_sku`;
    }
    const result = await apply('large');
    expect(result.rows.filter((r) => r.status === 'CREADO')).toHaveLength(1000);
    expect(await sql`SELECT count(*)::integer AS n FROM products`).toMatchObject([{ n: 1000 }]);
  });
  it('makes 40,000 unique SKUs visible after 41,000 receipts including a repeated delivery', async () => {
    for (let n = 0; n < 41; n++) {
      await receive(
        'SCALE-' + n,
        Array.from({ length: 1000 }, (_, i) => ({
          ...product,
          codigoArticulo: String((n % 40) * 1000 + i).padStart(7, '0'),
        })),
      );
    }
    await process.configure({ action: 'from', batchId: 'SCALE-0', revision: 0 }, actor);
    for (let n = 0; n < 41; n++) expect(await process.next()).toBe(true);
    expect(await process.next()).toBe(false);
    const { catalogComparison } = await new PostgresAxInboxReadModel(database.sql).read({});
    expect(catalogComparison).toEqual({
      distinctCodes: 40000,
      matchingCodes: 40000,
      repeatedRecords: 1000,
      missingCodes: 0,
    });
    const catalog = new DrizzleDynamicCatalogRepository(database.db);
    const result = await catalog.listWorkbook({
      roles: ['ADMINISTRADOR'],
      page: 1,
      pageSize: 10,
      filters: [],
    });
    expect(result.total).toBe(40000);
    expect(result.items).toHaveLength(10);
  }, 180000);
});
