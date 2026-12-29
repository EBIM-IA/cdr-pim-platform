'use client';
import { useState } from 'react';
import {
  axCatalogControlSchema,
  axCatalogResponseSchema,
  type AxCatalogResponse,
  type AxCatalogSettings,
  type AxInboxMonitorDto,
} from '@cdr/contracts';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { authenticatedBffFetch } from '@/lib/bff-client';
import { formatWorkspaceDateTime } from '@/lib/workspace-view';

async function request(method: 'POST' | 'PUT', body: unknown) {
  const response = await authenticatedBffFetch('/api/integrations/ax/catalog', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      response.status === 409
        ? 'Los datos cambiaron. Actualiza el lote y vuelve a revisarlo.'
        : 'No se pudo procesar la solicitud. Revisa el lote y los permisos.',
    );
  return data;
}

export function AxCatalogPanel({
  inbox,
  refresh,
}: {
  inbox: AxInboxMonitorDto;
  refresh: () => Promise<void>;
}) {
  const batch = inbox.selectedBatch;
  const control = inbox.catalogControl;
  const [preview, setPreview] = useState<AxCatalogResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<AxCatalogSettings | null>(null);
  if (!control) return null;
  const current = preview?.batchId === batch?.externalId ? preview : null;
  const pending = current && !current.applied && !batch?.application;
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : 'Error al procesar el lote.');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }
  async function processBatch(token?: string) {
    if (!batch) return;
    const data = await request(
      'POST',
      token
        ? { action: 'apply', batchId: batch.externalId, token }
        : { action: 'preview', batchId: batch.externalId },
    );
    const result = axCatalogResponseSchema.parse(data);
    setPreview(result);
    if (result.applied) {
      setNotice('Lote procesado. Consulta el resultado de cada artículo en la tabla o el CSV.');
      await refresh();
    }
  }
  async function configure(settings: AxCatalogSettings) {
    const result = axCatalogControlSchema.parse(await request('PUT', settings));
    setNotice(
      result.enabled ? 'Procesamiento automático activado.' : 'Procesamiento automático en pausa.',
    );
    setPreview(null);
    await refresh();
  }
  const rows = current?.rows ?? [];
  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Procesar artículos de AX</h2>
        <span className="text-xs">
          {control.enabled ? 'Automático activo' : 'Automático en pausa'}
          {control.startAt ? ' · Desde ' + formatWorkspaceDateTime(control.startAt) : ''}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        Los artículos nuevos se crean en borrador. Las categorías sin coincidencia única quedan sin
        plantilla. Los conflictos se apartan para revisión.
      </p>
      <div className="flex flex-wrap gap-2">
        {batch && !batch.application ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => processBatch())}
          >
            Simular este lote
          </Button>
        ) : null}
        {control.enabled ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(() => configure({ action: 'pause', revision: control.revision }))
            }
          >
            Pausar automático
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirm({ action: 'new', revision: control.revision })}
            >
              Activar solo lotes nuevos
            </Button>
            {control.startAt ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setConfirm({ action: 'resume', revision: control.revision })}
              >
                Reanudar pendientes
              </Button>
            ) : null}
            {batch ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  setConfirm({
                    action: 'from',
                    batchId: batch.externalId,
                    revision: control.revision,
                  })
                }
              >
                Activar desde este lote
              </Button>
            ) : null}
          </>
        )}
      </div>
      {confirm ? (
        <div className="space-y-2 rounded-md border border-amber-400 p-3" role="alert">
          <p>
            {confirm.action === 'from'
              ? `Se procesarán todos los lotes pendientes recibidos desde la fecha y hora del lote ${confirm.batchId}, incluidos los que coincidan en el tiempo y los futuros. Puede incluir pruebas y reenvíos.`
              : confirm.action === 'new'
                ? 'Se procesarán los lotes recibidos a partir de la activación. Los anteriores quedarán fuera.'
                : 'Se retomarán los pendientes desde el inicio configurado, incluidos los recibidos durante la pausa.'}
          </p>
          <p>
            Se crearán y actualizarán productos del catálogo. Pausar evita nuevos lotes y conserva
            los cambios ya realizados.
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void run(() => configure(confirm))}>
              Confirmar activación
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirm(null)}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}
      {pending && !confirm ? (
        <div className="space-y-2">
          <p className="font-semibold">
            Simulación sin guardar · {rows.filter((r) => r.status === 'CREADO').length} altas ·{' '}
            {rows.filter((r) => r.status === 'ACTUALIZADO').length} actualizaciones ·{' '}
            {rows.filter((r) => r.reason).length} para revisar
          </p>
          <div className="max-h-52 overflow-auto">
            <table className="w-full text-left text-xs" aria-label="Simulación de artículos AX">
              <thead>
                <tr>
                  <th>Artículo</th>
                  <th>Resultado previsto</th>
                  <th>Motivo</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.sku} className="border-t">
                    <td className="py-1">{row.sku}</td>
                    <td>{row.status.replaceAll('_', ' ')}</td>
                    <td>{row.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            size="sm"
            disabled={busy || !current.token}
            onClick={() => void run(() => processBatch(current.token ?? undefined))}
          >
            Confirmar y procesar solo este lote
          </Button>
        </div>
      ) : null}
      {busy ? <p role="status">Procesando…</p> : null}
      {notice ? <p role="status">{notice}</p> : null}
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </Card>
  );
}
