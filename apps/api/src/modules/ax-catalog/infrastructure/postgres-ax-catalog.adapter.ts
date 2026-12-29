import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ConflictError,
  DependencyUnavailableError,
  isDomainError,
  newUuid,
  NotFoundError,
} from '@cdr/shared';
import type {
  AxCatalogCommand,
  AxCatalogResponse,
  AxCatalogSettings,
  AxCatalogControl,
  AxCatalogOutcome,
} from '@cdr/contracts';
import type { Sql } from '../../../database/drizzle.client';
import { DATABASE_SQL } from '../../../shared/tokens';
import type { AxCatalogPort, Planner, CatalogInput } from '../domain/ports/ax-catalog.port';
import type { CatalogSnapshot, Template, CatalogPlan } from '../domain/entities/catalog-plan';

type Tx = Parameters<Parameters<Sql['begin']>[1]>[0];
type Control = {
  enabled: boolean;
  revision: number;
  startAt: Date | string | null;
  actor: string | null;
};
type Batch = { id: string; externalId: string; correlationId: string; recordCount: number };
type Result = { outcomes: AxCatalogOutcome[] };
const asControl = ({ enabled, revision, startAt }: Control): AxCatalogControl => ({
  enabled,
  revision,
  startAt: startAt ? new Date(startAt).toISOString() : null,
});

@Injectable()
export class PostgresAxCatalog implements AxCatalogPort {
  constructor(@Inject(DATABASE_SQL) private readonly sql: Sql) {}

  async configure(command: AxCatalogSettings, actor: string) {
    return this.transaction(async (tx) => {
      const previous = await this.control(tx);
      if (command.revision !== previous.revision)
        throw new ConflictError('La configuración cambió. Actualiza la página.');
      if (command.action === 'resume' && !previous.startAt)
        throw new ConflictError('Selecciona desde qué lote iniciar.');
      let startAt = previous.startAt;
      if (command.action === 'from') {
        const [row] = await tx<
          { receivedAt: Date }[]
        >`SELECT received_at AS "receivedAt" FROM ax_inbound_batches WHERE external_batch_id=${command.batchId}`;
        if (!row) throw new NotFoundError('Lote AX', command.batchId);
        startAt = row.receivedAt;
      }
      const [updated] = await tx<
        Control[]
      >`UPDATE ax_catalog_control SET enabled=${command.action !== 'pause'},
       start_at=CASE WHEN ${command.action === 'new'} THEN clock_timestamp() ELSE ${startAt}::timestamptz END,
       revision=revision+1,updated_by=${actor},updated_at=clock_timestamp()
       WHERE id='default' RETURNING enabled,revision,start_at AS "startAt",updated_by AS actor`;
      if (!updated) throw new Error('Missing AX control');
      await tx`INSERT INTO audit_entries(id,resource_type,resource_id,action,actor_id,source,correlation_id,occurred_at,changes)
     VALUES(${newUuid()},'ax_catalog_control','default','updated',${actor},'api',${newUuid()},now(),
     ${JSON.stringify({ catalog: { before: asControl(previous), after: asControl(updated) } })}::jsonb)`;
      return asControl(updated);
    });
  }

  async run(command: AxCatalogCommand, actor: string, plan: Planner) {
    return this.transaction(async (tx) => {
      await this.control(tx);
      const [batch] = await tx<
        Batch[]
      >`SELECT id,external_batch_id AS "externalId", correlation_id AS "correlationId",
     record_count AS "recordCount" FROM ax_inbound_batches WHERE external_batch_id=${command.batchId}`;
      if (!batch) throw new NotFoundError('Lote AX', command.batchId);
      return this.process(tx, batch, actor, plan, command);
    });
  }

  async next(plan: Planner) {
    return this.transaction(async (tx) => {
      // Competing API replicas skip a busy poll instead of queuing the same batch.
      const [lock] = await tx<
        { acquired: boolean }[]
      >`SELECT pg_try_advisory_xact_lock(83451702) AS acquired`;
      if (!lock?.acquired) return false;
      const control = await this.control(tx);
      if (!control.enabled || !control.actor || !control.startAt) return false;
      const [batch] = await tx<
        Batch[]
      >`SELECT b.id,b.external_batch_id AS "externalId",b.correlation_id AS "correlationId",b.record_count AS "recordCount"
     FROM ax_inbound_batches b WHERE b.received_at>=${control.startAt}
     AND NOT EXISTS(SELECT 1 FROM ax_catalog_results r WHERE r.batch_id=b.id)
     ORDER BY b.received_at,b.id LIMIT 1`;
      if (!batch) return false;
      await this.process(tx, batch, control.actor, plan);
      return true;
    });
  }

  private async control(tx: Tx) {
    const [control] = await tx<
      Control[]
    >`SELECT enabled,revision,start_at AS "startAt",updated_by AS actor
   FROM ax_catalog_control WHERE id='default' FOR UPDATE`;
    if (!control) throw new Error('Missing AX control');
    return control;
  }

