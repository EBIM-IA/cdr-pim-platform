import type { ImportTarget } from '@cdr/contracts';

import { importFields, matchImportField } from './import-mapping';

const RELATION_SHEETS = { oem: 'OEM', homologs: 'HOMOLOGOS', applications: 'APLICACIONES' };
export const MAX_IMPORT_BYTES = 2_000_000;
export const MAX_RELATION_WORKBOOK_BYTES = 16_000_000;

interface WorksheetRow {
  number: number;
  values: string[];
  unsafeNumbers: number[];
}

function normalizedSheetName(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toUpperCase();
}

export interface ImportWorksheet {
  records: Record<string, string>[];
  sheetName: string;
  warnings: string[];
}

const MAX_ZIP_ENTRIES = 2_000;
const MAX_XML_BYTES = 32_000_000;
const MAX_ROWS = 10_001; // header + the API's 10,000-row limit
const MAX_COLUMNS = 200;

interface ZipEntry {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly offset: number;
}

/** Reads the first worksheet of a browser-provided XLSX without shipping the workbook upstream. */
export async function readFirstXlsxWorksheet(file: File): Promise<Record<string, string>[]> {
  const rows = await parseFirstXlsxWorksheet(await file.arrayBuffer());
  return worksheetRowsToRecords(rows);
}

export async function parseFirstXlsxWorksheet(buffer: ArrayBuffer): Promise<string[][]> {
  return (await parseWorksheet(buffer)).rows.map((row) => row.values);
}

export async function readImportXlsx(file: File, target: ImportTarget): Promise<ImportWorksheet> {
  const limit = target === 'category' ? MAX_IMPORT_BYTES : MAX_RELATION_WORKBOOK_BYTES;
  if (file.size > limit) throw new Error(`El archivo supera el límite de ${limit / 1_000_000} MB.`);
  const requested = target === 'category' ? undefined : RELATION_SHEETS[target];
  const { rows, sheetName } = await parseWorksheet(await file.arrayBuffer(), requested);
  if (target === 'category') {
    return {
      records: worksheetRowsToRecords(rows.map((row) => row.values)),
      sheetName,
      warnings: [],
    };
  }
  const fields = importFields[target];
  // Only recognize the client's offset layout by its complete set of required headers.
  const headerIndex = rows.findIndex((row) => {
    if (row.number !== 10 || row.values.slice(0, 2).some((value) => value.trim())) return false;
    const keys = row.values.slice(2).map((value) => matchImportField(value, fields));
    return fields.every((field) => !field.required || keys.includes(field.key));
  });
  const offset = headerIndex >= 0 ? 2 : 0;
  const header = rows[Math.max(0, headerIndex)]?.values.slice(offset) ?? [];
  if (!header.length) throw new Error('La hoja seleccionada está vacía.');
  const data = rows.slice(Math.max(0, headerIndex) + 1);
  if (data.length >= MAX_ROWS)
    throw new Error('El Excel supera el límite de 10 000 filas de datos.');
  const seen = new Set<string>();
  const duplicates: number[] = [];
  const unsafe: string[] = [];
  const missingBrands: number[] = [];
  const brandColumn = header.findIndex(
    (value) => matchImportField(value, fields) === 'externalBrand',
  );
  const matrix = [header];
  for (const row of data) {
    const values = row.values.slice(offset);
    if (values.every((value) => !value.trim())) continue;
    if (values.slice(header.length).some((value) => value.trim())) {
      throw new Error(`Hay datos sin encabezado en la fila ${row.number}.`);
    }
    // A numeric scientific cell may already have lost digits in Excel. Never guess its code.
    const risky = row.unsafeNumbers.filter(
      (column) => column >= offset && column < header.length + offset,
    );
    if (risky.length) {
      unsafe.push(...risky.map((column) => `${header[column - offset]} (fila ${row.number})`));
      continue;
    }
    if (
      headerIndex >= 0 &&
      target === 'homologs' &&
      brandColumn >= 0 &&
      !values[brandColumn]?.trim()
    ) {
      missingBrands.push(row.number);
      continue;
    }
    if (headerIndex >= 0 && target === 'oem') {
      const key = JSON.stringify(header.map((_, index) => values[index] ?? ''));
      if (seen.has(key)) {
        duplicates.push(row.number);
        continue;
      }
      seen.add(key);
    }
    matrix.push(values);
  }
  const warnings: string[] = [];
  if (unsafe.length)
    warnings.push(
      `Se apartaron valores en formato científico. Solicita los originales como texto en ${unsafe.join(', ')}.`,
    );
  if (missingBrands.length)
    warnings.push(`Homólogos sin marca apartados en las filas ${missingBrands.join(', ')}.`);
  if (duplicates.length)
    warnings.push(
      `Se omitieron ${duplicates.length} repeticiones idénticas de OEM en las filas ${duplicates.join(', ')}.`,
    );
  const records = worksheetRowsToRecords(matrix);
  if (!records.length) throw new Error(['No quedan filas para validar.', ...warnings].join(' '));
  return { records, sheetName, warnings };
}

