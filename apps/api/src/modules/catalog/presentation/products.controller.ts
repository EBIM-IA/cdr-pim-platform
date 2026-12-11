import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  type CreateProductInput,
  type ProductListQuery,
  type ProductDto,
  type ProductListDto,
  createProductSchema,
  productListQuerySchema,
  productListSchema,
  productSchema,
} from '@cdr/contracts';

import { openApiSchema } from '../../../shared/http/openapi';
import { RequireCapabilities } from '../../../shared/http/capability.decorator';
import { CurrentActor } from '../../../shared/http/current-actor.decorator';
import { AllowEcommerceRead } from '../../../shared/http/ecommerce-read.decorator';
import { ZodValidationPipe } from '../../../shared/http/zod-validation.pipe';
import { type AuthenticatedActor, Capability } from '../../identity/domain/entities/role';
import { CreateProductUseCase } from '../application/create-product.use-case';
import { GetProductByIdUseCase } from '../application/get-product-by-id.use-case';
import { ListProductsUseCase } from '../application/list-products.use-case';
import { toEcommerceProductDto, toProductDto } from './product.presenter';

/**
 * HTTP adapter for the catalog module.
 *
 * Contains no business logic on purpose — it validates input against the shared contract,
 * delegates to a use case, and maps the result to a DTO. Anything more belongs one layer in.
 */
@ApiTags('catalog')
@Controller('products')
@RequireCapabilities(Capability.CatalogRead)
export class ProductsController {
  constructor(
    private readonly getProductById: GetProductByIdUseCase,
    private readonly createProduct: CreateProductUseCase,
    private readonly listProducts: ListProductsUseCase,
  ) {}

  @Get()
  @AllowEcommerceRead()
  @ApiOperation({ summary: 'List products (offset pagination)' })
  @ApiOkResponse({ schema: openApiSchema(productListSchema) })
  async list(
    @Query(new ZodValidationPipe(productListQuerySchema)) query: ProductListQuery,
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<ProductListDto> {
    const scope = actor.ecommerceProductIds;
    const { items, total } = await this.listProducts.execute(
      scope ? { ...query, ecommerceProductIds: scope } : query,
    );
    return {
      items: items.map(scope ? toEcommerceProductDto : toProductDto),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  @Get(':id')
  @AllowEcommerceRead()
  @ApiOperation({ summary: 'Get one product by its identifier' })
  @ApiOkResponse({ schema: openApiSchema(productSchema) })
  async findOne(
    @Param('id') id: string,
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<ProductDto> {
    const scope = actor.ecommerceProductIds;
    const product = await this.getProductById.execute(id, scope);
    return scope ? toEcommerceProductDto(product) : toProductDto(product);
  }

  @Post()
  @RequireCapabilities(Capability.CatalogWrite)
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a draft product' })
  @ApiCreatedResponse({ schema: openApiSchema(productSchema) })
  async create(
    @Body(new ZodValidationPipe(createProductSchema)) body: CreateProductInput,
    @CurrentActor() actor: AuthenticatedActor,
  ): Promise<ProductDto> {
    return toProductDto(await this.createProduct.execute(body, actor));
  }
}
