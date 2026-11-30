import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  type PipeTransform,
  Post,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  AX_SYNC_STATUS_ROUTE,
  AX_SYNC_ROUTE,
  type AxInboundSyncRequest,
  type AxSyncAcceptedResponse,
  type AxSyncBatchStatusResponse,
  apiErrorSchema,
  axBatchIdSchema,
  axInboundSyncRequestSchema,
  axSupplierSyncRequestSchema,
  axSyncAcceptedResponseSchema,
  axSyncBatchStatusResponseSchema,
  axSyncRequestSchema,
  isAxSupplierRequest,
} from '@cdr/contracts';

import { openApiSchema } from '../../../shared/http/openapi';
import { RateLimit } from '../../../shared/http/rate-limit';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import {
  GetAxBatchStatusUseCase,
  ReceiveAxBatchUseCase,
} from '../application/receive-ax-batch.use-case';
import { AxIntegrationRoute } from './ax-integration-route.decorator';
import { AX_INBOUND_HEADER } from './guards/ax-integration-auth.guard';

const canonicalAxBatchPipe = new ZodValidationPipe(axSyncRequestSchema);
const supplierAxBatchPipe = new ZodValidationPipe(axSupplierSyncRequestSchema);
const inboundAxBatchPipe: PipeTransform<unknown, AxInboundSyncRequest> = {
  transform(value, metadata) {
    const pipe = isAxSupplierRequest(value) ? supplierAxBatchPipe : canonicalAxBatchPipe;
    return pipe.transform(value, metadata);
  },
};

/**
 * Sismetic / Dynamics AX -> PIM, contract v1.2, one-way inbound receiver.
 *
 * The Spanish route is part of the contract delivered to Sismetic: never rename it. This is
 * a master-system integration, deliberately separate from ProductsController (human
 * catalog editing) and ImportsController (file imports).
 *
 * Valid batches are stored durably before the API answers 202. Catalog mutation remains a
 * separate phase because CDR has not approved the field-level overwrite rules.
 */
@ApiTags('ax-integration')
@ApiBearerAuth()
@Controller(AX_SYNC_ROUTE.controller)
@AxIntegrationRoute()
export class AxSyncController {
  constructor(
    private readonly receiveAxBatch: ReceiveAxBatchUseCase,
    private readonly getAxBatchStatus: GetAxBatchStatusUseCase,
  ) {}

  @Post(AX_SYNC_ROUTE.action)
  @HttpCode(202)
  @RateLimit('integration')
  @Header('Cache-Control', 'no-store')
  @Header(AX_INBOUND_HEADER, 'true')
  @ApiOperation({
    summary: 'Receive and persist an AX product batch',
  })
  @ApiBody({ schema: openApiSchema(axInboundSyncRequestSchema) })
  @ApiAcceptedResponse({ schema: openApiSchema(axSyncAcceptedResponseSchema) })
  @ApiPayloadTooLargeResponse({ schema: openApiSchema(apiErrorSchema) })
  async sincronizar(
    @Body(inboundAxBatchPipe) batch: AxInboundSyncRequest,
  ): Promise<AxSyncAcceptedResponse> {
    return axSyncAcceptedResponseSchema.parse(await this.receiveAxBatch.execute(batch));
  }

  @Get(`${AX_SYNC_STATUS_ROUTE}/:idLote`)
  @RateLimit('integration')
  @Header('Cache-Control', 'no-store')
  @Header(AX_INBOUND_HEADER, 'true')
  @ApiOperation({ summary: 'Read the durable reception status of an AX batch' })
  @ApiOkResponse({ schema: openApiSchema(axSyncBatchStatusResponseSchema) })
  async estado(
    @Param('idLote', new ZodValidationPipe(axBatchIdSchema)) idLote: string,
  ): Promise<AxSyncBatchStatusResponse> {
    return axSyncBatchStatusResponseSchema.parse(await this.getAxBatchStatus.execute(idLote));
  }
}
