import { SetMetadata } from '@nestjs/common';

export const ALLOW_ECOMMERCE_READ = Symbol('allowEcommerceRead');

export const AllowEcommerceRead = (): MethodDecorator => SetMetadata(ALLOW_ECOMMERCE_READ, true);
