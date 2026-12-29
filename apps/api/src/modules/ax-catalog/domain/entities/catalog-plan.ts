import {
  planAxFields,
  type ReceivedAxProduct,
} from '../../../ax-integration/domain/entities/ax-field-plan';
import type { AxCatalogOutcome } from '@cdr/contracts';

type Value = string | boolean;
type Cell = { value: Value | null; source: string };
export interface CatalogSnapshot {
  id: string;
  sku: string;
  brand: string | null;
  description: string | null;
  status: string;
  templateId: string | null;
  groups: string[];
  cells: Record<string, Cell>;
  modifiedAt: Date | null;
  fingerprint: string | null;
  managedBrand: string | null;
  managedDescription: string | null;
}
export interface IncomingArticle {
  sku: string;
  product: ReceivedAxProduct;
  modifiedAt: Date | null;
  fingerprint: string;
  invalidList: boolean;
}
export interface Template {
  id: string;
  path: string;
  fields: Record<string, { id: string; type: string }>;
}
export interface CatalogMutation {
  sku: string;
  existingId: string | null;
  name: string;
  brand: string | null;
  description: string | null;
  managedBrand: string | null;
  managedDescription: string | null;
  assign: string | null;
  modifiedAt: Date;
  fingerprint: string;
  cells: { definition: string; value: Value }[];
  changes: Record<string, { before: Value | null; after: Value }>;
}
export interface CatalogPlan extends AxCatalogOutcome {
  sku: string;
  mutation: CatalogMutation | null;
}

function normalizeRoute(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toLocaleUpperCase('es');
}
export function templateIndex(templates: Template[]) {
  const index = new Map<string, Template[]>();
  for (const template of templates) {
    const route = normalizeRoute(template.path);
    index.set(route, [...(index.get(route) ?? []), template]);
  }
  return index;
}

export function planArticle(
  incoming: IncomingArticle,
  matches: CatalogSnapshot[],
  routes: ReturnType<typeof templateIndex>,
  duplicateInBatch = false,
): CatalogPlan {
  const { sku, product, modifiedAt, fingerprint } = incoming;
  function stop(status: AxCatalogOutcome['status'], reason: string | null): CatalogPlan {
    return { sku, status, reason, mutation: null };
  }
  if (!sku.trim() || sku.trim() !== sku || sku.length > 64 || /[\r\n\t]/u.test(sku))
    return stop('RECHAZADO', 'Código de artículo inválido');
  if (!modifiedAt || !Number.isFinite(modifiedAt.getTime()))
    return stop('RECHAZADO', 'Falta una fecha de modificación válida');
  const current = matches[0];
  if (duplicateInBatch || matches.length > 1 || (current && current.sku !== sku))
    return stop('CONFLICTO', 'Hay códigos similares con diferencias de mayúsculas o espacios');
  if (current?.status === 'archived') return stop('CONFLICTO', 'El artículo está archivado');
  if (current?.modifiedAt) {
    if (modifiedAt < current.modifiedAt) return stop('ANTIGUO', null);
    if (+modifiedAt === +current.modifiedAt) {
      if (current.fingerprint !== fingerprint)
        return stop('CONFLICTO', 'La misma fecha de AX tiene datos distintos');
      return stop('SIN_CAMBIOS', null);
    }
  }
  if (incoming.invalidList)
    return stop('RECHAZADO', 'Tipo de aplicación o frecuencia fuera de la lista permitida');
  const levels = [product.categoriaNivel1, product.categoriaNivel2, product.categoriaNivel3].map(
    (v) => v?.trim() ?? '',
  );
  const complete = levels.every(Boolean);
  let candidates = complete ? (routes.get(normalizeRoute(levels.join(' > '))) ?? []) : [];
  // Some existing categories store a repeated leaf just once.
  if (
    complete &&
    candidates.length === 0 &&
    normalizeRoute(levels[1]!) === normalizeRoute(levels[2]!)
  ) {
    candidates = routes.get(normalizeRoute(levels.slice(0, 2).join(' > '))) ?? [];
  }
  const template = candidates.length === 1 ? candidates[0] : undefined;
  if (current?.templateId && complete && (!template || template.id !== current.templateId))
    return stop('CONFLICTO', 'La ruta de AX no confirma la plantilla actual');
  if (
    product.codigoUnificador?.trim() &&
    current?.groups.length &&
    !current.groups.includes(product.codigoUnificador.trim())
  )
    return stop('CONFLICTO', 'El código unificador difiere del grupo actual');
  const brand = product.marca?.trim() || current?.brand || null;
  const description = product.descripcion?.trim() || current?.description || null;
  const changes: CatalogMutation['changes'] = {};
  for (const [key, before, after, managed] of [
    ['marca', current?.brand, brand, current?.managedBrand],
    ['descripcion', current?.description, description, current?.managedDescription],
  ] as const) {
    if (after === null || before === after) continue;
    if (before?.trim() && before !== managed)
      return stop('CONFLICTO', 'Se conserva un dato previo del PIM o Excel · ' + key);
    changes[key] = { before: before ?? null, after };
  }
  const assign = template && !current?.templateId ? template.id : null;
  if (assign) changes.plantilla = { before: null, after: assign };
  const cells: CatalogMutation['cells'] = [];
  const fields = planAxFields(product, new Set()).candidates;
  fields.codigo_articulo = sku;
  // Without a verified route do not change any category or guess a variant.
  const target =
    template ??
    (current?.templateId
      ? [...routes.values()].flat().find((t) => t.id === current.templateId)
      : undefined);
  for (const [key, raw] of Object.entries(fields)) {
    const definition = target?.fields[key];
    if (!definition || (!complete && key.startsWith('categoria_'))) continue;
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (definition.type !== (typeof value === 'boolean' ? 'boolean' : 'text')) continue;
    const before = current?.cells[key];
    if (before?.value === value) continue;
    if (before && (before.source !== 'erp' || (!current?.modifiedAt && before.value !== null)))
      return stop('CONFLICTO', 'Se conserva un dato previo del PIM o Excel · ' + key);
    if (key === 'codigo_unificador' && before?.value)
      return stop('CONFLICTO', 'El cambio de unificador requiere revisión');
    cells.push({ definition: definition.id, value });
    changes[key] = { before: before?.value ?? null, after: value };
  }
  const reason = target
    ? null
    : !complete
      ? 'Ruta incompleta, sin plantilla'
      : candidates.length > 1
        ? 'Varias plantillas posibles'
        : 'Sin plantilla activa para la ruta';
  const mutation: CatalogMutation = {
    sku,
    existingId: current?.id ?? null,
    name: product.descripcion?.trim() || product.codigoProveedor?.trim() || sku,
    brand,
    description,
    assign,
    modifiedAt,
    fingerprint,
    cells,
    changes,
    managedBrand:
      !current || !current.brand || current.managedBrand === current.brand ? brand : null,
    managedDescription:
      !current || !current.description || current.managedDescription === current.description
        ? description
        : null,
  };
  return {
    sku,
    status: !current ? 'CREADO' : Object.keys(changes).length ? 'ACTUALIZADO' : 'SIN_CAMBIOS',
    reason,
    mutation,
  };
}
