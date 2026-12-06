'use client';

import {
  identityEnrollmentReceiptSchema,
  identityUserSchema,
  identityUsersSchema,
  managedIdentityRoleSchema,
  type IdentityUser,
  type WorkspaceDto,
} from '@cdr/contracts';
import { useEffect, useState, type FormEvent } from 'react';

import { StatusBadge } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { WorkspaceDrawer } from '@/components/workspace-drawer';
import { authenticatedBffFetch } from '@/lib/bff-client';
import { downloadCsv } from '@/lib/tabular-export';

const labelFor = (user: Pick<IdentityUser, 'active' | 'enrolled'>) =>
  !user.active ? 'Inactivo' : user.enrolled ? 'Habilitado' : 'Pendiente de activación';

export function AdministrationUsersView({ workspace }: { workspace: WorkspaceDto }) {
  const [mode, setMode] = useState<'loading' | 'local' | 'managed' | 'error'>('loading');
  const [users, setUsers] = useState<IdentityUser[]>([]);
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function loadUsers() {
      try {
        const res = await authenticatedBffFetch('/api/identity/users', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error();
        const list = identityUsersSchema.parse(await res.json());
        setMode(list.mode);
        setUsers(list.users);
      } catch {
        if (!controller.signal.aborted) setMode('error');
      }
    }
    void loadUsers();
    return () => controller.abort();
  }, []);

  if (mode === 'loading')
    return (
      <p role="status" className="text-sm">
        Cargando usuarios…
      </p>
    );
  if (mode === 'error')
    return (
      <p role="alert" className="text-sm">
        No fue posible cargar el directorio de usuarios. Recarga la página para reintentar.
      </p>
    );

  const local = mode === 'local';
  const accounts = local
    ? workspace.rows
        .filter((row) => row.id.startsWith('user:'))
        .map((row) => ({
          id: row.id,
          email: String(row.values.actor ?? ''),
          role: String(row.values.grant ?? ''),
          name: 'Cuenta local',
          active: true,
          enrolled: true,
        }))
    : users;
  const rows = accounts.filter(
    (user) =>
      (!query.trim() ||
        `${user.name} ${user.email}`.toLowerCase().includes(query.trim().toLowerCase())) &&
      (!role || user.role === role) &&
      (!status || labelFor(user) === status),
  );
  const account = accounts.find((user) => user.id === selected);
  const profileOptions = local
    ? [...new Set(accounts.map((user) => user.role))]
    : managedIdentityRoleSchema.options;
  const statusLabel = (user: (typeof accounts)[number]) =>
    local ? 'Habilitada en este entorno' : labelFor(user);

  function open(id: string | null) {
    if (busy) return;
    setSelected(id);
    setError('');
    setNotice('');
    setCode(null);
    setConfirmReset(false);
  }

  async function mutate(path: string, method: 'POST' | 'PATCH', input?: object) {
    setBusy(true);
    setError('');
    setNotice('');
    setCode(null);
    try {
      const response = await authenticatedBffFetch(`/api/identity/users${path}`, {
        method,
        ...(input
          ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) }
          : {}),
      });
      const body: unknown = await response.json();
      if (!response.ok) {
        setError(
          body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
            ? body.message
            : 'No se pudo guardar el cambio.',
        );
        return;
      }
      if (method === 'POST') {
        const receipt = identityEnrollmentReceiptSchema.parse(body);
        setUsers((current) =>
          current.some((user) => user.id === receipt.user.id)
            ? current.map((user) => (user.id === receipt.user.id ? receipt.user : user))
            : [...current, receipt.user].sort((a, b) => a.email.localeCompare(b.email)),
        );
        setSelected(receipt.user.id);
        setCode(receipt.code);
        setNotice(
          receipt.delivery === 'email'
            ? 'Se envió un código de activación al correo del usuario.'
            : 'Comparte este código de activación con el usuario por un canal privado. Vence en 24 horas.',
        );
        setConfirmReset(false);
      } else {
        const updated = identityUserSchema.parse(body);
        setUsers((current) => current.map((user) => (user.id === updated.id ? updated : user)));
        setNotice(
          updated.active
            ? 'Se habilitó la cuenta.'
            : 'Se desactivó la cuenta y se revocó su acceso.',
        );
      }
    } catch {
      setError(
        'No se pudo guardar el cambio. Si la solicitud se interrumpió, recarga la página para verificar su estado.',
      );
    } finally {
      setBusy(false);
    }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutate('', 'POST', {
      name: form.get('name'),
      email: form.get('email'),
      role: form.get('role'),
    });
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [local ? 'Usuarios locales' : 'Usuarios', 'users', accounts.length],
          [
            'Habilitados',
            'active-users',
            accounts.filter((user) => user.active && user.enrolled).length,
          ],
          ['Inactivos', 'inactive-users', accounts.filter((user) => !user.active).length],
        ].map(([label, key, value]) => (
          <Card key={label} className="p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <strong className="mt-1 block text-2xl">
              {local
                ? (workspace.metrics.find((metric) => metric.key === key)?.value ?? value)
                : value}
            </strong>
          </Card>
        ))}
      </div>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
          <h2 className="text-sm font-semibold">Usuarios</h2>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!rows.length}
              onClick={() =>
                downloadCsv(
                  {
                    headers: ['Nombre', 'Correo', 'Rol', 'Estado'],
                    rows: rows.map((user) => [user.name, user.email, user.role, statusLabel(user)]),
                  },
                  local ? 'usuarios-locales-filtrados' : 'usuarios-filtrados',
                )
              }
            >
              Exportar usuarios (CSV)
            </Button>
            <Button size="sm" disabled={local} onClick={() => open('new')}>
              Nuevo usuario
            </Button>
          </div>
        </div>
        <div className="grid gap-3 border-b p-4 sm:grid-cols-[minmax(0,1fr)_180px_200px]">
          <label className="grid gap-1 text-xs font-semibold text-muted-foreground">
            Buscar usuario
            <Input
              type="search"
              placeholder="Buscar por nombre o correo…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <Select
            label="Filtrar por rol"
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="">Todos los roles</option>
            {profileOptions.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </Select>
          <Select
            label="Estado del usuario"
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">Todos los estados</option>
            <option>Habilitado</option>
            <option>Pendiente de activación</option>
            <option>Inactivo</option>
          </Select>
        </div>
        <div className="overflow-auto">
          <table aria-label="Usuarios" className="w-full min-w-[650px] text-left text-xs">
            <thead className="bg-slate-50">
              <tr>
                {['Nombre', 'Correo', 'Rol', 'Estado', 'Acciones'].map((label) => (
                  <th key={label} className="border-b p-2.5">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id} className="border-b">
                  <th scope="row" className="p-2.5 text-left font-medium">
                    {user.name}
                  </th>
                  <td className="p-2.5">{user.email}</td>
                  <td className="p-2.5">{user.role}</td>
                  <td className="p-2.5">
                    <StatusBadge tone={user.active && user.enrolled ? 'success' : 'neutral'}>
                      {statusLabel(user)}
                    </StatusBadge>
                  </td>
                  <td className="p-2.5">
                    <Button size="sm" variant="outline" onClick={() => open(user.id)}>
                      Ver usuario
                    </Button>
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-muted-foreground">
                    {accounts.length
                      ? 'No hay usuarios que coincidan con los filtros.'
                      : 'Aún no hay usuarios.'}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-xs text-muted-foreground">
          <span>
            {rows.length} de {accounts.length} {local ? 'cuentas locales' : 'usuarios'}
          </span>
          <Button
            size="sm"
            variant="ghost"
            disabled={!query && !role && !status}
            onClick={() => {
              setQuery('');
              setRole('');
              setStatus('');
            }}
          >
            Limpiar filtros
          </Button>
        </div>
        {local ? (
          <p className="border-t p-4 text-xs text-muted-foreground">
            Estos totales no representan un directorio corporativo. La cuenta local se administra en
            la configuración del despliegue.
          </p>
        ) : null}
      </Card>
      {selected ? (
        <WorkspaceDrawer
          title={selected === 'new' ? 'Nuevo usuario' : 'Detalle de usuario'}
          onClose={() => open(null)}
        >
          {error ? (
            <p role="alert" className="mb-4 text-sm text-red-700">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="mb-4 text-sm">
              {notice}
            </p>
          ) : null}
          {code ? (
            <Input
              readOnly
              aria-label="Código de activación"
              className="mb-4 font-mono"
              value={code}
              onFocus={(event) => event.currentTarget.select()}
            />
          ) : null}
          {selected === 'new' ? (
            <form onSubmit={create} className="space-y-4 text-xs">
              <label className="grid gap-1">
                Nombre
                <Input name="name" maxLength={120} required />
              </label>
              <label className="grid gap-1">
                Correo corporativo
                <Input name="email" type="email" maxLength={254} required />
              </label>
              <Select name="role" label="Rol" required>
                <option value="">Selecciona un rol</option>
                {managedIdentityRoleSchema.options.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </Select>
              <div className="flex justify-end">
                <Button type="submit" disabled={busy}>
                  Crear usuario
                </Button>
              </div>
            </form>
          ) : account ? (
            <div className="space-y-4 text-sm">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
                <dt>Nombre</dt>
                <dd>{account.name}</dd>
                <dt>Correo</dt>
                <dd>{account.email}</dd>
                <dt>Rol</dt>
                <dd>{account.role}</dd>
                <dt>Estado</dt>
                <dd>{statusLabel(account)}</dd>
              </dl>
              {local ? (
                <div className="flex justify-end">
                  <Button size="sm" variant="outline" onClick={() => open(null)}>
                    Cerrar
                  </Button>
                </div>
              ) : confirmReset ? (
                <div className="space-y-2 rounded-md border p-3">
                  <p>
                    {account.enrolled
                      ? 'El cambio cerrará las sesiones de esta cuenta y requerirá configurar una contraseña y un autenticador nuevos.'
                      : 'El código anterior dejará de ser válido.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmReset(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void mutate(`/${account.id}/reset-enrollment`, 'POST')}
                    >
                      Generar nuevo código
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap justify-end gap-2">
                  {account.active ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmReset(true)}
                    >
                      {account.enrolled ? 'Restablecer acceso' : 'Renovar código'}
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void mutate(`/${account.id}`, 'PATCH', { active: !account.active })
                    }
                  >
                    {account.active ? 'Desactivar usuario' : 'Habilitar usuario'}
                  </Button>
                </div>
              )}
            </div>
          ) : null}
        </WorkspaceDrawer>
      ) : null}
    </div>
  );
}
