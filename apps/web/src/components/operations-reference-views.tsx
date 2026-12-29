'use client';

import type {
  AdminCatalogCategoryDto,
  AuthenticatedActorDto,
  AuthCapability,
  AxInboxMonitorDto,
  AxProduct,
  CatalogWorkbookProductDto,
  WorkspaceDto,
} from '@cdr/contracts';
import { Activity, Database, FileArchive, Search } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { ModulePolicyEditor } from '@/components/module-policy-editor';
import { AdministrationUsersView } from '@/components/administration-users-view';
import { AxCatalogPanel } from '@/components/ax-catalog-panel';
import { AxAlertSettings } from '@/components/ax-alert-settings';
import { IntegrationExecutionMonitor } from '@/components/integration-execution-monitor';
import { IntegrationSourceCandidates } from '@/components/integration-source-candidates';
import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { WorkspaceDrawer } from '@/components/workspace-drawer';
import { listAdminCategories } from '@/lib/catalog-admin-api';
import { fetchCatalogWorkbook } from '@/lib/dynamic-catalog-api';
import { fetchWorkspace } from '@/lib/workspace-api';
import { downloadCsv } from '@/lib/tabular-export';
import { formatWorkspaceDateTime } from '@/lib/workspace-view';
import { moduleDefinitions, moduleMenuCapabilities, moduleSlugs } from '@/lib/module-definitions';

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="overflow-hidden">
      <h2 className="border-b px-4 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-4">{children}</div>
    </Card>
  );
}
function EmptyTable({ columns, message }: { columns: readonly string[]; message: string }) {
  return (
    <div className="overflow-auto">
      <table className="w-full min-w-[620px] text-left text-xs">
        <thead className="bg-slate-50">
          <tr>
            {columns.map((label) => (
              <th key={label} className="border-b p-2.5">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={columns.length} className="p-9 text-center text-muted-foreground">
              {message}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
function Indicator({
  label,
  value,
  note,
}: {
  label: string;
  value: string | number;
  note: string;
}) {
  return (
    <Card className="flex items-center gap-3 px-3 py-2.5">
      <Activity className="size-5 shrink-0 text-primary" />
      <div className="min-w-0">
        <small className="block text-muted-foreground">{label}</small>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <strong className="text-lg leading-tight">{value}</strong>
          <small className="text-muted-foreground">{note}</small>
        </div>
      </div>
    </Card>
  );
}
const sourceInfo = {
  fabricante: {
    label: 'Fabricante',
    description: 'Fichas técnicas, catálogos y planos autorizados',
    state: 'Sin conexión',
    note: 'Consulta los candidatos respaldados por documentación del fabricante.',
  },
  archivo: {
    label: 'Archivo',
    description: 'Archivos de enriquecimiento Excel / CSV',
    state: 'Activo',
    note: 'Carga de atributos por código del artículo.',
  },
  manual: {
    label: 'Manual',
    description: 'Captura del catalogador',
    state: 'Activo',
    note: 'Cambios trazables con revisión humana.',
  },
  tecdoc: {
    label: 'TecDoc',
    description: 'Artículos y aplicaciones vehiculares',
    state: 'Sin conexión',
    note: 'Consulta remota pendiente de contrato y licencia.',
  },
} as const;

function ExternalSources({ workspace }: { workspace: WorkspaceDto }) {
  const [products, setProducts] = useState<CatalogWorkbookProductDto[]>([]);
  const [categories, setCategories] = useState<AdminCatalogCategoryDto[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [sourceError, setSourceError] = useState('');
  const [detail, setDetail] = useState<keyof typeof sourceInfo | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let current = true;
    setSourceError('');
    void listAdminCategories(false)
      .then((items) => {
        if (current) setCategories(items);
      })
      .catch(() => {
        if (current) setSourceError('No pudimos cargar la prioridad de fuentes.');
      });
    return () => {
      current = false;
    };
  }, [revision]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      setError('');
      void fetchCatalogWorkbook(
        { q: query || undefined, page: 1, pageSize: 25, filter: [] },
        controller.signal,
      )
        .then((result) => {
          if (controller.signal.aborted) return;
          setProducts(result.items);
          setSelectedId((id) =>
            result.items.some((item) => item.id === id) ? id : (result.items[0]?.id ?? ''),
          );
        })
        .catch(() => {
          if (!controller.signal.aborted) setError('No pudimos consultar los SKU.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, revision]);
  const product = products.find((item) => item.id === selectedId);
  const category = categories.find((item) => item.id === product?.category?.id);
  const manufacturers = workspace.rows.find((row) => row.id === 'manufacturers')?.values;
  const tecdoc = workspace.rows.find((row) => row.id === 'tecdoc')?.values;
  const sources = (Object.keys(sourceInfo) as (keyof typeof sourceInfo)[])
    .map((key) => ({ key, ...sourceInfo[key], rank: category?.sourcePriority[key] }))
    .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return (
    <div className="space-y-4">
      <Card className="grid items-end gap-3 p-4 sm:grid-cols-2">
        <label className="relative">
          <span className="mb-1 block text-xs font-semibold text-muted-foreground">Buscar SKU</span>
          <Input
            type="search"
            placeholder="Código, marca o producto…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <Select
          label="SKU en contexto · primeros 25 resultados"
          value={selectedId}
          onChange={(event) => setSelectedId(event.target.value)}
        >
          <option value="">Selecciona un SKU</option>
          {products.map((item) => (
            <option key={item.id} value={item.id}>
              {item.sku} · {item.brand}
            </option>
          ))}
        </Select>
        {product ? (
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {product.template?.name ?? 'Sin plantilla'} · Prioridad de fuentes ·{' '}
            {category?.name ?? 'Sin categoría asignada'}
          </p>
        ) : null}
      </Card>
      {error || sourceError ? (
        <p role="alert" className="text-xs text-red-700">
          {error || sourceError}{' '}
          <button className="underline" onClick={() => setRevision((value) => value + 1)}>
            Reintentar
          </button>
        </p>
      ) : null}
      {loading ? (
        <p role="status" className="text-xs text-muted-foreground">
          Consultando SKU y fuentes…
        </p>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {sources.map((source) => (
          <Card key={source.key} className="p-4">
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-full bg-orange-50 font-semibold text-primary">
                {source.rank ?? '—'}
              </span>
              <h2 className="flex-1 text-sm font-semibold">{source.label}</h2>
              <StatusBadge tone={source.state === 'Activo' ? 'success' : 'neutral'}>
                {source.state}
              </StatusBadge>
            </div>
            <p className="mt-3 text-xs">{source.description}</p>
            <p className="mt-1 text-xs text-muted-foreground">{source.note}</p>
            <p className="my-4 text-xs text-muted-foreground">
              {product
                ? `SKU en contexto: ${product.sku}. Los candidatos conservados se muestran debajo.`
                : 'Selecciona un SKU para consultar sus candidatos.'}
            </p>
            <Button size="sm" variant="outline" onClick={() => setDetail(source.key)}>
              {source.key === 'tecdoc' ? 'Enriquecer con TecDoc' : 'Ver capacidad'}
            </Button>
          </Card>
        ))}
      </div>
      <Panel title="Candidatos y conflictos del SKU">
        {selectedId ? (
          <IntegrationSourceCandidates
            key={selectedId}
            productId={selectedId}
            {...(category ? { sourcePriority: category.sourcePriority } : {})}
          />
        ) : (
          <p className="text-sm text-muted-foreground">No hay SKU para estos filtros.</p>
        )}
      </Panel>
      {manufacturers ? (
        <Panel title="Otros conectores">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">{String(manufacturers.system)}</h3>
                <StatusBadge tone="neutral">{String(manufacturers.state)}</StatusBadge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {String(manufacturers.operation)}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setDetail('fabricante')}>
              Ver requisitos por marca
            </Button>
          </div>
        </Panel>
      ) : null}
      <div className="flex gap-2">
        <Button asChild size="sm" variant="outline">
          <a href="/quality?view=sources">Prioridad de fuentes</a>
        </Button>
        <Button asChild size="sm" variant="outline">
          <a href="/imports?view=new">Cargar archivo</a>
        </Button>
      </div>
      {detail ? (
        <WorkspaceDrawer title={sourceInfo[detail].label} onClose={() => setDetail(null)}>
          <p className="mb-3 text-xs font-semibold">SKU: {product?.sku ?? 'Sin seleccionar'}</p>
          <p className="text-sm">{sourceInfo[detail].description}</p>
          <p className="mt-3 text-sm text-muted-foreground">{sourceInfo[detail].note}</p>
          {detail === 'fabricante' && manufacturers ? (
            <>
              <p className="mt-4 text-sm">
                <strong>Marca del SKU</strong> · {product?.brand ?? 'Sin seleccionar'}
              </p>
              <p className="mt-2 text-sm">{String(manufacturers.dependency)}</p>
            </>
          ) : null}
          {detail === 'tecdoc' ? (
            <>
              <p className="mt-4 text-sm">
                {String(
                  tecdoc?.dependency ??
                    'La consulta remota requiere contrato, licencia, documentación técnica y credenciales de TecDoc.',
                )}
              </p>
              <Button className="mt-4" disabled>
                Consultar SKU en TecDoc
              </Button>
            </>
          ) : null}
        </WorkspaceDrawer>
      ) : null}
    </div>
  );
}

const axProductColumns = [
  ['codigoArticulo', 'Código artículo'],
  ['codigoProveedor', 'Código proveedor'],
  ['codigoUnificador', 'Código unificador'],
  ['codigoLinea', 'Código de línea'],
  ['categoriaNivel1', 'Categoría principal'],
  ['categoriaNivel2', 'Categoría segundo nivel'],
  ['categoriaNivel3', 'Categoría tercer nivel'],
  ['tipoAplicacion', 'Tipo de aplicación'],
  ['marca', 'Marca'],
  ['frecuencia', 'Frecuencia'],
  ['ecommerce', 'Ecommerce'],
  ['bloqueadoVenta', 'Bloqueado venta'],
  ['bloqueadoCompra', 'Bloqueado compra'],
  ['especificacionTecnica', 'Especificación técnica'],
  ['descripcion', 'Descripción'],
  ['fechaModificacion', 'Modificación AX'],
] as const satisfies readonly (readonly [keyof AxProduct, string])[];

function axProductCell(row: AxInboxMonitorDto['records'][number], field: keyof AxProduct) {
  if (field === 'codigoArticulo') return row.itemCode;
  if (field === 'codigoProveedor') return row.supplierCode;
  if (field === 'fechaModificacion' && row.payload[field] === undefined) {
    return row.sourceModifiedAt ?? undefined;
  }
  return row.payload[field];
}

function formatAxProductCell(row: AxInboxMonitorDto['records'][number], field: keyof AxProduct) {
  const value = axProductCell(row, field);
  if (value === undefined) return '—';
  if (value === null) return 'Sin dato';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  return field === 'fechaModificacion' ? formatWorkspaceDateTime(value) : value;
}

function catalogMatchLabel(inCatalog: boolean | undefined) {
  if (inCatalog === undefined) return 'Sin comparar';
  return inCatalog ? 'SKU encontrado' : 'Sin coincidencia';
}

export function IntegrationsReferenceView({
  workspace,
  view,
  canManageAlerts = false,
  canProcessCatalog = false,
}: {
  workspace: WorkspaceDto;
  view: 'sources' | 'monitor' | 'batches';
  canManageAlerts?: boolean;
  canProcessCatalog?: boolean;
}) {
  const [detailId, setDetailId] = useState<string | null>(null);
  const [live, setLive] = useState<WorkspaceDto | null>(null);
  useEffect(() => setLive(null), [workspace]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inbox = (live ?? workspace).axInbox;
  const comparison = inbox?.catalogComparison;
  const batch = inbox?.selectedBatch;
  const [lookup, setLookup] = useState('');
  const application = batch?.application;
  const resultLabel = (record: AxInboxMonitorDto['records'][number]) =>
    record.outcome
      ? [record.outcome.status.replaceAll('_', ' '), record.outcome.reason]
          .filter(Boolean)
          .join(' · ')
      : null;
  const incomplete = inbox?.records.filter((record) => record.missingFields?.length) ?? [];
  const showLegacyLine = inbox?.records.some((row) => Boolean(row.payload.codigoLinea));
  const batchColumns = axProductColumns.filter(
    ([field]) => field !== 'codigoLinea' || showLegacyLine,
  );
  async function selectBatch(externalId: string, page = 1) {
    setError('');
    setBusy(true);
    try {
      setLive(
        await fetchWorkspace('integrations', undefined, {
          axBatchId: externalId,
          page,
          pageSize: 100,
        }),
      );
      const url = new URL(window.location.href);
      url.searchParams.set('axBatchId', externalId);
      window.history.replaceState({}, '', `${url.pathname}${url.search}`);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo consultar el lote.');
    } finally {
      setBusy(false);
    }
  }
  async function downloadRecords() {
    if (!batch) return;
    setError('');
    setBusy(true);
    try {
      const rows: AxInboxMonitorDto['records'] = [];
      for (let page = 1; rows.length < batch.recordCount; page += 1) {
        const data = await fetchWorkspace('integrations', undefined, {
          axBatchId: batch.externalId,
          page,
          pageSize: 1000,
        });
        if (!data.axInbox?.records.length)
          throw new Error('La descarga quedó incompleta. Actualiza el lote y vuelve a intentar.');
        rows.push(...data.axInbox.records);
      }
      downloadCsv(
        {
          headers: [
            'Fila',
            ...axProductColumns.map(([field, label]) =>
              field === 'fechaModificacion' ? 'Fecha AX' : label,
            ),
            'SKU en el PIM',
            'Datos faltantes en AX',
            'Datos que se conservan en el PIM',
            'Estado',
          ],
          rows: rows.map((row) => [
            row.rowNumber,
            ...axProductColumns.map(([field]) => axProductCell(row, field)),
            catalogMatchLabel(row.inCatalog),
            row.missingFields?.join(', ') ?? '',
            row.preservedFields?.join(', ') ?? '',
            resultLabel(row) ?? 'Recibido; pendiente de aplicación',
          ]),
        },
        `AX_${batch.externalId.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo descargar el lote.');
    } finally {
      setBusy(false);
    }
  }
  if (view === 'sources') return <ExternalSources workspace={workspace} />;
  const components = workspace.rows.filter(
    (row) => !['ax-mock', 'queue', 'storage', 'postgresql', 'ai'].includes(row.id),
  );
  const ax = components.find((row) => row.id === 'ax');
  const detail = components.find((row) => row.id === detailId);
  const recentTable = (
    <div className="overflow-auto">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead className="border-b bg-slate-50">
          <tr>
            {['Integración', 'Lote', 'Recepción PIM', 'Recibidos', 'Estado', 'Acción'].map(
              (label) => (
                <th key={label} className="p-3">
                  {label}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {inbox?.recentBatches.map((row) => (
            <tr key={row.id} className="border-b">
              <td className="p-3">Sismetic / AX</td>
              <td className="p-3">{row.externalId}</td>
              <td className="p-3">{formatWorkspaceDateTime(row.receivedAt)}</td>
              <td className="p-3">{row.recordCount}</td>
              <td className="p-3">
                {row.application
                  ? 'Procesado · ' + row.application.review + ' para revisar'
                  : 'Recibido · pendiente de aplicación'}
              </td>
              <td className="p-3">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    void selectBatch(row.externalId);
                    if (view !== 'batches') setDetailId('batch');
                  }}
                >
                  Ver lote
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!inbox?.recentBatches.length ? (
        <p className="p-8 text-center text-muted-foreground">Todavía no se recibieron lotes AX.</p>
      ) : null}
    </div>
  );
  const batchDetail = (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Indicator
          label="Lote"
          value={batch?.externalId ?? '—'}
          note="Identificador recibido de AX"
        />
        <Indicator
          label="Recibidos"
          value={batch?.recordCount ?? 0}
          note="Conservados en el inbox durable"
        />
        <Indicator
          label="Aplicados al catálogo"
          value={application ? application.created + application.updated : '—'}
          note={
            application
              ? application.created + ' altas · ' + application.updated + ' actualizaciones'
              : 'Sin cambios confirmados'
          }
        />
        <Indicator
          label="Procesamiento"
          value={application ? 'Procesado' : 'Pendiente'}
          note={
            application
              ? application.review +
                ' para revisar · ' +
                formatWorkspaceDateTime(application.processedAt)
              : 'Lote recibido en el PIM'
          }
        />
      </div>
      {canProcessCatalog && ax?.values.configured === true && inbox ? (
        <AxCatalogPanel
          key={batch?.id ?? 'new'}
          inbox={inbox}
          refresh={async () => {
            if (batch) await selectBatch(batch.externalId);
            else setLive(await fetchWorkspace('integrations'));
          }}
        />
      ) : null}
      <Panel title="Cabecera del lote">
        <dl className="grid gap-4 text-xs sm:grid-cols-2">
          {[
            ['Identificador del lote', batch?.externalId],
            ['Fecha de envío', batch ? formatWorkspaceDateTime(batch.sentAt) : null],
            ['Recepción PIM', batch ? formatWorkspaceDateTime(batch.receivedAt) : null],
            ['Origen', batch?.sourceSystem],
            ['Correlación', batch?.correlationId],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-all font-semibold">{value ?? '—'}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-muted-foreground">
          {batch
            ? String(
                ax?.values.dependency ??
                  'Los datos originales del lote se conservan tras procesarlo.',
              )
            : 'Selecciona un lote recibido para consultar su cabecera y sus registros.'}
        </p>
      </Panel>
      {batch ? (
        <Panel title="Advertencias de contrato">
          <p className="text-sm text-muted-foreground">
            {batch.warningRecordCount} registros con advertencias al recibir el lote
          </p>
          {batch.contractWarnings.length ? (
            <ul className="mt-3 divide-y text-xs">
              {batch.contractWarnings.map((warning) => (
                <li key={warning.code} className="space-y-1 py-2">
                  <p className="break-all font-medium">{warning.code}</p>
                  <p className="text-muted-foreground">
                    Filas {warning.productIndexes.map((index) => index + 1).join(', ')}
                    {warning.count > warning.productIndexes.length
                      ? ` y ${warning.count - warning.productIndexes.length} más`
                      : ''}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </Panel>
      ) : null}
      {incomplete.length ? (
        <Panel title="Datos faltantes por artículo">
          <p className="text-sm text-muted-foreground">
            Revisión de esta página con las reglas actuales. Los campos vacíos de AX conservan los
            datos existentes. El CSV incluye todas las páginas del lote.
          </p>
          <div className="mt-3 max-h-72 overflow-auto">
            <table
              aria-label="Datos faltantes por artículo"
              className="w-full min-w-[650px] text-left text-xs"
            >
              <thead className="sticky top-0 bg-slate-50">
                <tr>
                  {['Fila', 'Artículo', 'Falta en AX', 'Se conserva en el PIM'].map((label) => (
                    <th key={label} className="p-2">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {incomplete.map((row) => (
                  <tr key={row.id} className="border-b align-top">
                    <td className="p-2">{row.rowNumber}</td>
                    <th scope="row" className="p-2">
                      {row.itemCode}
                    </th>
                    <td className="p-2">{row.missingFields?.join(', ')}</td>
                    <td className="p-2">{row.preservedFields?.join(', ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
      <Panel title="Registros recibidos">
        <div className="overflow-auto">
          <table
            aria-label="Registros recibidos de AX"
            className="w-full min-w-[1600px] text-left text-xs"
          >
            <thead className="border-b bg-slate-50">
              <tr>
                {['Fila', ...batchColumns.map(([, label]) => label), 'SKU en el PIM', 'Estado'].map(
                  (label) => (
                    <th key={label} className="p-3">
                      {label}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {inbox?.records.map((row) => (
                <tr key={row.id} className="border-b">
                  <td className="p-3">{row.rowNumber}</td>
                  {batchColumns.map(([field]) => (
                    <td key={field} className="max-w-xs p-3 align-top [overflow-wrap:anywhere]">
                      {formatAxProductCell(row, field)}
                    </td>
                  ))}
                  <td className="p-3">{catalogMatchLabel(row.inCatalog)}</td>
                  <td className="p-3">
                    {resultLabel(row) ?? 'Recibido · pendiente de aplicación'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!batch ? (
          <p className="p-5 text-sm text-muted-foreground">Selecciona un lote recibido.</p>
        ) : null}
        {batch && inbox ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span>
              {batch.recordCount} registros · página {inbox.page} de{' '}
              {Math.max(1, Math.ceil(batch.recordCount / inbox.pageSize))}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || inbox.page <= 1}
                onClick={() => void selectBatch(batch.externalId, inbox.page - 1)}
              >
                Anterior
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || inbox.page * inbox.pageSize >= batch.recordCount}
                onClick={() => void selectBatch(batch.externalId, inbox.page + 1)}
              >
                Siguiente
              </Button>
            </div>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end">
          <Button
            size="sm"
            variant="outline"
            disabled={!batch || busy}
            onClick={() => void downloadRecords()}
          >
            Descargar registros CSV
          </Button>
        </div>
      </Panel>
      <Panel title="Errores por registro">
        <p className="text-sm text-muted-foreground">
          No existen errores de procesamiento registrados: los lotes todavía no se aplican al
          catálogo. Los envíos que no cumplen el contrato se rechazan antes de ingresar al inbox.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled
            title="No existen errores de procesamiento registrados"
          >
            Descargar errores
          </Button>
          <Button
            size="sm"
            disabled
            title="Requiere el mapeo y las reglas de aplicación y sobrescritura aprobadas por CDR"
          >
            Reprocesar advertencias
          </Button>
        </div>
      </Panel>
    </div>
  );
  return (
    <div className="space-y-4">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900"
        >
          {error}
        </div>
      ) : null}
      {comparison ? (
        <Panel title="Códigos de AX y catálogo del PIM · Todo el historial">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Indicator
              label="Códigos distintos"
              value={comparison.distinctCodes}
              note="Cada artículo de AX se cuenta una vez"
            />
            <Indicator
              label="En el catálogo"
              value={comparison.matchingCodes}
              note="El código coincide con un SKU del PIM"
            />
            <Indicator
              label="Sin coincidencia"
              value={comparison.missingCodes}
              note="El PIM no tiene ese SKU exacto"
            />
            <Indicator
              label="Registros adicionales"
              value={comparison.repeatedRecords}
              note="Incluye reenvíos y actualizaciones del mismo código"
            />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Se comparan todos los lotes, incluidos los de prueba. Un SKU puede existir desde antes
            del envío. El detalle de cada lote indica qué artículos se crearon, cambiaron o
            requieren revisión.
          </p>
        </Panel>
      ) : null}
      {view === 'batches' ? (
        <>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (lookup.trim()) void selectBatch(lookup.trim());
            }}
          >
            <Input
              aria-label="Identificador de lote AX"
              placeholder="Identificador de lote AX"
              className="max-w-sm"
              value={lookup}
              maxLength={128}
              onChange={(e) => setLookup(e.target.value)}
            />
            <Button variant="outline" size="sm" disabled={busy || !lookup.trim()}>
              Consultar lote
            </Button>
            {batch ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void selectBatch(batch.externalId)}
              >
                Actualizar lote
              </Button>
            ) : null}
          </form>
          {batchDetail}
          <Panel title="Seleccionar lote recibido">{recentTable}</Panel>
          <Button asChild size="sm" variant="outline">
            <a href="/integrations?view=monitor">Volver al monitor</a>
          </Button>
        </>
      ) : (
        <>
          <Panel title="Procesamiento de artículos de AX">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <p>
                {inbox?.catalogApplicationEnabled
                  ? 'Procesamiento automático activo'
                  : 'Procesamiento automático en pausa'}
              </p>
              <a className="font-medium text-primary underline" href="/integrations?view=batches">
                Revisar lotes y resultados
              </a>
            </div>
          </Panel>
          {canManageAlerts ? <AxAlertSettings /> : null}
          {workspace.integrationMonitor ? (
            <IntegrationExecutionMonitor
              data={workspace.integrationMonitor}
              axBatchIds={Object.fromEntries(
                (inbox?.recentBatches ?? []).map((item) => [item.id, item.externalId]),
              )}
            />
          ) : null}
          {!workspace.integrationMonitor ? (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Indicator
                label="Lotes recibidos"
                value={inbox?.totalBatches ?? 0}
                note="Historial durable AX"
              />
              <Indicator
                label="Registros recibidos"
                value={inbox?.totalRecords ?? 0}
                note="Conservados en el inbox"
              />
              <Indicator
                label="Aplicación al catálogo"
                value={inbox?.catalogApplicationEnabled ? 'Activo' : 'En pausa'}
                note="Consulta los resultados por lote"
              />
              <Indicator
                label="Conectores externos"
                value={components.length}
                note={`${components.filter((row) => row.values.configured === true).length} configurados`}
              />
            </div>
          ) : null}
          <Panel title="Conectores">
            <div className="grid gap-3 md:grid-cols-3">
              {components.map((row) => (
                <Card key={row.id} className="p-4">
                  <div className="flex items-center gap-2">
                    <Database aria-hidden="true" className="size-5 shrink-0 text-primary" />
                    <h3 className="text-sm font-semibold">{String(row.values.system ?? row.id)}</h3>
                  </div>
                  <div className="my-3">
                    <StatusBadge tone={row.values.configured === true ? 'info' : 'neutral'}>
                      {String(row.values.state ?? '')}
                    </StatusBadge>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Ver detalle de ${String(row.values.system ?? row.id)}`}
                    onClick={() => setDetailId(row.id)}
                  >
                    Detalle
                  </Button>
                </Card>
              ))}
            </div>
          </Panel>
          <Panel
            title={workspace.integrationMonitor ? 'Lotes AX recibidos' : 'Ejecuciones recientes'}
          >
            {recentTable}
            <p className="mt-3 text-xs text-muted-foreground">
              Historial de recepción de los últimos 50 lotes.
            </p>
          </Panel>
          {detailId === 'batch' ? (
            <WorkspaceDrawer
              title={`Lote ${batch?.externalId ?? ''}`}
              onClose={() => setDetailId(null)}
            >
              {busy ? <p>Cargando lote…</p> : batchDetail}
            </WorkspaceDrawer>
          ) : null}
          {detail ? (
            <WorkspaceDrawer title={String(detail.values.system)} onClose={() => setDetailId(null)}>
              <StatusBadge tone={detail.values.configured === true ? 'info' : 'neutral'}>
                {String(detail.values.state)}
              </StatusBadge>
              <dl className="mt-4 space-y-4 text-sm">
                {detail.values.operation ? (
                  <div>
                    <dt className="font-semibold">Alcance</dt>
                    <dd className="mt-1 text-muted-foreground">
                      {String(detail.values.operation)}
                    </dd>
                  </div>
                ) : null}
                {detail.values.dependency ? (
                  <div>
                    <dt className="font-semibold">Requisitos pendientes</dt>
                    <dd className="mt-1 text-muted-foreground">
                      {String(detail.values.dependency)}
                    </dd>
                  </div>
                ) : null}
              </dl>
              {detail.id === 'ax' ? (
                <>
                  <p className="my-3 text-xs text-muted-foreground">
                    {inbox?.totalBatches ?? 0} lotes recibidos · {inbox?.totalRecords ?? 0}{' '}
                    registros.
                  </p>
                  {recentTable}
                </>
              ) : (
                <p className="mt-3 text-sm text-muted-foreground">
                  Sin ejecuciones registradas para este conector.
                </p>
              )}
            </WorkspaceDrawer>
          ) : null}
        </>
      )}
    </div>
  );
}

const permissions = [
  ['Consultar productos', 'catalog:read'],
  ['Consultar atributos de plantilla', 'attributes:read'],
  ['Editar enriquecimiento', 'attributes:write'],
  ['Editar aplicaciones', 'applications:write'],
  ['Editar códigos y homólogos', 'equivalences:write'],
  ['Importaciones y carga masiva', 'imports:execute'],
  ['Publicación por canal', 'publication:execute'],
  ['Configurar plantillas, usuarios y roles', 'administration:manage'],
  ['Consultar auditoría', 'audit:read'],
] as const;

const modulePermissions: readonly { label: string; capability: AuthCapability }[] = [
  { label: 'Dashboard', capability: 'menu:home:view' },
  { label: 'Productos', capability: 'menu:products:view' },
  ...moduleSlugs.map((slug) => ({
    label: moduleDefinitions[slug].label,
    capability: moduleMenuCapabilities[slug],
  })),
];

export function AdministrationReferenceView({
  workspace,
  view,
  actor,
}: {
  workspace: WorkspaceDto;
  view: 'users' | 'roles';
  actor?: AuthenticatedActorDto;
}) {
  if (view === 'users') return <AdministrationUsersView workspace={workspace} />;
  const matrix = (
    workspace as WorkspaceDto & { roleCapabilities?: { role: string; capabilities: string[] }[] }
  ).roleCapabilities;
  const roles = ['ADMINISTRADOR', 'COMPRAS', 'VENTAS'];
  return (
    <div className="space-y-4">
      <Card className="p-4">
        <p className="text-xs text-muted-foreground">Rol de la sesión</p>
        <strong className="mt-1 block text-sm">
          {actor?.roles.join(' · ') ?? 'Consultar permisos vigentes'}
        </strong>
        <p className="mt-2 text-xs text-muted-foreground">
          La visibilidad y edición de cada atributo se configura por plantilla.
        </p>
      </Card>
      <Panel title="Matriz de permisos por rol">
        <div className="mb-3 flex justify-end">
          <Button
            size="sm"
            disabled
            title="Requiere proveedor de identidad y definición de roles administrables"
          >
            Crear rol
          </Button>
        </div>
        <div className="overflow-auto">
          <table
            aria-label="Matriz de permisos por rol"
            className="w-full min-w-[650px] text-left text-xs"
          >
            <thead className="bg-slate-50">
              <tr>
                <th className="p-3">Permiso</th>
                {roles.map((role) => (
                  <th key={role} className="p-3">
                    {role}
                    {actor?.roles.includes(role as 'ADMINISTRADOR') ? ' · sesión' : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="border-t">
                <th scope="row" className="p-3 text-left font-medium">
                  Atributos visibles en ficha y enriquecimiento
                </th>
                <td className="p-3">Todos</td>
                <td className="p-3">Marcados COMPRAS en la plantilla</td>
                <td className="p-3">Marcados VENTAS en la plantilla</td>
              </tr>
              {permissions.map(([label, capability]) => (
                <tr key={capability} className="border-t">
                  <th scope="row" className="p-3 text-left font-medium">
                    {label}
                  </th>
                  {roles.map((role) => {
                    const grants = matrix?.find((entry) => entry.role === role);
                    return (
                      <td key={role} className="p-3">
                        <StatusBadge
                          tone={grants?.capabilities.includes(capability) ? 'success' : 'neutral'}
                        >
                          {grants
                            ? grants.capabilities.includes(capability)
                              ? 'Sí'
                              : 'No'
                            : 'Sin información'}
                        </StatusBadge>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Permisos vigentes calculados por el sistema. La edición del conjunto de roles está
          pendiente de habilitar.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button size="sm" variant="outline" disabled>
            Duplicar rol
          </Button>
          <Button size="sm" disabled>
            Editar permisos
          </Button>
        </div>
      </Panel>
      <ModulePolicyEditor
        matrix={matrix ?? []}
        modules={modulePermissions}
        canManage={actor?.capabilities.includes('administration:manage') ?? false}
      />
    </div>
  );
}

export function CatalogsReferenceView() {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="relative min-w-60 flex-1">
          <span className="sr-only">Buscar catálogo</span>
          <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar catálogo por nombre o marca…" disabled />
        </label>
        <Button disabled>
          <FileArchive className="size-4" />
          Nuevo catálogo PDF
        </Button>
      </div>
      <Panel title="Catálogos de productos">
        <EmptyTable
          columns={[
            'Catálogo',
            'Marca',
            'Vigencia desde',
            'Vigencia hasta',
            'Estado',
            'PDF',
            'Acciones',
          ]}
          message="El registro y mantenimiento de catálogos PDF está pendiente de habilitar."
        />
      </Panel>
    </div>
  );
}
