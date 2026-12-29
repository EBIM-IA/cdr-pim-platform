import { describe, expect, it } from 'vitest';
import { planAxFields } from './entities/ax-field-plan';

import {
  MAX_WARNING_INDEXES,
  type ReceivedAxProduct,
  canonicalJson,
  summarizeContractWarnings,
} from './ax-batch-reception';

const completeProduct: ReceivedAxProduct = {
  codigoProveedor: 'PRV-001',
  categoriaNivel1: 'AUTOMOTRIZ',
  categoriaNivel2: 'RODAMIENTOS',
  categoriaNivel3: 'RUEDA',
  tipoAplicacion: 'AUTOMOTRIZ',
  marca: 'SKF',
  ecommerce: false,
  bloqueadoVenta: false,
  bloqueadoCompra: true,
  fechaModificacion: '2026-11-30T15:00:00Z',
  codigoUnificador: 'U-01',
  frecuencia: 'X',
  especificacionTecnica: 'Cerrado',
};

function summarize(products: readonly ReceivedAxProduct[]) {
  return summarizeContractWarnings(products, {
    tiposAplicacion: ['AUTOMOTRIZ', 'INDUSTRIAL', 'AUTOMOTRIZ E INDUSTRIAL'],
    frecuencias: ['X', 'Y', 'Z', 'D', 'N'],
  });
}

describe('summarizeContractWarnings', () => {
  it('accepts a complete hierarchy, false flags and omitted optional description and line', () => {
    expect(summarize([completeProduct])).toEqual({ warnings: [], warningRecordCount: 0 });
  });

  it('keeps populated fields and never includes missing values or PIM-only data in an AX change', () => {
    const received = {
      ...completeProduct,
      marca: '  ',
      frecuencia: '',
      codigoUnificador: null,
      especificacionTecnica: null,
      descripcion: ' ',
      peso_kg: '23',
      bloqueadoVenta: false,
    };
    const result = summarize([received]);
    expect(result.warningRecordCount).toBe(1);
    expect(result.warnings.map((w) => w.code)).toEqual([
      'AX_MARCA_MISSING',
      'AX_CODIGO_UNIFICADOR_MISSING',
      'AX_FRECUENCIA_MISSING',
      'AX_ESPECIFICACION_TECNICA_MISSING',
      'AX_DESCRIPCION_MISSING',
    ]);
    const previous = {
      marca: 'Original',
      frecuencia_articulo: 'Y',
      peso_kg: '32',
      bloqueado_venta: true,
    };
    const plan = planAxFields(received, new Set(Object.keys(previous)));
    expect(plan.preservedFields).toEqual(['Marca', 'Frecuencia']);
    expect(plan.missingFields).toContain('Código unificador');
    expect({ ...previous, ...plan.candidates }).toMatchObject({
      ...previous,
      bloqueado_venta: false,
    });
    expect(plan.candidates).not.toHaveProperty('codigo_unificador');
    expect(plan.candidates).not.toHaveProperty('descripcion');
  });

  it('reports every missing contract field', () => {
    const result = summarize([{}]);
    expect(result.warningRecordCount).toBe(1);
    expect(result.warnings.map(({ code }) => code)).toEqual([
      'AX_CODIGO_PROVEEDOR_MISSING',
      'AX_CATEGORIA_NIVEL1_MISSING',
      'AX_CATEGORIA_NIVEL2_MISSING',
      'AX_CATEGORIA_NIVEL3_MISSING',
      'AX_TIPO_APLICACION_MISSING',
      'AX_MARCA_MISSING',
      'AX_ECOMMERCE_MISSING',
      'AX_BLOQUEADO_VENTA_MISSING',
      'AX_BLOQUEADO_COMPRA_MISSING',
      'AX_FECHA_MODIFICACION_MISSING',
      'AX_CODIGO_UNIFICADOR_MISSING',
      'AX_FRECUENCIA_MISSING',
      'AX_ESPECIFICACION_TECNICA_MISSING',
    ]);
    expect(
      result.warnings.every(({ count, productIndexes }) => count === 1 && productIndexes[0] === 0),
    ).toBe(true);
  });

  it('alerts once for a missing Sismetic frequency and preserves the current code', () => {
    const product = { ...completeProduct, frecuencia: 'NINGUNO' };
    expect(summarize([product]).warnings).toEqual([
      { code: 'AX_FRECUENCIA_MISSING', count: 1, productIndexes: [0] },
    ]);
    const plan = planAxFields(product, new Set(['frecuencia_articulo']));
    expect(plan.preservedFields).toEqual(['Frecuencia']);
    expect(plan.candidates).not.toHaveProperty('frecuencia_articulo');
  });

  it('distinguishes blank or null required values from invalid selections', () => {
    expect(
      summarize([
        { ...completeProduct, categoriaNivel1: '   ', bloqueadoCompra: null },
        { ...completeProduct, tipoAplicacion: 'INDUSTRIAL Y AUTOMOTRIZ', frecuencia: 'x' },
      ]),
    ).toEqual({
      warningRecordCount: 2,
      warnings: [
        { code: 'AX_CATEGORIA_NIVEL1_MISSING', count: 1, productIndexes: [0] },
        { code: 'AX_BLOQUEADO_COMPRA_MISSING', count: 1, productIndexes: [0] },
        { code: 'AX_TIPO_APLICACION_INVALID', count: 1, productIndexes: [1] },
        { code: 'AX_FRECUENCIA_INVALID', count: 1, productIndexes: [1] },
      ],
    });
  });

  it('caps the positions per warning and counts each affected record once', () => {
    const products = Array.from({ length: MAX_WARNING_INDEXES + 10 }, (_, index) => ({
      ...completeProduct,
      marca: index < MAX_WARNING_INDEXES + 5 ? null : completeProduct.marca,
      categoriaNivel1: index >= 5 ? null : completeProduct.categoriaNivel1,
    }));
    const result = summarize(products);
    expect(result.warningRecordCount).toBe(products.length);
    expect(result.warnings).toHaveLength(2);
    for (const warning of result.warnings) {
      expect(warning.count).toBe(MAX_WARNING_INDEXES + 5);
      expect(warning.productIndexes).toHaveLength(MAX_WARNING_INDEXES);
    }
  });
});

describe('canonicalJson', () => {
  it('is independent of key order and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe(
      canonicalJson({ a: { c: null, d: [3, 1] }, b: 1 }),
    );
    expect(canonicalJson({ a: [1, 2] })).not.toBe(canonicalJson({ a: [2, 1] }));
  });

  it('keeps string values verbatim', () => {
    expect(canonicalJson({ codigoArticulo: '000123' })).toBe('{"codigoArticulo":"000123"}');
  });

  it('distinguishes an explicit null from an absent key', () => {
    expect(canonicalJson({ especificacionTecnica: null })).not.toBe(canonicalJson({}));
    expect(canonicalJson({ especificacionTecnica: undefined })).toBe(canonicalJson({}));
  });
});
