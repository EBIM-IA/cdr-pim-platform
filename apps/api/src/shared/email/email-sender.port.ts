export interface EmailMessage {
  readonly idempotencyKey: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly text: string;
}

export interface EmailSenderPort {
  readonly configured: boolean;
  send(message: EmailMessage): Promise<void>;
}

export const EMAIL_SENDER = Symbol('EmailSenderPort');

export class EmailDeliveryError extends Error {
  constructor(
    readonly retryable: boolean,
    readonly retryAfterSeconds?: number,
  ) {
    super(
      retryable ? 'Email provider temporarily unavailable' : 'Email provider rejected delivery',
    );
    this.name = 'EmailDeliveryError';
  }
}
