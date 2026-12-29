import type { AxContractWarning } from '../ax-batch-reception';

export interface AxAlertPreferences {
  readonly recipients: readonly string[];
  readonly revision: number;
  readonly delivery: { readonly pending: number; readonly sent: number; readonly failed: number };
}

export interface AxAlertDelivery {
  readonly externalBatchId: string;
  readonly correlationId: string;
  readonly receivedAt: Date;
  readonly recordCount: number;
  readonly warningRecordCount: number;
  readonly warnings: readonly AxContractWarning[];
  readonly itemCodes: readonly string[];
  readonly recipients: readonly string[];
}

export interface AxAlertsPort {
  preferences(): Promise<AxAlertPreferences>;
  saveRecipients(
    recipients: readonly string[],
    expectedRevision: number,
    actorId: string,
    now: Date,
  ): Promise<AxAlertPreferences>;
  undispatched(limit: number): Promise<readonly { batchId: string; correlationId: string }[]>;
  markDispatched(batchId: string, now: Date): Promise<void>;
  claim(
    batchId: string,
    leaseId: string,
    now: Date,
    leaseUntil: Date,
    retryDeadline: Date,
  ): Promise<AxAlertDelivery | 'busy' | null>;
  settle(
    batchId: string,
    leaseId: string,
    now: Date,
    result: 'sent' | 'retry' | 'failed',
  ): Promise<void>;
}

export const AX_ALERTS = Symbol('AxAlertsPort');
