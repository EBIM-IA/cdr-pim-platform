'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function IdentityEnrollmentForm({
  onCancel,
  onComplete,
}: {
  onCancel(): void;
  onComplete(): void;
}) {
  const [credentials, setCredentials] = useState<{ email: string; code: string } | null>(null);
  const [authenticatorKey, setAuthenticatorKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const enrollment = credentials ?? {
      email: String(data.get('email') ?? ''),
      code: String(data.get('code') ?? ''),
    };
    const step = credentials ? 'complete' : 'prepare';
    if (credentials && data.get('password') !== data.get('confirmation')) {
      setError('Las dos contraseñas deben coincidir.');
      return;
    }
    const payload = credentials
      ? { ...enrollment, password: data.get('password'), totpCode: data.get('totpCode') }
      : enrollment;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/auth/enrollment/${step}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.message ?? 'No fue posible completar la activación.');
      } else if (step === 'prepare' && typeof result.authenticatorKey === 'string') {
        setCredentials(enrollment);
        setAuthenticatorKey(result.authenticatorKey);
      } else if (step === 'complete') {
        onComplete();
      }
    } catch {
      setError('No fue posible conectar con el servicio. Inténtalo nuevamente.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="mt-4 space-y-4 text-xs" onSubmit={submit}>
      {credentials ? (
        <>
          <p>
            En tu aplicación autenticadora, añade una cuenta nueva e introduce esta clave
            manualmente.
          </p>
          <p
            className="break-all rounded-md bg-muted p-3 font-mono text-sm"
            aria-label="Clave del autenticador"
          >
            {authenticatorKey}
          </p>
          <label className="grid gap-1.5">
            Contraseña nueva
            <Input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={15}
              maxLength={1024}
              required
            />
          </label>
          <label className="grid gap-1.5">
            Confirma tu contraseña
            <Input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              minLength={15}
              maxLength={1024}
              required
            />
          </label>
          <label className="grid gap-1.5">
            Código de tu aplicación autenticadora
            <Input
              name="totpCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
            />
          </label>
        </>
      ) : (
        <>
          <p>
            Ingresa el código que recibiste para activar o recuperar tu acceso. Si necesitas otro,
            contacta a Administración.
          </p>
          <label className="grid gap-1.5">
            Correo corporativo
            <Input name="email" type="email" autoComplete="username" required />
          </label>
          <label className="grid gap-1.5">
            Código de activación
            <Input
              name="code"
              type="password"
              autoComplete="off"
              minLength={43}
              maxLength={43}
              required
            />
          </label>
        </>
      )}
      {error ? (
        <p className="rounded-md bg-red-50 p-3 text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Volver
        </Button>
        <Button type="submit" disabled={busy}>
          {credentials ? 'Activar acceso' : 'Continuar'}
        </Button>
      </div>
    </form>
  );
}
