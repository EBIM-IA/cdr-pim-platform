import { PostgresIntegrationMonitorReadModel } from './postgres-integration-monitor-read-model';
import {
  MODULE_POLICY_RESOLVER,
  type ModulePolicyResolverPort,
} from '../../identity/domain/ports/module-policy.port';
import { Inject, Injectable } from '@nestjs/common';
import { resolveAiCapabilityProviders, type ApiEnv } from '@cdr/config';
import type {
  WorkspaceAction,
  WorkspaceColumn,
  WorkspaceDto,
  WorkspaceMetric,
  WorkspaceNotice,
  WorkspaceOperationalStatus,
  ReportFormat,
  WorkspaceRow,
  WorkspaceQuery,
  WorkspaceSlug,
} from '@cdr/contracts';

import type { Sql } from '../../../database/drizzle.client';
import { API_ENV, DATABASE_SQL } from '../../../shared/tokens';
import {
  type AuthenticatedActor,
  capabilitiesForActor,
  Role,
} from '../../identity/domain/entities/role';
import type { WorkspaceReadModelPort } from '../domain/ports/workspace-read-model.port';
import { PostgresReportsReadModel } from './postgres-reports-read-model';
import { PostgresAxInboxReadModel } from './postgres-ax-inbox-read-model';
import {
  PRODUCT_CATALOG_QUERY,
  type ProductCatalogQueryPort,
} from '../../product-catalogs/domain/ports/product-catalog-query.port';

interface WorkspaceParts {
  readonly operationalStatus: WorkspaceOperationalStatus;
  readonly metrics: WorkspaceMetric[];
  readonly columns: WorkspaceColumn[];
  readonly rows: WorkspaceRow[];
  readonly totalRows?: number;
  readonly notices: WorkspaceNotice[];
  readonly actions: WorkspaceAction[];
  readonly roleCapabilities?: WorkspaceDto['roleCapabilities'];
}

interface ProductSummaryRow {
  readonly total: number;
  readonly brands: number;
  readonly draft: number;
  readonly inReview: number;
  readonly published: number;
  readonly archived: number;
  readonly updatedAt: Date | string | null;
}

interface GroupSummaryRow {
  readonly groups: number;
  readonly memberships: number;
}

const textMetric = (key: string, label: string, value: string): WorkspaceMetric => ({
  key,
  label,
  value,
  format: 'text',
});

const integerMetric = (key: string, label: string, value: number): WorkspaceMetric => ({
  key,
  label,
  value,
  format: 'integer',
});

const refreshAction = (slug: WorkspaceSlug): WorkspaceAction => ({
  id: 'refresh',
  label: 'Actualizar datos',
  availability: 'supported',
  method: 'GET',
  endpoint: `/api/v1/workspaces/${slug}`,
});

const blockedAction = (id: string, label: string, reason: string): WorkspaceAction => ({
  id,
  label,
  availability: 'blocked',
  reason,
});

const warning = (id: string, title: string, message: string): WorkspaceNotice => ({
  id,
  severity: 'warning',
  title,
  message,
});

const info = (id: string, title: string, message: string): WorkspaceNotice => ({
  id,
  severity: 'info',
  title,
  message,
});

const toIsoString = (value: Date | string): string =>
  value instanceof Date ? value.toISOString() : new Date(value).toISOString();

/**
 * PostgreSQL-backed query model for the non-product screens.
 *
 * It intentionally reads the physical reporting surface instead of importing another
 * context's repository. This is the query side of CQRS: no write is possible here, and
 * every unavailable capability is returned as blocked rather than simulated.
 */
@Injectable()
export class PostgresWorkspaceReadModel implements WorkspaceReadModelPort {
  constructor(
    @Inject(DATABASE_SQL) private readonly sql: Sql,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(PRODUCT_CATALOG_QUERY) private readonly productCatalogs: ProductCatalogQueryPort,
    @Inject(MODULE_POLICY_RESOLVER) private readonly modulePolicies: ModulePolicyResolverPort,
  ) {}

  read(
    slug: WorkspaceSlug,
    actor: AuthenticatedActor,
    query: WorkspaceQuery = {},
  ): Promise<WorkspaceDto> {
    switch (slug) {
      case 'categories':
        return this.readCategories();
      case 'templates':
        return this.readTemplates();
      case 'applications':
        return this.readApplications(actor);
      case 'equivalences':
        return this.readEquivalences();
      case 'documents':
        return this.readDocuments();
      case 'catalogs':
        return this.readCatalogs(actor, query);
      case 'imports':
        return this.readImports();
      case 'quality':
        return this.readQuality();
      case 'publication':
        return this.readPublication(query);
      case 'integrations':
        return this.readIntegrations(query);
      case 'reports':
        return this.readReports(query);
      case 'administration':
        return Promise.resolve(this.readAdministration(actor));
    }
  }

  private reportRefreshAction(format: ReportFormat): WorkspaceAction {
    return {
      id: 'refresh',
      label: 'Actualizar datos',
      availability: 'supported',
      method: 'GET',
      endpoint: `/api/v1/workspaces/reports?report=${format}`,
    };
  }

  private response(slug: WorkspaceSlug, parts: WorkspaceParts): WorkspaceDto {
    return {
      slug,
      operationalStatus: parts.operationalStatus,
      generatedAt: new Date().toISOString(),
      metrics: parts.metrics,
      columns: parts.columns,
      rows: parts.rows,
      totalRows: parts.totalRows ?? parts.rows.length,
      notices: parts.notices,
      actions: parts.actions,
      ...(parts.roleCapabilities ? { roleCapabilities: parts.roleCapabilities } : {}),
    };
  }

  private async productSummary(): Promise<ProductSummaryRow> {
    const [row] = await this.sql<ProductSummaryRow[]>`
      SELECT
        COUNT(*)::int AS "total",
        COUNT(DISTINCT NULLIF(BTRIM(brand), ''))::int AS "brands",
        COUNT(*) FILTER (WHERE status = 'draft')::int AS "draft",
        COUNT(*) FILTER (WHERE status = 'in_review')::int AS "inReview",
        COUNT(*) FILTER (WHERE status = 'published')::int AS "published",
        COUNT(*) FILTER (WHERE status = 'archived')::int AS "archived",
        MAX(updated_at) AS "updatedAt"
      FROM products
    `;

    return (
      row ?? {
        total: 0,
        brands: 0,
        draft: 0,
        inReview: 0,
        published: 0,
        archived: 0,
        updatedAt: null,
      }
    );
  }

  private async groupSummary(): Promise<GroupSummaryRow> {
    const [row] = await this.sql<GroupSummaryRow[]>`
      SELECT
        (SELECT COUNT(*)::int FROM equivalence_groups) AS "groups",
        (SELECT COUNT(*)::int FROM equivalence_group_members) AS "memberships"
    `;
    return row ?? { groups: 0, memberships: 0 };
  }

  private async relationExists(tableName: string): Promise<boolean> {
    const qualifiedName = `public.${tableName}`;
    const [row] = await this.sql<{ exists: boolean }[]>`
      SELECT to_regclass(${qualifiedName}) IS NOT NULL AS "exists"
    `;
    return row?.exists === true;
  }

