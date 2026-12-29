import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { AxCatalogPanel } from './ax-catalog-panel';
const { request } = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/bff-client', () => ({ authenticatedBffFetch: request }));
const inbox = {
  catalogApplicationEnabled: false,
  totalBatches: 1,
  totalRecords: 1,
  page: 1,
  pageSize: 100,
  records: [],
  recentBatches: [],
  catalogControl: { enabled: false, revision: 3, startAt: null },
  selectedBatch: {
    id: 'internal',
    externalId: 'AX-0001',
    correlationId: 'id',
    recordCount: 1,
    sourceSystem: 'AX',
    status: 'received' as const,
    sentAt: '2026-12-01T01:00:00Z',
    receivedAt: '2026-12-01T01:00:00Z',
    warningRecordCount: 0,
    contractWarnings: [],
  },
};
const response = {
  batchId: 'AX-0001',
  applied: false,
  token: 'a'.repeat(64),
  rows: [{ sku: '000001', status: 'CREADO', reason: null }],
};
const mock = (result: unknown) =>
  request.mockResolvedValueOnce({ ok: true, json: async () => result });
afterEach(() => {
  cleanup();
  request.mockReset();
});
describe('AX catalog panel', () => {
  it('binds manual confirmation to the exact preview and never activates the automatic mode', async () => {
    const refresh = vi.fn();
    mock(response);
    mock({ ...response, applied: true, token: null });
    render(<AxCatalogPanel inbox={inbox} refresh={refresh} />);
    expect(screen.queryByText('Confirmar y procesar solo este lote')).toBeNull();
    fireEvent.click(screen.getByText('Simular este lote'));
    expect(await screen.findByText('000001')).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Confirmar y procesar solo este lote'));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(request).toHaveBeenLastCalledWith(
      '/api/integrations/ax/catalog',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'apply', batchId: response.batchId, token: response.token }),
      }),
    );
  });
  it('requires separate confirmation for historical and future batches', async () => {
    const refresh = vi.fn();
    mock({ enabled: true, revision: 4, startAt: '2026-12-01T01:00:00Z' });
    render(<AxCatalogPanel inbox={inbox} refresh={refresh} />);
    fireEvent.click(screen.getByText('Activar desde este lote'));
    expect(screen.getByRole('alert')).toHaveTextContent('AX-0001');
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Cancelar'));
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Activar solo lotes nuevos'));
    fireEvent.click(screen.getByText('Confirmar activación'));
    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    expect(request).toHaveBeenCalledWith(
      '/api/integrations/ax/catalog',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ action: 'new', revision: 3 }),
      }),
    );
  });
});
