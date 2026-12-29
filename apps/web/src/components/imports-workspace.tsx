'use client';
import { ImportExecutionProgress } from './import-execution-progress';
import type { ImportExecutionDto } from '@cdr/contracts';

import {
  previewImportSchema,
  type CatalogCategorySummaryDto,
  type ImportRowDto,
  type ImportBatchDto,
  type ImportFormat,
  type ImportTarget,
  type WorkspaceColumn,
  type WorkspaceRow,
} from '@cdr/contracts';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  FileCheck2,
  FileSpreadsheet,
  Download,
  Plus,
  ShieldAlert,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

import { PageHeader } from '@/components/page-header';
import { ScreenGuide } from '@/components/screen-guide';
import { StatePanel } from '@/components/state-panel';
import { StatusBadge, statusTone } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useWorkspaceData } from '@/components/use-workspace-data';
import {
  confirmImport,
  enqueueImportConfirmation,
  getImport,
  previewImport,
} from '@/lib/operational-api';
import { formatWorkspaceCell, formatWorkspaceMetric } from '@/lib/workspace-view';
import { cn } from '@/lib/utils';
import { MAX_IMPORT_BYTES, readImportXlsx, type ImportWorksheet } from '@/lib/xlsx-import';
import { fetchCatalogCategories, fetchCatalogSchema } from '@/lib/dynamic-catalog-api';
import {
  importFields,
  mapImportRecords,
  matchImportField,
  parseImportSource,
  type ImportField,
} from '@/lib/import-mapping';
import { getApplicationColumns } from '@/lib/application-columns-api';
import { downloadCsv } from '@/lib/tabular-export';
import { WorkspaceDrawer } from '@/components/workspace-drawer';

const wizardSteps = ['Archivo', 'SKU y plantilla', 'Mapeo', 'Validación', 'Confirmación'] as const;

const targetLabels: Record<ImportTarget, string> = {
  category: 'Atributos por categoría',
  applications: 'Aplicaciones por código unificador',
  homologs: 'Homólogos externos',
  oem: 'Códigos OEM por grupo automotriz',
};

const importStatusLabels: Readonly<Record<string, string>> = {
  previewed: 'Vista previa',
  queued: 'En cola',
  processing: 'Procesando',
  confirmed: 'Confirmado',
  failed: 'Fallido',
};
function importHistoryCell(row: WorkspaceRow, column: WorkspaceColumn): string {
  const value = row.values[column.key];
  const normalized = typeof value === 'string' ? value.toLocaleLowerCase('es') : '';
  if (column.key === 'target' && Object.hasOwn(targetLabels, normalized))
    return targetLabels[normalized as ImportTarget];
  if (column.key === 'status' && Object.hasOwn(importStatusLabels, normalized))
    return importStatusLabels[normalized]!;
  if (column.key === 'originalFileName' && !value) return 'Sin archivo registrado';
  if (column.key === 'sourceFileFormat' && !value) return 'No registrado';
  if (
    (column.key === 'sourceFileFormat' || column.key === 'format') &&
    ['csv', 'xlsx', 'json'].includes(normalized)
  )
    return normalized.toUpperCase();
  return formatWorkspaceCell(value, column);
}

const csvExamples: Record<ImportTarget, string> = {
  category: 'sku,descripcion_tecnica\nD1672,Descripción técnica actualizada por importación',
  applications:
    'unifiedCode,vehicleType,make,model,yearFrom,yearTo,engine\nD1672,Automóvil,Toyota,Hilux,2016,2024,2.8',
  homologs:
    'codigo_unificador,codigo_homologo,marca_homologo,estado_aprobacion,activo\nD1672,P-123,BOSCH,approved,true',
  oem: 'codigo_unificador,codigo_oem,marcas,estado_aprobacion,activo\nD1672,04465-0K240,TOYOTA;LEXUS,approved,true',
};

type ImportMode = 'history' | 'new' | 'result';

function newKey(target: ImportTarget): string {
  return `${target}-${crypto.randomUUID()}`;
}

function sourceColumns(payload: string, format: ImportFormat): string[] {
  if (format === 'csv') {
    return csvHeaderColumns(payload);
  }
  try {
    const value: unknown = JSON.parse(payload);
    if (!Array.isArray(value) || typeof value[0] !== 'object' || value[0] === null) return [];
    return Object.keys(value[0] as Record<string, unknown>);
  } catch {
    return [];
  }
}

function csvHeaderColumns(payload: string): string[] {
  const columns: string[] = [];
  const delimiter = detectCsvDelimiter(payload);
  let value = '';
  let quoted = false;
  for (let index = 0; index < payload.length; index += 1) {
    const char = payload[index] as string;
    if (char === '"') {
      if (quoted && payload[index + 1] === '"') {
        value += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (!quoted && char === delimiter) {
      columns.push(value.trim());
      value = '';
    } else if (!quoted && (char === '\n' || char === '\r')) {
      break;
    } else value += char;
  }
  columns.push(value.trim());
  return columns.filter(Boolean);
}

function detectCsvDelimiter(payload: string): ',' | ';' {
  let quoted = false;
  let commas = 0;
  let semicolons = 0;
  for (let index = 0; index < payload.length; index += 1) {
    const char = payload[index];
    if (char === '"') {
      if (quoted && payload[index + 1] === '"') index += 1;
      else quoted = !quoted;
    } else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && char === ',') commas += 1;
    else if (!quoted && char === ';') semicolons += 1;
  }
  return semicolons > commas ? ';' : ',';
}

function localRowEstimate(payload: string, format: ImportFormat): number | null {
  if (format === 'csv') return Math.max(0, payload.split(/\r?\n/).filter(Boolean).length - 1);
  try {
    const value: unknown = JSON.parse(payload);
    return Array.isArray(value) ? value.length : null;
  } catch {
    return null;
  }
}

function BatchMetrics({ batch, result = false }: { batch: ImportBatchDto; result?: boolean }) {
  const warningRows = batch.rows.filter((row) => row.warnings.length > 0).length;
  const items = [
    ['Registros procesados', batch.totalRows, `Lote ${batch.id.slice(0, 8)}`, FileSpreadsheet],
    [result ? 'Aplicables' : 'Válidos', batch.validRows, targetLabels[batch.target], CheckCircle2],
    ['Advertencias', warningRows, 'Filas aplicables con avisos', Clock3],
    ['Rechazados', batch.invalidRows, 'Requieren corrección', XCircle],
  ] as const;
  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Resultado del lote">
      {items.map(([label, value, note, Icon], index) => (
        <Card key={label} className="flex min-h-[118px] items-start gap-3 p-5">
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-full',
              index === 1
                ? 'bg-emerald-100 text-emerald-700'
                : index === 3
                  ? 'bg-red-100 text-red-600'
                  : 'bg-orange-100 text-primary',
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
          </span>
          <span className="min-w-0">
            <small className="text-muted-foreground">{label}</small>
            <strong className="mt-1 block text-2xl text-cdr-ink">{value}</strong>
            <small className="mt-1 block truncate text-muted-foreground">{note}</small>
          </span>
        </Card>
      ))}
    </section>
  );
}

