import {
  normalizeAxInboundProduct,
  type AxInboundProduct,
  type AxInboxMonitorDto,
  type WorkspaceQuery,
} from '@cdr/contracts';
import { NotFoundError } from '@cdr/shared';
import type { Sql } from '../../../database/drizzle.client';

type Batch = AxInboxMonitorDto['recentBatches'][number];
type AxInboxRecord = AxInboxMonitorDto['records'][number];
type CatalogComparison = NonNullable<AxInboxMonitorDto['catalogComparison']>;
type RawRecord = Omit<AxInboxRecord, 'sourceModifiedAt' | 'payload'> & {
  sourceModifiedAt: Date | string | null;
  payload: AxInboundProduct;
};
type BatchWarnings = Pick<
  NonNullable<AxInboxMonitorDto['selectedBatch']>,
  'contractWarnings' | 'warningRecordCount'
>;
type RawBatch = Omit<Batch, 'sentAt' | 'receivedAt'> & {
  sentAt: Date | string;
  receivedAt: Date | string;
};
const asIso = (value: Date | string): string => new Date(value).toISOString();
const present = (row: RawBatch): Batch => ({
  ...row,
  sentAt: asIso(row.sentAt),
  receivedAt: asIso(row.receivedAt),
});

/** Query-only reporting surface over the immutable AX reception inbox. */
export class PostgresAxInboxReadModel {
  constructor(private readonly sql: Sql) {}

  async read(query: WorkspaceQuery): Promise<AxInboxMonitorDto> {
    const page = query.page ?? 1,
      pageSize = query.pageSize ?? 100;
    const [totals, batches] = await Promise.all([
      this.sql<({ batches: number; records: number } & CatalogComparison)[]>`WITH codes AS (
          SELECT item_code, COUNT(*) AS occurrences FROM ax_inbound_records GROUP BY item_code
        )
        SELECT (SELECT COUNT(*)::int FROM ax_inbound_batches) AS batches,
          (SELECT COALESCE(SUM(record_count),0)::int FROM ax_inbound_batches) AS records,
          COUNT(*)::int AS "distinctCodes",
          COALESCE(SUM(c.occurrences - 1),0)::int AS "repeatedRecords",
          COUNT(p.id)::int AS "matchingCodes",
          COUNT(*) FILTER (WHERE p.id IS NULL)::int AS "missingCodes"
        FROM codes c LEFT JOIN products p ON p.sku = c.item_code`,
      this.sql<
        RawBatch[]
      >`SELECT id::text, external_batch_id AS "externalId", sent_at AS "sentAt", received_at AS "receivedAt", source_system AS "sourceSystem", correlation_id AS "correlationId", status, record_count AS "recordCount" FROM ax_inbound_batches ORDER BY received_at DESC, id DESC LIMIT 50`,
    ]);
    let selected = batches[0];
    if (query.axBatchId) {
      const rows = await this.sql<
        RawBatch[]
      >`SELECT id::text, external_batch_id AS "externalId", sent_at AS "sentAt", received_at AS "receivedAt", source_system AS "sourceSystem", correlation_id AS "correlationId", status, record_count AS "recordCount" FROM ax_inbound_batches WHERE external_batch_id = ${query.axBatchId} LIMIT 1`;
      selected = rows[0];
      if (!selected) throw new NotFoundError('AX inbox batch', query.axBatchId);
    }
    const [records, diagnostics] = selected
      ? await Promise.all([
          this.sql<RawRecord[]>`
            SELECT r.id::text, r.row_number AS "rowNumber", r.item_code AS "itemCode",
              r.supplier_code AS "supplierCode", r.source_modified_at AS "sourceModifiedAt",
              r.payload, p.id IS NOT NULL AS "inCatalog"
            FROM ax_inbound_records r LEFT JOIN products p ON p.sku = r.item_code
            WHERE r.batch_id = ${selected.id}::uuid
            ORDER BY r.row_number LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
          `,
          this.sql<BatchWarnings[]>`
            SELECT contract_warnings AS "contractWarnings", warning_record_count AS "warningRecordCount"
            FROM ax_inbound_batches WHERE id = ${selected.id}::uuid
          `,
        ])
      : [[], []];
    const [summary] = totals;
    if (!summary) throw new Error('Missing AX aggregate row');
    const { batches: totalBatches, records: totalRecords, ...catalogComparison } = summary;
    return {
      totalBatches,
      totalRecords,
      catalogComparison,
      recentBatches: batches.map(present),
      selectedBatch: selected
        ? {
            ...present(selected),
            contractWarnings: diagnostics[0]?.contractWarnings ?? [],
            warningRecordCount: diagnostics[0]?.warningRecordCount ?? 0,
          }
        : null,
      records: records.map((row) => ({
        ...row,
        payload: normalizeAxInboundProduct(row.payload),
        sourceModifiedAt: row.sourceModifiedAt ? asIso(row.sourceModifiedAt) : null,
      })),
      page,
      pageSize,
      catalogApplicationEnabled: false,
    };
  }
}
