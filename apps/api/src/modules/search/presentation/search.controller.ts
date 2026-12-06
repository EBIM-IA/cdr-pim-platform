import { Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type SemanticSearchQuery,
  type SemanticSearchResponse,
  semanticSearchQuerySchema,
  semanticSearchResponseSchema,
} from '@cdr/contracts';

import { openApiSchema } from '../../../shared/http/openapi';
import { RequireCapabilities } from '../../../shared/http/capability.decorator';
import { CurrentActor } from '../../../shared/http/current-actor.decorator';
import { AllowEcommerceRead } from '../../../shared/http/ecommerce-read.decorator';
import { RateLimit } from '../../../shared/http/rate-limit';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { type AuthenticatedActor, Capability } from '../../identity/domain/entities/role';
import { IndexProductUseCase } from '../application/index-product.use-case';
import { SearchEcommerceCatalogUseCase } from '../application/search-ecommerce-catalog.use-case';
import { SemanticSearchUseCase } from '../application/semantic-search.use-case';

@ApiTags('search')
@Controller('search')
@RequireCapabilities(Capability.CatalogRead)
export class SearchController {
  constructor(
    private readonly semanticSearch: SemanticSearchUseCase,
    private readonly indexProduct: IndexProductUseCase,
    private readonly ecommerceSearch: SearchEcommerceCatalogUseCase,
  ) {}

  @Get('semantic')
  @AllowEcommerceRead()
  @RateLimit('ai')
  @ApiOperation({ summary: 'Nearest-neighbour product search over pgvector embeddings' })
  @ApiOkResponse({ schema: openApiSchema(semanticSearchResponseSchema) })
  async search(
    @Query(new ZodValidationPipe(semanticSearchQuerySchema)) query: SemanticSearchQuery,
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<SemanticSearchResponse> {
    const result = actor.ecommerceProductIds
      ? await this.ecommerceSearch.execute(query.q, query.limit, actor.ecommerceProductIds)
      : await this.semanticSearch.execute(query.q, query.limit, actor.roles);
    return {
      query: query.q,
      model: result.model,
      dimensions: result.dimensions,
      hits: result.hits.map((hit) => ({
        productId: hit.productId,
        sku: hit.sku,
        name: hit.name,
        score: hit.score,
      })),
    };
  }

  /**
   * Synchronous re-indexing of a single product.
   *
   * Exists so the walking skeleton can be driven from a browser. Bulk re-indexing of the
   * whole catalog is an asynchronous `AI_EMBEDDING` job by design — it must never be a
   * request that an ALB can time out.
   */
  @Post('index/:productId')
  @RateLimit('index')
  @RequireCapabilities(Capability.AiQualityExecute)
  @HttpCode(200)
  @ApiOperation({ summary: 'Index (or re-index) one product embedding synchronously' })
  async index(@Param('productId') productId: string) {
    return this.indexProduct.execute(productId);
  }
}
