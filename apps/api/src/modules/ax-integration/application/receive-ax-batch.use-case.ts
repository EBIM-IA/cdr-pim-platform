import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';
import {
  AX_FRECUENCIAS,
  AX_TIPOS_APLICACION,
  type AxInboundSyncRequest,
  type AxSyncAcceptedResponse,
  type AxSyncBatchStatusResponse,
  axDateTimeWithOffset,
  isAxSupplierRequest,
  normalizeAxInboundProduct,
} from '@cdr/contracts';
import { NotFoundError, getCorrelationId, type Clock, type Logger, newUuid } from '@cdr/shared';

import { CLOCK, LOGGER } from '../../../shared/tokens';
import { canonicalJson, summarizeContractWarnings } from '../domain/ax-batch-reception';
import {
  AX_INBOX_REPOSITORY,
  type AxInboxReceipt,
  type AxInboxRepositoryPort,
} from '../domain/ports/ax-inbox.repository.port';

/** Receives an AX batch into the durable inbox without applying unapproved catalog rules. */
@Injectable()
export class ReceiveAxBatchUseCase {
  constructor(
    @Inject(AX_INBOX_REPOSITORY) private readonly inbox: AxInboxRepositoryPort,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async execute(batch: AxInboundSyncRequest): Promise<AxSyncAcceptedResponse> {
    const receivedAt = this.clock.now();
    const correlationId = getCorrelationId() ?? newUuid();
    const digest = createHash('sha256').update(canonicalJson(batch)).digest('hex');
    const idLote = batch.idLote ?? `AX-AUTO-${digest}`;
    const supplierFormat = isAxSupplierRequest(batch);
    const products = batch.productos.map((item) => normalizeAxInboundProduct(item, supplierFormat));
    const { warnings, warningRecordCount } = summarizeContractWarnings(products, {
      tiposAplicacion: AX_TIPOS_APLICACION,
      frecuencias: AX_FRECUENCIAS,
    });

    const receipt = await this.inbox.receive({
      id: newUuid(),
      recordIds: batch.productos.map(() => newUuid()),
      idLote,
      fechaEnvio: new Date(axDateTimeWithOffset(batch.fechaEnvio)),
      sistemaOrigen: batch.sistemaOrigen ?? null,
      productos: batch.productos,
      contractWarnings: warnings,
      warningRecordCount,
      requestHash: `sha256:${digest}`,
      receivedAt,
      correlationId,
    });

    if (warnings.length > 0) {
      this.logger.warn('AX batch stored with contract warnings', {
        idLote,
        registrosRecibidos: batch.productos.length,
        warnings,
        integrationDirection: 'ax-to-pim',
      });
    }
    this.logger.info('AX batch stored in durable inbox', {
      idLote: receipt.idLote,
      registrosRecibidos: receipt.recordCount,
      requestHash: receipt.requestHash,
      integrationDirection: 'ax-to-pim',
    });

    return acceptedResponse(receipt, correlationId);
  }
}

@Injectable()
export class GetAxBatchStatusUseCase {
  constructor(@Inject(AX_INBOX_REPOSITORY) private readonly inbox: AxInboxRepositoryPort) {}

  async execute(idLote: string): Promise<AxSyncBatchStatusResponse> {
    const receipt = await this.inbox.findByExternalId(idLote);
    if (!receipt) throw new NotFoundError('AX inbound batch', idLote);
    return {
      ...acceptedResponse(receipt, getCorrelationId() ?? newUuid()),
      fechaEnvio: receipt.fechaEnvio.toISOString(),
      sistemaOrigen: receipt.sistemaOrigen,
      requestHash: receipt.requestHash,
    };
  }
}

function acceptedResponse(receipt: AxInboxReceipt, correlationId: string): AxSyncAcceptedResponse {
  return {
    idLote: receipt.idLote,
    estado: 'RECIBIDO',
    registrosRecibidos: receipt.recordCount,
    fechaRecepcion: receipt.receivedAt.toISOString(),
    correlationId,
  };
}
