'use client';

import {
  AX_ALERT_MAX_RECIPIENTS,
  axAlertSettingsSchema,
  saveAxAlertSettingsSchema,
  type AxAlertSettings as Settings,
} from '@cdr/contracts';
import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { authenticatedBffFetch } from '@/lib/bff-client';

const settingsPath = '/api/integrations/ax/alert-settings';

export function AxAlertSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [recipients, setRecipients] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    setMessage('');
    void authenticatedBffFetch(settingsPath, { cache: 'no-store', signal: controller.signal })
      .then(readSettings)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setSettings(loaded);
        setRecipients(loaded.recipients.join('\n'));
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(failureMessage(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [refresh]);

  async function save(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!settings || busy) return;
    setMessage('');
    setError('');
    const parsed = saveAxAlertSettingsSchema.safeParse({
      recipients: recipients
        .split(/[\n,;]+/u)
        .map((email) => email.trim())
        .filter(Boolean),
      expectedRevision: settings.revision,
    });
    if (!parsed.success) {
      setError(
        `Introduce hasta ${AX_ALERT_MAX_RECIPIENTS} direcciones de correo válidas y sin duplicados.`,
      );
      return;
    }

    setBusy(true);
    try {
      const response = await authenticatedBffFetch(settingsPath, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const saved = await readSettings(response);
      setSettings(saved);
      setRecipients(saved.recipients.join('\n'));
      setMessage('Destinatarios guardados.');
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Alertas de recepción AX</h2>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => setRefresh((version) => version + 1)}
        >
          Recargar alertas
        </Button>
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="mt-2 text-sm text-teal-800">
          {message}
        </p>
      ) : null}
      {busy && !settings ? (
        <p className="mt-2 text-sm text-muted-foreground">Cargando alertas…</p>
      ) : null}
      {settings ? (
        <form className="mt-3 grid gap-3" onSubmit={(event) => void save(event)}>
          <p className="text-sm text-muted-foreground">
            El PIM avisa cuando un lote recibido tiene campos faltantes o advertencias de
            validación.
          </p>
          {!settings.transportConfigured ? (
            <p className="text-sm font-medium text-amber-800">
              El envío por correo está pendiente de configuración en este entorno.
            </p>
          ) : null}
          <div>
            <label htmlFor="ax-alert-recipients" className="block text-sm font-medium">
              Destinatarios
            </label>
            <textarea
              id="ax-alert-recipients"
              rows={3}
              maxLength={AX_ALERT_MAX_RECIPIENTS * 255}
              disabled={busy}
              className="mt-1 w-full max-w-xl rounded-md border bg-background px-3 py-2 text-sm"
              aria-describedby="ax-alert-recipients-help"
              value={recipients}
              onChange={(event) => setRecipients(event.target.value)}
            />
            <p id="ax-alert-recipients-help" className="text-xs text-muted-foreground">
              Escribe un correo por línea. La lista se aplica a los lotes nuevos. Una lista vacía
              pausa los avisos.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">
            {settings.delivery.pending} pendientes de confirmación · {settings.delivery.sent}{' '}
            enviados · {settings.delivery.failed} fallidos
          </p>
          <div>
            <Button type="submit" size="sm" disabled={busy}>
              Guardar destinatarios
            </Button>
          </div>
        </form>
      ) : null}
    </Card>
  );
}

async function readSettings(response: Response): Promise<Settings> {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      body && typeof body === 'object' && 'message' in body
        ? String(body.message)
        : 'No se pudo actualizar la configuración de alertas.',
    );
  }
  const parsed = axAlertSettingsSchema.safeParse(body);
  if (!parsed.success) throw new Error('No se pudo consultar la configuración de alertas.');
  return parsed.data;
}

function failureMessage(failure: unknown): string {
  return failure instanceof Error
    ? failure.message
    : 'No se pudo consultar la configuración de alertas.';
}