  private async process(
    tx: Tx,
    batch: Batch,
    actor: string,
    plan: Planner,
    command?: AxCatalogCommand,
  ): Promise<AxCatalogResponse> {
    const records = await tx<
      CatalogInput['records']
    >`SELECT item_code AS sku,payload,source_modified_at AS "modifiedAt",
      EXISTS(SELECT 1 FROM product_identifiers i JOIN products p ON p.id=i.product_id
        WHERE i.type IN ('sku','erp_item_id') AND i.value=r.item_code AND p.sku<>r.item_code) AS "claimed"
     FROM ax_inbound_records r WHERE batch_id=${batch.id} ORDER BY row_number`;
    if (
      !records.length ||
      records.length !== batch.recordCount ||
      records.some((r) => r.sku !== r.payload.codigoArticulo)
    )
      throw new ConflictError('Los registros del lote no coinciden con el recibo de AX.');
    const [done] = await tx<
      Result[]
    >`SELECT outcomes FROM ax_catalog_results WHERE batch_id=${batch.id}`;
    if (done)
      return {
        batchId: batch.externalId,
        applied: true,
        token: null,
        rows: records.map((row, i) => ({ sku: row.sku, ...done.outcomes[i]! })),
      };
    const codes = records.map((r) => r.sku.trim().toUpperCase());
    const products = await tx<
      CatalogSnapshot[]
    >`SELECT p.id,p.sku,p.brand,p.description,p.status, a.template_id AS "templateId",
      v.modified_at AS "modifiedAt",v.fingerprint,v.managed_brand AS "managedBrand",v.managed_description AS "managedDescription",
      ARRAY(SELECT g.code FROM equivalence_group_members m JOIN equivalence_groups g ON g.id=m.group_id WHERE m.product_id=p.id) AS groups,
      COALESCE((SELECT jsonb_object_agg(d.key,jsonb_build_object('value',COALESCE(to_jsonb(c.value_text),to_jsonb(c.value_boolean)),'source',c.source))
       FROM product_attribute_values c JOIN attribute_definitions d ON d.id=c.attribute_definition_id
       WHERE c.product_id=p.id AND d.source_authority='erp'),'{}'::jsonb) AS cells
    FROM products p LEFT JOIN ax_catalog_versions v ON v.product_id=p.id
    LEFT JOIN product_template_assignments a ON a.product_id=p.id
    WHERE upper(btrim(p.sku))=ANY(${codes}::text[]) ORDER BY p.id FOR UPDATE OF p`;
    const templates = await tx<Template[]>`SELECT t.id,c.path,
       COALESCE(jsonb_object_agg(d.key,jsonb_build_object('id',d.id,'type',d.data_type))
       FILTER(WHERE d.id IS NOT NULL),'{}'::jsonb) AS fields
     FROM attribute_templates t JOIN catalog_categories c ON c.id=t.category_id AND c.active
     LEFT JOIN template_attribute_assignments a ON a.template_id=t.id AND a.active
     LEFT JOIN attribute_definitions d ON d.id=a.attribute_definition_id AND d.active AND d.source_authority='erp'
     WHERE t.status='active' AND NOT EXISTS(SELECT 1 FROM catalog_categories child WHERE child.parent_id=c.id)
     GROUP BY t.id,c.path`;
    // Drizzle leaves timestamptz as text on the shared postgres.js pool.
    const plans = plan({
      records: records.map((r) => ({
        ...r,
        modifiedAt: r.modifiedAt ? new Date(r.modifiedAt) : null,
      })),
      products: products.map((p) => ({
        ...p,
        modifiedAt: p.modifiedAt ? new Date(p.modifiedAt) : null,
      })),
      templates,
    });
    const rows = plans.map(({ sku, status, reason }) => ({ sku, status, reason }));
    const token = createHash('sha256')
      .update(JSON.stringify([batch.id, plans]))
      .digest('hex');
    if (command?.action === 'preview')
      return { batchId: batch.externalId, applied: false, token, rows };
    if (command && command.token !== token)
      throw new ConflictError('El catálogo cambió. Genera otra vista previa.');
    await this.persist(tx, batch, actor, plans, !command);
    return { batchId: batch.externalId, applied: true, token: null, rows };
  }

