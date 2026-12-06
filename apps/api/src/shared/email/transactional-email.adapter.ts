import type { ApiEnv } from '@cdr/config';
import { EmailDeliveryError, type EmailMessage, type EmailSenderPort } from './email-sender.port';

export type EmailConfiguration = Pick<
  ApiEnv,
  'PIM_EMAIL_API_URL' | 'PIM_EMAIL_API_KEY' | 'PIM_EMAIL_FROM'
>;

export class TransactionalEmailAdapter implements EmailSenderPort {
  constructor(
    private readonly config: EmailConfiguration,
    private readonly fetchEmail = fetch,
  ) {}

  get configured(): boolean {
    return Boolean(
      this.config.PIM_EMAIL_API_URL && this.config.PIM_EMAIL_API_KEY && this.config.PIM_EMAIL_FROM,
    );
  }

  async send(message: EmailMessage): Promise<void> {
    const { PIM_EMAIL_API_URL: url, PIM_EMAIL_API_KEY: key, PIM_EMAIL_FROM: from } = this.config;
    if (!url || !key || !from) throw new EmailDeliveryError(true);

    let response: Response;
    try {
      response = await this.fetchEmail(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8_000),
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': message.idempotencyKey,
        },
        body: JSON.stringify({
          from,
          to: message.to,
          subject: message.subject,
          text: message.text,
        }),
      });
    } catch {
      throw new EmailDeliveryError(true);
    }
    const concurrent = response.status === 409 && (await isConcurrentRequest(response));
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) return;

    const retryable =
      concurrent || response.status === 408 || response.status === 429 || response.status >= 500;
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new EmailDeliveryError(
      retryable,
      retryAfter > 0 ? Math.min(3600, Math.ceil(retryAfter)) : undefined,
    );
  }
}

async function isConcurrentRequest(response: Response): Promise<boolean> {
  try {
    // A 409 is retryable only while the first request is pending, rather than when
    // the same key was reused with a different payload.
    const reader = response.body?.getReader();
    if (!reader) return false;
    try {
      const decoder = new TextDecoder();
      let body = '';
      let totalBytes = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > 4096) return false;
        body += decoder.decode(value, { stream: true });
      }
      return (body + decoder.decode()).includes('concurrent_idempotent_requests');
    } finally {
      reader.releaseLock();
    }
  } catch {
    return true;
  }
}
