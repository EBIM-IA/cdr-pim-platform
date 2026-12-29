import { describe, expect, it } from 'vitest';

import {
  importFields,
  mapImportRecords,
  matchImportField,
  parseImportSource,
} from './import-mapping';

describe('import mapping', () => {
  it('maps singular OEM brands and the client header without granting approval', () => {
    const fields = [...importFields.oem];
    const records = ['ACTIVO', 'Inactivo', 'revisar'].map((Estado) => ({
      'Código Unificador': '0001',
      'Códigp OEM': '0023',
      Marca: 'VW/AUDI',
      Estado,
    }));
    const mapping = Object.fromEntries(
      Object.keys(records[0]!).map((key) => [key, matchImportField(key, fields)]),
    );
    const mapped = mapImportRecords(records, mapping, fields);
    expect(mapped[0]).toEqual({
      unifiedCode: '0001',
      oemCode: '0023',
      brands: 'VW/AUDI',
      active: true,
    });
    expect(mapped[1]?.active).toBe(false);
    expect(mapped[2]?.active).toBe('revisar');
    expect(matchImportField('Estado', importFields.homologs)).toBe('active');
    expect(matchImportField('Estado', importFields.applications)).toBe('');
  });
  it('parses CSV quoted delimiters and multiline cells without changing row data', () => {
    expect(
      parseImportSource('Grupo;Marca;Modelo\r\nA;"Toyota; Lexus";"Modelo\ncompleto"', 'csv'),
    ).toEqual([{ Grupo: 'A', Marca: 'Toyota; Lexus', Modelo: 'Modelo\ncompleto' }]);
  });
  it('maps canonical aliases and prevents duplicate destinations or missing required fields', () => {
    const fields = importFields.homologs;
    expect(matchImportField('codigo_homologo', fields)).toBe('externalCode');
    expect(() => mapImportRecords([], { A: 'unifiedCode', B: 'unifiedCode' }, fields)).toThrow(
      'una sola columna',
    );
    expect(() => mapImportRecords([], { A: 'unifiedCode' }, fields)).toThrow('obligatorios');
  });
  it('keeps only explicitly mapped live fields and rejects malformed headers', () => {
    expect(
      mapImportRecords(
        [{ Grupo: 'G1', OEM: 'X1', Marca: ['Toyota'], Omitida: 'dato' }],
        { Grupo: 'unifiedCode', OEM: 'oemCode', Marca: 'brands', Omitida: '' },
        importFields.oem,
      ),
    ).toEqual([{ unifiedCode: 'G1', oemCode: 'X1', brands: ['Toyota'] }]);
    expect(() => parseImportSource('Grupo,Grupo\na,b', 'csv')).toThrow('únicos');
    expect(() => parseImportSource('constructor,SKU\na,b', 'csv')).toThrow('válidos');
  });
});