  private async persist(
    tx: Tx,
    batch: Batch,
    actor: string,
    plans: CatalogPlan[],
    automatic: boolean,
  ) {
    const outcomes = plans.map(({ status, reason }) => ({ status, reason }));
    const created = plans.filter((p) => p.status === 'CREADO').length;
    const updated = plans.filter((p) => p.status === 'ACTUALIZADO').length;
    const review = plans.filter((p) => p.reason !== null).length;
    await tx`INSERT INTO ax_catalog_results(batch_id,processed_by,automatic,created_count,updated_count,review_count,outcomes)
     VALUES(${batch.id},${actor},${automatic},${created},${updated},${review},${JSON.stringify(outcomes)}::jsonb)`;
    const changes = plans.flatMap(({ mutation: m, status }) =>
      m
        ? [
            {
              ...m,
              id: m.existingId ?? newUuid(),
              audit: newUuid(),
              identifier: newUuid(),
              erpIdentifier: newUuid(),
              status,
            },
          ]
        : [],
    );
    if (!changes.length) return;
    const payload = JSON.stringify(changes);
    if (created)
      await tx`INSERT INTO products(id,sku,name,brand,description,status)
    SELECT id,sku,name,brand,description,'draft' FROM jsonb_to_recordset(${payload}::jsonb)
      AS i(id uuid,sku text,name text,brand text,description text,status text) WHERE status='CREADO'`;
    if (created)
      await tx`INSERT INTO product_identifiers(id,product_id,type,value)
     SELECT code.key_id,i.id,code.kind,i.sku FROM jsonb_to_recordset(${payload}::jsonb)
      AS i(id uuid,identifier uuid,"erpIdentifier" uuid,sku text,status text)
      CROSS JOIN LATERAL (VALUES (i.identifier,'sku'),(i."erpIdentifier",'erp_item_id')) AS code(key_id,kind)
      WHERE status='CREADO'`;
    if (updated)
      await tx`UPDATE products p SET brand=i.brand,description=i.description,updated_at=now()
    FROM jsonb_to_recordset(${payload}::jsonb) AS i(id uuid,brand text,description text,status text)
    WHERE i.status='ACTUALIZADO' AND p.id=i.id`;
    if (changes.some((c) => c.assign))
      await tx`INSERT INTO product_template_assignments(product_id,template_id)
     SELECT id,assign FROM jsonb_to_recordset(${payload}::jsonb) AS i(id uuid,assign uuid)
     WHERE assign IS NOT NULL`;
    const cells = changes.flatMap((c) =>
      c.cells.map((cell) => ({
        id: c.id,
        definition: cell.definition,
        label: typeof cell.value === 'string' ? cell.value : null,
        flag: typeof cell.value === 'boolean' ? cell.value : null,
      })),
    );
    if (cells.length) {
      const written =
        await tx`INSERT INTO product_attribute_values(product_id,attribute_definition_id,value_text,value_boolean,source)
    SELECT id,definition,label,flag,'erp' FROM jsonb_to_recordset(${JSON.stringify(cells)}::jsonb) AS i(id uuid,definition uuid,label text,flag boolean)
    ON CONFLICT(product_id,attribute_definition_id) DO UPDATE SET
      value_text=excluded.value_text,value_boolean=excluded.value_boolean,value_number=NULL,value_date=NULL,value_json=NULL,
      deleted_at=NULL,version=product_attribute_values.version+1, valid_from=now(),source='erp',confidence=1
    WHERE product_attribute_values.source='erp'`;
      if (written.count !== cells.length)
        throw new ConflictError('Cambió el origen de un atributo. Revisa el lote.');
    }
    await tx`INSERT INTO ax_catalog_versions(product_id,batch_id,modified_at,fingerprint,managed_brand,managed_description)
    SELECT id,${batch.id}::uuid,"modifiedAt",fingerprint,"managedBrand","managedDescription"
     FROM jsonb_to_recordset(${payload}::jsonb)
     AS i(id uuid,"modifiedAt" timestamptz,fingerprint text,"managedBrand" text,"managedDescription" text)
     ON CONFLICT(product_id) DO UPDATE SET batch_id=excluded.batch_id,modified_at=excluded.modified_at,
     fingerprint=excluded.fingerprint,managed_brand=excluded.managed_brand,managed_description=excluded.managed_description`;
    if (created + updated)
      await tx`INSERT INTO audit_entries(id,resource_type,resource_id,action,actor_id,source,correlation_id,occurred_at,changes)
    SELECT audit,'product',id,'imported',${actor},'ax:catalog',${batch.correlationId},now(),
      changes || jsonb_build_object('axBatch',jsonb_build_object('after',${batch.externalId}::text))
    FROM jsonb_to_recordset(${payload}::jsonb) AS i(id text,audit uuid,changes jsonb,status text)
    WHERE status IN ('CREADO','ACTUALIZADO')`;
  }

  private async transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return (await this.sql.begin('isolation level serializable', work)) as T;
    } catch (error) {
      if (isDomainError(error)) throw error;
      if (
        error instanceof Error &&
        'code' in error &&
        ['40001', '23505', '40P01'].includes(String(error.code))
      )
        throw new ConflictError('Hubo un cambio concurrente. Vuelve a consultar el lote.');
      throw new DependencyUnavailableError('ax-catalog', error);
    }
  }
}
