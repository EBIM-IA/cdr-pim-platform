import {
  absentAxValue,
  axFields,
  missingAxField,
  type ReceivedAxProduct,
} from './entities/ax-field-plan';

export type { ReceivedAxProduct } from './entities/ax-field-plan';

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

export function summarizeContractWarnings(
  products: readonly ReceivedAxProduct[],
  lists: { readonly tiposAplicacion: readonly string[]; readonly frecuencias: readonly string[] },
): { warnings: AxContractWarning[]; warningRecordCount: number } {
  const rules: ReadonlyArray<{
    code: AxContractWarning['code'];
    pendingDecision?: string;
    matches: (product: ReceivedAxProduct) => boolean;
  }> = [
    ...axFields.map((rule) => ({
      code: rule.code,
      matches: (product: ReceivedAxProduct) => missingAxField(product, rule),
    })),
    {
      code: 'AX_TIPO_APLICACION_INVALID',
      matches: ({ tipoAplicacion }) =>
        tipoAplicacion != null &&
        !absentAxValue(tipoAplicacion) &&
        !lists.tiposAplicacion.includes(tipoAplicacion),
    },
    {
      code: 'AX_FRECUENCIA_INVALID',
      matches: ({ frecuencia }) =>
        frecuencia != null &&
        frecuencia !== 'NINGUNO' &&
        !absentAxValue(frecuencia) &&
        !lists.frecuencias.includes(frecuencia),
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
