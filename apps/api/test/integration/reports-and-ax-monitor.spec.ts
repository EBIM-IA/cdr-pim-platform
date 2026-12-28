import { axInboxMonitorSchema } from '@cdr/contracts';
import { newUuid, NotFoundError } from '@cdr/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PostgresAxInboxReadModel } from '../../src/modules/workspaces/infrastructure/postgres-ax-inbox-read-model';
import { PostgresIntegrationMonitorReadModel } from '../../src/modules/workspaces/infrastructure/postgres-integration-monitor-read-model';
import { PostgresReportSettingsAdapter } from '../../src/modules/workspaces/infrastructure/postgres-report-settings.adapter';
import { PostgresReportsReadModel } from '../../src/modules/workspaces/infrastructure/postgres-reports-read-model';
import { PostgresSearchTelemetryAdapter } from '../../src/modules/catalog-schema/infrastructure/persistence/postgres-search-telemetry.adapter';
import { type TestDatabase, createTestDatabase } from './database.helper';
const productId = '10000000-0000-4000-8000-000000000001';
describe('Durable reporting and AX reception monitor', () => {
  let database: TestDatabase;
  let settings: PostgresReportSettingsAdapter;
  let reports: PostgresReportsReadModel;
  beforeAll(async () => {
    database = await createTestDatabase();
    settings = new PostgresReportSettingsAdapter(database.sql);
    reports = new PostgresReportsReadModel(database.sql);
  });
  beforeEach(() => database.truncateAll());
  afterAll(() => database.close());
  it('reports every AX reception with pagination and UTC dates without calling it a processing error', async () => {
    for (let index = 1; index <= 3; index++) {
      await database.sql`INSERT INTO ax_inbound_batches(id,external_batch_id,sent_at,request_hash,status,record_count,correlation_id,received_at) VALUES (${newUuid()}, ${`REP-${index}`}, '2026-11-16T00:00:00Z', ${'sha256:' + String(index).repeat(64)}, 'received', ${index}, ${`corr-${index}`}, ${index === 3 ? '2026-11-17T00:00:00Z' : '2026-11-16T23:59:59Z'})`;
    }
    const first = await reports.read('integration_batches', {
      from: '2026-11-16',
      to: '2026-11-16',
      page: 1,
      pageSize: 1,
    });
    const second = await reports.read('integration_batches', {
      from: '2026-11-16',
      to: '2026-11-16',
      page: 2,
      pageSize: 1,
    });
    expect(first.totalRows).toBe(2);
    expect(first.rows).toHaveLength(1);
    expect(second.rows).toHaveLength(1);
    expect(first.rows[0]?.id).not.toBe(second.rows[0]?.id);
    expect(first.rows[0]?.values.status).toBe('Recibido');
    expect(first.columns.some((column) => column.key === 'errors')).toBe(false);
    expect((await reports.read('integration_batches', { q: 'REP-3' })).totalRows).toBe(1);
    expect(
      (await reports.metadata({ q: 'REP-3' })).reportFormats?.find(
        (item) => item.format === 'integration_batches',
      )?.totalRows,
    ).toBe(1);
    expect((await reports.read('integration_batches', { page: 20, pageSize: 1 })).totalRows).toBe(
      3,
    );
  });

  it('reports duplicate decisions with their actor and reason, including reviewed pairs', async () => {
    await database.sql`INSERT INTO products(id,sku,name,status) VALUES (${productId}::uuid,'DUPE-A','Rodamiento','published')`;
    const reviewId = newUuid();
    await database.sql`INSERT INTO quality_review_items(id,kind,status,product_id,version,data,created_at,updated_at) VALUES (${reviewId}, 'duplicate', 'approved', ${productId}, 1, ${JSON.stringify({ productB: { sku: 'DUPE-B' }, duplicateDecision: 'distinct', reason: 'Diferente material', requestedBy: 'detector', decidedBy: 'revisor' })}::jsonb, '2026-11-16T10:00:00Z', '2026-11-16T11:00:00Z')`;
    expect((await reports.read('duplicates', { q: 'DUPE-B' })).totalRows).toBe(1);
    expect((await reports.read('duplicates', { q: 'Diferente material' })).totalRows).toBe(1);
    const report = await reports.read('duplicates', { q: 'DUPE-A' });
    expect(report.totalRows).toBe(1);
    expect(report.rows[0]?.values).toMatchObject({
      sku: 'DUPE-A',
      otherSku: 'DUPE-B',
      status: 'approved',
      decision: 'distinct',
      reason: 'Diferente material',
      decidedBy: 'revisor',
    });
    expect((await reports.read('duplicates', { from: '2026-11-17' })).totalRows).toBe(0);
    expect(
      (await reports.metadata()).reportFormats?.find((item) => item.format === 'duplicates')
        ?.totalRows,
    ).toBe(1);
  });

  it('shares client formats, isolates personal layouts, and preserves intentional unmapped columns', async () => {
    await settings.update('admin', {
      operation: 'save-format',
      format: {
        id: 'client',
        title: 'Cliente',
        file: 'cliente.xlsx',
        fields: [
          { header: 'SKU', field: 'sku' },
          { header: 'Nota', field: '' },
        ],
      },
    });
    await settings.update('admin', {
      operation: 'save-layout',
      key: 'client',
      layout: { order: ['sku'], hidden: [] },
    });
    expect((await settings.read('admin')).layouts.client).toEqual({ order: ['sku'], hidden: [] });
    const other = await new PostgresReportSettingsAdapter(database.sql).read('other');
    expect(other.layouts).toEqual({});
    expect(other.formats[0]?.fields[1]?.field).toBe('');
    await settings.update('admin', { operation: 'delete-format', key: 'client' });
    expect((await settings.read('other')).formats).toEqual([]);
  });
  it('preserves baseline observations and uses them for before/current comparison and monthly goal', async () => {
    await database.sql`INSERT INTO products(id,sku,name,status) VALUES (${productId}::uuid,'TEST-1','Inicial','draft')`;
    await settings.update('admin', { operation: 'capture-baseline', label: 'Corte inicial' });
    const baseline = (await settings.read('admin')).baselines[0]!;
    expect(baseline.productCount).toBe(1);
    await database.sql`INSERT INTO audit_entries(id,resource_type,resource_id,action,actor_id,source,correlation_id,occurred_at,changes) VALUES (${newUuid()}::uuid,'product',${productId},'updated','admin','api','report-test','2026-11-01T12:00:00Z','{}'::jsonb)`;
    const groupId = newUuid();
    await database.sql`INSERT INTO equivalence_groups(id,code,name,kind) VALUES (${groupId}::uuid,'UNIF-TEST','Prueba','interchange')`;
    await database.sql`INSERT INTO equivalence_group_members(group_id,product_id,role) VALUES (${groupId}::uuid,${productId}::uuid,'member')`;
    await database.sql`INSERT INTO group_applications(id,equivalence_group_id,vehicle_type,make,model,year_from,year_to,active,source,verification_status) VALUES (${newUuid()}::uuid,${groupId}::uuid,'AUTOMOTRIZ','Toyota','Corolla',2014,2018,true,'manual','verified')`;
    const report = await reports.read('general_results', { baselineId: baseline.id });
    expect(report.rows[0]?.values).toMatchObject({
      previousApplications: 0,
      currentApplications: 1,
      previousAttributes: 0,
      currentAttributes: 0,
    });
    expect(report.metrics).toContainEqual({
      key: 'monthly-goal',
      label: 'Meta mensual',
      value: 250,
      format: 'integer',
    });
    expect(report.metrics).toContainEqual({
      key: 'goal-result',
      label: 'Resultado',
      value: '1/250',
      format: 'text',
    });
    await expect(reports.read('general_results', { baselineId: newUuid() })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(
      (await reports.read('general_results', {})).rows[0]?.values.previousApplications,
    ).toBeNull();
  });
  it('keeps actual closed-month totals with their source, and does not apply global totals to filtered subsets', async () => {
    await settings.update('admin', {
      operation: 'save-closed-periods',
      source: 'Cliente.xlsx',
      periods: [
        { year: 2024, month: 1, total: 0 },
        { year: 2024, month: 2, total: 250 },
      ],
    });
    let report = await reports.read('period_results', {});
    expect(report.rows.find((row) => row.values.month === 'ENERO')?.values.year_2024).toBe(0);
    expect(report.rows.find((row) => row.values.month === 'TOTAL')?.values.year_2024).toBe(250);
    report = await reports.read('period_results', { from: '2024-02-15', to: '2024-02-28' });
    expect(report.rows.find((row) => row.values.month === 'FEBRERO')?.values.year_2024).toBeNull();
    report = await reports.read('period_results', { q: 'sku' });
    expect(report.rows.find((row) => row.values.month === 'FEBRERO')?.values.year_2024).toBeNull();
    const source =
      await database.sql`SELECT source FROM report_closed_periods WHERE year=2024 AND month=2`;
    expect(source[0]?.source).toBe('Cliente.xlsx');
  });
  it('aggregates successful executions and independent zero-result terms with inclusive UTC date filters', async () => {
    const telemetry = new PostgresSearchTelemetryAdapter(database.sql);
    await telemetry.record('  Rodamiento  6205  ', 2, 'variants');
    await telemetry.record('Rodamiento 6205', 0, 'semantic');
    await telemetry.record('Otro', 0, 'variants');
    const report = await reports.searchReport({});
    expect(report).toMatchObject({ total: 3, withResults: 1, withoutResults: 2, semantic: 1 });
    expect(report.terms[0]).toMatchObject({
      query: 'rodamiento 6205',
      count: 2,
      withoutResults: 1,
    });
    expect(report.unsuccessfulTerms).toHaveLength(2);
    expect(await reports.searchReport({ to: '2000-01-01' })).toMatchObject({ total: 0, terms: [] });
  });
  it('counts exact AX codes across all batches independently of the selected page and template assignments', async () => {
    const monitor = new PostgresAxInboxReadModel(database.sql);
    expect((await monitor.read({})).catalogComparison).toEqual({
      distinctCodes: 0,
      matchingCodes: 0,
      missingCodes: 0,
      repeatedRecords: 0,
    });
    await database.sql`INSERT INTO products(id,sku,name,status) VALUES (${productId},'001','Rodamiento','draft')`;
    for (const batch of ['A', 'B']) {
      const id = newUuid();
      await database.sql`INSERT INTO ax_inbound_batches(id,external_batch_id,sent_at,request_hash,status,record_count,correlation_id,received_at)
        VALUES (${id},${batch},now(),${'sha256:' + 'a'.repeat(64)},'received',2,'correlation',now())`;
      await database.sql`INSERT INTO ax_inbound_records(id,batch_id,row_number,item_code,supplier_code,payload) VALUES
        (${newUuid()},${id},1,'001','PROV','{}'::jsonb),
        (${newUuid()},${id},2,${batch === 'A' ? '1' : '002'},'PROV','{}'::jsonb)`;
    }
    const first = axInboxMonitorSchema.parse(await monitor.read({ axBatchId: 'A', pageSize: 1 }));
    expect(first.catalogComparison).toEqual({
      distinctCodes: 3,
      matchingCodes: 1,
      missingCodes: 2,
      repeatedRecords: 1,
    });
    expect(first.records[0]).toMatchObject({ itemCode: '001', inCatalog: true });
    const second = await monitor.read({ axBatchId: 'A', page: 2, pageSize: 1 });
    expect(second.records[0]).toMatchObject({ itemCode: '1', inCatalog: false });
    expect(second.catalogComparison).toEqual(first.catalogComparison);
  });
  it('shows real inbox batches and paginated records without claiming they were processed', async () => {
    const batchId = newUuid();
    const contractWarnings = [
      { code: 'AX_MARCA_MISSING', count: 1, productIndexes: [1] },
      { code: 'AX_FRECUENCIA_INVALID', count: 1, productIndexes: [1] },
    ];
    const historicalPayload = {
      codigoArticulo: 'SKU-1',
      codigoProveedor: 'PRV',
      codigoLinea: 'ROD-001',
      categoriaNivel3: 'RUEDA',
    };
    const providerPayload = {
      codigoArticulo: 'SKU-2',
      categorizacion: 'AUTOMOTRIZ -> RODAMIENTO -> RUEDA',
      frecuencia: 'NINGUNO',
      ecommerce: '0',
      bloqueadoCompra: '1',
      especificacionObservacion: 'SELLADO',
      fechaModificacion: '2026-11-01T06:30:00.000',
    };
    await database.sql`
      INSERT INTO ax_inbound_batches(
        id, external_batch_id, sent_at, source_system, request_hash, status, record_count,
        correlation_id, received_at, contract_warnings, warning_record_count
      ) VALUES (
        ${batchId}::uuid, 'AX-001', '2026-11-01T12:00:00Z', 'AX', ${'sha256:' + 'a'.repeat(64)},
        'received', 2, 'correlation', '2026-11-01T12:01:00Z', ${JSON.stringify(contractWarnings)}::jsonb, 1
      )
    `;
    await database.sql`
      INSERT INTO ax_inbound_records(id,batch_id,row_number,item_code,supplier_code,payload)
      VALUES
        (${newUuid()}::uuid,${batchId}::uuid,1,'SKU-1','PRV',${JSON.stringify(historicalPayload)}::jsonb),
        (${newUuid()}::uuid,${batchId}::uuid,2,'SKU-2',NULL,${JSON.stringify(providerPayload)}::jsonb)
    `;
    const monitor = new PostgresAxInboxReadModel(database.sql);
    const detail = axInboxMonitorSchema.parse(
      await monitor.read({ axBatchId: 'AX-001', page: 2, pageSize: 1 }),
    );
    expect(detail).toMatchObject({
      totalBatches: 1,
      totalRecords: 2,
      catalogApplicationEnabled: false,
      selectedBatch: {
        externalId: 'AX-001',
        status: 'received',
        contractWarnings,
        warningRecordCount: 1,
      },
    });
    expect(detail.records).toHaveLength(1);
    expect(detail.records[0]).toMatchObject({
      rowNumber: 2,
      supplierCode: null,
      payload: {
        codigoArticulo: 'SKU-2',
        categoriaNivel1: 'AUTOMOTRIZ',
        categoriaNivel2: 'RODAMIENTO',
        categoriaNivel3: 'RUEDA',
        frecuencia: 'NINGUNO',
        ecommerce: false,
        bloqueadoCompra: true,
        especificacionTecnica: 'SELLADO',
        fechaModificacion: '2026-11-01T06:30:00.000-05:00',
      },
    });
    expect(detail.records[0]?.payload).not.toHaveProperty('categorizacion');
    const historical = await monitor.read({ axBatchId: 'AX-001', page: 1, pageSize: 1 });
    expect(historical.records[0]).toMatchObject({
      supplierCode: 'PRV',
      payload: historicalPayload,
    });
    const executionMonitor = await new PostgresIntegrationMonitorReadModel(database.sql).read();
    expect(executionMonitor.summary).toMatchObject({ axRecords: 2, axWarningRecords: 1 });
    await expect(monitor.read({ axBatchId: 'missing' })).rejects.toBeInstanceOf(NotFoundError);
  });
});
