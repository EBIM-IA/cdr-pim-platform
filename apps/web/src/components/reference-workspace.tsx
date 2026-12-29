'use client';

import type {
  AuthenticatedActorDto,
  ReportFormat,
  WorkspaceDto,
  WorkspaceMetric,
  WorkspaceRow,
} from '@cdr/contracts';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Boxes,
  CheckCircle2,
  Clock3,
  Database,
  FileArchive,
  FileSearch,
  Gauge,
  ImageIcon,
  KeyRound,
  Link2,
  ListChecks,
  RefreshCw,
  Search,
  ServerCog,
  ShieldCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { PdfDesignWorkspace } from '@/components/pdf-design-workspace';
import { PageHeader } from '@/components/page-header';
import { AuditWorkspace } from '@/components/audit-workspace';
import { CatalogQualityWorkspace } from '@/components/catalog-quality-workspace';
import {
  AdministrationReferenceView,
  IntegrationsReferenceView,
} from '@/components/operations-reference-views';
import { ProductCatalogsWorkspace } from '@/components/product-catalogs-workspace';
import { PublicationWorkspace } from '@/components/publication-workspace';
import {
  OperationsSecondaryWorkspace,
  type OperationsSecondaryView,
  type OperationsWorkspaceSlug,
} from '@/components/operations-secondary-workspace';
import {
  isQualitySecondaryView,
  QualitySecondaryWorkspace,
} from '@/components/quality-secondary-workspace';
import { ScreenGuide } from '@/components/screen-guide';
import { SmartSearchWorkspace } from '@/components/smart-search-workspace';
import { StatePanel } from '@/components/state-panel';
import { StatusBadge, statusLabel, statusTone } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspaceData } from '@/components/use-workspace-data';
import { canConsultEcommerceImages } from '@/lib/auth';
import type { ModuleDefinition, ModuleSlug } from '@/lib/module-definitions';
import {
  filterWorkspaceRows,
  formatWorkspaceCell,
  formatWorkspaceDateTime,
  formatWorkspaceMetric,
  isCompactWorkspaceStatus,
} from '@/lib/workspace-view';
import { cn } from '@/lib/utils';

interface WorkspaceView {
  id: string;
  label: string;
  title: string;
  description: string;
  icon: LucideIcon;
  mode: 'records' | 'connectors' | 'reports' | 'capabilities';
}

