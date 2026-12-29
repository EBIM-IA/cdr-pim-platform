import { describe, it, expect, vi } from 'vitest';
import { ProcessAxCatalog, planCatalogBatch } from './process-ax-catalog.use-case';
import type { AxCatalogPort, CatalogInput } from '../domain/ports/ax-catalog.port';
import type { CatalogSnapshot } from '../domain/entities/catalog-plan';

const product = {
  codigoArticulo: '0001',
  codigoProveedor: 'P',
  categorizacion: 'Grupo -> Tipo -> Tipo',
  marca: 'FAG',
  ecommerce: '0' as const,
  fechaModificacion: '2026-12-03T14:00:00',
};
const template = {
  id: 't',
  path: 'Grupo > Tipo',
  fields: { ecommerce: { id: 'flag', type: 'boolean' }, marca: { id: 'brand', type: 'text' } },
};
const input: CatalogInput = {
  products: [],
  templates: [template],
  records: [{ sku: '0001', payload: product, modifiedAt: new Date('2026-12-03T19:00:00Z') }],
};
const existing: CatalogSnapshot = {
  id: 'p',
  sku: '0001',
  brand: null,
  description: null,
  status: 'draft',
  templateId: 't',
  groups: [],
  cells: {},
  modifiedAt: null,
  fingerprint: null,
  managedBrand: null,
  managedDescription: null,
};

describe('AX catalog policy', () => {
  it('projects Sismetic aliases, preserves zeroes and keeps false flags', () => {
    const [plan] = planCatalogBatch(input);
    expect(plan).toMatchObject({
      status: 'CREADO',
      sku: '0001',
      mutation: {
        name: 'P',
        assign: 't',
        cells: expect.arrayContaining([{ definition: 'flag', value: false }]),
      },
    });
  });
  it('never selects the first ambiguous variant, makes a draft and identifies the missing mapping', () => {
    const [plan] = planCatalogBatch({
      ...input,
      templates: [template, { ...template, id: 'other' }],
    });
    expect(plan).toMatchObject({
      status: 'CREADO',
      reason: 'Varias plantillas posibles',
      mutation: { assign: null, cells: [] },
    });
  });
  it.each([
    { ...existing, sku: ' 0001' },
    { ...existing, templateId: 'different' },
    { ...existing, status: 'archived' },
    { ...existing, cells: { marca: { source: 'import', value: 'Local' } } },
    { ...existing, cells: { ecommerce: { source: 'manual', value: true } } },
  ])('isolates ambiguous or conflicting matches', (current) => {
    expect(planCatalogBatch({ ...input, products: [current] })[0]).toMatchObject({
      status: 'CONFLICTO',
      mutation: null,
    });
  });
  it('keeps undated or invalid rows and conflicts out of the catalog', () => {
    const record = input.records[0]!;
    for (const invalid of [
      { ...record, modifiedAt: null },
      { ...record, payload: { ...product, frecuencia: 'unknown' } },
    ]) {
      expect(planCatalogBatch({ ...input, records: [invalid] })[0]?.status).toBe('RECHAZADO');
    }
    expect(planCatalogBatch({ ...input, records: [{ ...record, claimed: true }] })[0]?.status).toBe(
      'CONFLICTO',
    );
  });
  it('does not build or publish any changes outside the processing port', async () => {
    const port: AxCatalogPort = { run: vi.fn(), next: vi.fn(), configure: vi.fn() };
    const service = new ProcessAxCatalog(port);
    await service.execute({ action: 'preview', batchId: 'ABC' }, 'operator');
    expect(port.run).toHaveBeenCalledWith(
      { action: 'preview', batchId: 'ABC' },
      'operator',
      planCatalogBatch,
    );
    expect(port.next).not.toHaveBeenCalled();
    expect(port.configure).not.toHaveBeenCalled();
  });
});
