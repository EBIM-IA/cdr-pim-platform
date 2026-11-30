/** Fields used to assess completeness of an AX batch during reception. */
export interface ReceivedAxProduct {
  readonly codigoProveedor?: string | null;
  readonly codigoLinea?: string | null;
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
}

export interface AxContractWarning {
  readonly code: `AX_${string}`;
  /** The open contractual question this tolerance is waiting on. */
  readonly pendingDecision?: string;
  readonly count: number;
  /** A sample of zero-based positions in `productos`. */
  readonly productIndexes: readonly number[];
}

/** Positions are logged, never product values: the log must not become a copy of the batch. */
export const MAX_WARNING_INDEXES = 50;

function isAbsent(value: string | boolean | null | undefined): boolean {
  return value == null || (typeof value === 'string' && value.trim() === '');
}

export function summarizeContractWarnings(
  products: readonly ReceivedAxProduct[],
  lists: { readonly tiposAplicacion: readonly string[]; readonly frecuencias: readonly string[] },
): { warnings: AxContractWarning[]; warningRecordCount: number } {
  const rules: ReadonlyArray<{
    code: AxContractWarning['code'];
    pendingDecision?: string;
    matches: (product: ReceivedAxProduct) => boolean;
  }> = [
    { code: 'AX_CODIGO_PROVEEDOR_MISSING', matches: (p) => isAbsent(p.codigoProveedor) },
    { code: 'AX_CODIGO_LINEA_MISSING', matches: (p) => isAbsent(p.codigoLinea) },
    { code: 'AX_CATEGORIA_NIVEL1_MISSING', matches: (p) => isAbsent(p.categoriaNivel1) },
    { code: 'AX_CATEGORIA_NIVEL2_MISSING', matches: (p) => isAbsent(p.categoriaNivel2) },
    { code: 'AX_CATEGORIA_NIVEL3_MISSING', matches: (p) => isAbsent(p.categoriaNivel3) },
    {
      code: 'AX_TIPO_APLICACION_MISSING',
      pendingDecision: 'P-05',
      matches: (p) => isAbsent(p.tipoAplicacion),
    },
    {
      code: 'AX_MARCA_MISSING',
      pendingDecision: 'P-04/P-05',
      matches: (p) => isAbsent(p.marca),
    },
    { code: 'AX_ECOMMERCE_MISSING', matches: (p) => isAbsent(p.ecommerce) },
    { code: 'AX_BLOQUEADO_VENTA_MISSING', matches: (p) => isAbsent(p.bloqueadoVenta) },
    { code: 'AX_BLOQUEADO_COMPRA_MISSING', matches: (p) => isAbsent(p.bloqueadoCompra) },
    { code: 'AX_FECHA_MODIFICACION_MISSING', matches: (p) => isAbsent(p.fechaModificacion) },
    { code: 'AX_CODIGO_UNIFICADOR_MISSING', matches: (p) => p.codigoUnificador === undefined },
    { code: 'AX_FRECUENCIA_MISSING', matches: (p) => p.frecuencia === undefined },
    {
      code: 'AX_ESPECIFICACION_TECNICA_MISSING',
      matches: (p) => p.especificacionTecnica === undefined,
    },
    {
      code: 'AX_TIPO_APLICACION_INVALID',
      matches: ({ tipoAplicacion }) =>
        tipoAplicacion != null &&
        !isAbsent(tipoAplicacion) &&
        !lists.tiposAplicacion.includes(tipoAplicacion),
    },
    {
      code: 'AX_FRECUENCIA_INVALID',
      matches: ({ frecuencia }) => frecuencia != null && !lists.frecuencias.includes(frecuencia),
    },
  ];

  const warnedRecords = new Set<number>();
  const warnings = rules.flatMap(({ matches, ...rule }) => {
    const indexes = products.flatMap((product, index) => (matches(product) ? [index] : []));
    for (const index of indexes) warnedRecords.add(index);
    return indexes.length === 0
      ? []
      : [{ ...rule, count: indexes.length, productIndexes: indexes.slice(0, MAX_WARNING_INDEXES) }];
  });
  return { warnings, warningRecordCount: warnedRecords.size };
}

/**
 * Deterministic JSON: object keys sorted recursively, array order kept. The same batch
 * always yields the same string whatever the sender's key order or whitespace — the input
 * of the technical `requestHash`.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
