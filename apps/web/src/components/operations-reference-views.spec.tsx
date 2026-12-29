import type { WorkspaceDto } from '@cdr/contracts';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AdministrationReferenceView,
  IntegrationsReferenceView,
} from './operations-reference-views';

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  fetch: vi.fn(),
  reviews: vi.fn(),
  categories: vi.fn(),
  workbook: vi.fn(),
  downloadCsv: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/lib/bff-client', () => ({ authenticatedBffFetch: mocks.fetch }));
vi.mock('@/lib/quality-governance-api', () => ({ listQualityReviews: mocks.reviews }));
vi.mock('@/lib/catalog-admin-api', () => ({ listAdminCategories: mocks.categories }));
vi.mock('@/lib/dynamic-catalog-api', () => ({ fetchCatalogWorkbook: mocks.workbook }));
vi.mock('@/lib/tabular-export', () => ({ downloadCsv: mocks.downloadCsv }));
const workspace: WorkspaceDto = {
  slug: 'administration',
  operationalStatus: 'partial',
  generatedAt: '2026-10-22T00:00:00.000Z',
  metrics: [],
  rows: [],
  columns: [],
  totalRows: 0,
  notices: [],
  actions: [],
  roleCapabilities: [
    {
      role: 'ADMINISTRADOR',
      capabilities: [
        'catalog:read',
        'administration:manage',
        'menu:products:view',
        'menu:catalogs:view',
      ],
    },
    { role: 'COMPRAS', capabilities: ['catalog:read'] },
    { role: 'VENTAS', capabilities: ['catalog:read'] },
  ],
};
afterEach(cleanup);
describe('Reference operations layouts', () => {
  it('renders the actual role matrix from the API without offering a role simulator', () => {
    render(<AdministrationReferenceView workspace={workspace} view="roles" />);
    expect(
      within(screen.getByRole('table', { name: 'Matriz de permisos por rol' })).getAllByRole(
        'columnheader',
      ),
    ).toHaveLength(4);
    const navigation = screen.getByRole('table', { name: 'Módulos visibles por perfil' });
    expect(
      within(navigation).getByRole('checkbox', { name: 'Productos para ADMINISTRADOR' }),
    ).toBeChecked();
    expect(
      within(navigation).getByRole('checkbox', { name: 'Productos para VENTAS' }),
    ).not.toBeChecked();
    expect(
      within(navigation).getByRole('checkbox', {
        name: 'Catálogos de productos para ADMINISTRADOR',
      }),
    ).toBeVisible();
    expect(
      screen.getByRole('row', { name: 'Configurar plantillas, usuarios y roles Sí No No' }),
    ).toBeVisible();
    expect(screen.queryByText('Simular rol de la sesión')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar permisos' })).toBeDisabled();
  });
  it('persists module visibility through the API without granting role editing', async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        policies: [{ role: 'VENTAS', capability: 'menu:products:view', visible: true }],
      }),
    });
    render(
      <AdministrationReferenceView
        workspace={workspace}
        view="roles"
        actor={{
          id: 'admin',
          email: 'admin@example.test',
          roles: ['ADMINISTRADOR'],
          capabilities: ['administration:manage'],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Productos para VENTAS' }));
    await waitFor(() =>
      expect(mocks.fetch).toHaveBeenCalledWith(
        '/api/identity/module-policies',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ role: 'VENTAS', capability: 'menu:products:view', visible: true }),
        }),
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('Permiso actualizado');
    expect(screen.getByRole('checkbox', { name: 'Productos para VENTAS' })).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'Administración para ADMINISTRADOR' }),
    ).toBeDisabled();
  });
  it('restores module defaults from the authenticated server response', async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      json: async () => ({
        policies: [
          { role: 'VENTAS', capability: 'menu:products:view', visible: true },
          { role: 'VENTAS', capability: 'menu:applications:view', visible: false },
        ],
      }),
    });
    render(
      <AdministrationReferenceView
        workspace={workspace}
        view="roles"
        actor={{
          id: 'admin',
          email: 'admin@example.test',
          roles: ['ADMINISTRADOR'],
          capabilities: ['administration:manage'],
        }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Volver a los módulos por defecto' }));
    await waitFor(() =>
      expect(mocks.fetch).toHaveBeenLastCalledWith(
        '/api/identity/module-policies/reset',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    await screen.findByText(
      'Módulos por defecto restablecidos. Los permisos para modificar datos se conservan.',
    );
    expect(screen.getByRole('checkbox', { name: 'Productos para VENTAS' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Aplicaciones para VENTAS' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Editar permisos' })).toBeDisabled();
  });
  it('uses the configured account list and its actual scoped totals', async () => {
    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ mode: 'local', users: [] }),
    });
    render(
      <AdministrationReferenceView
        workspace={{
          ...workspace,
          metrics: [
            { key: 'users', label: 'Cuentas locales configuradas', format: 'integer', value: 1 },
            { key: 'active-users', label: 'Habilitados', format: 'integer', value: 1 },
            { key: 'inactive-users', label: 'Inactivos', format: 'integer', value: 0 },
          ],
          rows: [
            {
              id: 'user:local',
              values: {
                kind: 'Cuenta local habilitada',
                grant: 'ADMINISTRADOR',
                actor: 'local@example.test',
              },
            },
          ],
        }}
        view="users"
      />,
    );
    expect(await screen.findByText('local@example.test')).toBeVisible();
    expect(
      screen.getByText(/Estos totales no representan un directorio corporativo/),
    ).toBeVisible();
    expect(screen.queryByText('Directorio pendiente de habilitar')).not.toBeInTheDocument();
  });
  it('shows an empty durable inbox without claiming catalog processing', () => {
    render(
      <IntegrationsReferenceView
        workspace={{
          ...workspace,
          slug: 'integrations',
          rows: [
            {
              id: 'ax',
              values: { system: 'Dynamics AX', configured: false, state: 'Receptor PUSH durable' },
            },
          ],
          axInbox: {
            totalBatches: 0,
            totalRecords: 0,
            recentBatches: [],
            selectedBatch: null,
            records: [],
            page: 1,
            pageSize: 100,
            catalogApplicationEnabled: false,
          },
        }}
        view="monitor"
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Recibidos' })).toBeVisible();
    expect(screen.getByText('Todavía no se recibieron lotes AX.')).toBeVisible();
    expect(screen.getByText('Requiere mapeo y reglas aprobadas')).toBeVisible();
    expect(screen.getByText('Receptor PUSH durable')).toBeVisible();
  });
  it('shows persisted AX warnings and exports all contract fields from the batch', async () => {
    const batch = {
      id: '10000000-0000-4000-8000-000000000001',
      externalId: 'AX-001',
      sentAt: '2026-11-30T15:00:00Z',
      receivedAt: '2026-11-30T15:00:01Z',
      sourceSystem: 'AX',
      correlationId: 'test-ax',
      status: 'received' as const,
      recordCount: 1,
    };
    const liveWorkspace = {
      ...workspace,
      slug: 'integrations',
      axInbox: {
        totalBatches: 1,
        totalRecords: 1,
        catalogComparison: {
          distinctCodes: 1,
          matchingCodes: 0,
          missingCodes: 1,
          repeatedRecords: 0,
        },
        recentBatches: [batch],
        selectedBatch: {
          ...batch,
          warningRecordCount: 1,
          contractWarnings: [{ code: 'AX_FRECUENCIA_MISSING', count: 1, productIndexes: [0] }],
        },
        records: [
          {
            id: '10000000-0000-4000-8000-000000000002',
            rowNumber: 1,
            itemCode: '00001',
            inCatalog: false,
            missingFields: ['Frecuencia'],
            preservedFields: [],
            supplierCode: null,
            sourceModifiedAt: '2026-11-30T15:00:00Z',
            payload: {
              codigoLinea: 'ROD-001',
              categoriaNivel1: 'AUTOMOTRIZ',
              ecommerce: false,
              bloqueadoCompra: true,
              especificacionTecnica: 'Sellado en ambos lados',
              fechaModificacion: '2026-11-30T10:00:00-05:00',
            },
          },
        ],
        page: 1,
        pageSize: 100,
        catalogApplicationEnabled: false,
      },
    } satisfies WorkspaceDto;
    mocks.fetch.mockResolvedValueOnce({ ok: true, json: async () => liveWorkspace });
    const { rerender } = render(
      <IntegrationsReferenceView workspace={liveWorkspace} view="batches" />,
    );
    expect(screen.getByText('AX_FRECUENCIA_MISSING')).toBeVisible();
    expect(screen.getByText('Filas 1')).toBeVisible();
    expect(screen.getByText('Códigos distintos')).toBeVisible();
    expect(screen.getByText('Registros adicionales')).toBeVisible();
    const missing = within(screen.getByRole('table', { name: 'Datos faltantes por artículo' }));
    expect(missing.getByRole('rowheader', { name: '00001' })).toBeVisible();
    expect(missing.getByRole('cell', { name: 'Frecuencia' })).toBeVisible();
    const records = within(screen.getByRole('table', { name: 'Registros recibidos de AX' }));
    expect(records.getByRole('cell', { name: 'ROD-001' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'Sellado en ambos lados' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'No' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'Sin dato' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'Sin coincidencia' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Descargar registros CSV' }));
    await waitFor(() =>
      expect(mocks.downloadCsv).toHaveBeenCalledWith(
        {
          headers: [
            'Fila',
            'Código artículo',
            'Código proveedor',
            'Código unificador',
            'Código de línea',
            'Categoría principal',
            'Categoría segundo nivel',
            'Categoría tercer nivel',
            'Tipo de aplicación',
            'Marca',
            'Frecuencia',
            'Ecommerce',
            'Bloqueado venta',
            'Bloqueado compra',
            'Especificación técnica',
            'Descripción',
            'Fecha AX',
            'SKU en el PIM',
            'Datos faltantes en AX',
            'Datos que se conservan en el PIM',
            'Estado',
          ],
          rows: [
            [
              1,
              '00001',
              null,
              undefined,
              'ROD-001',
              'AUTOMOTRIZ',
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              false,
              undefined,
              true,
              'Sellado en ambos lados',
              undefined,
              '2026-11-30T10:00:00-05:00',
              'Sin coincidencia',
              'Frecuencia',
              '',
              'Recibido; pendiente de aplicación',
            ],
          ],
        },
        'AX_AX-001',
      ),
    );
    rerender(
      <IntegrationsReferenceView
        workspace={{
          ...liveWorkspace,
          axInbox: {
            ...liveWorkspace.axInbox,
            records: liveWorkspace.axInbox.records.map((row) => ({
              ...row,
              payload: {
                categoriaNivel1: 'AUTOMOTRIZ',
                categoriaNivel2: 'FRENOS',
                categoriaNivel3: 'PASTILLAS',
              },
            })),
          },
        }}
        view="batches"
      />,
    );
    expect(records.queryByRole('columnheader', { name: 'Código de línea' })).toBeNull();
    expect(records.getByRole('cell', { name: 'AUTOMOTRIZ' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'FRENOS' })).toBeVisible();
    expect(records.getByRole('cell', { name: 'PASTILLAS' })).toBeVisible();
  });
  it('describes unconnected providers without offering an execution or retry', () => {
    render(
      <IntegrationsReferenceView
        workspace={{
          ...workspace,
          slug: 'integrations',
          rows: [
            {
              id: 'ecommerce-images',
              values: {
                system: 'Imágenes e-commerce',
                configured: false,
                state: 'Sin conexión',
                operation: 'Intercambio de imágenes de productos',
                dependency: 'Documentación técnica de Narvis pendiente.',
              },
            },
            {
              id: 'tecdoc',
              values: {
                system: 'TecDoc',
                configured: false,
                state: 'Sin conexión',
                operation: 'Consulta de referencias',
                dependency: 'Licencia de TecDoc pendiente.',
              },
            },
          ],
        }}
        view="monitor"
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalle de Imágenes e-commerce' }));
    const images = within(screen.getByRole('dialog', { name: 'Imágenes e-commerce' }));
    expect(images.getByText('Sin conexión')).toBeVisible();
    expect(images.getByText('Documentación técnica de Narvis pendiente.')).toBeVisible();
    expect(images.getByText('Sin ejecuciones registradas para este conector.')).toBeVisible();
    expect(images.queryByRole('button', { name: /Ejecutar|Reintentar/ })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Ver detalle de TecDoc' }));
    expect(
      within(screen.getByRole('dialog', { name: 'TecDoc' })).getByText(
        'Licencia de TecDoc pendiente.',
      ),
    ).toBeVisible();
  });
  it('filters real local accounts, exports them and opens their read-only detail', async () => {
    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ mode: 'local', users: [] }),
    });
    render(
      <AdministrationReferenceView
        workspace={{
          ...workspace,
          rows: [
            { id: 'user:admin', values: { actor: 'admin@example.test', grant: 'ADMINISTRADOR' } },
            { id: 'user:sales', values: { actor: 'sales@example.test', grant: 'VENTAS' } },
          ],
        }}
        view="users"
      />,
    );
    fireEvent.change(await screen.findByLabelText('Filtrar por rol'), {
      target: { value: 'VENTAS' },
    });
    expect(screen.queryByText('admin@example.test')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Exportar usuarios (CSV)' }));
    expect(mocks.downloadCsv).toHaveBeenCalledWith(
      {
        headers: ['Nombre', 'Correo', 'Rol', 'Estado'],
        rows: [['Cuenta local', 'sales@example.test', 'VENTAS', 'Habilitada en este entorno']],
      },
      'usuarios-locales-filtrados',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Ver usuario' }));
    const drawer = within(screen.getByRole('dialog', { name: 'Detalle de usuario' }));
    expect(drawer.getByText('sales@example.test')).toBeVisible();
    expect(drawer.getByText('VENTAS')).toBeVisible();
    expect(drawer.queryByRole('button', { name: 'Desactivar usuario' })).not.toBeInTheDocument();
    fireEvent.click(drawer.getByRole('button', { name: 'Cerrar' }));
    fireEvent.change(screen.getByLabelText('Buscar usuario'), { target: { value: 'NO-EXISTE' } });
    expect(screen.getByText('No hay usuarios que coincidan con los filtros.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Nuevo usuario' })).toBeDisabled();
  });
  it('creates managed users and displays the private enrollment code if email is unavailable', async () => {
    const user = {
      id: 'a671d9a5-ef37-4446-91d1-d2f3ec2dc123',
      name: 'Nombre de prueba',
      email: 'ventas@example.test',
      role: 'VENTAS',
      active: true,
      enrolled: false,
    };
    const code = 'x'.repeat(43);
    mocks.fetch
      .mockResolvedValueOnce({ ok: true, json: async () => ({ mode: 'managed', users: [] }) })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          user,
          expiresAt: '2026-12-07T12:00:00.000Z',
          delivery: 'manual',
          code,
        }),
      });
    render(<AdministrationReferenceView workspace={workspace} view="users" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo usuario' }));
    const create = within(screen.getByRole('dialog', { name: 'Nuevo usuario' }));
    fireEvent.change(create.getByLabelText('Nombre'), { target: { value: user.name } });
    fireEvent.change(create.getByLabelText('Correo corporativo'), {
      target: { value: user.email },
    });
    fireEvent.change(create.getByLabelText('Rol'), { target: { value: user.role } });
    fireEvent.click(create.getByRole('button', { name: 'Crear usuario' }));
    expect(await screen.findByLabelText('Código de activación')).toHaveValue(code);
    expect(
      screen.getByRole('row', { name: /Nombre de prueba.*Pendiente de activación/ }),
    ).toBeVisible();
  });
  it('connects the source candidates to the SKU in context and keeps remote TecDoc consultation blocked', async () => {
    mocks.categories.mockResolvedValue([
      {
        id: 'category-1',
        name: 'Rodamientos',
        sourcePriority: { fabricante: 1, archivo: 2, tecdoc: 3, manual: 4 },
      },
    ]);
    mocks.workbook.mockResolvedValue({
      items: [
        {
          id: 'product-1',
          sku: 'SKU-REAL',
          brand: 'CDR',
          category: { id: 'category-1' },
          template: { name: 'Rodamiento' },
        },
      ],
    });
    mocks.reviews.mockResolvedValue({
      items: [
        {
          id: 'review-1',
          productId: 'product-1',
          sku: 'SKU-REAL',
          attributeKey: 'diametro',
          candidates: [{ source: 'fabricante', value: 0, evidence: 'Ficha PDF conservada' }],
          status: 'pending',
          proposedIndex: 0,
          reason: null,
        },
      ],
      total: 1,
    });
    render(
      <IntegrationsReferenceView
        workspace={{
          ...workspace,
          slug: 'integrations',
          rows: [
            {
              id: 'manufacturers',
              values: {
                system: 'Fabricantes por marca',
                configured: false,
                state: 'Sin conexión',
                operation: 'Consultar catálogos del fabricante.',
                dependency: 'Fuente autorizada por marca y acceso pendientes.',
              },
            },
          ],
        }}
        view="sources"
      />,
    );
    await waitFor(() =>
      expect(mocks.reviews).toHaveBeenCalledWith(
        expect.objectContaining({ productId: 'product-1', kind: 'attribute' }),
        expect.any(AbortSignal),
      ),
    );
    expect(await screen.findByRole('link', { name: 'Comparar' })).toHaveAttribute(
      'href',
      '/quality?view=conflict&productId=product-1&reviewId=review-1',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Enriquecer con TecDoc' }));
    const drawer = within(screen.getByRole('dialog', { name: 'TecDoc' }));
    expect(drawer.getByText('SKU: SKU-REAL')).toBeVisible();
    expect(drawer.getByRole('button', { name: 'Consultar SKU en TecDoc' })).toBeDisabled();
    expect(
      drawer.getByText(/contrato, licencia, documentación técnica y credenciales/),
    ).toBeVisible();
    expect(
      screen.queryByText('La consulta de candidatos de fuentes todavía no está disponible.'),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'Otros conectores' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Ver requisitos por marca' }));
    const manufacturer = within(screen.getByRole('dialog', { name: 'Fabricante' }));
    expect(manufacturer.getByText(/CDR/)).toBeVisible();
    expect(
      manufacturer.getByText('Fuente autorizada por marca y acceso pendientes.'),
    ).toBeVisible();
  });
});