  private async readCategories(): Promise<WorkspaceDto> {
    const [summary, brands, statuses, categories] = await Promise.all([
      this.productSummary(),
      this.sql<{ brand: string | null; products: number }[]>`
        SELECT NULLIF(BTRIM(brand), '') AS "brand", COUNT(*)::int AS "products"
        FROM products
        GROUP BY NULLIF(BTRIM(brand), '')
        ORDER BY COUNT(*) DESC, NULLIF(BTRIM(brand), '') NULLS LAST
        LIMIT 50
      `,
      this.sql<{ status: string; products: number }[]>`
        SELECT status, COUNT(*)::int AS "products"
        FROM products
        GROUP BY status
        ORDER BY status
      `,
      this.sql<{ category: string; products: number }[]>`
        SELECT category.name AS "category", COUNT(DISTINCT product.id)::int AS "products"
        FROM catalog_categories category
        INNER JOIN attribute_templates template
          ON template.category_id = category.id
         AND template.status = 'active'
        INNER JOIN product_template_assignments assignment
          ON assignment.template_id = template.id
        INNER JOIN products product ON product.id = assignment.product_id
        WHERE category.active = true
        GROUP BY category.id, category.name
        ORDER BY COUNT(DISTINCT product.id) DESC, category.name
        LIMIT 100
      `,
    ]);

    const rows: WorkspaceRow[] = [
      ...statuses.map((row) => ({
        id: `status:${row.status}`,
        values: { dimension: 'Estado', value: row.status, products: row.products },
      })),
      ...brands.map((row, index) => ({
        id: `brand:${row.brand ?? 'missing'}:${index}`,
        values: {
          dimension: 'Marca',
          value: row.brand ?? 'Sin marca',
          products: row.products,
        },
      })),
      ...categories.map((row, index) => ({
        id: `category:${index}:${row.category}`,
        values: {
          dimension: 'Categoría',
          value: row.category,
          products: row.products,
        },
      })),
    ];

    return this.response('categories', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('products', 'Productos persistidos', summary.total),
        integerMetric('brands', 'Marcas informadas', summary.brands),
        integerMetric('dimensions', 'Dimensiones disponibles', 3),
      ],
      columns: [
        { key: 'dimension', label: 'Dimensión', type: 'text' },
        { key: 'value', label: 'Valor persistido', type: 'text' },
        { key: 'products', label: 'Productos', type: 'number' },
      ],
      rows,
      notices: [
        info(
          'taxonomy-live',
          'Taxonomía y agregados persistidos',
          'Las categorías cuentan todos los SKU asignados a una plantilla activa; las marcas y estados se agregan sobre el catálogo completo.',
        ),
      ],
      actions: [
        refreshAction('categories'),
        {
          id: 'browse-products',
          label: 'Consultar productos',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/products',
        },
        blockedAction(
          'manage-taxonomy',
          'Gestionar taxonomía',
          'La taxonomía está persistida, pero aún falta el flujo aprobado para crear, mover y versionar categorías.',
        ),
      ],
    });
  }

  private async readTemplates(): Promise<WorkspaceDto> {
    const [templates, summary] = await Promise.all([
      this.sql<
        {
          id: string;
          category: string;
          template: string;
          version: number;
          status: string;
          attributes: number;
          replicable: number;
        }[]
      >`
        SELECT
          t.id,
          c.name AS category,
          t.name AS template,
          t.version,
          t.status,
          COUNT(taa.attribute_definition_id)::int AS attributes,
          COUNT(taa.attribute_definition_id) FILTER (
            WHERE taa.active = true AND taa.replicable = true
          )::int AS replicable
        FROM attribute_templates t
        JOIN catalog_categories c ON c.id = t.category_id
        LEFT JOIN template_attribute_assignments taa ON taa.template_id = t.id
        GROUP BY t.id, c.name, t.name, t.version, t.status
        ORDER BY c.name, t.version DESC
        LIMIT 100
      `,
      this.sql<
        {
          templates: number;
          active: number;
          attributes: number;
          required: number;
          replicable: number;
        }[]
      >`
        SELECT
          (SELECT COUNT(*)::int FROM attribute_templates) AS templates,
          (SELECT COUNT(*)::int FROM attribute_templates WHERE status = 'active') AS active,
          (SELECT COUNT(*)::int FROM template_attribute_assignments WHERE active = true) AS attributes,
          (SELECT COUNT(*)::int FROM template_attribute_assignments
            WHERE active = true AND required = true) AS required,
          (SELECT COUNT(*)::int FROM template_attribute_assignments
            WHERE active = true AND replicable = true) AS replicable
      `,
    ]);
    const counts = summary[0] ?? {
      templates: 0,
      active: 0,
      attributes: 0,
      required: 0,
      replicable: 0,
    };
    return this.response('templates', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('templates', 'Versiones persistidas', counts.templates),
        integerMetric('active', 'Plantillas activas', counts.active),
        integerMetric('attributes', 'Atributos activos', counts.attributes),
        integerMetric('required', 'Atributos obligatorios', counts.required),
        integerMetric('replicable', 'Atributos replicables', counts.replicable),
      ],
      columns: [
        { key: 'category', label: 'Categoría', type: 'text' },
        { key: 'template', label: 'Plantilla', type: 'text' },
        { key: 'version', label: 'Versión', type: 'number' },
        { key: 'status', label: 'Estado', type: 'status' },
        { key: 'attributes', label: 'Atributos', type: 'number' },
        { key: 'replicable', label: 'Replicables', type: 'number' },
      ],
      rows: templates.map((row) => ({
        id: row.id,
        values: {
          category: row.category,
          template: row.template,
          version: row.version,
          status: row.status,
          attributes: row.attributes,
          replicable: row.replicable,
        },
      })),
      totalRows: counts.templates,
      notices: [
        info(
          'templates-live',
          'Plantillas y atributos persistidos',
          'La proyección cuenta versiones, asignaciones activas y atributos replicables directamente en PostgreSQL.',
        ),
      ],
      actions: [
        refreshAction('templates'),
        {
          id: 'browse-templates',
          label: 'Consultar plantillas',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/catalog/admin/templates',
        },
        blockedAction(
          'create-template',
          'Crear plantilla',
          'Faltan versionado, compatibilidad y reglas de aprobación.',
        ),
      ],
    });
  }

  private async readApplications(actor: AuthenticatedActor): Promise<WorkspaceDto> {
    const canManage = capabilitiesForActor(actor).includes('applications:write');
    const [groups, applications, counts] = await Promise.all([
      this.groupSummary(),
      this.sql<
        {
          id: string;
          unifiedCode: string;
          vehicleType: string | null;
          make: string | null;
          model: string | null;
          bodyStyle: string | null;
          fuel: string | null;
          traction: string | null;
          displacement: string | null;
          area: string | null;
          subarea: string | null;
          years: string;
          active: boolean;
          source: string;
        }[]
      >`
        SELECT
          ga.id,
          eg.code AS "unifiedCode",
          ga.vehicle_type AS "vehicleType",
          ga.make,
          ga.model,
          ga.body_style AS "bodyStyle",
          ga.fuel,
          ga.traction,
          ga.displacement,
          ga.area,
          ga.subarea,
          CASE
            WHEN ga.year_from IS NULL AND ga.year_to IS NULL THEN '—'
            WHEN ga.year_from = ga.year_to OR ga.year_to IS NULL THEN ga.year_from::text
            ELSE concat(ga.year_from, '–', ga.year_to)
          END AS years,
          ga.active,
          ga.source
        FROM group_applications ga
        JOIN equivalence_groups eg ON eg.id = ga.equivalence_group_id
        WHERE ${canManage} OR (ga.active AND ga.verification_status = 'verified')
        ORDER BY ga.updated_at DESC, eg.code
        LIMIT 100
      `,
      this.sql<{ total: number; active: number }[]>`
        SELECT COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE active = true)::int AS active
        FROM group_applications
        WHERE ${canManage} OR (active AND verification_status = 'verified')
      `,
    ]);
    const summary = counts[0] ?? { total: 0, active: 0 };

    return this.response('applications', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('unifier-groups', 'Grupos unificadores disponibles', groups.groups),
        integerMetric('applications', 'Aplicaciones registradas', summary.total),
        integerMetric('active', 'Aplicaciones activas', summary.active),
        integerMetric('shown', 'Filas mostradas', applications.length),
      ],
      columns: [
        { key: 'unifiedCode', label: 'Código unificador', type: 'text' },
        { key: 'vehicleType', label: 'Contexto', type: 'text' },
        { key: 'make', label: 'Marca / industria', type: 'text' },
        { key: 'model', label: 'Modelo / equipo', type: 'text' },
        { key: 'bodyStyle', label: 'Tipo', type: 'text' },
        { key: 'fuel', label: 'Combustible', type: 'text' },
        { key: 'traction', label: 'Tracción', type: 'text' },
        { key: 'displacement', label: 'Cilindraje', type: 'text' },
        { key: 'years', label: 'Años / uso', type: 'text' },
        { key: 'area', label: 'Área', type: 'text' },
        { key: 'subarea', label: 'Subárea', type: 'text' },
        { key: 'status', label: 'Estado', type: 'status' },
        { key: 'source', label: 'Fuente', type: 'text' },
      ],
      rows: applications.map((row) => ({
        id: row.id,
        values: {
          unifiedCode: row.unifiedCode,
          vehicleType: row.vehicleType ?? 'Sin tipo',
          make: row.make ?? 'Sin marca',
          model: row.model ?? 'Sin modelo',
          bodyStyle: row.bodyStyle ?? '—',
          fuel: row.fuel ?? '—',
          traction: row.traction ?? '—',
          displacement: row.displacement ?? '—',
          years: row.years,
          area: row.area ?? '—',
          subarea: row.subarea ?? '—',
          status: row.active ? 'Activo' : 'Inactivo',
          source: row.source,
        },
      })),
      totalRows: summary.total,
      notices: [
        info(
          'applications-by-unifier',
          'Aplicaciones compartidas por código unificador',
          'Cada relación se resuelve desde el grupo y es heredada por sus SKU miembros, de acuerdo con la regla confirmada.',
        ),
      ],
      actions: [
        refreshAction('applications'),
        {
          id: 'manage-applications',
          label: 'Consultar aplicaciones',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/applications',
        },
      ],
    });
  }

  private async readEquivalences(): Promise<WorkspaceDto> {
    const [summary, groups, homologs] = await Promise.all([
      this.groupSummary(),
      this.sql<
        {
          id: string;
          code: string;
          name: string;
          kind: string;
          members: number;
          skus: string;
        }[]
      >`
        SELECT
          eg.id,
          eg.code,
          eg.name,
          eg.kind,
          COUNT(egm.product_id)::int AS "members",
          COALESCE(STRING_AGG(p.sku, ', ' ORDER BY p.sku), '') AS "skus"
        FROM equivalence_groups eg
        LEFT JOIN equivalence_group_members egm ON egm.group_id = eg.id
        LEFT JOIN products p ON p.id = egm.product_id
        GROUP BY eg.id, eg.code, eg.name, eg.kind
        ORDER BY eg.code
        LIMIT 100
      `,
      this.sql<{ total: number; eligible: number; pending: number }[]>`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE active = true AND approval_status = 'approved')::int AS eligible,
          COUNT(*) FILTER (WHERE approval_status = 'pending')::int AS pending
        FROM external_homologs
      `,
    ]);
    const homologSummary = homologs[0] ?? { total: 0, eligible: 0, pending: 0 };

    return this.response('equivalences', {
      operationalStatus: 'partial',
      metrics: [
        integerMetric('groups', 'Grupos persistidos', summary.groups),
        integerMetric('memberships', 'Membresías persistidas', summary.memberships),
        integerMetric('homologs', 'Homólogos externos', homologSummary.total),
        integerMetric('eligible-homologs', 'Activos y aprobados', homologSummary.eligible),
      ],
      columns: [
        { key: 'code', label: 'Código unificador', type: 'text' },
        { key: 'name', label: 'Nombre', type: 'text' },
        { key: 'kind', label: 'Tipo', type: 'status' },
        { key: 'members', label: 'Miembros', type: 'number' },
        { key: 'skus', label: 'SKU', type: 'text' },
      ],
      rows: groups.map((row) => ({
        id: row.id,
        values: {
          code: row.code,
          name: row.name,
          kind: row.kind,
          members: row.members,
          skus: row.skus,
        },
      })),
      totalRows: summary.groups,
      notices: [
        info(
          'read-only-groups',
          'Lectura real de grupos y miembros',
          'La proyección consulta PostgreSQL y limita la tabla a los primeros 100 grupos ordenados por código.',
        ),
        info(
          'homologs-live',
          'Homólogos externos persistidos',
          `${homologSummary.eligible} relaciones activas y aprobadas participan en la búsqueda; ${homologSummary.pending} esperan aprobación.`,
        ),
      ],
      actions: [
        refreshAction('equivalences'),
        {
          id: 'manage-homologs',
          label: 'Consultar homólogos',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/equivalences',
        },
      ],
    });
  }

  private async readDocuments(): Promise<WorkspaceDto> {
    const persisted = await this.relationExists('product_assets');
    const storage =
      this.env.STORAGE_DRIVER === 's3' ? 'S3 configurado' : 'Memoria local no durable';

    if (!persisted) {
      return this.response('documents', {
        operationalStatus: 'blocked',
        metrics: [
          textMetric('persistence', 'Persistencia de metadatos', 'No disponible'),
          textMetric('storage', 'Almacenamiento', storage),
          integerMetric('assets', 'Activos registrados', 0),
        ],
        columns: [
          { key: 'sku', label: 'SKU', type: 'text' },
          { key: 'asset', label: 'Activo', type: 'text' },
          { key: 'type', label: 'Tipo', type: 'text' },
          { key: 'size', label: 'Bytes', type: 'number' },
          { key: 'uploadedAt', label: 'Cargado', type: 'datetime' },
        ],
        rows: [],
        notices: [
          warning(
            'assets-not-persisted',
            'No hay metadatos de activos disponibles',
            'La migración product_assets aún no fue aplicada en esta base de datos.',
          ),
        ],
        actions: [refreshAction('documents')],
      });
    }

    const [summary, assets] = await Promise.all([
      this.sql<{ total: number; bytes: number }[]>`
        SELECT
          COUNT(*)::int AS "total",
          COALESCE(SUM(size_bytes), 0)::float8 AS "bytes"
        FROM product_assets
        WHERE deleted_at IS NULL
      `,
      this.sql<
        {
          id: string;
          sku: string;
          asset: string;
          type: string;
          size: number;
          uploadedAt: Date | string;
        }[]
      >`
        SELECT
          asset.id::text AS "id",
          product.sku AS "sku",
          asset.original_filename AS "asset",
          asset.type_code AS "type",
          asset.size_bytes::float8 AS "size",
          asset.uploaded_at AS "uploadedAt"
        FROM product_assets asset
        INNER JOIN products product ON product.id = asset.product_id
        WHERE asset.deleted_at IS NULL
        ORDER BY asset.uploaded_at DESC, asset.id DESC
        LIMIT 50
      `,
    ]);
    const totals = summary[0] ?? { total: 0, bytes: 0 };

    return this.response('documents', {
      operationalStatus: 'partial',
      metrics: [
        textMetric('persistence', 'Persistencia de metadatos', 'Operativa'),
        textMetric('storage', 'Almacenamiento', storage),
        integerMetric('assets', 'Activos registrados', totals.total),
        integerMetric('bytes', 'Bytes almacenados', Math.round(totals.bytes)),
      ],
      columns: [
        { key: 'sku', label: 'SKU', type: 'text' },
        { key: 'asset', label: 'Activo', type: 'text' },
        { key: 'type', label: 'Tipo', type: 'text' },
        { key: 'size', label: 'Bytes', type: 'number' },
        { key: 'uploadedAt', label: 'Cargado', type: 'datetime' },
      ],
      rows: assets.map((asset) => ({
        id: asset.id,
        values: {
          sku: asset.sku,
          asset: asset.asset,
          type: asset.type,
          size: asset.size,
          uploadedAt: toIsoString(asset.uploadedAt),
        },
      })),
      totalRows: totals.total,
      notices: [
        ...(this.env.STORAGE_DRIVER === 'memory'
          ? [
              warning(
                'storage-ephemeral',
                'Almacenamiento solo local',
                'El adaptador en memoria no conserva archivos después de reiniciar el proceso.',
              ),
            ]
          : []),
        warning(
          'antimalware-external',
          'Escaneo antimalware pendiente de plataforma',
          'La API valida firma, MIME, extensión, tamaño, nombre y ZIP seguro; aún no existe un servicio antimalware configurado.',
        ),
      ],
      actions: [
        refreshAction('documents'),
        {
          id: 'upload-asset',
          label: 'Cargar activo',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/assets',
        },
      ],
    });
  }

  private async readCatalogs(
    actor: AuthenticatedActor,
    query: WorkspaceQuery,
  ): Promise<WorkspaceDto> {
    const result = await this.productCatalogs.list(
      {
        page: query.page ?? 1,
        pageSize: Math.min(query.pageSize ?? 100, 100),
        includeDeleted: false,
        ...(query.q ? { q: query.q } : {}),
      },
      actor,
    );
    const keys = [
      'code',
      'title',
      'description',
      'fileName',
      'validFrom',
      'validUntil',
      'status',
      'links',
      'createdBy',
      'createdAt',
      'updatedBy',
      'updatedAt',
    ] as const;
    const labels = [
      'ID',
      'Título',
      'Descripción',
      'Archivo PDF',
      'Vigente desde',
      'Vigente hasta',
      'Estado',
      'Enlaces',
      'Creado por',
      'Fecha de creación',
      'Modificado por',
      'Fecha de modificación',
    ];
    const capabilities = new Set(capabilitiesForActor(actor));
    return this.response('catalogs', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('catalogs', 'Catálogos registrados', result.metrics.catalogs),
        integerMetric('current', 'Vigentes', result.metrics.current),
        integerMetric('expiring', 'Por vencer', result.metrics.expiring),
        integerMetric('activeLinks', 'Enlaces activos', result.metrics.activeLinks),
      ],
      columns: keys.map((key, index) => ({
        key,
        label: labels[index]!,
        type:
          key === 'links'
            ? 'number'
            : key === 'createdAt' || key === 'updatedAt'
              ? 'datetime'
              : key === 'status'
                ? 'status'
                : 'text',
      })),
      rows: result.items.map((catalog) => ({
        id: catalog.id,
        values: Object.fromEntries(
          keys.map((key) => [key, key === 'links' ? catalog.activeLinks : catalog[key]]),
        ),
      })),
      totalRows: result.total,
      notices: [
        info(
          'catalogs-live',
          'Catálogos PDF',
          'Archivos privados y metadatos persistidos. Los enlaces se validan en cada acceso; las bajas son recuperables y revocan sus enlaces.',
        ),
      ],
      actions: [
        refreshAction('catalogs'),
        ...(capabilities.has('product-catalogs:write')
          ? [
              {
                id: 'upload-catalog',
                label: 'Cargar catálogo PDF',
                availability: 'supported' as const,
                method: 'POST' as const,
                endpoint: '/api/v1/product-catalogs',
              },
            ]
          : []),
        ...(capabilities.has('product-catalogs:share')
          ? [
              {
                id: 'share-catalog',
                label: 'Compartir catálogo',
                availability: 'supported' as const,
                method: 'POST' as const,
                endpoint: '/api/v1/product-catalogs/:id/shares',
              },
            ]
          : []),
      ],
    });
  }

  private async readImports(): Promise<WorkspaceDto> {
    const storageState =
      this.env.STORAGE_DRIVER === 's3' ? 'S3 configurado' : 'Memoria local no durable';
    const [batches, counts] = await Promise.all([
      this.sql<
        {
          id: string;
          target: string;
          originalFileName: string | null;
          sourceFileFormat: string | null;
          status: string;
          totalRows: number;
          validRows: number;
          invalidRows: number;
          createdBy: string;
          createdAt: Date | string;
        }[]
      >`
        SELECT
          b.id, b.target, CASE WHEN e.status IN ('queued','processing') THEN 'processing' ELSE b.status END AS status,
          b.original_file_name AS "originalFileName",
          b.source_file_format AS "sourceFileFormat",
          b.total_rows AS "totalRows",
          b.valid_rows AS "validRows",
          b.invalid_rows AS "invalidRows",
          b.created_by AS "createdBy",
          b.created_at AS "createdAt"
        FROM import_batches b LEFT JOIN import_executions e ON e.batch_id=b.id
        ORDER BY b.created_at DESC
        LIMIT 100
      `,
      this.sql<
        {
          batches: number;
          confirmed: number;
          appliedRows: number;
          processing: number;
          invalidRows: number;
        }[]
      >`
        SELECT
          COUNT(*)::int AS batches,
          COUNT(*) FILTER (WHERE b.status = 'confirmed')::int AS confirmed,
          COALESCE(SUM(b.valid_rows) FILTER (WHERE b.status = 'confirmed'), 0)::int AS "appliedRows",
          COUNT(*) FILTER (WHERE b.status = 'processing' OR e.status IN ('queued','processing'))::int AS processing,
          COALESCE(SUM(b.invalid_rows), 0)::int AS "invalidRows"
        FROM import_batches b LEFT JOIN import_executions e ON e.batch_id=b.id
      `,
    ]);
    const summary = counts[0] ?? {
      batches: 0,
      confirmed: 0,
      appliedRows: 0,
      processing: 0,
      invalidRows: 0,
    };

    return this.response('imports', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('batches', 'Lotes persistidos', summary.batches),
        integerMetric('confirmed', 'Lotes confirmados', summary.confirmed),
        integerMetric('applied-rows', 'Registros aplicados', summary.appliedRows),
        integerMetric('processing', 'En proceso', summary.processing),
        integerMetric('invalid-rows', 'Filas con error', summary.invalidRows),
        textMetric('execution', 'Ejecución', 'Cola durable y progreso por fila'),
      ],
      columns: [
        { key: 'target', label: 'Destino', type: 'text' },
        { key: 'originalFileName', label: 'Archivo', type: 'text' },
        { key: 'sourceFileFormat', label: 'Formato', type: 'text' },
        { key: 'totalRows', label: 'Registros', type: 'number' },
        { key: 'validRows', label: 'Válidos', type: 'number' },
        { key: 'invalidRows', label: 'Con error', type: 'number' },
        { key: 'status', label: 'Estado', type: 'status' },
        { key: 'createdBy', label: 'Actor', type: 'text' },
        { key: 'createdAt', label: 'Creado', type: 'datetime' },
      ],
      rows: batches.map((row) => ({
        id: row.id,
        values: {
          target: row.target,
          originalFileName: row.originalFileName,
          sourceFileFormat: row.sourceFileFormat,
          totalRows: row.totalRows,
          validRows: row.validRows,
          invalidRows: row.invalidRows,
          status: row.status,
          createdBy: row.createdBy,
          createdAt: toIsoString(row.createdAt),
        },
      })),
      totalRows: summary.batches,
      notices: [
        info(
          'import-preview-live',
          'Vista previa y confirmación persistidas',
          `Los lotes y sus resultados por fila se almacenan en PostgreSQL. Almacenamiento temporal: ${storageState}.`,
        ),
        info(
          'batch-application-live',
          'Aplicación controlada disponible',
          'La confirmación reclama el lote una sola vez y aplica cada fila válida junto con su auditoría dentro de la misma transacción.',
        ),
      ],
      actions: [
        refreshAction('imports'),
        {
          id: 'preview-batch',
          label: 'Validar importación',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/imports/preview',
        },
        {
          id: 'apply-batch',
          label: 'Aplicar lote validado',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/imports/:id/confirm',
        },
      ],
    });
  }

  private async readQuality(): Promise<WorkspaceDto> {
    const [summary, findings] = await Promise.all([
      this.sql<{ affected: number; findings: number; completion: number }[]>`
        WITH readiness AS (
          SELECT
            product_id AS id,
            template_id,
            required,
            completed
          FROM catalog_product_readiness
        )
        SELECT
          COUNT(*) FILTER (
            WHERE template_id IS NULL OR completed < required
          )::int AS affected,
          COALESCE(SUM(
            CASE WHEN template_id IS NULL THEN 1 ELSE GREATEST(required - completed, 0) END
          ), 0)::int AS findings,
          COALESCE(ROUND(AVG(
            CASE
              WHEN template_id IS NULL THEN 0
              WHEN required = 0 THEN 100
              ELSE completed::numeric * 100 / required
            END
          )), 0)::int AS completion
        FROM readiness
      `,
      this.sql<
        {
          id: string;
          sku: string;
          name: string;
          required: number;
          completed: number;
          missingItems: string;
          hasTemplate: boolean;
          updatedAt: Date | string;
        }[]
      >`
        WITH readiness AS (
          SELECT
            product.id,
            product.sku,
            product.name,
            product.updated_at AS "updatedAt",
            readiness.template_id IS NOT NULL AS "hasTemplate",
            readiness.required,
            readiness.completed,
            readiness.missing_items AS "missingItems"
          FROM products product
          INNER JOIN catalog_product_readiness readiness
            ON readiness.product_id = product.id
        )
        SELECT * FROM readiness
        WHERE "hasTemplate" = false OR completed < required
        ORDER BY "updatedAt" DESC, sku
        LIMIT 100
      `,
    ]);
    const counts = summary[0] ?? { affected: 0, findings: 0, completion: 0 };

    const rows: WorkspaceRow[] = findings.map((row) => ({
      id: row.id,
      values: {
        sku: row.sku,
        name: row.name,
        completion:
          row.hasTemplate && row.required > 0
            ? `${Math.round((row.completed * 100) / row.required)}%`
            : row.hasTemplate
              ? '100%'
              : 'Sin plantilla',
        findings: row.hasTemplate ? row.missingItems : 'Plantilla activa no asignada',
        updatedAt: toIsoString(row.updatedAt),
      },
    }));

    return this.response('quality', {
      operationalStatus: 'operational',
      metrics: [
        integerMetric('affected-products', 'Productos con hallazgos', counts.affected),
        integerMetric('findings', 'Obligatorios faltantes', counts.findings),
        integerMetric('completion', 'Completitud media (%)', counts.completion),
        integerMetric('shown', 'Filas mostradas', rows.length),
      ],
      columns: [
        { key: 'sku', label: 'SKU', type: 'text' },
        { key: 'name', label: 'Producto', type: 'text' },
        { key: 'completion', label: 'Completitud', type: 'text' },
        { key: 'findings', label: 'Hallazgos', type: 'status' },
        { key: 'updatedAt', label: 'Actualizado', type: 'datetime' },
      ],
      rows,
      totalRows: counts.affected,
      notices: [
        info(
          'deterministic-checks',
          'Completitud calculada desde la plantilla activa',
          'Cuentan los atributos y activos obligatorios de la plantilla. Un valor vacío, un archivo no subido o un activo eliminado permanecen como faltantes; no interviene un proveedor de IA.',
        ),
        info(
          'ai-candidates-human-review',
          'Generación asistida disponible sin escritura automática',
          'La API puede generar propuestas comerciales y extraer candidatos desde un activo existente. Los candidatos se conservan en la bandeja de revisión y requieren una decisión humana con motivo antes de aplicar cambios al catálogo.',
        ),
      ],
      actions: [
        refreshAction('quality'),
        {
          id: 'generate-commercial-proposal',
          label: 'Generar propuesta comercial',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/ai/products/:productId/commercial-proposal',
        },
        {
          id: 'extract-asset-candidates',
          label: 'Extraer candidatos del activo',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/ai/assets/:assetId/extraction-candidates',
        },
        {
          id: 'persist-ai-candidate',
          label: 'Aprobar candidato con motivo',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/quality/reviews/:id/decision',
        },
        {
          id: 'review-queue',
          label: 'Consultar bandeja de revisión',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/quality/reviews',
        },
        {
          id: 'detect-duplicates',
          label: 'Detectar posibles duplicados',
          availability: 'supported',
          method: 'POST',
          endpoint: '/api/v1/quality/duplicates/detect',
        },
      ],
    });
  }

  private async readPublication(query: WorkspaceQuery = {}): Promise<WorkspaceDto> {
    const [summary, eligibility, candidates] = await Promise.all([
      this.productSummary(),
      this.sql<{ publishable: number; total: number }[]>`
        WITH readiness AS (
          SELECT
            product.id,
            product.status,
            readiness.template_id,
            readiness.required,
            readiness.completed
          FROM products product
          INNER JOIN catalog_product_readiness readiness
            ON readiness.product_id = product.id
        )
        SELECT
          COUNT(*) FILTER (
            WHERE status <> 'archived' AND template_id IS NOT NULL AND completed = required
          )::int AS publishable,
          COUNT(*) FILTER (WHERE status <> 'archived')::int AS total
        FROM readiness
      `,
      this.sql<
        {
          id: string;
          sku: string;
          name: string;
          brand: string | null;
          category: string | null;
          template: string | null;
          status: string;
          required: number;
          completed: number;
          missingItems: string;
          hasTemplate: boolean;
          updatedAt: Date | string;
        }[]
      >`
        WITH readiness AS (
          SELECT
            product.id,
            product.sku,
            product.name,
            product.brand,
            category.name AS "category",
            template.name AS "template",
            product.status,
            product.updated_at AS "updatedAt",
            readiness.template_id IS NOT NULL AS "hasTemplate",
            readiness.required,
            readiness.completed,
            readiness.missing_items AS "missingItems"
          FROM products product
          INNER JOIN catalog_product_readiness readiness
            ON readiness.product_id = product.id
          LEFT JOIN attribute_templates template
            ON template.id = readiness.template_id
          LEFT JOIN catalog_categories category
            ON category.id = template.category_id
        )
        SELECT * FROM readiness
        WHERE status <> 'archived'
        ORDER BY ("hasTemplate" AND completed = required) DESC, "updatedAt" DESC, sku
        LIMIT ${query.pageSize ?? 250}
        OFFSET ${((query.page ?? 1) - 1) * (query.pageSize ?? 250)}
      `,
    ]);

    const eligibilityCounts = eligibility[0] ?? { publishable: 0, total: 0 };

    return this.response('publication', {
      operationalStatus: 'partial',
      metrics: [
        integerMetric('publishable', 'Elegibilidad base', eligibilityCounts.publishable),
        integerMetric(
          'requirements-complete',
          'Requisitos completos',
          eligibilityCounts.publishable,
        ),
        integerMetric(
          'requirements-incomplete',
          'Requisitos incompletos',
          eligibilityCounts.total - eligibilityCounts.publishable,
        ),
        integerMetric('in-review', 'En revisión', summary.inReview),
        integerMetric('published', 'Publicados', summary.published),
        integerMetric('draft', 'Borradores', summary.draft),
      ],
      columns: [
        { key: 'sku', label: 'SKU', type: 'text' },
        { key: 'name', label: 'Producto', type: 'text' },
        { key: 'brand', label: 'Marca', type: 'text' },
        { key: 'category', label: 'Categoría', type: 'text' },
        { key: 'template', label: 'Plantilla', type: 'text' },
        { key: 'eligibility', label: 'Elegibilidad base', type: 'status' },
        { key: 'publicationState', label: 'Estado del canal', type: 'status' },
        { key: 'reason', label: 'Motivo', type: 'text' },
        { key: 'missing', label: 'Obligatorios faltantes', type: 'text' },
        { key: 'status', label: 'Estado PIM', type: 'status' },
        { key: 'updatedAt', label: 'Actualizado', type: 'datetime' },
      ],
      rows: candidates.map((row) => ({
        id: row.id,
        values: {
          sku: row.sku,
          name: row.name,
          brand: row.brand,
          category: row.category ?? 'Sin categoría asignada',
          template: row.template ?? 'Sin plantilla activa',
          eligibility:
            row.hasTemplate && row.completed === row.required
              ? 'Requisitos completos'
              : 'Requisitos incompletos',
          publicationState: 'Canal no conectado',
          reason:
            'La completitud no acredita aprobación, resolución de conflictos ni publicación en PrestaShop.',
          missing: row.hasTemplate ? row.missingItems || '—' : 'Plantilla activa no asignada',
          status: row.status,
          updatedAt: toIsoString(row.updatedAt),
        },
      })),
      totalRows: eligibilityCounts.total,
      notices: [
        info(
          'base-eligibility',
          'Elegibilidad base calculada automáticamente',
          'Se comprueba si el SKU tiene plantilla activa, sus atributos obligatorios con valor y los activos requeridos subidos. Esta comprobación no acredita aprobación, conflictos resueltos ni publicación en un canal.',
        ),
        info(
          'publication-policy-by-category',
          'Selección de campos por categoría y plantilla',
          'Los administradores configuran la selección de atributos en cada plantilla. Los atributos inactivos se excluyen y el SKU mantiene su identidad. La selección no ejecuta una publicación en PrestaShop.',
        ),
      ],
      actions: [
        refreshAction('publication'),
        blockedAction(
          'publish',
          'Publicar en canal',
          'No existe una regla de elegibilidad aprobada ni un adaptador de canal operativo.',
        ),
        {
          id: 'configure-publication-fields',
          label: 'Configurar campos por categoría',
          availability: 'supported',
          method: 'PATCH',
          endpoint: '/api/v1/catalog/admin/templates/:templateId/attributes/:attributeDefinitionId',
        },
      ],
    });
  }

  private async readIntegrations(query: WorkspaceQuery): Promise<WorkspaceDto> {
    const [axInbox, integrationMonitor] = await Promise.all([
      new PostgresAxInboxReadModel(this.sql).read(query),
      new PostgresIntegrationMonitorReadModel(this.sql).read(),
    ]);
    // The query proves the configured PostgreSQL connection is live for this projection.
    await this.sql`SELECT 1`;
    const aiProviders = resolveAiCapabilityProviders(this.env);
    const axMockEnabled = this.env.AX_MOCK_MODE === 'local';
    const axReceiverEnabled =
      this.env.AX_INTEGRATION_MODE === 'inbound' &&
      this.env.AX_INTEGRATION_AUTH_MODE === 'static_bearer' &&
      Boolean(this.env.AX_INTEGRATION_TOKEN);
    const axMappingDependency =
      'Validar con Sismetic un lote con los tres niveles de categoría. CDR debe confirmar cómo tratar los SKU existentes antes de aplicarlos al catálogo.';
    const publicationDependency =
      'Falta confirmar el contrato de publicación en PrestaShop, el ambiente de pruebas, los accesos y el mapeo.';
    const ecommerceImagesConfigured = Boolean(
      this.env.ECOMMERCE_IMAGES_BASE_URL && this.env.ECOMMERCE_IMAGES_TOKEN,
    );
    const ecommerceAccessConfigured =
      this.env.APP_ENV === 'qas' &&
      Boolean(
        this.env.ECOMMERCE_QAS_EMAIL &&
        this.env.ECOMMERCE_QAS_PASSWORD &&
        this.env.ECOMMERCE_QAS_PRODUCT_IDS?.length,
      );
    const tecdocDependency =
      'CDR debe decidir si continúa con TecDoc y confirmar la licencia, la documentación y los accesos. La licencia descrita en la reunión permite la consulta en línea.';
    const rows: WorkspaceRow[] = [
      {
        id: 'postgresql',
        values: {
          system: 'PostgreSQL',
          configured: true,
          state: 'Conectado para lectura',
          operation: null,
          dependency: null,
        },
      },
      {
        id: 'queue',
        values: {
          system: 'Cola de trabajos',
          configured: true,
          state: this.env.QUEUE_DRIVER === 'sqs' ? 'SQS configurado' : 'Memoria local no durable',
          operation: null,
          dependency: null,
        },
      },
      {
        id: 'storage',
        values: {
          system: 'Almacenamiento de objetos',
          configured: true,
          state: this.env.STORAGE_DRIVER === 's3' ? 'S3 configurado' : 'Memoria local no durable',
          operation: null,
          dependency: null,
        },
      },
      {
        id: 'ai',
        values: {
          system: 'Proveedor de IA',
          configured: true,
          state: `Embeddings: ${aiProviders.embeddings}; generación: ${aiProviders.generation}; documentos: ${aiProviders.documentExtraction}`,
          operation: null,
          dependency: null,
        },
      },
      {
        id: 'ax',
        values: {
          system: 'Sismetic / Dynamics AX',
          configured: axReceiverEnabled,
          state: axReceiverEnabled
            ? 'Recepción habilitada en este entorno'
            : 'Recepción deshabilitada en este entorno',
          operation: 'Recepción PUSH de lotes de AX hacia el PIM con almacenamiento persistente.',
          dependency: axMappingDependency,
        },
      },
      {
        id: 'ax-mock',
        values: {
          system: 'Mock AX (desarrollo)',
          configured: axMockEnabled,
          state: axMockEnabled
            ? 'Receptor draft-0 local habilitado; memoria volátil y sin escritura al catálogo'
            : 'Deshabilitado por defecto; no es la integración AX de producción',
          operation: null,
          dependency: null,
        },
      },
      {
        id: 'prestashop',
        values: {
          system: 'PrestaShop',
          configured: false,
          state: 'Sin conexión',
          operation: 'Publicación del catálogo del PIM en el canal e-commerce.',
          dependency: publicationDependency,
        },
      },
      {
        id: 'ecommerce-images',
        values: {
          system: 'Imágenes e-commerce',
          configured: ecommerceImagesConfigured,
          state: ecommerceImagesConfigured
            ? 'Configurado para consultar'
            : 'Configuración pendiente',
          operation: 'Consulta y descarga de imágenes de Narviz para la migración inicial al PIM.',
          dependency: ecommerceImagesConfigured
            ? null
            : 'Configurar la URL del servicio y la credencial de Narviz recibida por el canal seguro.',
        },
      },
      {
        id: 'ecommerce-catalog',
        values: {
          system: 'Consulta e-commerce',
          configured: ecommerceAccessConfigured,
          state: ecommerceAccessConfigured
            ? 'Cuenta de pruebas configurada'
            : 'Pendiente de habilitar en QAS',
          operation:
            'Consulta y búsqueda textual de los SKU publicados autorizados para Narviz en QAS.',
          dependency: ecommerceAccessConfigured
            ? 'Validar el acceso y el contrato con Narviz. Acordar el alcance de producción.'
            : 'Tras la primera carga de Sismetic, CDR selecciona los SKU publicados de prueba y coordina el acceso con Narviz.',
        },
      },
      {
        id: 'tecdoc',
        values: {
          system: 'TecDoc',
          configured: false,
          state: 'Sin conexión',
          operation: 'Consulta en línea de referencias y aplicaciones vehiculares por SKU.',
          dependency: tecdocDependency,
        },
      },
      {
        id: 'manufacturers',
        values: {
          system: 'Fabricantes por marca',
          configured: false,
          state: 'Sin conexión',
          operation: 'Consulta de catálogos, fichas técnicas y planos en la fuente del fabricante.',
          dependency:
            'Para habilitar una conexión se requieren una fuente autorizada por marca, acceso, catálogo de referencia y reglas de mapeo.',
        },
      },
    ];
    const configured = rows.filter((row) => row.values.configured === true).length;

    return {
      axInbox,
      integrationMonitor,
      ...this.response('integrations', {
        operationalStatus: 'partial',
        metrics: [
          integerMetric('ax-received-batches', 'Lotes AX recibidos', axInbox.totalBatches),
          integerMetric('ax-received-records', 'Registros AX recibidos', axInbox.totalRecords),
          integerMetric(
            'ax-warning-records',
            'Registros con advertencias de contrato',
            integrationMonitor.summary.axWarningRecords,
          ),
          integerMetric('configured-components', 'Componentes configurados', configured),
          integerMetric(
            'blocked-external-systems',
            'Integraciones con requisitos pendientes',
            rows.filter((row) => typeof row.values.dependency === 'string').length,
          ),
          textMetric('environment', 'Entorno', this.env.APP_ENV),
        ],
        columns: [
          { key: 'system', label: 'Sistema', type: 'text' },
          { key: 'configured', label: 'Configurado', type: 'status' },
          { key: 'state', label: 'Estado real', type: 'status' },
          { key: 'operation', label: 'Alcance', type: 'text' },
          { key: 'dependency', label: 'Requisitos pendientes', type: 'text' },
        ],
        rows,
        notices: [
          info(
            'no-connectivity-test',
            'No se invocaron adaptadores externos',
            'La vista muestra configuración conocida y ejecuciones persistidas. Los estados de los conectores no provienen de una prueba de conexión.',
          ),
          axMockEnabled
            ? warning(
                'ax-mock-local',
                'Mock AX local habilitado',
                'El receptor draft-0 valida lotes con autenticación de máquina e idempotencia, los conserva solo en memoria y nunca modifica el catálogo. No demuestra conectividad con Dynamics AX.',
              )
            : info(
                'ax-mock-disabled',
                'Mock AX local deshabilitado',
                'Es el estado seguro por defecto. Para pruebas de contrato locales se habilita explícitamente con AX_MOCK_MODE=local y una credencial dedicada; QAS y PRD lo rechazan.',
              ),
        ],
        actions: [
          refreshAction('integrations'),
          axMockEnabled
            ? {
                id: 'receive-ax-mock-batch',
                label: 'Recibir lote en mock AX',
                availability: 'supported',
                method: 'POST',
                endpoint: '/api/v1/integrations/ax/mock/batches',
              }
            : blockedAction(
                'receive-ax-mock-batch',
                'Mock AX local',
                'El receptor provisional está deshabilitado. Solo puede activarse en local/test con una credencial de máquina dedicada.',
              ),
          blockedAction('sync-ax', 'Aplicar lotes AX al catálogo', axMappingDependency),
          blockedAction('publish-prestashop', 'Probar PrestaShop', publicationDependency),
          blockedAction('query-tecdoc', 'Consultar TecDoc', tecdocDependency),
        ],
      }),
    };
  }

  private async readReports(query: WorkspaceQuery): Promise<WorkspaceDto> {
    const reports = new PostgresReportsReadModel(this.sql);
    const format = query.report ?? 'summary';
    if (format !== 'summary') return reports.read(format, query);
    const [summary, metadata, searchReport] = await Promise.all([
      this.readReportSummary(),
      reports.metadata(query),
      reports.searchReport(query),
    ]);
    return { ...summary, ...metadata, searchReport };
  }

  private async readReportSummary(): Promise<WorkspaceDto> {
    const [products, groups, brands, categories, dashboard] = await Promise.all([
      this.productSummary(),
      this.groupSummary(),
      this.sql<{ brand: string | null; products: number }[]>`
        SELECT NULLIF(BTRIM(brand), '') AS "brand", COUNT(*)::int AS "products"
        FROM products
        GROUP BY NULLIF(BTRIM(brand), '')
        ORDER BY COUNT(*) DESC, NULLIF(BTRIM(brand), '') NULLS LAST
        LIMIT 20
      `,
      this.sql<{ categoryId: string; category: string; products: number }[]>`
        WITH RECURSIVE category_roots AS (
          SELECT id AS category_id, id AS root_id
          FROM catalog_categories
          WHERE parent_id IS NULL AND active = true

          UNION

          SELECT child.id AS category_id, ancestor.root_id
          FROM catalog_categories child
          INNER JOIN category_roots ancestor ON child.parent_id = ancestor.category_id
          WHERE child.active = true
        )
        SELECT
          root.id::text AS "categoryId",
          root.name AS "category",
          COUNT(DISTINCT product.id)::int AS "products"
        FROM catalog_categories root
        LEFT JOIN category_roots descendant ON descendant.root_id = root.id
        LEFT JOIN attribute_templates template
          ON template.category_id = descendant.category_id
         AND template.status = 'active'
        LEFT JOIN product_template_assignments assignment
          ON assignment.template_id = template.id
        LEFT JOIN products product ON product.id = assignment.product_id
        WHERE root.parent_id IS NULL AND root.active = true
        GROUP BY root.id, root.name
        ORDER BY COUNT(DISTINCT product.id) DESC, root.name, root.id
      `,
      this.sql<
        {
          affected: number;
          completion: number;
          publishable: number;
          activeTemplates: number;
          duplicates: number;
          withoutImage: number;
          withoutTechnicalSheet: number;
          sourceConflicts: number;
        }[]
      >`
        WITH readiness AS (
          SELECT
            product.id,
            product.status,
            readiness.template_id,
            readiness.required,
            readiness.completed
          FROM products product
          INNER JOIN catalog_product_readiness readiness
            ON readiness.product_id = product.id
        )
        SELECT
          COUNT(*) FILTER (
            WHERE template_id IS NULL OR completed < required
          )::int AS "affected",
          COALESCE(ROUND(AVG(
            CASE
              WHEN template_id IS NULL THEN 0
              WHEN required = 0 THEN 100
              ELSE completed::numeric * 100 / required
            END
          )), 0)::int AS "completion",
          COUNT(*) FILTER (
            WHERE status <> 'archived' AND template_id IS NOT NULL AND completed = required
          )::int AS "publishable",
          (SELECT COUNT(*)::int FROM attribute_templates WHERE status = 'active')
            AS "activeTemplates",
          (SELECT COUNT(*)::int FROM quality_review_items WHERE kind='duplicate' AND status='pending') AS duplicates,
          (SELECT COUNT(*)::int FROM products p WHERE NOT EXISTS (SELECT 1 FROM product_assets a WHERE a.product_id=p.id AND a.type_code='FOTO' AND a.deleted_at IS NULL)) AS "withoutImage",
          (SELECT COUNT(*)::int FROM products p WHERE NOT EXISTS (SELECT 1 FROM product_assets a WHERE a.product_id=p.id AND a.type_code='FT' AND a.deleted_at IS NULL)) AS "withoutTechnicalSheet",
          (SELECT COUNT(DISTINCT q.product_id)::int FROM quality_review_items q WHERE q.kind='attribute' AND q.status='pending' AND (SELECT COUNT(DISTINCT candidate->'value') FROM jsonb_array_elements(q.data->'candidates') candidate)>1) AS "sourceConflicts"
        FROM readiness
      `,
    ]);
    const dashboardCounts = dashboard[0] ?? {
      affected: 0,
      completion: 0,
      publishable: 0,
      activeTemplates: 0,
      duplicates: 0,
      withoutImage: 0,
      withoutTechnicalSheet: 0,
      sourceConflicts: 0,
    };
    const rows: WorkspaceRow[] = [
      {
        id: 'status:draft',
        values: { section: 'Estado', indicator: 'draft', value: products.draft },
      },
      {
        id: 'status:in_review',
        values: { section: 'Estado', indicator: 'in_review', value: products.inReview },
      },
      {
        id: 'status:published',
        values: { section: 'Estado', indicator: 'published', value: products.published },
      },
      {
        id: 'status:archived',
        values: { section: 'Estado', indicator: 'archived', value: products.archived },
      },
      ...brands.map((row, index) => ({
        id: `brand:${row.brand ?? 'missing'}:${index}`,
        values: { section: 'Marca', indicator: row.brand ?? 'Sin marca', value: row.products },
      })),
      ...categories.map((row) => ({
        id: `category:${row.categoryId}`,
        values: {
          section: 'Categoría',
          indicator: row.category,
          value: row.products,
        },
      })),
    ];

    return this.response('reports', {
      operationalStatus: 'partial',
      metrics: [
        integerMetric('products', 'Productos', products.total),
        integerMetric('brands', 'Marcas', products.brands),
        integerMetric('groups', 'Grupos unificadores', groups.groups),
        integerMetric('memberships', 'Membresías', groups.memberships),
        integerMetric('in-review', 'En revisión', products.inReview),
        integerMetric('affected-products', 'Productos con hallazgos', dashboardCounts.affected),
        integerMetric('completion', 'Completitud media (%)', dashboardCounts.completion),
        integerMetric('publishable', 'Elegibilidad base', dashboardCounts.publishable),
        integerMetric('active-templates', 'Plantillas activas', dashboardCounts.activeTemplates),
        integerMetric('duplicates', 'Alertas de posibles duplicados', dashboardCounts.duplicates),
        integerMetric('without-image', 'Sin imagen', dashboardCounts.withoutImage),
        integerMetric(
          'without-technical-sheet',
          'Sin ficha técnica',
          dashboardCounts.withoutTechnicalSheet,
        ),
        integerMetric(
          'source-conflicts',
          'Con conflicto de fuente',
          dashboardCounts.sourceConflicts,
        ),
        integerMetric('blocked-external-systems', 'Sistemas externos bloqueados', 3),
        ...(products.updatedAt
          ? [
              {
                key: 'last-product-update',
                label: 'Última actualización',
                value: toIsoString(products.updatedAt),
                format: 'datetime' as const,
              },
            ]
          : []),
      ],
      columns: [
        { key: 'section', label: 'Sección', type: 'text' },
        { key: 'indicator', label: 'Indicador', type: 'text' },
        { key: 'value', label: 'Cantidad', type: 'number' },
      ],
      rows,
      notices: [
        info(
          'live-aggregates',
          'Agregados calculados en PostgreSQL',
          'Los conteos, la completitud y la elegibilidad base se calculan sobre todo el catálogo persistido y sus plantillas activas; no se proyectan desde la página visible.',
        ),
        info(
          'client-report-formats-available',
          'Formatos PIM disponibles',
          'REPORTE ATRIBUTOS, REPORTE GENERAL y REPORTE RESULTADOS DE PERIODO se consultan como proyecciones separadas desde las vistas del módulo.',
        ),
      ],
      actions: [this.reportRefreshAction('summary')],
    });
  }

  private async readAdministration(actor: AuthenticatedActor): Promise<WorkspaceDto> {
    const policies = (await this.modulePolicies.read()).policies;
    const managedIdentity = this.env.AUTH_MODE === 'managed';
    const localAccount =
      this.env.AUTH_MODE === 'local' && this.env.AUTH_LOCAL_EMAIL && this.env.AUTH_LOCAL_USER_ID
        ? {
            email: this.env.AUTH_LOCAL_EMAIL,
            id: this.env.AUTH_LOCAL_USER_ID,
            roles: this.env.AUTH_LOCAL_ROLES ?? [],
          }
        : null;
    const roles = [...new Set(actor.roles)];
    const capabilities = capabilitiesForActor(actor);
    return this.response('administration', {
      operationalStatus: 'partial',
      roleCapabilities: [Role.Administrator, Role.Purchasing, Role.Sales].map((role) => ({
        role,
        capabilities: this.modulePolicies.forRole(role, policies),
      })),
      metrics: [
        ...(managedIdentity
          ? []
          : [
              integerMetric('users', 'Cuentas locales configuradas', localAccount ? 1 : 0),
              integerMetric(
                'active-users',
                'Cuentas habilitadas en este entorno',
                localAccount ? 1 : 0,
              ),
              integerMetric('inactive-users', 'Cuentas locales inactivas', 0),
            ]),
        textMetric('actor', 'Usuario autenticado', actor.email),
        integerMetric('roles', 'Roles efectivos', roles.length),
        integerMetric('capabilities', 'Capacidades efectivas', capabilities.length),
        textMetric('auth-mode', 'Modo de autenticación', this.env.AUTH_MODE),
      ],
      columns: [
        { key: 'kind', label: 'Tipo', type: 'status' },
        { key: 'grant', label: 'Asignación efectiva', type: 'text' },
        { key: 'actor', label: 'Actor', type: 'text' },
      ],
      rows: [
        ...(localAccount
          ? [
              {
                id: `user:${localAccount.id}`,
                values: {
                  kind: 'Cuenta local habilitada',
                  grant: localAccount.roles.join(' · '),
                  actor: localAccount.email,
                },
              },
            ]
          : []),
        ...roles.map((role) => ({
          id: `role:${role}`,
          values: { kind: 'Rol', grant: role, actor: actor.email },
        })),
        ...capabilities.map((capability) => ({
          id: `capability:${capability}`,
          values: { kind: 'Capacidad', grant: capability, actor: actor.email },
        })),
      ],
      notices: [
        managedIdentity
          ? info(
              'managed-auth',
              'Identidad administrada',
              'La vista Usuarios consulta las cuentas y sus estados de activación.',
            )
          : warning(
              'local-auth',
              'Identidad local temporal',
              'La gestión de cuentas se habilita al configurar el modo administrado del PIM.',
            ),
      ],
      actions: [
        {
          id: 'current-session',
          label: 'Consultar sesión actual',
          availability: 'supported',
          method: 'GET',
          endpoint: '/api/v1/auth/me',
        },
        refreshAction('administration'),
        managedIdentity
          ? {
              id: 'manage-users',
              label: 'Gestionar usuarios',
              availability: 'supported',
              method: 'GET',
              endpoint: '/api/v1/identity/users',
            }
          : blockedAction(
              'manage-users',
              'Gestionar usuarios',
              'Habilitar el modo administrado del PIM.',
            ),
        {
          id: 'configure-role-modules',
          label: 'Configurar módulos por perfil',
          availability: 'supported',
          method: 'PATCH',
          endpoint: '/api/v1/identity/module-policies',
        },
      ],
    });
  }
}
