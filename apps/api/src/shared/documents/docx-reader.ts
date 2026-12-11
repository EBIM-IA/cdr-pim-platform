import { ValidationError } from '@cdr/shared';
import { SaxesParser } from 'saxes';

import { readSafeZip } from './safe-zip-reader';

const CONTENT_TYPES = '[Content_Types].xml';
const DOCUMENT = 'word/document.xml';
const CONTENT_TYPES_NAMESPACE = 'http://schemas.openxmlformats.org/package/2006/content-types';
const DOCUMENT_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const WORD_NAMESPACES = new Set([
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  'http://purl.oclc.org/ooxml/wordprocessingml/main',
]);
const DOCUMENT_PARTS = {
  paths: new Set([CONTENT_TYPES, DOCUMENT]),
  maxEntryBytes: 2 * 1024 * 1024,
};
const MAX_TEXT_LENGTH = 60_000;

export function isDocxFile(content: Uint8Array): boolean {
  try {
    readDocumentXml(docxMainPart(content), false);
    return true;
  } catch {
    return false;
  }
}

/** Reads the main document body only. Relationships, images and embedded objects stay local. */
export function extractDocxText(content: Uint8Array): string {
  const text = readDocumentXml(docxMainPart(content), true);
  if (!text) throw new ValidationError('The Word document contains no readable text');
  return text;
}

function docxMainPart(content: Uint8Array): Uint8Array {
  const parts = new Map(
    readSafeZip(content, DOCUMENT_PARTS).map(({ path, content }) => [path, content]),
  );
  const contentTypes = parts.get(CONTENT_TYPES);
  const document = parts.get(DOCUMENT);
  if (!contentTypes || !document) throw invalidDocx();

  let depth = 0;
  const mainTypes: Array<string | undefined> = [];
  const parser = xmlParser();
  parser.on('opentag', (tag) => {
    depth += 1;
    if (depth === 1 && (tag.uri !== CONTENT_TYPES_NAMESPACE || tag.local !== 'Types')) {
      throw invalidDocx();
    }
    if (
      depth === 2 &&
      tag.uri === CONTENT_TYPES_NAMESPACE &&
      tag.local === 'Override' &&
      tag.attributes.PartName?.value === `/${DOCUMENT}`
    ) {
      mainTypes.push(tag.attributes.ContentType?.value);
    }
  });
  parser.on('closetag', () => {
    depth -= 1;
  });
  parser.write(decodeXml(contentTypes)).close();
  if (mainTypes.length !== 1 || mainTypes[0] !== DOCUMENT_CONTENT_TYPE) throw invalidDocx();
  return document;
}

function readDocumentXml(content: Uint8Array, captureText: boolean): string {
  const chunks: string[] = [];
  const cellStarts: number[] = [];
  const rowStarts: number[] = [];
  let textLength = 0;
  let depth = 0;
  let textDepth = 0;
  let ignoredDepth = 0;
  let wordNamespace = '';
  let inBody = false;
  let hasBody = false;

  function append(value: string): void {
    if (!value) return;
    textLength += value.length;
    if (textLength > MAX_TEXT_LENGTH) {
      throw new ValidationError('The Word document exceeds the extraction text limit', {
        maxCharacters: MAX_TEXT_LENGTH,
      });
    }
    chunks.push(value);
  }

  function trimCellBreaks(start: number): void {
    while (chunks.length > start && chunks.at(-1) === '\n') {
      chunks.pop();
      textLength -= 1;
    }
  }

  const parser = xmlParser();
  parser.on('opentag', (tag) => {
    depth += 1;
    if (depth === 1) {
      if (!WORD_NAMESPACES.has(tag.uri) || tag.local !== 'document') throw invalidDocx();
      wordNamespace = tag.uri;
    }
    if (depth === 2 && tag.uri === wordNamespace && tag.local === 'body') {
      if (hasBody) throw invalidDocx();
      inBody = true;
      hasBody = true;
    }
    if (!captureText || !inBody || tag.uri !== wordNamespace || ignoredDepth) return;
    if (tag.local === 'del' || tag.local === 'moveFrom') ignoredDepth = depth;
    if (tag.local === 't') textDepth = depth;
    if (tag.local === 'tc') cellStarts.push(chunks.length);
    if (tag.local === 'tr') rowStarts.push(chunks.length);
    if (tag.local === 'tab') append('\t');
    if (tag.local === 'br' || tag.local === 'cr') append('\n');
  });
  parser.on('text', (value) => {
    if (textDepth && !ignoredDepth) append(value);
  });
  parser.on('cdata', (value) => {
    if (textDepth && !ignoredDepth) append(value);
  });
  parser.on('closetag', (tag) => {
    if (captureText && inBody && tag.uri === wordNamespace && !ignoredDepth) {
      if (tag.local === 'p') append('\n');
      if (tag.local === 'tc') {
        trimCellBreaks(cellStarts.pop() ?? chunks.length);
        append('\t');
      }
      if (tag.local === 'tr') {
        const rowStart = rowStarts.pop() ?? chunks.length;
        if (chunks.length > rowStart && chunks.at(-1) === '\t') {
          chunks.pop();
          textLength -= 1;
        }
        append('\n');
      }
    }
    if (textDepth === depth) textDepth = 0;
    if (ignoredDepth === depth) ignoredDepth = 0;
    if (depth === 2 && tag.uri === wordNamespace && tag.local === 'body') inBody = false;
    depth -= 1;
  });
  parser.write(decodeXml(content)).close();
  if (!hasBody) throw invalidDocx();
  return chunks.join('').trim();
}

function xmlParser(): SaxesParser<{ xmlns: true }> {
  const parser = new SaxesParser({ xmlns: true });
  const reject = () => {
    throw invalidDocx();
  };
  parser.on('doctype', reject);
  parser.on('error', reject);
  return parser;
}

function decodeXml(content: Uint8Array): string {
  const first = content[0];
  const second = content[1];
  const encoding =
    (first === 0xfe && second === 0xff) || (first === 0 && second === 0x3c)
      ? 'utf-16be'
      : (first === 0xff && second === 0xfe) || (first === 0x3c && second === 0)
        ? 'utf-16le'
        : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(content);
  } catch {
    throw invalidDocx();
  }
}

function invalidDocx(): ValidationError {
  return new ValidationError('The file is not a supported DOCX document');
}