function importFieldLabel(target: ImportTarget, key: string): string {
  const defined =
    target === 'category' ? undefined : importFields[target].find((field) => field.key === key);
  if (defined) return defined.label;
  if (key === 'sku') return 'Código artículo';
  return key.replace(/^extra:/u, '').replace(/_/gu, ' ');
}

function BatchRowsTable({ batch }: { batch: ImportBatchDto }) {
  const [selectedRow, setSelectedRow] = useState<ImportRowDto | null>(null);
  const columns = useMemo(() => {
    const keys = new Set<string>();
    batch.rows.forEach((row) => Object.keys(row.data).forEach((key) => keys.add(key)));
    return [...keys].slice(0, 8);
  }, [batch]);

  if (batch.rows.length === 0) {
    return <p className="p-5 text-sm text-muted-foreground">El archivo no contiene filas.</p>;
  }

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] text-left text-sm">
          <thead className="border-b bg-slate-50 text-[11px] tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-3">Fila</th>
              <th className="px-4 py-3">Identificador</th>
              <th className="px-4 py-3">Campo</th>
              <th className="px-4 py-3">Validación</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3">Detalle</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {batch.rows.map((row) => {
              const identifier =
                row.data.sku ??
                row.data.unifiedCode ??
                row.data.externalCode ??
                row.data.oemCode ??
                '—';
              return (
                <tr key={row.rowNumber} className={row.valid ? '' : 'bg-red-50/50'}>
                  <td className="px-4 py-3 font-semibold">{row.rowNumber}</td>
                  <td className="px-4 py-3 font-mono text-xs">{String(identifier)}</td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {columns.map((key) => importFieldLabel(batch.target, key)).join(', ') || '—'}
                  </td>
                  <td className={cn('px-4 py-3 text-xs', !row.valid && 'text-red-700')}>
                    {row.errors.length > 0 ? (
                      row.errors.join(' · ')
                    ) : row.warnings.length > 0 ? (
                      <span className="text-amber-700">{row.warnings.join(' · ')}</span>
                    ) : (
                      'Sin observaciones'
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      tone={
                        row.valid ? (row.warnings.length > 0 ? 'warning' : 'success') : 'danger'
                      }
                    >
                      {row.valid
                        ? row.warnings.length > 0
                          ? 'Advertencia'
                          : 'Correcto'
                        : 'Rechazado'}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setSelectedRow(row)}
                      aria-label={`Ver detalle fila ${row.rowNumber}`}
                    >
                      Ver detalle
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {selectedRow ? (
        <WorkspaceDrawer
          title={`Detalle de la fila ${selectedRow.rowNumber}`}
          onClose={() => setSelectedRow(null)}
        >
          <p className="mb-4 text-sm">{selectedRow.valid ? 'Fila válida' : 'Fila rechazada'}</p>
          {selectedRow.errors.map((message, index) => (
            <p
              key={`error-${index}`}
              className="mb-2 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            >
              {message}
            </p>
          ))}
          {selectedRow.warnings.map((message, index) => (
            <p
              key={`warning-${index}`}
              className="mb-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
            >
              {message}
            </p>
          ))}
          <dl className="mt-4 divide-y rounded border">
            {Object.entries(selectedRow.data).map(([key, value]) => (
              <div key={key} className="grid grid-cols-2 gap-3 p-3 text-xs">
                <dt className="font-semibold">{importFieldLabel(batch.target, key)}</dt>
                <dd className="break-words">
                  {Array.isArray(value) ? value.join('; ') : String(value ?? '—')}
                </dd>
              </div>
            ))}
          </dl>
        </WorkspaceDrawer>
      ) : null}
    </>
  );
}

function downloadImportErrors(batch: ImportBatchDto) {
  const rows = batch.rows.filter((row) => !row.valid || row.warnings.length);
  const fields = [...new Set(rows.flatMap((row) => Object.keys(row.data)))];
  downloadCsv(
    {
      headers: [
        'Fila',
        ...fields.map((key) => importFieldLabel(batch.target, key)),
        'Errores',
        'Advertencias',
      ],
      rows: rows.map((row) => [
        row.rowNumber,
        ...fields.map((field) => {
          const value = row.data[field];
          return Array.isArray(value) ? value.join('; ') : value;
        }),
        row.errors.join(' · '),
        row.warnings.join(' · '),
      ]),
    },
    `Errores importación ${batch.id.slice(0, 8)}`,
  );
}

