import type { AxInboundSyncRequest, AxSyncRequest } from '@cdr/contracts';
import { ConflictError, FixedClock, newUuid, silentLogger } from '@cdr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ReceiveAxBatchUseCase } from '../../src/modules/ax-integration/application/receive-ax-batch.use-case';
import type { AxInboxBatch } from '../../src/modules/ax-integration/domain/ports/ax-inbox.repository.port';
import { DrizzleAxInboxRepository } from '../../src/modules/ax-integration/infrastructure/persistence/drizzle-ax-inbox.repository';
import { PostgresAxAlerts } from '../../src/modules/ax-integration/infrastructure/persistence/postgres-ax-alerts.adapter';
import { PostgresAxInboxReadModel } from '../../src/modules/workspaces/infrastructure/postgres-ax-inbox-read-model';
import { type TestDatabase, createTestDatabase } from './database.helper';

const request = {
  idLote: 'AX-DB-0001',
  fechaEnvio: '2026-10-21T12:00:00-05:00',
  sistemaOrigen: 'SISMETIC_AX',
  productos: [
    {
      codigoArticulo: '000123',
      codigoProveedor: 'PRV-01',
      codigoLinea: 'RODAMIENTOS',
      fechaModificacion: '2026-10-21T11:30:00-05:00',
    },
  ],
} satisfies AxSyncRequest;

