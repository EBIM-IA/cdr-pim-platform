import { ModulePolicyUseCase } from '../../src/modules/identity/application/module-policy.use-case';
import { PostgresModulePolicyAdapter } from '../../src/modules/identity/infrastructure/postgres-module-policy.adapter';
import { loadApiEnv } from '@cdr/config';
import { FixedClock } from '@cdr/shared';
import { workspaceSchema, workspaceSlugSchema } from '@cdr/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PostgresWorkspaceReadModel } from '../../src/modules/workspaces/infrastructure/postgres-workspace-read-model';
import { ListProductCatalogsUseCase } from '../../src/modules/product-catalogs/application/manage-product-catalogs.use-cases';
import { DrizzleProductCatalogRepository } from '../../src/modules/product-catalogs/infrastructure/persistence/drizzle-product-catalog.repository';
import type { ProductCatalogQueryPort } from '../../src/modules/product-catalogs/domain/ports/product-catalog-query.port';
import {
  Role,
  capabilitiesForRole,
  type AuthenticatedActor,
} from '../../src/modules/identity/domain/entities/role';
import { type TestDatabase, createTestDatabase, testDatabaseUrl } from './database.helper';

const PRODUCT_ID = '10000000-0000-4000-8000-000000000001';
const GROUP_ID = '20000000-0000-4000-8000-000000000001';
const CATEGORY_ID = '30000000-0000-4000-8000-000000000001';
const TEMPLATE_ID = '40000000-0000-4000-8000-000000000001';
const ATTRIBUTE_ID = '50000000-0000-4000-8000-000000000001';
const ASSET_ID = '55000000-0000-4000-8000-000000000001';
const APPLICATION_ID = '60000000-0000-4000-8000-000000000001';
const HOMOLOG_ID = '70000000-0000-4000-8000-000000000001';
const BATCH_ID = '80000000-0000-4000-8000-000000000001';
const AUDIT_ATTRIBUTE_ID = '90000000-0000-4000-8000-000000000001';
const AUDIT_APPLICATION_ID = '90000000-0000-4000-8000-000000000002';
const AUDIT_NOVEMBER_ID = '90000000-0000-4000-8000-000000000003';
const AUDIT_CHANGE_ID = '91000000-0000-4000-8000-000000000001';

const actor: AuthenticatedActor = {
  id: 'integration-viewer',
  email: 'viewer@casadelruliman.com',
  roles: [Role.Viewer],
};