function WizardStepper({ step }: { step: number }) {
  return (
    <ol className="grid overflow-hidden rounded-xl border sm:grid-cols-5" aria-label="Pasos">
      {wizardSteps.map((label, index) => (
        <li
          key={label}
          aria-current={index === step ? 'step' : undefined}
          className={cn(
            'flex min-h-12 items-center gap-2 border-b px-4 text-xs font-semibold last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0',
            index === step
              ? 'bg-primary text-white'
              : index < step
                ? 'bg-orange-50 text-primary'
                : 'bg-slate-50 text-muted-foreground',
          )}
        >
          <span
            className={cn(
              'grid size-6 shrink-0 place-items-center rounded-full border text-[10px]',
              index === step ? 'border-white/50' : 'border-current/25',
            )}
          >
            {index + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  );
}

export function ImportsWorkspace({ canExecute }: { canExecute: boolean }) {
  const [target, setTarget] = useState<ImportTarget>('applications');
  const [format, setFormat] = useState<ImportFormat>('csv');
  const [categoryCode, setCategoryCode] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [categoryOptions, setCategoryOptions] = useState<CatalogCategorySummaryDto[]>([]);
  const [payload, setPayload] = useState(csvExamples.applications);
  const [fileName, setFileName] = useState('aplicaciones.csv');
  const [idempotencyKey, setIdempotencyKey] = useState(() => newKey('applications'));
  const [batch, setBatch] = useState<ImportBatchDto | null>(null);
  const [execution, setExecution] = useState<ImportExecutionDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ImportMode>('history');
  const [step, setStep] = useState(0);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [categoryFields, setCategoryFields] = useState<ImportField[]>([]);
  const [schemaLoading, setSchemaLoading] = useState(false);
  const [schemaError, setSchemaError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [worksheet, setWorksheet] = useState<Omit<ImportWorksheet, 'records'> | null>(null);
  const [dirty, setDirty] = useState(false);
  const [correctionBatchId, setCorrectionBatchId] = useState('');
  useEffect(() => {
    if (mode !== 'new' || !dirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [mode, dirty]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchCatalogCategories(controller.signal)
      .then((categories) => {
        setCategoryOptions(categories);
        const requestedTemplate = new URLSearchParams(window.location.search).get('templateId');
        const requestedCategory = categories.find(
          (category) => category.templateId === requestedTemplate,
        );
        setCategoryCode(
          (current) => requestedCategory?.slug ?? (current || categories[0]?.slug || ''),
        );
        setTemplateId(
          (current) =>
            requestedCategory?.templateId ??
            (categories.some((category) => category.templateId === current)
              ? current
              : (categories[0]?.templateId ?? '')),
        );
      })
      .catch(() => setCategoryOptions([]));
    return () => controller.abort();
  }, []);
  const [resultId, setResultId] = useState('');
  const history = useWorkspaceData('imports');
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyFilters, setHistoryFilters] = useState<Record<string, string>>({});
  const historyRows = useMemo(() => {
    const normalize = (value: string) =>
      value
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase();
    return (history.workspace?.rows ?? []).filter((row) => {
      const cells = (history.workspace?.columns ?? []).map((column) => ({
        key: column.key,
        value: importHistoryCell(row, column),
      }));
      return (
        normalize([row.id, ...cells.map((cell) => cell.value)].join(' ')).includes(
          normalize(historyQuery.trim()),
        ) &&
        cells.every(
          (cell) =>
            !historyFilters[cell.key]?.trim() ||
            normalize(cell.value).includes(normalize(historyFilters[cell.key]!.trim())),
        )
      );
    });
  }, [history.workspace, historyQuery, historyFilters]);

  const [applicationExtraFields, setApplicationExtraFields] = useState<ImportField[]>([]);
  const [applicationColumnsLoading, setApplicationColumnsLoading] = useState(false);
  const [applicationColumnsError, setApplicationColumnsError] = useState('');
  const [applicationColumnsRevision, setApplicationColumnsRevision] = useState(0);
  useEffect(() => {
    if (target !== 'applications') return;
    const controller = new AbortController();
    setApplicationColumnsLoading(true);
    setApplicationColumnsError('');
    void getApplicationColumns(controller.signal)
      .then((settings) => {
        if (!controller.signal.aborted)
          setApplicationExtraFields((current) =>
            !settings.columns.length && !current.length
              ? current
              : settings.columns.map((column) => ({
                  key: `extra:${column.key}`,
                  label: column.label,
                  required: column.required,
                  aliases: [column.key, column.header, ...column.aliases],
                })),
          );
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setApplicationColumnsError(
            failure instanceof Error
              ? failure.message
              : 'No se pudieron leer las columnas de aplicaciones',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setApplicationColumnsLoading(false);
      });
    return () => controller.abort();
  }, [target, applicationColumnsRevision]);
  const columns = useMemo(() => sourceColumns(payload, format), [format, payload]);
  const fields = useMemo<readonly ImportField[]>(
    () =>
      target === 'category'
        ? [{ key: 'sku', label: 'Código artículo (SKU)', required: true }, ...categoryFields]
        : target === 'applications'
          ? [...importFields.applications, ...applicationExtraFields]
          : importFields[target],
    [target, categoryFields, applicationExtraFields],
  );
  useEffect(() => {
    setMapping(
      Object.fromEntries(columns.map((column) => [column, matchImportField(column, fields)])),
    );
    setBatch(null);
  }, [columns, fields]);
  useEffect(() => {
    if (target !== 'category' || mode !== 'new' || step < 1) return;
    const category = categoryOptions.find((option) => option.templateId === templateId);
    if (!category) return;
    const controller = new AbortController();
    setSchemaLoading(true);
    setSchemaError('');
    setCategoryFields([]);
    fetchCatalogSchema(category.id, { templateId }, controller.signal)
      .then((schema) => {
        if (!controller.signal.aborted)
          setCategoryFields(
            schema.columns
              .filter((column) => column.permissions.import)
              .map((column) => ({ key: column.key, label: column.label })),
          );
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setSchemaError(
            failure instanceof Error ? failure.message : 'No se pudo leer la plantilla.',
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setSchemaLoading(false);
      });
    return () => controller.abort();
  }, [target, mode, step >= 1, templateId, categoryOptions]);
  const rowEstimate = useMemo(() => localRowEstimate(payload, format), [format, payload]);
  const categorySelectionReady =
    target !== 'category' || (categoryCode.length > 0 && templateId.length > 0);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requested = params.get('view');
    const batchId = params.get('batch') ?? '';
    const destination = params.get('target');
    if (destination && Object.hasOwn(targetLabels, destination)) {
      const requestedTarget = destination as ImportTarget;
      setTarget(requestedTarget);
      setPayload(csvExamples[requestedTarget]);
      setFileName(`${requestedTarget}.csv`);
      setIdempotencyKey(newKey(requestedTarget));
    }
    if (requested === 'new') setMode('new');
    if (requested === 'result') {
      setMode('result');
      setResultId(batchId);
    }
  }, []);

  useEffect(() => {
    if (mode !== 'result' || !resultId || batch?.id === resultId) return;
    let active = true;
    setLoading(true);
    setError(null);
    void getImport(resultId)
      .then((loaded) => {
        if (active) setBatch(loaded);
      })
      .catch((requestError: unknown) => {
        if (active)
          setError(
            requestError instanceof Error
              ? requestError.message
              : 'No fue posible cargar el resultado.',
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [batch?.id, mode, resultId]);

  const navigate = (next: ImportMode, batchId = '') => {
    if (next === 'history' && (loading || fileLoading)) return;
    if (
      next === 'history' &&
      mode === 'new' &&
      dirty &&
      !window.confirm(
        'Hay una importación sin confirmar. ¿Descartar la configuración y volver al historial?',
      )
    )
      return;
    if (next !== 'new') setDirty(false);
    setMode(next);
    setResultId(batchId);
    const url = new URL(window.location.href);
    if (next === 'history') {
      url.searchParams.delete('view');
      url.searchParams.delete('batch');
      url.searchParams.delete('target');
    } else {
      url.searchParams.set('view', next);
      if (batchId) url.searchParams.set('batch', batchId);
      else url.searchParams.delete('batch');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  };

  const reset = () => {
    setWorksheet(null);
    setDirty(false);
    setCorrectionBatchId('');
    setPayload(format === 'csv' ? csvExamples[target] : '[]');
    setFileName(`${target}.${format}`);
    setIdempotencyKey(newKey(target));
    setBatch(null);
    setError(null);
    setStep(0);
  };

  const startNew = () => {
    reset();
    navigate('new');
  };

  const reprocessCorrected = () => {
    if (!batch || !canExecute || loading) return;
    const original = batch;
    reset();
    setTarget(original.target);
    setCategoryCode(original.categoryCode ?? '');
    setFormat('csv');
    setPayload('');
    setFileName('');
    setIdempotencyKey(newKey(original.target));
    setCorrectionBatchId(original.id);
    navigate('new');
  };

  const changeTarget = (value: ImportTarget) => {
    if (
      dirty &&
      !window.confirm('Cambiar el destino sustituirá el archivo y su mapeo. ¿Continuar?')
    )
      return;
    setDirty(false);
    setWorksheet(null);
    setError(null);
    setTarget(value);
    setPayload(format === 'csv' ? csvExamples[value] : '[]');
    setFileName(`${value}.${format}`);
    setIdempotencyKey(newKey(value));
    setBatch(null);
  };

  const loadFile = async (file: File) => {
    if (!canExecute || fileLoading) return;
    if (!/\.(xlsx|csv)$/iu.test(file.name)) {
      setError('Selecciona un archivo XLSX o CSV.');
      return;
    }
    const xlsx = /\.xlsx$/iu.test(file.name);
    if (!xlsx && file.size > MAX_IMPORT_BYTES) {
      setError('El archivo supera el límite de 2 MB para esta vista previa.');
      return;
    }
    setFileLoading(true);
    try {
      const selected = xlsx ? await readImportXlsx(file, target) : null;
      const nextFormat: ImportFormat = selected ? 'json' : 'csv';
      const nextPayload = selected ? JSON.stringify(selected.records) : await file.text();
      if (new TextEncoder().encode(nextPayload).byteLength > MAX_IMPORT_BYTES) {
        setError('Los datos de la hoja superan el límite de 2 MB para validar la carga.');
        return;
      }
      setWorksheet(
        selected ? { sheetName: selected.sheetName, warnings: selected.warnings } : null,
      );
      setDirty(true);
      setPayload(nextPayload);
      setFileName(file.name);
      setFormat(nextFormat);
      setIdempotencyKey(newKey(target));
      setBatch(null);
      setError(null);
    } catch (fileError) {
      setError(fileError instanceof Error ? fileError.message : 'No fue posible leer el archivo.');
    } finally {
      setFileLoading(false);
    }
  };

  const validatePreview = async (): Promise<ImportBatchDto | null> => {
    setError(null);
    let records: unknown;
    try {
      records = mapImportRecords(parseImportSource(payload, format), mapping, fields);
      if (target === 'category' && Object.values(mapping).filter(Boolean).length < 2)
        throw new Error('Mapea el SKU y al menos un atributo de la plantilla.');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No se pudo leer la hoja.');
      return null;
    }
    const parsed = previewImportSchema.safeParse({
      target,
      format: 'json',
      ...(/\.(csv|xlsx)$/iu.test(fileName)
        ? {
            originalFileName: fileName.trim(),
            sourceFileFormat: /\.xlsx$/iu.test(fileName) ? 'xlsx' : 'csv',
          }
        : {}),
      idempotencyKey,
      ...(target === 'category' ? { categoryCode, templateId } : {}),
      records,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'La carga no es válida.');
      return null;
    }
    setLoading(true);
    try {
      const preview = await previewImport(parsed.data);
      setBatch(preview);
      return preview;
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No fue posible validar la carga.',
      );
      return null;
    } finally {
      setLoading(false);
    }
  };

  const nextStep = async () => {
    if (step < 2) {
      setStep((current) => current + 1);
      return;
    }
    if (step === 2) {
      const preview = batch ?? (await validatePreview());
      if (preview) setStep(3);
      return;
    }
    if (step === 3 && batch) setStep(4);
  };

  const confirm = async () => {
    if (!batch) return;
    setLoading(true);
    setError(null);
    try {
      if (batch.executionMode === 'asynchronous') {
        const queued = await enqueueImportConfirmation(batch.id);
        setExecution(queued);
        navigate('result', batch.id);
      } else {
        const confirmed = await confirmImport(batch.id);
        setExecution(null);
        setBatch(confirmed);
        navigate('result', confirmed.id);
      }
      history.reload();
    } catch (requestError) {
      setError(
        requestError instanceof Error ? requestError.message : 'No fue posible confirmar el lote.',
      );
    } finally {
      setLoading(false);
    }
  };

  const pageTitle =
    mode === 'history'
      ? 'Importaciones'
      : mode === 'new'
        ? 'Nueva importación'
        : 'Resultado de importación';
  const pageDescription =
    mode === 'history'
      ? 'Historial de cargas de enriquecimiento y estado persistido de cada lote.'
      : mode === 'new'
        ? 'Asistente controlado para validar archivos antes de confirmar su procesamiento.'
        : 'Validación y resultado por registro del lote persistido.';

  return (
    <>
      <PageHeader
        eyebrow="Ingreso de información"
        title={pageTitle}
        description={pageDescription}
        actions={
          mode === 'history' ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={history.loading || !!history.error || !historyRows.length}
                title="Exporta los lotes consultados con los filtros actuales"
                aria-label="Exportar historial CSV"
                onClick={() => {
                  if (!history.workspace) return;
                  downloadCsv(
                    {
                      headers: ['Lote', ...history.workspace.columns.map((column) => column.label)],
                      rows: historyRows.map((row) => [
                        row.id,
                        ...history.workspace!.columns.map((column) =>
                          typeof row.values[column.key] === 'number'
                            ? row.values[column.key]
                            : importHistoryCell(row, column),
                        ),
                      ]),
                    },
                    'Historial de importaciones',
                  );
                }}
              >
                <Download aria-hidden="true" className="size-4" />
                Exportar
              </Button>
              <Button onClick={startNew}>
                <Plus aria-hidden="true" className="size-4" /> Nueva importación
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => navigate('history')}>
                Ver historial
              </Button>
              {mode === 'result' ? <Button onClick={startNew}>Nueva importación</Button> : null}
            </div>
          )
        }
      />
      <ScreenGuide
        objective={
          mode === 'history'
            ? 'Consulta lotes reales persistidos y abre el resultado detallado de cada uno.'
            : 'Guía la carga por archivo, identidad, mapeo, validación y confirmación sin crear SKU en ERP.'
        }
        actions={
          mode === 'history'
            ? [
                'Filtra y exporta los lotes consultados.',
                'Abre el resultado de un lote.',
                'Inicia una nueva importación.',
              ]
            : [
                'Selecciona el archivo y su destino.',
                'Revisa columnas, identidad y validación por fila.',
                'Confirma las filas válidas y corrige después las filas rechazadas.',
              ]
        }
        dataSource="Los lotes, sus filas y resultados se guardan en el PIM."
        limitation="La confirmación es parcial por fila para todos los destinos: las filas válidas se persisten y las rechazadas conservan su detalle. En atributos por categoría solo se aceptan SKU existentes, una categoría con plantilla activa y columnas importables para tu rol."
      />

      {error ? (
        <div
          className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          role="alert"
        >
          {error}
        </div>
      ) : null}

      {mode === 'history' ? (
        history.loading ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {Array.from({ length: 4 }, (_, index) => (
                <Skeleton key={index} className="h-28 rounded-xl" />
              ))}
            </div>
            <Skeleton className="h-72 rounded-xl" />
          </div>
        ) : history.error ? (
          <StatePanel
            variant="error"
            title="No fue posible cargar el historial"
            description={history.error}
            actionLabel="Reintentar"
            onAction={history.reload}
          />
        ) : history.workspace ? (
          <div className="space-y-5">
            <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Indicadores">
              {(
                [
                  ['batches', 'Lotes importados', UploadCloud],
                  ['applied-rows', 'Registros aplicados', CheckCircle2],
                  ['invalid-rows', 'Con error', XCircle],
                  ['processing', 'En proceso', Clock3],
                ] as const
              ).map(([key, label, Icon]) => {
                const metric = history.workspace?.metrics.find((item) => item.key === key);
                return (
                  <Card key={key} className="flex min-h-16 items-center gap-3 px-4 py-2">
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-orange-100 text-primary">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span>
                      <small className="text-muted-foreground">{label}</small>
                      <strong className="mt-0.5 block text-lg leading-5">
                        {metric && typeof metric.value === 'number'
                          ? formatWorkspaceMetric(metric)
                          : '—'}
                      </strong>
                    </span>
                  </Card>
                );
              })}
            </section>
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b p-5">
                <div>
                  <h2 className="font-semibold">Lotes de importación</h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Lotes guardados y resultados por registro. Los archivos antiguos sin metadata se
                    muestran como no registrados.
                  </p>
                </div>
                <Button variant="outline" onClick={history.reload}>
                  Actualizar
                </Button>
              </div>
              <div className="space-y-2 border-b p-3">
                <Input
                  type="search"
                  aria-label="Buscar importaciones"
                  placeholder="Buscar por lote, archivo, destino o estado…"
                  value={historyQuery}
                  onChange={(event) => setHistoryQuery(event.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground">
                    {historyRows.length} de {history.workspace.rows.length} lotes consultados
                  </span>
                  {historyQuery ? (
                    <button
                      type="button"
                      className="rounded-full bg-orange-50 px-2 py-1 text-orange-800"
                      onClick={() => setHistoryQuery('')}
                    >
                      Búsqueda: {historyQuery} ×
                    </button>
                  ) : null}
                  {Object.entries(historyFilters)
                    .filter(([, value]) => value)
                    .map(([key, value]) => (
                      <button
                        type="button"
                        key={key}
                        className="rounded-full bg-orange-50 px-2 py-1 text-orange-800"
                        onClick={() => setHistoryFilters((filters) => ({ ...filters, [key]: '' }))}
                      >
                        {history.workspace?.columns.find((column) => column.key === key)?.label}:{' '}
                        {value} ×
                      </button>
                    ))}
                  {historyQuery || Object.values(historyFilters).some(Boolean) ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setHistoryQuery('');
                        setHistoryFilters({});
                      }}
                    >
                      Limpiar filtros
                    </Button>
                  ) : null}
                </div>
              </div>
              {history.workspace.rows.length === 0 ? (
                <div className="p-5">
                  <StatePanel
                    variant="empty"
                    title="Todavía no hay importaciones"
                    description="Inicia una nueva importación para validar y conservar el primer lote."
                    actionLabel="Nueva importación"
                    onAction={startNew}
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1040px] text-left text-sm">
                    <thead className="border-b bg-slate-50 text-[11px] tracking-wide text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Lote</th>
                        {history.workspace.columns.map((column) => (
                          <th key={column.key} className="px-4 py-3">
                            {column.label}
                            <Input
                              className="mt-2 h-8 min-w-28 text-xs"
                              aria-label={`Filtrar importaciones: ${column.label}`}
                              placeholder="Filtrar…"
                              value={historyFilters[column.key] ?? ''}
                              onChange={(event) =>
                                setHistoryFilters((current) => ({
                                  ...current,
                                  [column.key]: event.target.value,
                                }))
                              }
                            />
                          </th>
                        ))}
                        <th className="px-4 py-3">Acción</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {!historyRows.length ? (
                        <tr>
                          <td
                            colSpan={history.workspace.columns.length + 2}
                            className="px-4 py-10 text-center text-muted-foreground"
                          >
                            Sin lotes que coincidan con los filtros.
                          </td>
                        </tr>
                      ) : null}
                      {historyRows.map((row) => (
                        <tr key={row.id} className="hover:bg-orange-50/40">
                          <td className="px-4 py-3 font-mono text-xs">{row.id.slice(0, 8)}</td>
                          {history.workspace?.columns.map((column) => {
                            const value = importHistoryCell(row, column);
                            const rawStatus = String(row.values.status ?? '').toLowerCase();
                            return (
                              <td key={column.key} className="px-4 py-3">
                                {column.type === 'status' ? (
                                  <StatusBadge
                                    tone={
                                      rawStatus === 'confirmed'
                                        ? 'success'
                                        : rawStatus === 'failed'
                                          ? 'danger'
                                          : rawStatus === 'processing' || rawStatus === 'queued'
                                            ? 'warning'
                                            : 'info'
                                    }
                                  >
                                    {value}
                                  </StatusBadge>
                                ) : (
                                  value
                                )}
                              </td>
                            );
                          })}
                          <td className="px-4 py-3">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => navigate('result', row.id)}
                            >
                              Ver resultado
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        ) : null
      ) : null}

      {mode === 'new' ? (
        <div className="space-y-5">
          {!canExecute ? (
            <Card className="flex items-start gap-3 border-amber-200 bg-amber-50 p-4 text-amber-950">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" />
              <div>
                <h2 className="font-semibold">Acceso de solo lectura</h2>
                <p className="text-sm">Tu rol no puede ejecutar importaciones.</p>
              </div>
            </Card>
          ) : null}
          <Card className="p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-cdr-ink">Asistente de importación</h2>
            <div className="mt-4">
              <WizardStepper step={step} />
            </div>

            <div className="mt-6">
              {step === 0 ? (
                <div className="space-y-5">
                  {correctionBatchId ? (
                    <p
                      role="status"
                      className="rounded border border-blue-200 bg-blue-50 p-3 text-xs"
                    >
                      Carga el archivo con las filas corregidas del lote{' '}
                      {correctionBatchId.slice(0, 8)}. Se validará como un lote nuevo; el resultado
                      anterior se conserva.
                    </p>
                  ) : null}
                  <div className="grid gap-3 md:grid-cols-2">
                    <Select
                      label="Destino"
                      value={target}
                      disabled={!canExecute || fileLoading}
                      onChange={(event) => changeTarget(event.target.value as ImportTarget)}
                    >
                      <option value="category">Atributos por categoría</option>
                      <option value="applications">Aplicaciones</option>
                      <option value="homologs">Homólogos</option>
                      <option value="oem">Códigos OEM</option>
                    </Select>
                  </div>
                  <label
                    className={cn(
                      'grid min-h-40 cursor-pointer place-items-center rounded-xl border border-dashed p-6 text-center',
                      dragging ? 'border-primary bg-orange-50' : 'bg-slate-50',
                    )}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (canExecute) setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setDragging(false);
                      const file = event.dataTransfer.files[0];
                      if (file) void loadFile(file);
                    }}
                  >
                    <span>
                      <UploadCloud className="mx-auto size-9 text-primary" aria-hidden="true" />
                      <strong className="mt-3 block">Arrastra un archivo XLSX o CSV</strong>
                      <small className="mt-1 block text-muted-foreground">
                        {target === 'category'
                          ? 'Máximo 2 MB'
                          : 'Excel de hasta 16 MB · hasta 2 MB de datos por carga'}
                        . El archivo no crea ni activa SKU.
                      </small>
                      <span className="mt-4 inline-flex rounded-lg border bg-white px-4 py-2 text-xs font-semibold">
                        Seleccionar archivo
                      </span>
                    </span>
                    <input
                      type="file"
                      accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      aria-label="Archivo de importación"
                      disabled={!canExecute}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void loadFile(file);
                        event.target.value = '';
                      }}
                      className="sr-only"
                    />
                  </label>
                  {fileLoading ? (
                    <p role="status" className="text-sm">
                      Leyendo archivo…
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    Archivo: <strong>{fileName}</strong>
                  </p>
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer text-xs font-semibold">
                      Ver contenido del archivo
                    </summary>
                    <label className="mt-3 grid gap-1.5 text-xs font-semibold text-muted-foreground">
                      Contenido del archivo
                      <textarea
                        className="min-h-36 w-full rounded-md border bg-white p-3 font-mono text-xs outline-none focus:ring-2 focus:ring-cdr-ink"
                        value={payload}
                        disabled={!canExecute}
                        onChange={(event) => {
                          setWorksheet(null);
                          setError(null);
                          setDirty(true);
                          setPayload(event.target.value);
                          setIdempotencyKey(newKey(target));
                          setBatch(null);
                        }}
                        spellCheck={false}
                      />
                    </label>
                  </details>
                </div>
              ) : null}

              {worksheet ? (
                <div role="status" className="mb-4 mt-3 space-y-2 rounded-lg border p-3 text-sm">
                  <p>
                    Hoja <strong>{worksheet.sheetName}</strong> · {rowEstimate} filas para validar
                  </p>
                  {worksheet.warnings.map((warning) => (
                    <p key={warning} className="max-h-32 overflow-auto text-amber-900">
                      {warning}
                    </p>
                  ))}
                </div>
              ) : null}
              {step === 1 ? (
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.65fr)]">
                  <Card className="overflow-hidden shadow-none">
                    <div className="border-b p-4">
                      <h3 className="font-semibold">SKU e identidad del lote</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        La carga completa información de productos y grupos existentes.
                      </p>
                    </div>
                    <div className="grid gap-3 p-4 sm:grid-cols-2">
                      <div className="rounded-lg border p-3">
                        <small className="text-muted-foreground">Archivo</small>
                        <strong className="mt-1 block text-sm">{fileName}</strong>
                      </div>
                      <div className="rounded-lg border p-3">
                        <small className="text-muted-foreground">
                          Registros detectados localmente
                        </small>
                        <strong className="mt-1 block text-sm">
                          {rowEstimate ?? 'Por validar'}
                        </strong>
                      </div>
                      <div className="rounded-lg border p-3">
                        <small className="text-muted-foreground">Destino</small>
                        <strong className="mt-1 block text-sm">{targetLabels[target]}</strong>
                      </div>
                      <div className="rounded-lg border p-3">
                        <small className="text-muted-foreground">Identificador</small>
                        <strong className="mt-1 block text-sm">
                          {target === 'category' ? 'Código artículo (SKU)' : 'Código unificador'}
                        </strong>
                      </div>
                    </div>
                  </Card>
                  <Card className="p-4 shadow-none">
                    <h3 className="font-semibold">Plantilla / destino</h3>
                    {target === 'category' ? (
                      <Select
                        label="Categoría y variante de plantilla"
                        className="mt-4"
                        required
                        value={templateId}
                        disabled={!canExecute || categoryOptions.length === 0}
                        onChange={(event) => {
                          const selectedTemplateId = event.target.value;
                          const selected = categoryOptions.find(
                            (category) => category.templateId === selectedTemplateId,
                          );
                          setDirty(true);
                          setIdempotencyKey(newKey(target));
                          setTemplateId(selectedTemplateId);
                          setCategoryCode(selected?.slug ?? '');
                          setBatch(null);
                        }}
                      >
                        <option value="" disabled>
                          Selecciona una categoría y variante
                        </option>
                        {categoryOptions.map((category) => (
                          <option key={category.templateId} value={category.templateId}>
                            {category.path} · {category.templateVariantKey} ·{' '}
                            {category.templateName}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                        El destino se determina por el tipo de relación y el código unificador
                        entregado.
                      </p>
                    )}
                    <div className="mt-4 rounded-lg bg-blue-50 p-3 text-xs leading-relaxed text-blue-950">
                      El sistema validará la identidad de cada fila y que el SKU pertenezca a la
                      variante elegida en el paso Validación.
                    </div>
                  </Card>
                </div>
              ) : null}

              {step === 2 ? (
                <div className="space-y-5">
                  <Card className="overflow-hidden shadow-none">
                    <div className="border-b p-4">
                      <h3 className="font-semibold">Mapeo de columnas · {targetLabels[target]}</h3>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Asigna cada encabezado a un campo del PIM. Las columnas sin asignar se
                        omiten antes de validar.
                      </p>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[650px] text-left text-sm">
                        <thead className="border-b bg-slate-50 text-[11px] text-muted-foreground">
                          <tr>
                            <th className="px-4 py-3">Columna del archivo</th>
                            <th className="px-4 py-3">Atributo destino</th>
                            <th className="px-4 py-3">Estado</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {columns.map((column) => (
                            <tr key={column}>
                              <td className="px-4 py-3 font-semibold">{column}</td>
                              <td className="px-4 py-3">
                                <select
                                  className="h-9 w-full rounded-md border bg-white px-2 text-xs"
                                  aria-label={`Destino de ${column}`}
                                  value={mapping[column] ?? ''}
                                  disabled={loading || schemaLoading || !canExecute}
                                  onChange={(event) => {
                                    setDirty(true);
                                    setMapping({ ...mapping, [column]: event.target.value });
                                    setBatch(null);
                                    setIdempotencyKey(newKey(target));
                                  }}
                                >
                                  <option value="">No importar esta columna</option>
                                  {fields.map((field) => (
                                    <option key={field.key} value={field.key}>
                                      {field.label}
                                      {field.required ? ' · obligatorio' : ''}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="px-4 py-3">
                                <StatusBadge tone={mapping[column] ? 'success' : 'neutral'}>
                                  {mapping[column] ? 'Asignada' : 'Se omite'}
                                </StatusBadge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                  {schemaLoading ? (
                    <p role="status" className="text-xs">
                      Leyendo atributos de la plantilla…
                    </p>
                  ) : null}
                  {target === 'applications' && applicationColumnsError ? (
                    <p role="alert" className="mt-2 text-sm text-destructive">
                      {applicationColumnsError}
                      <Button
                        variant="outline"
                        size="sm"
                        className="ml-2"
                        onClick={() => setApplicationColumnsRevision((value) => value + 1)}
                      >
                        Reintentar columnas
                      </Button>
                    </p>
                  ) : null}
                  {schemaError ? (
                    <p role="alert" className="text-xs text-red-700">
                      {schemaError}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">
                    {Object.values(mapping).filter(Boolean).length} de {columns.length} columnas
                    asignadas. Los campos obligatorios se revisan antes de crear la vista previa.
                  </p>
                </div>
              ) : null}

              {step === 3 ? (
                batch ? (
                  <div className="space-y-5">
                    <BatchMetrics batch={batch} />
                    <Card className="overflow-hidden shadow-none">
                      <div className="border-b p-4">
                        <h3 className="font-semibold">Validación por registro</h3>
                        <p className="text-xs text-muted-foreground">
                          Revisa los errores y advertencias antes de confirmar.
                        </p>
                      </div>
                      <div className="flex justify-end border-b p-3">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!batch.rows.some((row) => !row.valid || row.warnings.length)}
                          onClick={() => downloadImportErrors(batch)}
                        >
                          <Download className="size-3.5" />
                          Descargar errores y advertencias
                        </Button>
                      </div>
                      <BatchRowsTable batch={batch} />
                    </Card>
                  </div>
                ) : (
                  <StatePanel
                    variant="empty"
                    title="Vista previa pendiente"
                    description="Continúa desde Mapeo para que el backend valide el archivo."
                  />
                )
              ) : null}

              {step === 4 && batch ? (
                <Card className="overflow-hidden shadow-none">
                  <div className="border-b p-5">
                    <h3 className="font-semibold">Confirmar procesamiento</h3>
                    <p className="mt-1 text-xs text-muted-foreground">
                      La confirmación aplica las filas válidas de aplicaciones, homólogos o códigos
                      OEM y conserva las rechazadas para corregirlas.
                    </p>
                  </div>
                  <dl className="grid gap-0 divide-y p-5 text-sm">
                    {[
                      ['Archivo', batch.originalFileName ?? 'Sin archivo registrado'],
                      ['Formato', batch.sourceFileFormat?.toUpperCase() ?? 'No registrado'],
                      ['Destino', targetLabels[batch.target]],
                      ['Registros', String(batch.totalRows)],
                      ['Válidos', String(batch.validRows)],
                      ['Rechazados', String(batch.invalidRows)],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        className="flex justify-between gap-4 py-3 first:pt-0 last:pb-0"
                      >
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="max-w-[70%] break-all text-right font-semibold">{value}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="border-t bg-amber-50 p-4 text-xs leading-relaxed text-amber-950">
                    La carga es parcial: solo las filas marcadas como correctas se aplican. Conserva
                    el resultado para corregir y volver a cargar las filas rechazadas.
                  </div>
                </Card>
              ) : null}
            </div>

            <div className="mt-6 flex flex-wrap justify-end gap-2 border-t pt-5">
              {step === 0 ? (
                <Button variant="outline" onClick={() => navigate('history')}>
                  Cancelar
                </Button>
              ) : (
                <Button
                  variant="outline"
                  onClick={() => setStep((current) => current - 1)}
                  disabled={loading}
                >
                  <ChevronLeft className="size-4" aria-hidden="true" /> Atrás
                </Button>
              )}
              {step < 4 ? (
                <Button
                  onClick={() => void nextStep()}
                  disabled={
                    !canExecute ||
                    loading ||
                    fileLoading ||
                    (step === 0 && !!error) ||
                    (step === 2 &&
                      (schemaLoading ||
                        !!schemaError ||
                        (target === 'applications' &&
                          (applicationColumnsLoading || !!applicationColumnsError)))) ||
                    !payload.trim() ||
                    (step >= 1 && !categorySelectionReady)
                  }
                >
                  {loading ? 'Validando…' : 'Continuar'}{' '}
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  onClick={() => void confirm()}
                  disabled={!canExecute || loading || !batch || batch.validRows === 0}
                >
                  <FileCheck2 className="size-4" aria-hidden="true" />{' '}
                  {loading ? 'Confirmando…' : 'Confirmar lote'}
                </Button>
              )}
            </div>
          </Card>
        </div>
      ) : null}

      {mode === 'result' ? (
        loading && !batch ? (
          <div className="space-y-4">
            <Skeleton className="h-28 rounded-xl" />
            <Skeleton className="h-80 rounded-xl" />
          </div>
        ) : batch ? (
          <div className="space-y-5">
            {batch.executionMode === 'asynchronous' ? (
              <ImportExecutionProgress
                key={batch.id}
                batchId={batch.id}
                onBatch={setBatch}
                onExecution={setExecution}
              />
            ) : (
              <p className="rounded border bg-slate-50 p-3 text-xs text-muted-foreground">
                El resultado y sus validaciones están guardados en el historial de importaciones.
              </p>
            )}
            <BatchMetrics batch={batch} result />
            <Card className="overflow-hidden">
              <div className="flex flex-col justify-between gap-3 border-b p-5 sm:flex-row sm:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold">Detalle por registro</h2>
                    <StatusBadge tone={statusTone(batch.status)}>
                      {batch.status === 'confirmed'
                        ? 'Confirmado'
                        : batch.status === 'failed'
                          ? 'Fallido'
                          : batch.status === 'processing'
                            ? 'Procesando'
                            : 'Vista previa'}
                    </StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Lote {batch.id} · creado {new Date(batch.createdAt).toLocaleString('es-PE')}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Archivo: <strong>{batch.originalFileName ?? 'Sin archivo registrado'}</strong>
                    {' · '}Formato:{' '}
                    <strong>{batch.sourceFileFormat?.toUpperCase() ?? 'No registrado'}</strong>
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={!batch.rows.some((row) => !row.valid || row.warnings.length)}
                    onClick={() => downloadImportErrors(batch)}
                  >
                    <Download className="size-3.5" />
                    Descargar errores y advertencias
                  </Button>
                  {canExecute &&
                  batch.rows.some((row) => !row.valid) &&
                  batch.status !== 'processing' ? (
                    <Button variant="outline" onClick={reprocessCorrected}>
                      Reprocesar corregidos
                    </Button>
                  ) : null}
                  {batch.status === 'previewed' && !execution ? (
                    <Button
                      onClick={() => void confirm()}
                      disabled={!canExecute || loading || batch.validRows === 0}
                    >
                      {loading ? 'Confirmando…' : 'Confirmar lote'}
                    </Button>
                  ) : null}
                </div>
              </div>
              <BatchRowsTable batch={batch} />
              <div className="border-t bg-blue-50 px-5 py-3 text-xs leading-relaxed text-blue-950">
                Ningún SKU fue creado ni activado. Las filas inválidas permanecen en el resultado
                para su corrección.
              </div>
            </Card>
          </div>
        ) : (
          <StatePanel
            variant={resultId ? 'error' : 'empty'}
            title={resultId ? 'Resultado no disponible' : 'Selecciona un lote de importación'}
            description={
              error ??
              (resultId
                ? 'No se encontró el lote solicitado.'
                : 'Abre un lote desde el historial para consultar sus registros válidos, errores y estado de procesamiento.')
            }
            actionLabel="Volver al historial"
            onAction={() => navigate('history')}
          />
        )
      ) : null}
    </>
  );
}
