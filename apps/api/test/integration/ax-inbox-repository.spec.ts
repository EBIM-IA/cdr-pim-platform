import type { AxInboundSyncRequest, AxSyncRequest } from '@cdr/contracts';
import { ConflictError, FixedClock, newUuid, silentLogger } from '@cdr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ReceiveAxBatchUseCase } from '../../src/modules/ax-integration/application/receive-ax-batch.use-case';
import type { AxInboxBatch } from '../../src/modules/ax-integration/domain/ports/ax-inbox.repository.port';
import { DrizzleAxInboxRepository } from '../../src/modules/ax-integration/infrastructure/persistence/drizzle-ax-inbox.repository';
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

  it('rejects reuse of idLote with different content', async () => {
    await repository.receive(inboxBatch(request, 'sha256:' + 'c'.repeat(64)));
    await expect(
      repository.receive(inboxBatch(request, 'sha256:' + 'd'.repeat(64))),
    ).rejects.toBeInstanceOf(ConflictError);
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
