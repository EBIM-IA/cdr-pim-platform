/** Only fields owned by AX can be candidates for a catalog update. */
export interface ReceivedAxProduct {
  readonly codigoProveedor?: string | null;
  readonly categoriaNivel1?: string | null;
  readonly categoriaNivel2?: string | null;
  readonly categoriaNivel3?: string | null;
  readonly codigoUnificador?: string | null;
  readonly tipoAplicacion?: string | null;
  readonly marca?: string | null;
  readonly frecuencia?: string | null;
  readonly ecommerce?: boolean | null;
  readonly bloqueadoVenta?: boolean | null;
  readonly bloqueadoCompra?: boolean | null;
  readonly especificacionTecnica?: string | null;
  readonly fechaModificacion?: string | null;
  readonly descripcion?: string | null;
  readonly codigoLinea?: string | null;
}

interface FieldRule {
  field: keyof ReceivedAxProduct;
  label: string;
  code: `AX_${string}_MISSING`;
  catalogKey: string;
  optional?: boolean;
}

// Optional legacy or descriptive fields are only checked when present in the message.
export const axFields: readonly FieldRule[] = [
  {
    field: 'codigoProveedor',
    label: 'Código de proveedor',
    code: 'AX_CODIGO_PROVEEDOR_MISSING',
    catalogKey: 'codigo_proveedor',
  },
  {
    field: 'categoriaNivel1',
    label: 'Categoría principal',
    code: 'AX_CATEGORIA_NIVEL1_MISSING',
    catalogKey: 'categoria_principal',
  },
  {
    field: 'categoriaNivel2',
    label: 'Categoría de segundo nivel',
    code: 'AX_CATEGORIA_NIVEL2_MISSING',
    catalogKey: 'categoria_segundo_nivel',
  },
  {
    field: 'categoriaNivel3',
    label: 'Categoría de tercer nivel',
    code: 'AX_CATEGORIA_NIVEL3_MISSING',
    catalogKey: 'categoria_tercer_nivel',
  },
  {
    field: 'tipoAplicacion',
    label: 'Tipo de aplicación',
    code: 'AX_TIPO_APLICACION_MISSING',
    catalogKey: 'tipo_aplicacion',
  },
  { field: 'marca', label: 'Marca', code: 'AX_MARCA_MISSING', catalogKey: 'marca' },
  {
    field: 'ecommerce',
    label: 'Comercio electrónico',
    code: 'AX_ECOMMERCE_MISSING',
    catalogKey: 'ecommerce',
  },
  {
    field: 'bloqueadoVenta',
    label: 'Bloqueo de venta',
    code: 'AX_BLOQUEADO_VENTA_MISSING',
    catalogKey: 'bloqueado_venta',
  },
  {
    field: 'bloqueadoCompra',
    label: 'Bloqueo de compra',
    code: 'AX_BLOQUEADO_COMPRA_MISSING',
    catalogKey: 'bloqueado_compra',
  },
  {
    field: 'fechaModificacion',
    label: 'Fecha de modificación',
    code: 'AX_FECHA_MODIFICACION_MISSING',
    catalogKey: 'fecha_modificacion',
  },
  {
    field: 'codigoUnificador',
    label: 'Código unificador',
    code: 'AX_CODIGO_UNIFICADOR_MISSING',
    catalogKey: 'codigo_unificador',
  },
  {
    field: 'frecuencia',
    label: 'Frecuencia',
    code: 'AX_FRECUENCIA_MISSING',
    catalogKey: 'frecuencia_articulo',
  },
  {
    field: 'especificacionTecnica',
    label: 'Especificación técnica',
    code: 'AX_ESPECIFICACION_TECNICA_MISSING',
    catalogKey: 'especificacion_observacion',
  },
  {
    field: 'descripcion',
    label: 'Descripción',
    code: 'AX_DESCRIPCION_MISSING',
    catalogKey: 'descripcion',
    optional: true,
  },
  {
    field: 'codigoLinea',
    label: 'Código de línea',
    code: 'AX_CODIGO_LINEA_MISSING',
    catalogKey: 'linea',
    optional: true,
  },
];

export function absentAxValue(value: string | boolean | null | undefined): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

export function missingAxField(product: ReceivedAxProduct, rule: FieldRule): boolean {
  if (rule.optional && product[rule.field] === undefined) return false;
  if (rule.field === 'frecuencia' && product.frecuencia === 'NINGUNO') return true;
  return absentAxValue(product[rule.field]);
}

/**
 * The patch contains only non-empty candidates. Omission preserves both an existing
 * catalog value and its provenance. It is never a request to clear a cell.
 */
export function planAxFields(product: ReceivedAxProduct, populatedKeys: ReadonlySet<string>) {
  const candidates: Record<string, string | boolean> = {};
  const missingFields: string[] = [];
  const preservedFields: string[] = [];
  for (const rule of axFields) {
    const value = product[rule.field];
    if (missingAxField(product, rule)) {
      missingFields.push(rule.label);
      if (populatedKeys.has(rule.catalogKey)) preservedFields.push(rule.label);
    } else if (value != null) {
      candidates[rule.catalogKey] = value;
    }
  }
  return { candidates, missingFields, preservedFields };
}
