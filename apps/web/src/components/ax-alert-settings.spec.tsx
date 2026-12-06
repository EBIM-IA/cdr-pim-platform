import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AxAlertSettings } from './ax-alert-settings';

const { fetchSettings } = vi.hoisted(() => ({ fetchSettings: vi.fn() }));
vi.mock('@/lib/bff-client', () => ({ authenticatedBffFetch: fetchSettings }));

const settings = {
  recipients: ['sistemas@example.test'],
  revision: 2,
  transportConfigured: false,
  delivery: { pending: 2, sent: 1, failed: 0 },
};

afterEach(() => {
  cleanup();
  fetchSettings.mockReset();
});

describe('AX alert settings', () => {
  it('lets an administrator save the recipients with the loaded revision', async () => {
    fetchSettings
      .mockResolvedValueOnce({ ok: true, json: async () => settings })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...settings, recipients: ['nuevo@example.test'], revision: 3 }),
      });
    render(<AxAlertSettings />);

    const input = await screen.findByLabelText('Destinatarios');
    expect(input).toHaveValue('sistemas@example.test');
    expect(
      screen.getByText('2 pendientes de confirmación · 1 enviados · 0 fallidos'),
    ).toBeVisible();
    fireEvent.change(input, { target: { value: 'Nuevo@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar destinatarios' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Destinatarios guardados.');
    expect(fetchSettings).toHaveBeenLastCalledWith(
      '/api/integrations/ax/alert-settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ recipients: ['nuevo@example.test'], expectedRevision: 2 }),
      }),
    );
  });
});