const workspaceViews: Partial<Record<ModuleSlug, readonly WorkspaceView[]>> = {
  documents: [
    {
      id: 'assets',
      label: 'Activos del SKU',
      title: 'Imágenes y documentos',
      description:
        'Activos digitales asociados al producto, con tipo, procedencia y estado técnico.',
      icon: ImageIcon,
      mode: 'records',
    },
    {
      id: 'bulk',
      label: 'Carga masiva ZIP',
      title: 'Carga masiva de documentos',
      description: 'Convención por SKU, validación previa y carga parcial de archivos aceptados.',
      icon: FileArchive,
      mode: 'capabilities',
    },
  ],
  catalogs: [
    {
      id: 'catalogs',
      label: 'Catálogos PDF',
      title: 'Catálogos',
      description: 'Catálogos PDF por marca, vigencia y estado.',
      icon: FileArchive,
      mode: 'capabilities',
    },
  ],
  quality: [
    {
      id: 'quality',
      label: 'Calidad',
      title: 'Calidad del catálogo',
      description: 'Completitud, obligatorios, documentos y reglas del catálogo.',
      icon: Gauge,
      mode: 'records',
    },
    {
      id: 'search',
      label: 'Búsqueda inteligente',
      title: 'Búsqueda inteligente',
      description:
        'Consulta de productos y homólogos elegibles sin alterar la identidad de los SKU.',
      icon: Search,
      mode: 'capabilities',
    },
    {
      id: 'extraction',
      label: 'Extracción IA',
      title: 'Revisión de extracción IA',
      description:
        'Comparación entre el valor vigente y una sugerencia trazable que requiere decisión humana.',
      icon: Bot,
      mode: 'capabilities',
    },
    {
      id: 'commercial',
      label: 'Descripción comercial',
      title: 'Descripción comercial con IA',
      description: 'Comparación entre la ficha técnica aprobada y la propuesta comercial.',
      icon: Bot,
      mode: 'capabilities',
    },
    {
      id: 'duplicates',
      label: 'Duplicados',
      title: 'Posibles duplicados',
      description:
        'Candidatos para comparación; el sistema nunca fusiona productos automáticamente.',
      icon: Boxes,
      mode: 'capabilities',
    },
    {
      id: 'review',
      label: 'Bandeja',
      title: 'Bandeja de revisión y aprobación',
      description: 'Solicitudes pendientes, aprobadas y devueltas para ajuste con trazabilidad.',
      icon: ListChecks,
      mode: 'capabilities',
    },
    {
      id: 'sources',
      label: 'Fuentes',
      title: 'Prioridad de fuentes',
      description: 'Explica el valor vigente, su fuente y las decisiones de override humano.',
      icon: FileSearch,
      mode: 'capabilities',
    },
    {
      id: 'conflict',
      label: 'Resolver conflicto',
      title: 'Resolver conflicto de fuentes',
      description: 'Candidatos de fuente, propuesta y override humano documentado.',
      icon: AlertTriangle,
      mode: 'capabilities',
    },
  ],
  publication: [
    {
      id: 'channels',
      label: 'Por canal',
      title: 'Publicación por canal',
      description: 'Estado PIM y condiciones conocidas antes de exponer un SKU a un canal.',
      icon: Gauge,
      mode: 'records',
    },
    {
      id: 'prestashop',
      label: 'PrestaShop',
      title: 'Canal PrestaShop',
      description: 'Operaciones de consumo y vista previa de los datos de cada SKU.',
      icon: ServerCog,
      mode: 'capabilities',
    },
    {
      id: 'images',
      label: 'Migración de imágenes',
      title: 'Migración de imágenes PrestaShop',
      description:
        'Consulta las fotos del ecommerce y añade las seleccionadas a la galería del SKU en el PIM.',
      icon: ImageIcon,
      mode: 'capabilities',
    },
  ],
  integrations: [
    {
      id: 'monitor',
      label: 'Monitor',
      title: 'Monitor de integraciones',
      description: 'Ejecuciones, lotes, errores y seguimiento por conector.',
      icon: Activity,
      mode: 'connectors',
    },
    {
      id: 'sources',
      label: 'Fuentes externas',
      title: 'Fuentes externas',
      description: 'Fuentes de enriquecimiento, prioridad y candidatos del SKU.',
      icon: Link2,
      mode: 'capabilities',
    },
    {
      id: 'batches',
      label: 'Lotes AX',
      title: 'Detalle de lote Sismetic / AX',
      description: 'Cabecera del lote y errores por registro recibidos de Sismetic / AX.',
      icon: FileArchive,
      mode: 'capabilities',
    },
  ],
  reports: [
    {
      id: 'reports',
      label: 'Resumen',
      title: 'Resumen de reportes',
      description:
        'Tabla lineal de agregados vivos, con filtros y exportación de las filas visibles.',
      icon: BarChart3,
      mode: 'reports',
    },
    {
      id: 'attribute-report',
      label: 'Reporte atributos',
      title: 'REPORTE ATRIBUTOS',
      description: 'Historial real de cambios de atributos registrado por la auditoría.',
      icon: ListChecks,
      mode: 'reports',
    },
    {
      id: 'general-report',
      label: 'Reporte general',
      title: 'REPORTE GENERAL (RESULTADOS)',
      description:
        'Estado vigente por SKU; las columnas históricas quedan vacías cuando no existe baseline.',
      icon: Database,
      mode: 'reports',
    },
    {
      id: 'period-report',
      label: 'Resultados de período',
      title: 'REPORTE RESULTADOS DE PERIODO',
      description: 'Productos únicos con cambios auditados, agregados por mes calendario UTC.',
      icon: Clock3,
      mode: 'reports',
    },
    {
      id: 'data',
      label: 'Datos agregados',
      title: 'Agregados del catálogo',
      description: 'Conteos persistidos por estado y marca, calculados en PostgreSQL.',
      icon: Database,
      mode: 'records',
    },
    {
      id: 'searches',
      label: 'Búsquedas',
      title: 'Reporte de búsquedas',
      description: 'Consultas frecuentes, fallidas y sin coincidencia cuando exista telemetría.',
      icon: Search,
      mode: 'capabilities',
    },
  ],
  administration: [
    {
      id: 'users',
      label: 'Usuarios',
      title: 'Usuarios',
      description: 'Usuarios, roles y estado de acceso al PIM.',
      icon: Users,
      mode: 'capabilities',
    },
    {
      id: 'roles',
      label: 'Roles y permisos',
      title: 'Roles y permisos',
      description: 'Permisos vigentes para Administración, Compras y Ventas.',
      icon: KeyRound,
      mode: 'records',
    },
    {
      id: 'audit',
      label: 'Auditoría',
      title: 'Auditoría y trazabilidad',
      description: 'Cambios persistidos con actor, origen, valores y motivo.',
      icon: ShieldCheck,
      mode: 'capabilities',
    },
    {
      id: 'settings',
      label: 'Catálogos',
      title: 'Catálogos de configuración',
      description:
        'Unidades, marcas, identificadores y vocabularios gobernados por Administración.',
      icon: ServerCog,
      mode: 'capabilities',
    },
    {
      id: 'pdf-design',
      label: 'Diseño de ficha PDF',
      title: 'Diseño de ficha PDF',
      description:
        'Formato, logotipos, fuentes y secciones de la ficha técnica, con vista previa del PDF.',
      icon: FileArchive,
      mode: 'capabilities',
    },
  ],
};

