import {
  normalizeAxInboundProduct,
  type AxInboundProduct,
  type AxInboxMonitorDto,
  type WorkspaceQuery,
} from '@cdr/contracts';
import { NotFoundError } from '@cdr/shared';
import type { Sql } from '../../../database/drizzle.client';
import { planAxFields } from '../../ax-integration/domain/entities/ax-field-plan';

type Batch = AxInboxMonitorDto['recentBatches'][number];
type AxInboxRecord = AxInboxMonitorDto['records'][number];
type CatalogComparison = NonNullable<AxInboxMonitorDto['catalogComparison']>;
type RawRecord = Omit<AxInboxRecord, 'sourceModifiedAt' | 'payload'> & {
  sourceModifiedAt: Date | string | null;
  payload: AxInboundProduct;
  populatedKeys: string[];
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
  application: row.application
    ? { ...row.application, processedAt: asIso(row.application.processedAt) }
    : null,
  sentAt: asIso(row.sentAt),
  receivedAt: asIso(row.receivedAt),
});

/** Query-only reporting surface over the immutable AX reception inbox. */
export class PostgresAxInboxReadModel {
  constructor(private readonly sql: Sql) {}

  async read(query: WorkspaceQuery): Promise<AxInboxMonitorDto> {
    const page = query.page ?? 1,
      pageSize = query.pageSize ?? 100;
    const [totals, batches, controls] = await Promise.all([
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
      >`SELECT id::text, external_batch_id AS "externalId", sent_at AS "sentAt", received_at AS "receivedAt", source_system AS "sourceSystem", correlation_id AS "correlationId", status, record_count AS "recordCount"  , (SELECT jsonb_build_object('created',res.created_count,'updated',res.updated_count,'review',res.review_count,'processedAt',res.processed_at)
       FROM ax_catalog_results res WHERE res.batch_id=ax_inbound_batches.id) AS application
       FROM ax_inbound_batches ORDER BY received_at DESC, id DESC LIMIT 50`,
      this.sql<
        { enabled: boolean; revision: number; startAt: Date | string | null }[]
      >`SELECT enabled,revision,start_at AS "startAt" FROM ax_catalog_control WHERE id='default'`,
    ]);
    let selected = batches[0];
    if (query.axBatchId) {
      const rows = await this.sql<
        RawBatch[]
      >`SELECT id::text, external_batch_id AS "externalId", sent_at AS "sentAt", received_at AS "receivedAt", source_system AS "sourceSystem", correlation_id AS "correlationId", status, record_count AS "recordCount"  , (SELECT jsonb_build_object('created',res.created_count,'updated',res.updated_count,'review',res.review_count,'processedAt',res.processed_at)
       FROM ax_catalog_results res WHERE res.batch_id=ax_inbound_batches.id) AS application
       FROM ax_inbound_batches WHERE external_batch_id = ${query.axBatchId} LIMIT 1`;
      selected = rows[0];
      if (!selected) throw new NotFoundError('AX inbox batch', query.axBatchId);
    }
    const [records, diagnostics] = selected
      ? await Promise.all([
          this.sql<RawRecord[]>`
            SELECT r.id::text, r.row_number AS "rowNumber", r.item_code AS "itemCode",
              r.supplier_code AS "supplierCode", r.source_modified_at AS "sourceModifiedAt",
              r.payload,res.outcomes->(r.row_number-1) AS outcome, p.id IS NOT NULL AS "inCatalog",
              ARRAY(
                SELECT d.key FROM product_attribute_values v
                JOIN attribute_definitions d ON d.id = v.attribute_definition_id
                WHERE v.product_id = p.id AND v.deleted_at IS NULL AND (
                  NULLIF(btrim(v.value_text), '') IS NOT NULL OR v.value_number IS NOT NULL
                  OR v.value_boolean IS NOT NULL OR v.value_date IS NOT NULL
                  OR NULLIF(v.value_json, 'null'::jsonb) IS NOT NULL
                )
                UNION ALL SELECT 'marca' WHERE NULLIF(btrim(p.brand), '') IS NOT NULL
                UNION ALL SELECT 'descripcion' WHERE NULLIF(btrim(p.description), '') IS NOT NULL
                UNION ALL SELECT 'codigo_unificador' WHERE EXISTS (
                  SELECT 1 FROM equivalence_group_members m WHERE m.product_id = p.id
                )
              ) AS "populatedKeys"
            FROM ax_inbound_records r LEFT JOIN products p ON p.sku = r.item_code
            LEFT JOIN ax_catalog_results res ON res.batch_id=r.batch_id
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
      records: records.map(({ populatedKeys, ...row }) => {
        const payload = normalizeAxInboundProduct(row.payload);
        const { missingFields, preservedFields } = planAxFields(payload, new Set(populatedKeys));
        return {
          ...row,
          payload,
          missingFields,
          preservedFields,
          sourceModifiedAt: row.sourceModifiedAt ? asIso(row.sourceModifiedAt) : null,
        };
      }),
      page,
      pageSize,
      catalogApplicationEnabled: controls[0]?.enabled ?? false,
      catalogControl: {
        enabled: controls[0]?.enabled ?? false,
        revision: controls[0]?.revision ?? 0,
        startAt: controls[0]?.startAt ? asIso(controls[0].startAt) : null,
      },
    };
  }
}