describe('PostgresWorkspaceReadModel', () => {
  let database: TestDatabase;
  let readModel: PostgresWorkspaceReadModel;
  let catalogQuery: ProductCatalogQueryPort;
  let env: ReturnType<typeof loadApiEnv>;

  beforeAll(async () => {
    database = await createTestDatabase();
    env = loadApiEnv({
      NODE_ENV: 'test',
      APP_ENV: 'test',
      DATABASE_URL: testDatabaseUrl(),
      AUTH_MODE: 'local',
      AUTH_LOCAL_USER_ID: 'integration-viewer',
      AUTH_LOCAL_EMAIL: actor.email,
      AUTH_LOCAL_PASSWORD: 'integration-local-password',
      AUTH_LOCAL_ROLES: 'VIEWER',
      JWT_ACCESS_SECRET: 'integration-test-access-secret-32-chars',
      QUEUE_DRIVER: 'memory',
      STORAGE_DRIVER: 'memory',
      AI_PROVIDER: 'fake',
    });
    catalogQuery = new ListProductCatalogsUseCase(
      new DrizzleProductCatalogRepository(database.db),
      new FixedClock(new Date('2026-10-23T12:00:00.000Z')),
    );
    readModel = new PostgresWorkspaceReadModel(
      database.sql,
      env,
      catalogQuery,
      new ModulePolicyUseCase(new PostgresModulePolicyAdapter(database.sql)),
    );
  });

  beforeEach(async () => {
    await database.truncateAll();
    await database.sql`
      INSERT INTO products (id, sku, name, description, brand, status)
      VALUES (${PRODUCT_ID}, 'SKU-001', 'Rodamiento de prueba', NULL, NULL, 'in_review')
    `;
    await database.sql`
      INSERT INTO equivalence_groups (id, code, name, kind)
      VALUES (${GROUP_ID}, 'UNIF-001', 'Grupo de prueba', 'interchange')
    `;
    await database.sql`
      INSERT INTO equivalence_group_members (group_id, product_id, role)
      VALUES (${GROUP_ID}, ${PRODUCT_ID}, 'member')
    `;
    await database.sql`
      INSERT INTO catalog_categories (id, slug, name, path, position)
      VALUES (${CATEGORY_ID}, 'rodamientos', 'Rodamientos', 'rodamientos', 1)
    `;
    await database.sql`
      INSERT INTO attribute_templates (id, category_id, variant_key, name, version, status)
      VALUES (${TEMPLATE_ID}, ${CATEGORY_ID}, '22.1', 'Rodamiento', 1, 'active')
    `;
    await database.sql`
      INSERT INTO attribute_definitions (id, key, label, data_type, unit, source_authority)
      VALUES (${ATTRIBUTE_ID}, 'diametro_interior', 'Diámetro interior', 'measurement', 'mm', 'pim')
    `;
    await database.sql`
      INSERT INTO template_attribute_assignments (
        template_id, attribute_definition_id, position, required, replicable, active
      ) VALUES (${TEMPLATE_ID}, ${ATTRIBUTE_ID}, 1, true, true, true)
    `;
    await database.sql`
      INSERT INTO product_template_assignments (product_id, template_id)
      VALUES (${PRODUCT_ID}, ${TEMPLATE_ID})
    `;
    await database.sql`
      INSERT INTO template_asset_requirements (template_id, type_code, required, active)
      VALUES (${TEMPLATE_ID}, 'FT', true, true)
    `;
    await database.sql`
      INSERT INTO group_applications (
        id, equivalence_group_id, vehicle_type, make, model, year_from, year_to, active, source, verification_status
      ) VALUES (${APPLICATION_ID}, ${GROUP_ID}, 'AUTOMOTRIZ', 'Toyota', 'Corolla', 2014, 2018, true, 'manual', 'verified')
    `;
    await database.sql`
      INSERT INTO external_homologs (
        id, equivalence_group_id, external_code, external_brand, active, approval_status, source
      ) VALUES (${HOMOLOG_ID}, ${GROUP_ID}, 'ALT-001', 'WAGNER', true, 'approved', 'manual')
    `;
    await database.sql`
      INSERT INTO import_batches (
        id, target, format, status, idempotency_key, payload_hash, created_by,
        total_rows, valid_rows, invalid_rows
      ) VALUES (${BATCH_ID}, 'applications', 'json', 'confirmed', 'workspace-test', 'hash', ${actor.id}, 2, 1, 1)
    `;
  });

  afterAll(async () => {
    await database?.close();
  });

  it('projects original file identity and global import metrics beyond the latest hundred batches', async () => {
    const legacy = await readModel.read('imports', actor);
    expect(legacy.rows[0]?.values).toMatchObject({
      originalFileName: null,
      sourceFileFormat: null,
    });
    await database.sql`UPDATE import_batches SET created_at='2020-01-01T00:00:00Z' WHERE id=${BATCH_ID}`;
    await database.sql`
      INSERT INTO import_batches (
        id,target,format,status,idempotency_key,payload_hash,created_by,total_rows,valid_rows,invalid_rows,
        original_file_name,source_file_format,created_at
      ) SELECT
        ('81000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'homologs','json',
        CASE WHEN n=1 THEN 'confirmed' WHEN n=2 THEN 'processing' ELSE 'previewed' END,
        'file-metadata-workspace-' || n,'hash','admin',5,3,2,
        CASE WHEN n=1 THEN 'Catálogo original.csv' ELSE NULL END,
        CASE WHEN n=1 THEN 'csv' ELSE NULL END,
        CASE WHEN n=3 THEN '2019-01-01T00:00:00Z'::timestamptz ELSE now() END
      FROM generate_series(1,101) AS n
    `;
    await database.sql`
      INSERT INTO import_executions (batch_id,status,actor,total_rows)
      VALUES ('81000000-0000-4000-8000-000000000003','queued',${JSON.stringify(actor)}::jsonb,5)
    `;
    const result = workspaceSchema.parse(await readModel.read('imports', actor));
    expect(result.rows).toHaveLength(100);
    expect(result.totalRows).toBe(102);
    expect(result.rows.find((row) => row.id.endsWith('000000000003'))).toBeUndefined();
    expect(result.rows.find((row) => row.id.endsWith('000000000001'))?.values).toMatchObject({
      originalFileName: 'Catálogo original.csv',
      sourceFileFormat: 'csv',
    });
    expect(result.columns).toContainEqual({
      key: 'sourceFileFormat',
      label: 'Formato',
      type: 'text',
    });
    expect(result.metrics.find((metric) => metric.key === 'applied-rows')?.value).toBe(4);
    expect(result.metrics.find((metric) => metric.key === 'processing')?.value).toBe(2);
    expect(result.metrics.find((metric) => metric.key === 'invalid-rows')?.value).toBe(203);
  });

  it('reports actual missing assets, open duplicate alerts and distinct source conflicts for dashboard indicators', async () => {
    await database.sql`INSERT INTO quality_review_items (id,kind,status,product_id,version,data,created_at,updated_at) VALUES ('a0000000-0000-4000-8000-000000000001','duplicate','pending',${PRODUCT_ID},1,'{}'::jsonb,now(),now())`;
    await database.sql`INSERT INTO quality_review_items (id,kind,status,product_id,version,data,created_at,updated_at) VALUES ('a0000000-0000-4000-8000-000000000002','attribute','pending',${PRODUCT_ID},1,'{"candidates":[{"value":"A"},{"value":"B"}]}'::jsonb,now(),now())`;
    const result = await readModel.read('reports', actor);
    for (const key of [
      'duplicates',
      'without-image',
      'without-technical-sheet',
      'source-conflicts',
    ])
      expect(result.metrics.find((metric) => metric.key === key)?.value).toBe(1);
    expect(
      result.reportIndicators?.find((indicator) => indicator.key === 'duplicates')?.value,
    ).toBe(1);
    await database.sql`UPDATE quality_review_items SET status='approved' WHERE kind IN ('duplicate','attribute')`;
    const decided = await readModel.read('reports', actor);
    expect(decided.metrics.find((metric) => metric.key === 'duplicates')?.value).toBe(0);
    expect(decided.metrics.find((metric) => metric.key === 'source-conflicts')?.value).toBe(0);
  });
  it('returns a contract-valid projection for every web workspace', async () => {
    const projections = await Promise.all(
      workspaceSlugSchema.options.map((slug) => readModel.read(slug, actor)),
    );

    expect(projections).toHaveLength(12);
    for (const projection of projections) {
      expect(() => workspaceSchema.parse(projection)).not.toThrow();
    }
  });

  it('rolls product counts up to real root categories across leaves and template variants', async () => {
    const branchId = '30000000-0000-4000-8000-000000000002';
    const leafId = '30000000-0000-4000-8000-000000000003';
    const secondLeafId = '30000000-0000-4000-8000-000000000004';
    const emptyRootId = '30000000-0000-4000-8000-000000000005';
    const inactiveLeafId = '30000000-0000-4000-8000-000000000006';
    const variantTemplateId = '40000000-0000-4000-8000-000000000002';
    const secondTemplateId = '40000000-0000-4000-8000-000000000003';
    const inactiveTemplateId = '40000000-0000-4000-8000-000000000004';
    const secondProductId = '10000000-0000-4000-8000-000000000002';
    const thirdProductId = '10000000-0000-4000-8000-000000000003';
    const inactiveProductId = '10000000-0000-4000-8000-000000000004';
    await database.sql`
      INSERT INTO catalog_categories (id, parent_id, slug, name, path, active)
      VALUES
        (${branchId}, ${CATEGORY_ID}, 'bolas', 'De bolas', 'rodamientos/bolas', true),
        (${leafId}, ${branchId}, 'rigidos', 'Rígidos', 'rodamientos/bolas/rigidos', true),
        (${secondLeafId}, ${branchId}, 'axiales', 'Axiales', 'rodamientos/bolas/axiales', true),
        (${emptyRootId}, NULL, 'frenos', 'Frenos', 'frenos', true),
        (${inactiveLeafId}, ${branchId}, 'inactivos', 'Inactivos', 'rodamientos/bolas/inactivos', false)
    `;
    await database.sql`
      UPDATE attribute_templates SET category_id = ${leafId} WHERE id = ${TEMPLATE_ID}
    `;
    await database.sql`
      INSERT INTO attribute_templates (id, category_id, variant_key, name, version, status)
      VALUES
        (${variantTemplateId}, ${leafId}, '22.2', 'Segunda variante', 1, 'active'),
        (${secondTemplateId}, ${secondLeafId}, '23', 'Axial', 1, 'active'),
        (${inactiveTemplateId}, ${inactiveLeafId}, '24', 'No vigente', 1, 'active')
    `;
    await database.sql`
      INSERT INTO products (id, sku, name, status)
      VALUES
        (${secondProductId}, 'SKU-002', 'Segunda variante', 'in_review'),
        (${thirdProductId}, 'SKU-003', 'Otra hoja', 'in_review'),
        (${inactiveProductId}, 'SKU-004', 'Categoría inactiva', 'in_review')
    `;
    await database.sql`
      INSERT INTO product_template_assignments (product_id, template_id)
      VALUES
        (${secondProductId}, ${variantTemplateId}),
        (${thirdProductId}, ${secondTemplateId}),
        (${inactiveProductId}, ${inactiveTemplateId})
    `;

    const reports = await readModel.read('reports', actor, { report: 'summary' });
    const categories = reports.rows.filter((row) => row.values.section === 'Categoría');

    expect(categories).toEqual([
      {
        id: `category:${CATEGORY_ID}`,
        values: {
          section: 'Categoría',
          indicator: 'Rodamientos',
          value: 3,
        },
      },
      {
        id: `category:${emptyRootId}`,
        values: {
          section: 'Categoría',
          indicator: 'Frenos',
          value: 0,
        },
      },
    ]);
    expect(() => workspaceSchema.parse(reports)).not.toThrow();
  });

  it('reads live PDF catalogs through the published query port and exposes only allowed actions', async () => {
    await database.sql`
      INSERT INTO product_catalogs (id,title,description,valid_from,file_name,file_size,object_key,created_by,created_at,updated_by,updated_at)
      VALUES ('51000000-0000-4000-8000-000000000001','Catálogo real de prueba','Metadatos persistidos','2026-01-01','catalogo.pdf',100,'product-catalogs/workspace-test.pdf',${JSON.stringify({ id: actor.id, email: actor.email })}::jsonb,now(),${JSON.stringify({ id: actor.id, email: actor.email })}::jsonb,now())
    `;
    const catalogs = await readModel.read('catalogs', actor);

    expect(() => workspaceSchema.parse(catalogs)).not.toThrow();
    expect(catalogs.operationalStatus).toBe('operational');
    expect(catalogs.rows).toEqual([
      expect.objectContaining({
        values: expect.objectContaining({
          title: 'Catálogo real de prueba',
          fileName: 'catalogo.pdf',
          status: 'Vigente',
        }),
      }),
    ]);
    expect(catalogs.totalRows).toBe(1);
    expect(catalogs.metrics).toContainEqual({
      key: 'catalogs',
      label: 'Catálogos registrados',
      value: 1,
      format: 'integer',
    });
    expect(catalogs.actions.some((action) => action.id === 'share-catalog')).toBe(false);
    expect(catalogs.actions.some((action) => action.id === 'upload-catalog')).toBe(false);
    const purchasing = await readModel.read('catalogs', { ...actor, roles: [Role.Purchasing] });
    expect(
      purchasing.actions.some(
        (action) => action.id === 'upload-catalog' || action.id === 'share-catalog',
      ),
    ).toBe(false);
    const editable = await readModel.read('catalogs', { ...actor, roles: [Role.Administrator] });
    expect(editable.actions).toContainEqual(
      expect.objectContaining({ id: 'upload-catalog', availability: 'supported' }),
    );
  });

  it('reports the local AX mock honestly without treating it as the production adapter', async () => {
    const integrations = await readModel.read('integrations', actor);

    expect(() => workspaceSchema.parse(integrations)).not.toThrow();
    expect(integrations.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'ax',
          values: expect.objectContaining({
            configured: false,
            state: 'Recepción deshabilitada en este entorno',
            dependency: expect.stringContaining('Los artículos nuevos se crean en borrador'),
          }),
        }),
        expect.objectContaining({
          id: 'ax-mock',
          values: expect.objectContaining({
            configured: false,
            state: expect.stringContaining('Deshabilitado por defecto'),
          }),
        }),
        expect.objectContaining({
          id: 'ecommerce-images',
          values: expect.objectContaining({
            configured: false,
            state: 'Configuración pendiente',
            dependency: expect.stringContaining('credencial de Narviz'),
          }),
        }),
        expect.objectContaining({
          id: 'ecommerce-catalog',
          values: expect.objectContaining({
            configured: false,
            state: 'Pendiente de habilitar en QAS',
            dependency: expect.stringContaining('primera carga de Sismetic'),
          }),
        }),
        expect.objectContaining({
          id: 'tecdoc',
          values: expect.objectContaining({
            configured: false,
            state: 'Sin conexión',
            dependency: expect.stringContaining('licencia'),
          }),
        }),
      ]),
    );
    expect(integrations.axInbox?.catalogControl).toMatchObject({ enabled: false, startAt: null });
    expect(integrations.actions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'receive-ax-mock-batch',
          availability: 'blocked',
        }),
        expect.objectContaining({ id: 'publish-prestashop', availability: 'blocked' }),
        expect.objectContaining({ id: 'query-tecdoc', availability: 'blocked' }),
      ]),
    );
  });

  it('reports the Narviz bridge configuration separately from PrestaShop publication', async () => {
    const token = 'fixture-token';
    const baseUrl = 'https://store.example.test/pim-bridge/v1';
    const configured = new PostgresWorkspaceReadModel(
      database.sql,
      { ...env, ECOMMERCE_IMAGES_BASE_URL: baseUrl, ECOMMERCE_IMAGES_TOKEN: token },
      catalogQuery,
      new ModulePolicyUseCase(new PostgresModulePolicyAdapter(database.sql)),
    );

    const integrations = await configured.read('integrations', actor);

    expect(integrations.rows.map((row) => row.id)).not.toContain('orders');

    expect(integrations.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'ecommerce-images',
          values: expect.objectContaining({
            configured: true,
            state: 'Configurado para consultar',
            dependency: null,
          }),
        }),
        expect.objectContaining({
          id: 'prestashop',
          values: expect.objectContaining({ configured: false, state: 'Sin conexión' }),
        }),
      ]),
    );
    expect(JSON.stringify(integrations)).not.toContain(token);
    expect(JSON.stringify(integrations)).not.toContain(baseUrl);
  });

  it('publishes the provisional AX receiver only when local mock mode is explicit', async () => {
    const localMock = new PostgresWorkspaceReadModel(
      database.sql,
      loadApiEnv({
        NODE_ENV: 'test',
        APP_ENV: 'test',
        DATABASE_URL: testDatabaseUrl(),
        AUTH_MODE: 'local',
        AUTH_LOCAL_USER_ID: 'integration-viewer',
        AUTH_LOCAL_EMAIL: actor.email,
        AUTH_LOCAL_PASSWORD: 'integration-local-password',
        AUTH_LOCAL_ROLES: 'VIEWER',
        JWT_ACCESS_SECRET: 'integration-test-access-secret-32-chars',
        AX_MOCK_MODE: 'local',
        AX_MOCK_SHARED_SECRET: 'integration-ax-mock-secret-32-chars',
        QUEUE_DRIVER: 'memory',
        STORAGE_DRIVER: 'memory',
        AI_PROVIDER: 'fake',
      }),
      catalogQuery,
      new ModulePolicyUseCase(new PostgresModulePolicyAdapter(database.sql)),
    );

    const integrations = await localMock.read('integrations', actor);

    expect(integrations.rows).toContainEqual(
      expect.objectContaining({
        id: 'ax-mock',
        values: expect.objectContaining({ configured: true }),
      }),
    );
    expect(integrations.actions).toContainEqual({
      id: 'receive-ax-mock-batch',
      label: 'Recibir lote en mock AX',
      availability: 'supported',
      method: 'POST',
      endpoint: '/api/v1/integrations/ax/mock/batches',
    });
  });

  it('uses persisted catalog and equivalence data without inventing missing capabilities', async () => {
    const [
      equivalences,
      quality,
      publication,
      reports,
      templates,
      applications,
      imports,
      categories,
    ] = await Promise.all([
      readModel.read('equivalences', actor),
      readModel.read('quality', actor),
      readModel.read('publication', actor),
      readModel.read('reports', actor),
      readModel.read('templates', actor),
      readModel.read('applications', actor),
      readModel.read('imports', actor),
      readModel.read('categories', actor),
    ]);

    expect(equivalences.rows[0]?.values).toMatchObject({
      code: 'UNIF-001',
      members: 1,
      skus: 'SKU-001',
    });
    expect(quality.totalRows).toBe(1);
    expect(quality.rows[0]?.values.findings).toContain('Diámetro interior');
    expect(quality.rows[0]?.values.findings).toContain('Ficha técnica (FT)');
    expect(publication.totalRows).toBe(1);
    expect(publication.operationalStatus).toBe('partial');
    expect(publication.rows[0]?.values).toMatchObject({
      category: 'Rodamientos',
      template: 'Rodamiento',
      eligibility: 'Requisitos incompletos',
      missing: expect.stringContaining('Diámetro interior'),
    });
    expect(publication.actions).toContainEqual(
      expect.objectContaining({
        id: 'configure-publication-fields',
        availability: 'supported',
      }),
    );
    expect(reports.metrics).toContainEqual({
      key: 'products',
      label: 'Productos',
      value: 1,
      format: 'integer',
    });
    expect(reports.operationalStatus).toBe('partial');
    expect(reports.metrics).toEqual(
      expect.arrayContaining([
        {
          key: 'affected-products',
          label: 'Productos con hallazgos',
          value: 1,
          format: 'integer',
        },
        {
          key: 'active-templates',
          label: 'Plantillas activas',
          value: 1,
          format: 'integer',
        },
      ]),
    );
    expect(reports.rows).toContainEqual(
      expect.objectContaining({
        values: {
          section: 'Categoría',
          indicator: 'Rodamientos',
          value: 1,
        },
      }),
    );
    expect(reports.actions).toContainEqual(
      expect.objectContaining({
        id: 'refresh',
        availability: 'supported',
        endpoint: '/api/v1/workspaces/reports?report=summary',
      }),
    );
    expect(templates.operationalStatus).toBe('operational');
    expect(templates.rows[0]?.values).toMatchObject({
      category: 'Rodamientos',
      attributes: 1,
      replicable: 1,
    });
    expect(applications.rows[0]?.values).toMatchObject({
      unifiedCode: 'UNIF-001',
      make: 'Toyota',
      model: 'Corolla',
      status: 'Activo',
    });
    expect(equivalences.metrics).toContainEqual({
      key: 'eligible-homologs',
      label: 'Activos y aprobados',
      value: 1,
      format: 'integer',
    });
    expect(imports.rows[0]?.values).toMatchObject({
      target: 'applications',
      status: 'confirmed',
      totalRows: 2,
      invalidRows: 1,
    });
    expect(categories.rows).toContainEqual(
      expect.objectContaining({
        values: { dimension: 'Categoría', value: 'Rodamientos', products: 1 },
      }),
    );
  });

  it('projects the three PIM report formats without inventing a historical baseline', async () => {
    await database.sql`
      INSERT INTO product_attribute_values (
        product_id, attribute_definition_id, value_number, source, confidence, version
      ) VALUES (${PRODUCT_ID}, ${ATTRIBUTE_ID}, 25, 'manual', 1, 1)
    `;
    await database.sql`
      INSERT INTO audit_entries (
        id, resource_type, resource_id, action, actor_id, source, correlation_id,
        occurred_at, changes
      ) VALUES
        (
          ${AUDIT_ATTRIBUTE_ID}, 'product', ${PRODUCT_ID}, 'updated', ${actor.id}, 'api',
          'report-attribute-change', '2026-10-10T12:00:00.000Z',
          '{"diametro_interior":{"before":20,"after":25}}'::jsonb
        ),
        (
          ${AUDIT_APPLICATION_ID}, 'group_application', ${APPLICATION_ID}, 'updated',
          ${actor.id}, 'api', 'report-application-change', '2026-10-11T12:00:00.000Z',
          '{}'::jsonb
        ),
        (
          ${AUDIT_NOVEMBER_ID}, 'product', ${PRODUCT_ID}, 'updated', ${actor.id}, 'api',
          'report-november-change', '2026-11-02T12:00:00.000Z', '{}'::jsonb
        )
    `;
    await database.sql`
      INSERT INTO audit_change_items (
        id, audit_entry_id, field_name, before_value, after_value, previous_value_valid_from
      ) VALUES (
        ${AUDIT_CHANGE_ID}, ${AUDIT_ATTRIBUTE_ID}, 'diametro_interior', '20'::jsonb, '25'::jsonb,
        '2026-09-01T12:00:00.000Z'
      )
    `;

    const [attributes, general, period] = await Promise.all([
      readModel.read('reports', actor, { report: 'attribute_changes' }),
      readModel.read('reports', actor, { report: 'general_results' }),
      readModel.read('reports', actor, { report: 'period_results' }),
    ]);

    expect(attributes.columns.map((column) => column.label)).toEqual([
      'Código artículo',
      'Código Unificador',
      'Categoría',
      'Completitud %',
      'Obligatorios faltantes',
      'Opcionales faltantes',
      'Campo',
      'Valor anterior',
      'Valor nuevo',
      'Fecha anterior',
      'Fecha nueva',
      'Origen',
      'Actor',
      'Motivo',
    ]);
    expect(attributes.rows[0]?.values).toMatchObject({
      sku: 'SKU-001',
      unifiedCode: 'UNIF-001',
      category: 'Rodamientos',
      completeness: 50,
      requiredMissing: 1,
      field: 'Diámetro interior',
      before: '20',
      after: '25',
      actor: actor.id,
      reason: null,
    });

    expect(general.columns.map((column) => column.label)).toEqual([
      'Código artículo',
      'Código Unificador',
      'Categoría',
      'Completitud %',
      'Obligatorios faltantes',
      'Opcionales faltantes',
      'Aplicaciones anteriores',
      'Aplicaciones actuales',
      'OEM anteriores',
      'OEM actuales',
      'Homólogos anteriores',
      'Homólogos actuales',
      'Atributos actualizados anteriores',
      'Atributos actualizados actuales',
    ]);
    expect(general.rows[0]?.values).toMatchObject({
      sku: 'SKU-001',
      previousApplications: null,
      currentApplications: 1,
      previousOem: null,
      currentOem: 0,
      previousHomologs: null,
      currentHomologs: 1,
      previousAttributes: null,
      currentAttributes: 1,
    });

    expect(period.rows).toHaveLength(14);
    expect(period.rows[9]?.values).toEqual({
      month: 'OCTUBRE',
      year_2024: null,
      year_2025: null,
      year_2026: 1,
    });
    expect(period.rows[10]?.values).toEqual({
      month: 'NOVIEMBRE',
      year_2024: null,
      year_2025: null,
      year_2026: 1,
    });
    expect(period.rows[12]?.values.year_2026).toBe(1);
    expect(period.rows[13]?.values.year_2026).toBe(2);
    expect(period.notices).toContainEqual(
      expect.objectContaining({ id: 'period-report-definition' }),
    );
  });

  it('improves completeness and publication eligibility after the required asset is uploaded', async () => {
    await database.sql`
      INSERT INTO product_attribute_values (
        product_id, attribute_definition_id, value_number, source, confidence, version
      ) VALUES (${PRODUCT_ID}, ${ATTRIBUTE_ID}, 25, 'manual', 1, 1)
    `;

    const [beforeQuality, beforePublication, beforeReports] = await Promise.all([
      readModel.read('quality', actor),
      readModel.read('publication', actor),
      readModel.read('reports', actor),
    ]);

    expect(beforeQuality.totalRows).toBe(1);
    expect(beforeQuality.metrics).toContainEqual({
      key: 'completion',
      label: 'Completitud media (%)',
      value: 50,
      format: 'integer',
    });
    expect(beforePublication.metrics).toContainEqual({
      key: 'publishable',
      label: 'Elegibilidad base',
      value: 0,
      format: 'integer',
    });
    expect(beforePublication.rows[0]?.values).toMatchObject({
      eligibility: 'Requisitos incompletos',
      missing: 'Ficha técnica (FT)',
    });
    expect(beforeReports.metrics).toContainEqual({
      key: 'completion',
      label: 'Completitud media (%)',
      value: 50,
      format: 'integer',
    });

    // This row represents the metadata committed by the product-asset upload flow. No workbook
    // seed ever creates it on behalf of the product.
    await database.sql`
      INSERT INTO product_assets (
        id, product_id, kind, type_code, original_filename, object_key, bucket, mime_type,
        size_bytes, checksum_sha256, source, uploaded_by
      ) VALUES (
        ${ASSET_ID}, ${PRODUCT_ID}, 'document', 'FT', 'SKU-001__FT.pdf',
        'products/SKU-001/documents/ft.pdf', 'integration-assets', 'application/pdf',
        128, 'required-asset-checksum', 'manual', ${actor.id}
      )
    `;

    const [quality, publication, reports] = await Promise.all([
      readModel.read('quality', actor),
      readModel.read('publication', actor),
      readModel.read('reports', actor),
    ]);

    expect(quality.totalRows).toBe(0);
    expect(quality.metrics).toContainEqual({
      key: 'completion',
      label: 'Completitud media (%)',
      value: 100,
      format: 'integer',
    });
    expect(publication.metrics).toContainEqual({
      key: 'publishable',
      label: 'Elegibilidad base',
      value: 1,
      format: 'integer',
    });
    expect(publication.rows[0]?.values).toMatchObject({
      eligibility: 'Requisitos completos',
      missing: '—',
    });
    expect(reports.metrics).toContainEqual({
      key: 'completion',
      label: 'Completitud media (%)',
      value: 100,
      format: 'integer',
    });
  });

  it('returns all seven report formats and eight indicators without inventing telemetry', async () => {
    const summary = await readModel.read('reports', actor);
    expect(summary.reportFormats).toHaveLength(9);
    expect(summary.reportFormats).toContainEqual(
      expect.objectContaining({ format: 'products_by_category', totalRows: 1, columnCount: 13 }),
    );
    expect(summary.reportFormats).toContainEqual(
      expect.objectContaining({ format: 'general_results', totalRows: 0 }),
    );
    expect(summary.reportIndicators).toHaveLength(8);
    for (const key of ['duplicates', 'searches', 'integrations'])
      expect(summary.reportIndicators).toContainEqual(
        expect.objectContaining({ key, value: 0, status: 'available' }),
      );
    expect(summary.reportCategories).toContainEqual({
      id: CATEGORY_ID,
      name: 'Rodamientos',
      parentId: null,
      path: 'rodamientos',
    });
    expect(summary.reportFields).toContainEqual({
      id: 'attribute:diametro_interior',
      label: 'Diámetro interior',
      type: 'number',
    });
    for (const format of summary.reportFormats!) {
      const report = await readModel.read('reports', actor, { report: format.format });
      expect(report.totalRows).toBe(format.totalRows);
      expect(report.columns).toHaveLength(format.columnCount);
      expect(() => workspaceSchema.parse(report)).not.toThrow();
    }
  });

  it('returns the approved role policy and pages publication without claiming channel publication', async () => {
    const administrator = { ...actor, roles: [Role.Administrator] };
    const administration = await readModel.read('administration', administrator);
    expect(administration.roleCapabilities).toEqual(
      [Role.Administrator, Role.Purchasing, Role.Sales].map((role) => ({
        role,
        capabilities: capabilitiesForRole(role),
      })),
    );
    await database.sql`INSERT INTO products (id,sku,name,status) SELECT gen_random_uuid(), 'EXTRA-' || LPAD(n::text,3,'0'), 'Extra product ' || n, 'draft' FROM generate_series(1,104) n`;
    const all = await readModel.read('publication', administrator);
    expect(all.totalRows).toBe(105);
    expect(all.rows).toHaveLength(105);
    const page = await readModel.read('publication', administrator, { page: 2, pageSize: 100 });
    expect(page.totalRows).toBe(105);
    expect(page.rows).toHaveLength(5);
    expect(all.rows.every((row) => row.values.publicationState === 'Canal no conectado')).toBe(
      true,
    );
    expect(all.rows.every((row) => row.values.eligibility === 'Requisitos incompletos')).toBe(true);
    expect(() => workspaceSchema.parse(all)).not.toThrow();
  });

  it('filters descendants and inclusive UTC dates, propagates unifier changes, and pages unique SKUs', async () => {
    const leafId = '30000000-0000-4000-8000-000000000002';
    const secondProductId = '10000000-0000-4000-8000-000000000002';
    const untouchedProductId = '10000000-0000-4000-8000-000000000003';
    await database.sql`INSERT INTO catalog_categories (id,parent_id,slug,name,path,active) VALUES (${leafId},${CATEGORY_ID},'rigidos','Rígidos','rodamientos/rigidos',true)`;
    await database.sql`UPDATE attribute_templates SET category_id=${leafId} WHERE id=${TEMPLATE_ID}`;
    await database.sql`INSERT INTO products (id,sku,name,status) VALUES (${secondProductId},'SKU-002','Segundo rodamiento','in_review'),(${untouchedProductId},'SKU-003','Sin cambios','draft')`;
    await database.sql`INSERT INTO product_template_assignments (product_id,template_id) VALUES (${secondProductId},${TEMPLATE_ID}),(${untouchedProductId},${TEMPLATE_ID})`;
    await database.sql`INSERT INTO equivalence_group_members (group_id,product_id,role) VALUES (${GROUP_ID},${secondProductId},'member')`;
    await database.sql`INSERT INTO audit_entries (id,resource_type,resource_id,action,actor_id,source,correlation_id,occurred_at,changes) VALUES (${AUDIT_APPLICATION_ID},'group_application',${APPLICATION_ID},'updated',${actor.id},'api','report-last-second','2026-10-31T23:59:59.999Z','{}'::jsonb),(${AUDIT_NOVEMBER_ID},'product',${PRODUCT_ID},'updated',${actor.id},'api','report-next-month','2026-11-01T00:00:00Z','{}'::jsonb)`;
    await database.sql`INSERT INTO audit_change_items (id,audit_entry_id,field_name,before_value,after_value) VALUES ('91000000-0000-4000-8000-000000000002',${AUDIT_APPLICATION_ID},'make','"Toyota"'::jsonb,'"Lexus"'::jsonb)`;
    const query = {
      report: 'general_results' as const,
      categoryId: CATEGORY_ID,
      from: '2026-10-01',
      to: '2026-10-31',
      pageSize: 1,
    };
    const [first, second, empty, period] = await Promise.all([
      readModel.read('reports', actor, { ...query, page: 1 }),
      readModel.read('reports', actor, { ...query, page: 2 }),
      readModel.read('reports', actor, { ...query, page: 3 }),
      readModel.read('reports', actor, { ...query, report: 'period_results', pageSize: 100 }),
    ]);
    expect(first.totalRows).toBe(2);
    expect(second.totalRows).toBe(2);
    expect(empty.totalRows).toBe(2);
    expect(first.rows[0]?.values.sku).toBe('SKU-001');
    expect(second.rows[0]?.values.sku).toBe('SKU-002');
    expect(empty.rows).toEqual([]);
    expect(period.rows).toHaveLength(14);
    expect(period.rows[9]?.values).toEqual({
      month: 'OCTUBRE',
      year_2024: null,
      year_2025: null,
      year_2026: 2,
    });
    expect(period.rows[13]?.values.year_2026).toBe(2);
    const edited = await readModel.read('reports', actor, {
      ...query,
      report: 'edited_information',
      pageSize: 100,
    });
    expect(edited.totalRows).toBe(2);
    expect(edited.rows.map((row) => row.values.sku).sort()).toEqual(['SKU-001', 'SKU-002']);
    expect(edited.rows[0]?.values).toMatchObject({
      field: 'make',
      before: 'Toyota',
      after: 'Lexus',
      reason: null,
    });
    const none = await readModel.read('reports', actor, {
      ...query,
      from: '2026-10-01',
      to: '2026-10-30',
    });
    expect(none.totalRows).toBe(0);
    const catalog = await readModel.read('reports', actor, {
      report: 'products_by_category',
      categoryId: CATEGORY_ID,
      pageSize: 1,
      page: 3,
    });
    expect(catalog.totalRows).toBe(3);
    expect(catalog.rows[0]?.values.sku).toBe('SKU-003');
    const search = await readModel.read('reports', actor, { ...query, q: 'SKU-002' });
    expect(search.totalRows).toBe(1);
    expect(search.rows[0]?.values.sku).toBe('SKU-002');
  });

  it('uses real document metadata, returns typed custom fields and leaves channel evidence unavailable', async () => {
    await database.sql`INSERT INTO product_attribute_values (product_id,attribute_definition_id,value_number,source,confidence,version) VALUES (${PRODUCT_ID},${ATTRIBUTE_ID},25,'manual',1,1)`;
    const before = await readModel.read('reports', actor, { report: 'documents_by_sku' });
    expect(before.rows[0]?.values).toMatchObject({
      FT: 'Faltante',
      FOTO: 'No aplica',
      documents: '0/1',
      lastUpload: null,
    });
    await database.sql`INSERT INTO product_assets (id,product_id,kind,type_code,original_filename,object_key,bucket,mime_type,size_bytes,checksum_sha256,source,uploaded_by,uploaded_at) VALUES (${ASSET_ID},${PRODUCT_ID},'document','FT','SKU-001__FT.pdf','test/ft.pdf','test','application/pdf',128,'test-checksum','manual',${actor.id},'2026-10-31T23:59:59.999Z')`;
    const documents = await readModel.read('reports', actor, {
      report: 'documents_by_sku',
      from: '2026-10-31',
      to: '2026-10-31',
    });
    expect(documents.rows[0]?.values).toMatchObject({
      FT: 'Cargado (1)',
      documents: '1/1',
      lastUpload: '2026-10-31T23:59:59.999Z',
    });
    const earlier = await readModel.read('reports', actor, {
      report: 'documents_by_sku',
      to: '2026-10-30',
    });
    expect(earlier.totalRows).toBe(0);
    const custom = await readModel.read('reports', actor, {
      report: 'products_by_category',
      field: ['sku', 'attribute:diametro_interior', 'documents'],
    });
    expect(custom.rows[0]?.values).toEqual({
      sku: 'SKU-001',
      'attribute:diametro_interior': 25,
      documents: '1/1',
    });
    expect(() => workspaceSchema.parse(custom)).not.toThrow();
    await expect(
      readModel.read('reports', actor, {
        report: 'products_by_category',
        field: ['attribute:unknown'],
      }),
    ).rejects.toThrow('Unknown report field');
    const publication = await readModel.read('reports', actor, { report: 'publication_by_sku' });
    expect(publication.rows[0]?.values).toMatchObject({
      publication: null,
      publishedAttributes: '1/1',
      commercialDescription: null,
    });
    expect(() => workspaceSchema.parse(publication)).not.toThrow();
    await database.sql`UPDATE template_attribute_assignments SET publishable=false WHERE template_id=${TEMPLATE_ID} AND attribute_definition_id=${ATTRIBUTE_ID}`;
    const unselected = await readModel.read('reports', actor, { report: 'publication_by_sku' });
    expect(unselected.rows[0]?.values).toMatchObject({
      publishedAttributes: '0/1',
      publication: null,
    });
    const unchangedCompleteness = await readModel.read('reports', actor, {
      report: 'products_by_category',
      field: ['completeness'],
    });
    expect(unchangedCompleteness.rows[0]?.values.completeness).toBe(100);
  });

  it('pivots the client period layout with null history, real audit totals, extra years and pagination', async () => {
    const blank = await readModel.read('reports', actor, { report: 'period_results' });
    expect(blank.columns.map((column) => column.label)).toEqual([
      'MES',
      'ITEMS ACT 2024',
      'ITEMS ACT 2025',
      'ITEMS ACT 2026',
    ]);
    expect(blank.totalRows).toBe(14);
    expect(blank.rows).toHaveLength(14);
    expect(blank.rows.map((row) => row.values.month)).toEqual([
      'ENERO',
      'FEBRERO',
      'MARZO',
      'ABRIL',
      'MAYO',
      'JUNIO',
      'JULIO',
      'AGOSTO',
      'SEPTIEMBRE',
      'OCTUBRE',
      'NOVIEMBRE',
      'DICIEMBRE',
      'PROMEDIO',
      'TOTAL',
    ]);
    expect(
      blank.rows.every(
        (row) =>
          row.values.year_2024 === null &&
          row.values.year_2025 === null &&
          row.values.year_2026 === null,
      ),
    ).toBe(true);
    const metadata = await readModel.read('reports', actor);
    expect(metadata.reportFormats).toContainEqual(
      expect.objectContaining({ format: 'period_results', totalRows: 14, columnCount: 4 }),
    );
    await database.sql`INSERT INTO audit_entries (id,resource_type,resource_id,action,actor_id,source,correlation_id,occurred_at,changes) VALUES (${AUDIT_ATTRIBUTE_ID},'product',${PRODUCT_ID},'updated',${actor.id},'api','period-extra-year-jan','2030-01-10T12:00:00Z','{}'::jsonb),(${AUDIT_APPLICATION_ID},'group_application',${APPLICATION_ID},'updated',${actor.id},'api','period-extra-year-jan-repeat','2030-01-11T12:00:00Z','{}'::jsonb),(${AUDIT_NOVEMBER_ID},'product',${PRODUCT_ID},'updated',${actor.id},'api','period-extra-year-feb','2030-02-10T12:00:00Z','{}'::jsonb)`;
    const actual = await readModel.read('reports', actor, { report: 'period_results' });
    expect(actual.columns.map((column) => column.label)).toEqual([
      'MES',
      'ITEMS ACT 2024',
      'ITEMS ACT 2025',
      'ITEMS ACT 2026',
      'ITEMS ACT 2030',
    ]);
    expect(actual.rows[0]?.values.year_2030).toBe(1);
    expect(actual.rows[1]?.values.year_2030).toBe(1);
    expect(actual.rows[2]?.values.year_2030).toBeNull();
    expect(actual.rows[12]?.values.year_2030).toBe(1);
    expect(actual.rows[13]?.values.year_2030).toBe(2);
    const page = await readModel.read('reports', actor, {
      report: 'period_results',
      page: 2,
      pageSize: 12,
    });
    expect(page.totalRows).toBe(14);
    expect(page.rows.map((row) => row.values.month)).toEqual(['PROMEDIO', 'TOTAL']);
    const filtered = await readModel.read('reports', actor, {
      report: 'period_results',
      from: '2022-01-01',
      to: '2022-12-31',
    });
    expect(filtered.columns.map((column) => column.label)).toEqual([
      'MES',
      'ITEMS ACT 2022',
      'ITEMS ACT 2024',
      'ITEMS ACT 2025',
      'ITEMS ACT 2026',
    ]);
    expect(
      filtered.rows.every((row) =>
        Object.entries(row.values)
          .filter(([key]) => key !== 'month')
          .every(([, value]) => value === null),
      ),
    ).toBe(true);
    expect(() => workspaceSchema.parse(actual)).not.toThrow();
    expect(() => workspaceSchema.parse(filtered)).not.toThrow();
  });
});
