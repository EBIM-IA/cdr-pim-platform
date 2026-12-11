import { describe, expect, it, vi } from 'vitest';
import { TransactionalEmailAdapter } from './transactional-email.adapter';

const config = {
  PIM_EMAIL_API_URL: 'https://mail.example.test/emails',
  PIM_EMAIL_API_KEY: 'test-value',
  PIM_EMAIL_FROM: 'pim@example.test',
};
const message = {
  idempotencyKey: 'ax-alert:1',
  to: ['ops@example.test'],
  subject: 'Alerta AX',
  text: 'Advertencia',
};

describe('TransactionalEmailAdapter', () => {
  it('uses the expected provider payload, token and idempotency key', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(new Response('{"id":"mail-1"}', { status: 200 }));
    const email = new TransactionalEmailAdapter(config, fetch);
    await expect(email.send(message)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      config.PIM_EMAIL_API_URL,
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer test-value',
          'Idempotency-Key': 'ax-alert:1',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: config.PIM_EMAIL_FROM,
          to: message.to,
          subject: message.subject,
          text: message.text,
        }),
      }),
    );
  });

  it('never makes a call while unconfigured', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const email = new TransactionalEmailAdapter({}, fetch);
    expect(email.configured).toBe(false);
    await expect(email.send(message)).rejects.toMatchObject({ retryable: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('handles Retry-After and distinguishes competing attempts from permanent collisions', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '15' } }))
      .mockResolvedValueOnce(
        new Response('{"name":"concurrent_idempotent_requests"}', { status: 409 }),
      )
      .mockResolvedValueOnce(
        new Response('{"name":"invalid_idempotent_request"}', { status: 409 }),
      );
    const email = new TransactionalEmailAdapter(config, fetch);
    await expect(email.send(message)).rejects.toMatchObject({
      retryable: true,
      retryAfterSeconds: 15,
    });
    await expect(email.send(message)).rejects.toMatchObject({ retryable: true });
    await expect(email.send(message)).rejects.toMatchObject({ retryable: false });
  });
});
