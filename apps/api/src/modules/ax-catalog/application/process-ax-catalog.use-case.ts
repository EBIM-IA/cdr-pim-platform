import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  normalizeAxInboundProduct,
  AX_FRECUENCIAS,
  AX_TIPOS_APLICACION,
  type AxCatalogCommand,
  type AxCatalogSettings,
} from '@cdr/contracts';
import { planAxFields } from '../../ax-integration/domain/entities/ax-field-plan';
import { planArticle, templateIndex, type CatalogSnapshot } from '../domain/entities/catalog-plan';
import { AX_CATALOG, type AxCatalogPort, type CatalogInput } from '../domain/ports/ax-catalog.port';

const key = (sku: string) => sku.trim().toUpperCase();

export function planCatalogBatch({ products, templates, records }: CatalogInput) {
  const byCode = new Map<string, CatalogSnapshot[]>();
  for (const product of products) {
    const code = key(product.sku);
    byCode.set(code, [...(byCode.get(code) ?? []), product]);
  }
  const counts = new Map<string, number>();
  for (const { sku } of records) counts.set(key(sku), (counts.get(key(sku)) ?? 0) + 1);
  const routes = templateIndex(templates);
  return records.map(({ sku, payload, modifiedAt, claimed }) => {
    if (claimed)
      return {
        sku,
        status: 'CONFLICTO' as const,
        reason: 'El código pertenece a otro producto',
        mutation: null,
      };
    const product = normalizeAxInboundProduct(payload, true);
    const values = planAxFields(product, new Set()).candidates;
    delete values.fecha_modificacion;
    const fingerprint = createHash('sha256').update(JSON.stringify(values)).digest('hex');
    const invalidList = Boolean(
      (product.tipoAplicacion?.trim() &&
        !AX_TIPOS_APLICACION.some((v) => v === product.tipoAplicacion)) ||
      (product.frecuencia?.trim() && !AX_FRECUENCIAS.some((v) => v === product.frecuencia)),
    );
    return planArticle(
      { sku, product, modifiedAt, fingerprint, invalidList },
      byCode.get(key(sku)) ?? [],
      routes,
      counts.get(key(sku)) !== 1,
    );
  });
}

@Injectable()
export class ProcessAxCatalog {
  constructor(@Inject(AX_CATALOG) private readonly port: AxCatalogPort) {}
  execute(command: AxCatalogCommand, actor: string) {
    return this.port.run(command, actor, planCatalogBatch);
  }
  configure(command: AxCatalogSettings, actor: string) {
    return this.port.configure(command, actor);
  }
  next() {
    return this.port.next(planCatalogBatch);
  }
}