describe('DrizzleAxInboxRepository', () => {
  let database: TestDatabase;
  let repository: DrizzleAxInboxRepository;

  beforeAll(async () => {
    database = await createTestDatabase();
    repository = new DrizzleAxInboxRepository(database.db);
  });
  beforeEach(() => database.truncateAll());
  afterAll(() => database.close());

  it('stores the batch and every raw product atomically', async () => {
    const input: AxInboxBatch = {
      ...inboxBatch(request, 'sha256:' + 'a'.repeat(64)),
      contractWarnings: [{ code: 'AX_MARCA_MISSING', productIndexes: [0], count: 1 }],
      warningRecordCount: 1,
    };
    await expect(repository.receive(input)).resolves.toMatchObject({
      idLote: request.idLote,
      recordCount: 1,
      requestHash: input.requestHash,
    });
    const loaded = await repository.findByExternalId(request.idLote);
    expect(loaded).toMatchObject({ idLote: request.idLote, sistemaOrigen: 'SISMETIC_AX' });
    const [record] = await database.sql<{ payload: AxSyncRequest['productos'][number] }[]>`
      SELECT payload FROM ax_inbound_records WHERE batch_id = ${input.id}
    `;
    expect(record?.payload).toEqual(request.productos[0]);
    const [batch] = await database.sql`
      SELECT contract_warnings, warning_record_count FROM ax_inbound_batches WHERE id = ${input.id}
    `;
    expect(batch).toEqual({ contract_warnings: input.contractWarnings, warning_record_count: 1 });
  });

  it('keeps the provider record verbatim and stores its modification time in UTC', async () => {
    const product = {
      codigoArticulo: 'ART-000123',
      categorizacion: 'RODAMIENTOS Y AFINES -> RODAMIENTO -> DE BOLAS RIGIDO',
      ecommerce: '0',
      especificacionObservacion: 'CANASTILLA DE POLIAMIDA',
      fechaModificacion: '2026-09-01T10:12:24.000',
    } as const;
    const input = inboxBatch({ ...request, productos: [product] }, 'sha256:' + 'e'.repeat(64));
    await expect(repository.receive(input)).resolves.toMatchObject({ recordCount: 1 });
    const [record] = await database.sql`
      SELECT supplier_code, payload,
        source_modified_at = '2026-09-01T15:12:24.000Z'::timestamptz AS at_expected_instant
      FROM ax_inbound_records WHERE batch_id = ${input.id}
    `;
    expect(record).toEqual({
      supplier_code: null,
      at_expected_instant: true,
      payload: product,
    });
  });

  it('returns the original receipt for the same idLote and payload hash', async () => {
    const input = inboxBatch(request, 'sha256:' + 'b'.repeat(64));
    const first = await repository.receive(input);
    const second = await repository.receive({ ...input, id: newUuid(), recordIds: [newUuid()] });
    expect(second).toEqual(first);
    const [countRow] = await database.sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM ax_inbound_batches
    `;
    expect(countRow?.count).toBe(1);
  });

  it('identifies affected SKUs beyond the warning sample without returning existing values or changing products', async () => {
    await database.sql`INSERT INTO products(id,sku,name,status,brand) VALUES (${newUuid()},'0059','Rodamiento','draft','Marca existente')`;
    const receive = new ReceiveAxBatchUseCase(
      repository,
      new FixedClock(new Date(request.fechaEnvio)),
      silentLogger,
    );
    await receive.execute({
      ...request,
      productos: Array.from({ length: 60 }, (_, index) => ({
        ...request.productos[0]!,
        codigoArticulo: String(index).padStart(4, '0'),
        marca: '  ',
        ecommerce: false,
      })),
    });
    const detail = await new PostgresAxInboxReadModel(database.sql).read({ page: 6, pageSize: 10 });
    const last = detail.records.at(-1);
    expect(last).toMatchObject({ itemCode: '0059', preservedFields: ['Marca'], inCatalog: true });
    expect(last?.missingFields).toContain('Marca');
    expect(last?.missingFields).not.toContain('Comercio electrónico');
    expect(JSON.stringify(last)).not.toContain('Marca existente');
    expect(await database.sql`SELECT brand FROM products WHERE sku='0059'`).toMatchObject([
      { brand: 'Marca existente' },
    ]);
  });

  it('retains all 1000 products in order after replaying the same batch', async () => {
    const products = Array.from({ length: 1000 }, (_, index) => ({
      codigoArticulo: String(index + 1).padStart(6, '0'),
      codigoProveedor: 'PRV-01',
      codigoUnificador: 'UNI-9',
      categoriaNivel1: 'LUBRICANTES',
      categoriaNivel2: 'ACEITES',
      categoriaNivel3: 'MOTORES GASOLINA',
      tipoAplicacion: 'AUTOMOTRIZ',
      marca: 'PRUEBA AX',
      frecuencia: 'X',
      ecommerce: false,
      bloqueadoVenta: true,
      bloqueadoCompra: true,
      especificacionTecnica: 'A'.repeat(1000),
      fechaModificacion: '2026-10-21T11:30:00-05:00',
    }));
    const batch = { ...request, productos: products };
    const receive = new ReceiveAxBatchUseCase(
      repository,
      new FixedClock(new Date('2026-10-21T17:01:00Z')),
      silentLogger,
    );
    const first = await receive.execute(batch);
    expect(first).toMatchObject({ estado: 'RECIBIDO', registrosRecibidos: 1000 });
    await expect(receive.execute(batch)).resolves.toMatchObject({
      idLote: first.idLote,
      fechaRecepcion: first.fechaRecepcion,
      registrosRecibidos: first.registrosRecibidos,
    });

    const monitor = new PostgresAxInboxReadModel(database.sql);
    const stored = await monitor.read({ axBatchId: first.idLote, pageSize: 1000 });
    expect(stored.totalBatches).toBe(1);
    expect(stored.totalRecords).toBe(1000);
    expect(stored.selectedBatch).toMatchObject({ recordCount: 1000, warningRecordCount: 0 });
    expect(stored.records.map((row) => row.payload)).toEqual(products);
  });

  it('rejects reuse of idLote with different content', async () => {
    await repository.receive(inboxBatch(request, 'sha256:' + 'c'.repeat(64)));
    await expect(
      repository.receive(inboxBatch(request, 'sha256:' + 'd'.repeat(64))),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('commits one warning alert per accepted batch and prevents duplicate dispatch from sending twice', async () => {
    const alerts = new PostgresAxAlerts(database.db, database.sql);
    await database.sql`UPDATE ax_alert_settings SET recipients = '{}', revision = 0, updated_by = NULL, updated_at = NULL`;
    const healthy = inboxBatch({ ...request, idLote: 'healthy' }, 'sha256:' + 'f'.repeat(64));
    const warning = {
      ...inboxBatch(request, 'sha256:' + 'a'.repeat(64)),
      contractWarnings: [{ code: 'AX_MARCA_MISSING', count: 1, productIndexes: [0] }],
      warningRecordCount: 1,
    } satisfies AxInboxBatch;
    await repository.receive({
      ...warning,
      idLote: 'before-settings',
      id: newUuid(),
      recordIds: [newUuid()],
    });
    expect(await alerts.undispatched(25)).toEqual([]);
    expect(await alerts.preferences()).toMatchObject({
      revision: 0,
      delivery: { pending: 0, sent: 0, failed: 0 },
    });

    const now = warning.receivedAt;
    await expect(
      alerts.saveRecipients(['sistemas@example.test'], 0, 'admin', now),
    ).resolves.toMatchObject({ revision: 1 });
    await expect(alerts.saveRecipients([], 0, 'other-admin', now)).rejects.toBeInstanceOf(
      ConflictError,
    );
    await repository.receive(healthy);
    await repository.receive(warning);
    await repository.receive({ ...warning, id: newUuid(), recordIds: [newUuid()] });
    expect(await alerts.undispatched(25)).toEqual([
      { batchId: warning.id, correlationId: warning.correlationId },
    ]);
    await alerts.markDispatched(warning.id, now);
    await alerts.saveRecipients(['otro@example.test'], 1, 'admin', now);

    const leaseId = newUuid();
    const competingLeaseId = newUuid();
    const leaseUntil = new Date(now.getTime() + 30_000);
    const results = await Promise.all([
      alerts.claim(warning.id, leaseId, now, leaseUntil, new Date(0)),
      alerts.claim(warning.id, competingLeaseId, now, leaseUntil, new Date(0)),
    ]);
    expect(results).toContain('busy');
    const mine = results[0] !== 'busy';
    expect(results[mine ? 0 : 1]).toMatchObject({
      recipients: ['sistemas@example.test'],
      itemCodes: [request.productos[0]!.codigoArticulo],
      warningRecordCount: 1,
      receivedAt: now,
    });
    await alerts.settle(warning.id, mine ? competingLeaseId : leaseId, now, 'sent');
    expect(await alerts.preferences()).toMatchObject({
      delivery: { pending: 1, sent: 0, failed: 0 },
    });
    await alerts.settle(warning.id, mine ? leaseId : competingLeaseId, now, 'sent');
    expect(await alerts.claim(warning.id, newUuid(), now, leaseUntil, new Date(0))).toBeNull();
    expect(await alerts.undispatched(25)).toEqual([]);
    expect(await alerts.preferences()).toMatchObject({
      delivery: { pending: 0, sent: 1, failed: 0 },
    });
    const [settings] = await database.sql`SELECT updated_by FROM ax_alert_settings`;
    expect(settings).toEqual({ updated_by: 'admin' });
  });

  it('retries a v1.2 batch idempotently and conflicts when only a boolean changes', async () => {
    const useCase = new ReceiveAxBatchUseCase(
      repository,
      new FixedClock(new Date('2026-11-30T18:00:00Z')),
      silentLogger,
    );
    const product = { ...request.productos[0]!, categoriaNivel1: 'AUTOMOTRIZ', ecommerce: false };
    const batch = { ...request, productos: [product] };
    const first = await useCase.execute(batch);
    await expect(useCase.execute({ ...batch, productos: [{ ...product }] })).resolves.toMatchObject(
      {
        idLote: first.idLote,
        estado: first.estado,
        fechaRecepcion: first.fechaRecepcion,
        registrosRecibidos: first.registrosRecibidos,
      },
    );
    await expect(
      useCase.execute({ ...batch, productos: [{ ...product, ecommerce: true }] }),
    ).rejects.toBeInstanceOf(ConflictError);
    const rows = await database.sql`SELECT payload FROM ax_inbound_records`;
    expect(rows).toEqual([{ payload: product }]);
  });
});

function inboxBatch(
  batch: AxInboundSyncRequest & { idLote: string },
  requestHash: string,
): AxInboxBatch {
  return {
    id: newUuid(),
    recordIds: batch.productos.map(() => newUuid()),
    idLote: batch.idLote,
    fechaEnvio: new Date(batch.fechaEnvio),
    sistemaOrigen: batch.sistemaOrigen ?? null,
    productos: batch.productos,
    contractWarnings: [],
    warningRecordCount: 0,
    requestHash,
    receivedAt: new Date('2026-10-21T17:01:00.000Z'),
    correlationId: 'integration-test-correlation',
  };
}