function scientificStyles(xml: XMLDocument): Set<number> {
  const formats = new Set(['11', '48']);
  for (const format of xml.querySelectorAll('numFmt')) {
    if (/E[+-][0#]+/iu.test(format.getAttribute('formatCode') ?? ''))
      formats.add(format.getAttribute('numFmtId') ?? '');
  }
  const styles = new Set<number>();
  xml.querySelectorAll('cellXfs > xf').forEach((style, index) => {
    if (formats.has(style.getAttribute('numFmtId') ?? '0')) styles.add(index);
  });
  return styles;
}

async function parseWorksheet(buffer: ArrayBuffer, requested?: string) {
  const entries = zipEntries(buffer);
  let sheetName = 'Primera hoja';
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbook = byName.get('xl/workbook.xml');
  const relationships = byName.get('xl/_rels/workbook.xml.rels');

  if (workbook && relationships) {
    const workbookXml = parseXml(await readZipText(buffer, workbook));
    const relationshipsXml = parseXml(await readZipText(buffer, relationships));
    const sheets = [...workbookXml.getElementsByTagName('sheet')];
    const names = sheets.map((sheet) => normalizedSheetName(sheet.getAttribute('name') ?? ''));
    const relationWorkbook = names.some((name) => Object.values(RELATION_SHEETS).includes(name));
    // Exports such as Datos + Instrucciones keep their original first-sheet workflow.
    const selected = requested && relationWorkbook ? sheets[names.indexOf(requested)] : sheets[0];
    if (!selected)
      throw new Error(`No se encontró la hoja ${requested ?? 'de datos'} en el Excel.`);
    sheetName = selected.getAttribute('name') ?? sheetName;
    const relationId = selected.getAttribute('r:id');
    const relation = [...relationshipsXml.getElementsByTagName('Relationship')].find(
      (candidate) => candidate.getAttribute('Id') === relationId,
    );
    const target = relation?.getAttribute('Target');
    if (!relationId || !target || relation?.getAttribute('TargetMode') === 'External') {
      throw new Error('La hoja seleccionada no tiene una referencia interna válida.');
    }
    sheetPath = workbookTargetPath(target);
  }

  const sheet = byName.get(sheetPath);
  if (!sheet) throw new Error('No se encontró la hoja seleccionada del archivo Excel.');

  const styles = byName.get('xl/styles.xml');
  const scientific =
    requested && styles
      ? scientificStyles(parseXml(await readZipText(buffer, styles)))
      : new Set<number>();
  const sharedStringsEntry = byName.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsEntry
    ? [...parseXml(await readZipText(buffer, sharedStringsEntry)).querySelectorAll('si')].map(
        (item) =>
          [...item.getElementsByTagName('t')].map((text) => text.textContent ?? '').join(''),
      )
    : [];

  const document = parseXml(await readZipText(buffer, sheet));
  const rowElements = [...document.querySelectorAll('sheetData > row')];
  if (rowElements.length > MAX_ROWS + (requested ? 9 : 0)) {
    throw new Error('El Excel supera el límite de 10 000 filas de datos.');
  }

  const rows: WorksheetRow[] = rowElements.map((row, index) => {
    const unsafeNumbers: number[] = [];
    const values: string[] = [];
    for (const cell of [...row.getElementsByTagName('c')]) {
      const column = columnIndex(cell.getAttribute('r'));
      if (column >= MAX_COLUMNS) {
        throw new Error(`El Excel supera el límite de ${MAX_COLUMNS} columnas.`);
      }
      const type = cell.getAttribute('t');
      const raw = cell.getElementsByTagName('v')[0]?.textContent ?? '';
      if (
        requested &&
        (!type || type === 'n') &&
        raw &&
        (scientific.has(Number(cell.getAttribute('s'))) || /[eE][+-]?\d+$/u.test(raw))
      ) {
        unsafeNumbers.push(column);
      }
      values[column] =
        type === 's'
          ? (sharedStrings[Number(raw)] ?? '')
          : type === 'inlineStr'
            ? [...cell.getElementsByTagName('t')].map((text) => text.textContent ?? '').join('')
            : raw;
    }
    return {
      number: Number(row.getAttribute('r')) || index + 1,
      values: Array.from(values, (value) => value ?? ''),
      unsafeNumbers,
    };
  });
  return { rows, sheetName };
}

export function worksheetRowsToRecords(
  rows: readonly (readonly string[])[],
): Record<string, string>[] {
  if (rows.length === 0) return [];
  const headers = (rows[0] ?? []).map((header, index) =>
    (index === 0 ? header.replace(/^\uFEFF/u, '') : header).trim(),
  );
  if (headers.length === 0 || headers.some((header) => !header)) {
    throw new Error('La primera fila del Excel debe contener encabezados sin celdas vacías.');
  }
  if (new Set(headers).size !== headers.length) {
    throw new Error('Los encabezados del Excel deben ser únicos.');
  }

  return rows.slice(1).flatMap((row) => {
    if (row.every((value) => !value.trim())) return [];
    const record: Record<string, string> = Object.create(null) as Record<string, string>;
    headers.forEach((header, index) => {
      record[header] = row[index] ?? '';
    });
    return [record];
  });
}

function zipEntries(buffer: ArrayBuffer): ZipEntry[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder();
  let endOfCentralDirectory = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 66_000); index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) {
      endOfCentralDirectory = index;
      break;
    }
  }
  if (endOfCentralDirectory < 0) throw new Error('El archivo no es un XLSX/ZIP válido.');

  const count = view.getUint16(endOfCentralDirectory + 10, true);
  if (count > MAX_ZIP_ENTRIES) throw new Error('El archivo Excel contiene demasiadas entradas.');
  let position = view.getUint32(endOfCentralDirectory + 16, true);
  const entries: ZipEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    ensureRange(bytes, position, 46);
    if (view.getUint32(position, true) !== 0x02014b50) {
      throw new Error('El directorio interno del Excel está dañado.');
    }
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    ensureRange(bytes, position + 46, nameLength + extraLength + commentLength);
    const name = decoder.decode(bytes.subarray(position + 46, position + 46 + nameLength));
    const size = view.getUint32(position + 24, true);
    if (size > MAX_XML_BYTES) throw new Error('Una parte interna del Excel es demasiado grande.');
    entries.push({
      name,
      method: view.getUint16(position + 10, true),
      compressedSize: view.getUint32(position + 20, true),
      size,
      offset: view.getUint32(position + 42, true),
    });
    position += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readZipText(buffer: ArrayBuffer, entry: ZipEntry): Promise<string> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  ensureRange(bytes, entry.offset, 30);
  if (view.getUint32(entry.offset, true) !== 0x04034b50) {
    throw new Error('Una entrada interna del Excel está dañada.');
  }
  const start =
    entry.offset +
    30 +
    view.getUint16(entry.offset + 26, true) +
    view.getUint16(entry.offset + 28, true);
  ensureRange(bytes, start, entry.compressedSize);
  const compressed = bytes.slice(start, start + entry.compressedSize);
  if (entry.method === 0) {
    if (entry.size !== compressed.byteLength) throw new Error('Tamaño inválido en el Excel.');
    return new TextDecoder().decode(compressed);
  }
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined') {
    throw new Error('Este navegador no puede descomprimir el XLSX; usa CSV o JSON.');
  }
  const stream = new Blob([compressed])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const decompressed = new Uint8Array(entry.size);
  let written = 0;
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (written + chunk.value.byteLength > entry.size) {
      await reader.cancel();
      throw new Error('El contenido interno del Excel supera su tamaño declarado.');
    }
    decompressed.set(chunk.value, written);
    written += chunk.value.byteLength;
  }
  if (written !== entry.size) {
    throw new Error('El contenido interno del Excel no coincide con su tamaño declarado.');
  }
  return new TextDecoder().decode(decompressed);
}

function parseXml(source: string): XMLDocument {
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length > 0) {
    throw new Error('El XML interno del Excel no es válido.');
  }
  return document;
}

function workbookTargetPath(target: string): string {
  const normalized = target
    .replace(/\\/gu, '/')
    .replace(/^\/?xl\//u, '')
    .replace(/^\//u, '');
  if (normalized.split('/').some((segment) => segment === '..')) {
    throw new Error('La ruta de la primera hoja del Excel no es segura.');
  }
  return `xl/${normalized}`;
}

function columnIndex(reference: string | null): number {
  const letters = /^([A-Z]+)/u.exec(reference ?? '')?.[1] ?? 'A';
  return [...letters].reduce((result, letter) => result * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function ensureRange(bytes: Uint8Array, start: number, length: number): void {
  if (start < 0 || length < 0 || start + length > bytes.length) {
    throw new Error('El archivo Excel está truncado.');
  }
}