function metricValue(metric: WorkspaceMetric): string {
  return formatWorkspaceMetric(metric);
}

function Metrics({ workspace }: { workspace: WorkspaceDto }) {
  const icons = [Activity, Database, CheckCircle2, Clock3] as const;
  return (
    <section className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Indicadores">
      {workspace.metrics.slice(0, 4).map((metric, index) => {
        const Icon = icons[index % icons.length] ?? Activity;
        return (
          <Card key={metric.key} className="flex min-h-28 items-start gap-3 p-4 sm:p-5">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-orange-100 text-primary">
              <Icon aria-hidden="true" className="size-5" />
            </span>
            <span className="min-w-0">
              <small className="text-muted-foreground">{metric.label}</small>
              <strong className="mt-1 block break-words text-2xl tracking-tight text-cdr-ink">
                {metricValue(metric)}
              </strong>
            </span>
          </Card>
        );
      })}
    </section>
  );
}

function RecordTable({ workspace }: { workspace: WorkspaceDto }) {
  const [query, setQuery] = useState('');
  const rows = useMemo(
    () => filterWorkspaceRows(workspace.rows, workspace.columns, query),
    [query, workspace.columns, workspace.rows],
  );

  return (
    <Card className="overflow-hidden">
      <div className="border-b bg-slate-50/70 p-4">
        <label className="relative block max-w-xl">
          <span className="sr-only">Buscar en los registros</span>
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar en los datos del módulo…"
            className="bg-white pl-9"
          />
        </label>
      </div>
      {workspace.columns.length > 0 && rows.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b bg-slate-50 text-[11px] uppercase tracking-wide text-muted-foreground">
              <tr>
                {workspace.columns.map((column) => (
                  <th key={column.key} scope="col" className="px-4 py-3">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((row) => (
                <tr key={row.id} className="hover:bg-orange-50/40">
                  {workspace.columns.map((column) => {
                    const formatted = formatWorkspaceCell(row.values[column.key], column);
                    return (
                      <td key={column.key} className="max-w-80 px-4 py-3 align-top">
                        {column.type === 'status' && isCompactWorkspaceStatus(formatted) ? (
                          <StatusBadge tone={statusTone(formatted)}>
                            {statusLabel(formatted)}
                          </StatusBadge>
                        ) : (
                          <span className="break-words text-slate-700">{formatted}</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-5">
          <StatePanel
            variant="empty"
            title={query ? 'Sin coincidencias' : 'Sin registros disponibles'}
            description={
              query
                ? 'Ajusta la búsqueda para consultar las filas entregadas por el backend.'
                : 'El backend no publicó registros para esta vista. No se muestran datos de demostración como si fueran reales.'
            }
            {...(query ? { actionLabel: 'Limpiar búsqueda', onAction: () => setQuery('') } : {})}
          />
        </div>
      )}
      <div className="border-t px-4 py-3 text-xs text-muted-foreground">
        {rows.length} de {workspace.totalRows} registros · actualizado{' '}
        {formatWorkspaceDateTime(workspace.generatedAt)}
      </div>
    </Card>
  );
}

function ConnectorCards({ rows }: { rows: readonly WorkspaceRow[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((row) => {
        const name = String(row.values.system ?? row.id);
        const state = String(row.values.state ?? 'Sin estado');
        const configured = row.values.configured === true;
        return (
          <Card key={row.id} className="flex min-h-44 flex-col p-5">
            <div className="flex items-start justify-between gap-3">
              <span className="grid size-10 place-items-center rounded-full bg-orange-100 text-primary">
                <ServerCog className="size-5" aria-hidden="true" />
              </span>
              <StatusBadge tone={configured ? 'success' : 'warning'}>
                {configured ? 'Configurado' : 'Pendiente'}
              </StatusBadge>
            </div>
            <h3 className="mt-4 font-semibold text-cdr-ink">{name}</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{state}</p>
          </Card>
        );
      })}
    </div>
  );
}

function CapabilityPanel({ workspace, view }: { workspace: WorkspaceDto; view: WorkspaceView }) {
  const blocked = workspace.actions.filter((action) => action.availability === 'blocked');
  const Icon = view.icon;
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(280px,0.8fr)]">
      <Card className="p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="grid size-11 shrink-0 place-items-center rounded-full bg-orange-100 text-primary">
            <Icon className="size-5" aria-hidden="true" />
          </span>
          <div>
            <h3 className="font-semibold text-cdr-ink">Alcance funcional</h3>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{view.description}</p>
          </div>
        </div>
        <div className="mt-5 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950">
          <strong className="block">Conectado al estado real del backend</strong>
          <span className="mt-1 block leading-relaxed opacity-80">
            Esta vista no simula confirmaciones. Las operaciones se habilitan únicamente cuando la
            API declara un endpoint soportado y el usuario posee la capacidad requerida.
          </span>
        </div>
      </Card>
      <Card className="p-5">
        <h3 className="font-semibold text-cdr-ink">Dependencias y acciones</h3>
        <ul className="mt-4 space-y-3">
          {blocked.length > 0 ? (
            blocked.map((action) => (
              <li key={action.id} className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <span className="flex items-center gap-2 text-sm font-semibold text-amber-950">
                  <AlertTriangle className="size-4" aria-hidden="true" /> {action.label}
                </span>
                <p className="mt-1 text-xs leading-relaxed text-amber-900/75">{action.reason}</p>
              </li>
            ))
          ) : (
            <li className="text-sm text-muted-foreground">
              No hay dependencias bloqueantes declaradas.
            </li>
          )}
        </ul>
      </Card>
    </div>
  );
}

function selectedFromLocation(views: readonly WorkspaceView[]): string {
  if (typeof window === 'undefined') return views[0]?.id ?? '';
  const requested = new URLSearchParams(window.location.search).get('view');
  return views.some((view) => view.id === requested) ? (requested ?? '') : (views[0]?.id ?? '');
}

function reportFormatForView(view: string | undefined): ReportFormat {
  if (view === 'attribute-report') return 'attribute_changes';
  if (view === 'general-report') return 'general_results';
  if (view === 'period-report') return 'period_results';
  return 'summary';
}

export function ReferenceWorkspace({
  definition,
  actor,
}: {
  definition: ModuleDefinition;
  actor?: AuthenticatedActorDto;
}) {
  const views = workspaceViews[definition.slug] ?? [];
  const [selected, setSelected] = useState(views[0]?.id ?? '');
  const [pdfDownloadTarget, setPdfDownloadTarget] = useState<HTMLDivElement | null>(null);
  const [axBatchId, setAxBatchId] = useState<string | undefined>();
  const [initialSearchQuery, setInitialSearchQuery] = useState<string | undefined>();
  const active = views.find((view) => view.id === selected) ?? views[0];
  const { workspace, loading, error, reload } = useWorkspaceData(
    definition.slug,
    definition.slug === 'reports'
      ? { report: reportFormatForView(active?.id) }
      : definition.slug === 'integrations' && axBatchId
        ? { axBatchId }
        : {},
  );

  useEffect(() => {
    setSelected(selectedFromLocation(views));
    setAxBatchId(new URLSearchParams(window.location.search).get('axBatchId') ?? undefined);
    setInitialSearchQuery(new URLSearchParams(window.location.search).get('q') ?? undefined);
  }, [views]);

  if (!active) return null;

  const operationsSlug = (
    ['publication', 'integrations', 'reports', 'administration'] as const
  ).find((slug) => slug === definition.slug);
  const useOperationsSecondary = operationsSlug;
  const changeView = (id: string) => {
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.set('view', id);
    if (definition.slug === 'integrations' && id !== 'batches') {
      setAxBatchId(undefined);
      url.searchParams.delete('axBatchId');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  };
  const pdfDesignerActive = definition.slug === 'administration' && active.id === 'pdf-design';
  const ecommerceImagesActive = definition.slug === 'publication' && active.id === 'images';
  const canQueryImages = canConsultEcommerceImages(actor?.capabilities ?? []);
  const navigation =
    definition.slug !== 'catalogs' ? (
      <nav
        className={
          pdfDesignerActive
            ? 'mb-5 flex gap-1.5 overflow-x-auto border-b pb-3'
            : 'mb-5 flex gap-1 overflow-x-auto border-b'
        }
        aria-label={`Vistas de ${definition.label}`}
      >
        {views.map((view) => {
          const Icon = view.icon;
          const current = view.id === active.id;
          return (
            <button
              key={view.id}
              type="button"
              onClick={() => changeView(view.id)}
              aria-current={current ? 'page' : undefined}
              className={cn(
                pdfDesignerActive
                  ? 'inline-flex shrink-0 items-center rounded-full px-3.5 py-1.5 text-xs font-bold transition'
                  : 'inline-flex min-h-10 shrink-0 items-center gap-2 border-b-2 px-4 py-2 text-sm transition',
                pdfDesignerActive
                  ? current
                    ? 'bg-primary text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : current
                    ? 'border-primary bg-white text-primary'
                    : 'border-transparent text-slate-600 hover:bg-slate-50',
              )}
            >
              {!pdfDesignerActive ? <Icon className="size-4" aria-hidden="true" /> : null}
              {pdfDesignerActive && view.id === 'settings'
                ? 'Catálogos de configuración'
                : view.label}
            </button>
          );
        })}
      </nav>
    ) : null;

  return (
    <>
      {pdfDesignerActive ? navigation : null}
      <PageHeader
        eyebrow={definition.eyebrow}
        title={active.title}
        description={active.description}
        actions={
          pdfDesignerActive ? (
            <div ref={setPdfDownloadTarget} />
          ) : (
            <Button variant="outline" onClick={reload} disabled={loading}>
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} aria-hidden="true" />
              Actualizar
            </Button>
          )
        }
      />
      {ecommerceImagesActive ? (
        <ScreenGuide
          objective="Recupera fotografías del ecommerce para completar la galería del SKU en el PIM."
          actions={[
            'Consulta un SKU o arma un lote de hasta 100 referencias.',
            'Si el SKU del ecommerce difiere del código PIM, ingrésalo tal como aparece en la tienda.',
            'Selecciona las fotos que quieras incorporar y revisa los resultados en el historial.',
          ]}
          dataSource="Narviz devuelve las fotografías disponibles. El PIM registra los archivos importados en el historial."
        />
      ) : (
        <ScreenGuide
          objective={definition.objective}
          actions={definition.actions}
          dataSource={definition.dataSource}
          limitation={definition.limitation}
        />
      )}

      {!pdfDesignerActive ? navigation : null}

      {definition.slug === 'administration' && active.id === 'pdf-design' ? (
        <PdfDesignWorkspace
          canManage={actor?.capabilities.includes('administration:manage') ?? false}
          downloadActionTarget={pdfDownloadTarget}
        />
      ) : null}
      {loading && active.id !== 'pdf-design' ? (
        <div className="space-y-4" aria-label="Cargando módulo" aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => (
              <Skeleton key={index} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-80 rounded-xl" />
        </div>
      ) : null}
      {!loading && error && active.id !== 'pdf-design' ? (
        <StatePanel
          variant="error"
          title="No pudimos cargar este módulo"
          description={error}
          actionLabel="Reintentar"
          onAction={reload}
        />
      ) : null}
      {!loading && workspace && active.id !== 'pdf-design' ? (
        definition.slug === 'quality' && active.id === 'quality' ? (
          <CatalogQualityWorkspace workspace={workspace} />
        ) : definition.slug === 'publication' ? (
          <PublicationWorkspace
            workspace={workspace}
            view={active.id as 'channels' | 'prestashop' | 'images'}
            canManage={actor?.capabilities.includes('administration:manage') ?? false}
            canQueryImages={canQueryImages}
            canImportImages={
              canQueryImages && actor?.capabilities.includes('catalog:write') === true
            }
          />
        ) : definition.slug === 'integrations' ? (
          <IntegrationsReferenceView
            workspace={workspace}
            view={active.id as 'sources' | 'monitor' | 'batches'}
            canProcessCatalog={
              actor?.capabilities.includes('administration:manage') === true &&
              actor.capabilities.includes('integrations:manage') &&
              actor.capabilities.includes('catalog:write')
            }
            canManageAlerts={actor?.capabilities.includes('administration:manage') ?? false}
          />
        ) : definition.slug === 'administration' &&
          (active.id === 'users' || active.id === 'roles') ? (
          <AdministrationReferenceView
            workspace={workspace}
            view={active.id}
            {...(actor ? { actor } : {})}
          />
        ) : definition.slug === 'administration' && active.id === 'audit' ? (
          <AuditWorkspace embedded />
        ) : definition.slug === 'catalogs' ? (
          <ProductCatalogsWorkspace
            workspace={workspace}
            canManage={actor?.capabilities.includes('product-catalogs:write') ?? false}
            canShare={actor?.capabilities.includes('product-catalogs:share') ?? false}
            canViewAudit={actor?.capabilities.includes('audit:read') ?? false}
          />
        ) : definition.slug === 'quality' && active.id === 'search' ? (
          <SmartSearchWorkspace
            {...(initialSearchQuery ? { initialQuery: initialSearchQuery } : {})}
            canViewSearchReports={
              !!actor?.capabilities.includes('menu:reports:view') &&
              actor.capabilities.includes('reports:read')
            }
            canManageSettings={actor?.capabilities.includes('administration:manage') ?? false}
          />
        ) : definition.slug === 'quality' && isQualitySecondaryView(active.id) ? (
          <QualitySecondaryWorkspace view={active.id} workspace={workspace} />
        ) : useOperationsSecondary ? (
          <div className="space-y-5">
            <OperationsSecondaryWorkspace
              workspace={workspace}
              slug={operationsSlug as OperationsWorkspaceSlug}
              view={active.id as OperationsSecondaryView}
              onRefresh={reload}
              refreshing={loading}
            />
            {definition.slug === 'administration' && active.id === 'audit' ? (
              <AuditWorkspace embedded />
            ) : null}
          </div>
        ) : (
          <div>
            <Metrics workspace={workspace} />
            {workspace.notices.length > 0 ? (
              <div className="mb-5 grid gap-3 lg:grid-cols-2">
                {workspace.notices.map((notice) => (
                  <div
                    key={notice.id}
                    className={cn(
                      'rounded-xl border p-4 text-sm',
                      notice.severity === 'error'
                        ? 'border-red-200 bg-red-50 text-red-950'
                        : notice.severity === 'warning'
                          ? 'border-amber-200 bg-amber-50 text-amber-950'
                          : 'border-blue-200 bg-blue-50 text-blue-950',
                    )}
                  >
                    <strong>{notice.title}</strong>
                    <p className="mt-1 leading-relaxed opacity-75">{notice.message}</p>
                  </div>
                ))}
              </div>
            ) : null}
            {active.mode === 'records' ? <RecordTable workspace={workspace} /> : null}
            {active.mode === 'connectors' ? <ConnectorCards rows={workspace.rows} /> : null}
            {definition.slug === 'administration' && active.id === 'audit' ? (
              <AuditWorkspace embedded />
            ) : active.mode === 'capabilities' ? (
              <CapabilityPanel workspace={workspace} view={active} />
            ) : null}
          </div>
        )
      ) : null}
    </>
  );
}
