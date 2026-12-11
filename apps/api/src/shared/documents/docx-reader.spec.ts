import { describe, expect, it } from 'vitest';

import { makeDocxFixture, makeStoredZipFixture } from '../../../test/fixtures/docx-fixture';
import { extractDocxText, isDocxFile } from './docx-reader';

const contentTypes = (mime: string) =>
  `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="${mime}"/></Types>`;
const docxType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';
const wordNamespace = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const mainPart = (body: string) =>
  `<w:document xmlns:w="${wordNamespace}"><w:body>${body}</w:body></w:document>`;

describe('DOCX text reading', () => {
  it('recognizes Word files and preserves paragraphs, line breaks and table rows', () => {
    const document = makeDocxFixture(`
      <w:p><w:r><w:t>Marca: DEMO</w:t><w:br/><w:t>Ficha &amp; prueba</w:t></w:r></w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Color</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Naranja</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>Temperatura</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>-39 °C</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
    `);
    expect(isDocxFile(document)).toBe(true);
    expect(extractDocxText(document)).toBe(
      'Marca: DEMO\nFicha & prueba\nColor\tNaranja\nTemperatura\t-39 °C',
    );
  });

  it('omits deleted text and skips embedded parts larger than the XML-part limit', () => {
    const xml = mainPart(
      '<w:p><w:del><w:r><w:t>Obsoleto</w:t></w:r></w:del><w:r><w:t>Vigente</w:t></w:r></w:p>',
    );
    const bundle = makeStoredZipFixture({
      '[Content_Types].xml': contentTypes(docxType),
      'word/document.xml': xml,
      'word/media/image1.png': Buffer.alloc(3 * 1024 * 1024),
    });
    expect(isDocxFile(bundle)).toBe(true);
    expect(extractDocxText(bundle)).toBe('Vigente');
  });

  it('rejects non-Word ZIPs, macro-enabled Word and malformed XML', () => {
    const plainZip = makeStoredZipFixture({ 'ficha.txt': 'Texto' });
    const macroDocument = makeStoredZipFixture({
      '[Content_Types].xml': contentTypes('application/vnd.ms-word.document.macroEnabled.main+xml'),
      'word/document.xml': mainPart('<w:p/>'),
    });
    const malformedDocument = makeDocxFixture('<w:p><w:r></w:p>');

    for (const document of [plainZip, macroDocument, malformedDocument]) {
      expect(isDocxFile(document)).toBe(false);
      expect(() => extractDocxText(document)).toThrow(/supported DOCX/);
    }
  });

  it('rejects document type declarations before extracting text', () => {
    const document = makeStoredZipFixture({
      '[Content_Types].xml': contentTypes(docxType),
      'word/document.xml': `<!DOCTYPE w:document>${mainPart('<w:p/>')}`,
    });
    expect(isDocxFile(document)).toBe(false);
    expect(() => extractDocxText(document)).toThrow(/supported DOCX/);
  });

  it('allows attaching an empty Word document and reports that it has no extractable text', () => {
    const document = makeDocxFixture('<w:p><w:r><w:t>  </w:t></w:r></w:p>');
    expect(isDocxFile(document)).toBe(true);
    expect(() => extractDocxText(document)).toThrow(/no readable text/);
  });

  it('enforces separate XML and extracted text limits', () => {
    const withOversizedXml = makeDocxFixture(' '.repeat(2 * 1024 * 1024));
    const withOversizedText = makeDocxFixture(
      `<w:p><w:r><w:t>${'x'.repeat(60_001)}</w:t></w:r></w:p>`,
    );
    expect(() => extractDocxText(withOversizedXml)).toThrow(/uncompressed size limit/);
    expect(() => extractDocxText(withOversizedText)).toThrow(/extraction text limit/);
  });
});
