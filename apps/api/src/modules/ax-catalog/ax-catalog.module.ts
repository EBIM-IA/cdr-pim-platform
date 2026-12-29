import { Module } from '@nestjs/common';
import { AxCatalogController } from './presentation/ax-catalog.controller';
import { AxCatalogRunner } from './infrastructure/ax-catalog-runner';
import { ProcessAxCatalog } from './application/process-ax-catalog.use-case';
import { AX_CATALOG } from './domain/ports/ax-catalog.port';
import { PostgresAxCatalog } from './infrastructure/postgres-ax-catalog.adapter';

@Module({
  controllers: [AxCatalogController],
  providers: [
    ProcessAxCatalog,
    AxCatalogRunner,
    { provide: AX_CATALOG, useClass: PostgresAxCatalog },
  ],
})
export class AxCatalogModule {}
