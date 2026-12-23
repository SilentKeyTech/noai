/**
 * Small files for the upload tests, made from scratch so the tests own every
 * byte: a zip writer (for .docx), a one page PDF writer, and the planted
 * details every fixture carries. Run directly, it writes the fixtures under
 * test/fixtures/ (upload-note.*); scan.pdf, the image-only PDF, is shared with
 * the import tests.
 *
 *   node test/upload-fixtures.ts
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync, deflateSync } from 'node:zlib';

/** what every fixture carries, and what must never reach the website */
export const PLANTED = ['Sami Haddad', '0551234567', 'sami.haddad@example.com', '1012345678'];
export const SECRET_WORDS = ['Sami', 'Haddad', '0551234567', 'sami.haddad@example.com', '1012345678'];

export const NOTE_LINES = [
  'Renewal brief, 3 December 2026',
  'Customer: Sami Haddad',
  'Phone: 0551234567',
  'Email: sami.haddad@example.com',
  'File under ID 1012345678 and send the contract this week.',
];

export const NOTE_JSON = {
  customer: { name: 'Sami Haddad', phone: '0551234567', email: 'sami.haddad@example.com', id: '1012345678' },
  items: [
    { sku: 'RNW-24', note: 'Renewal for Sami Haddad', qty: 2 },
    { sku: 'SUP-01', note: 'Support, first year', qty: 1 },
  ],
  paid: false,
  total: 4200.5,
};

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipFile {
  name: string;
  data: Uint8Array | string;
  /** stored as is instead of deflated */
  store?: boolean;
}

/** A zip archive with the given files, deflated with node's deflateRaw unless `store` is set. */
export function makeZip(files: ZipFile[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const data = typeof f.data === 'string' ? Buffer.from(f.data, 'utf8') : Buffer.from(f.data);
    const packed = f.store ? data : deflateRawSync(data);
    const name = Buffer.from(f.name, 'utf8');
    const method = f.store ? 0 : 8;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    parts.push(local, name, packed);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0, 8);
    dir.writeUInt16LE(method, 10);
    dir.writeUInt16LE(0, 12);
    dir.writeUInt16LE(0x21, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);
    offset += local.length + name.length + packed.length;
  }
  const dirBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dirBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...parts, dirBytes, end]);
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The XML of word/document.xml for the given paragraphs; a paragraph given as an array becomes one table row. */
export function documentXml(paragraphs: (string | string[])[]): string {
  const run = (t: string): string => `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xml(t)}</w:t></w:r>`;
  const para = (t: string): string => `<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>${run(t)}</w:p>`;
  const body = paragraphs
    .map((p) => (Array.isArray(p) ? `<w:tbl><w:tr>${p.map((cell) => `<w:tc>${para(cell)}</w:tc>`).join('')}</w:tr></w:tbl>` : para(p)))
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr/></w:body></w:document>`;
}

/** A .docx with the usual parts, the words in word/document.xml. */
export function makeDocx(paragraphs: (string | string[])[]): Buffer {
  return makeZip([
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      store: true,
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    },
    { name: 'word/document.xml', data: documentXml(paragraphs) },
  ]);
}

const pdfString = (s: string): string => `(${s.replace(/[\\()]/g, (c) => `\\${c}`)})`;

/** A one page PDF, Helvetica, one line of text per entry, the content stream deflated. ASCII only. */
export function makePdf(lines: string[]): Buffer {
  const content = ['BT', '/F1 12 Tf', '72 720 Td', '16 TL', ...lines.map((l, i) => `${i === 0 ? '' : 'T* '}${pdfString(l)} Tj`), 'ET'].join('\n');
  const stream = deflateSync(Buffer.from(content, 'latin1'));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    Buffer.concat([Buffer.from(`<< /Length ${String(stream.length)} /Filter /FlateDecode >>\nstream\n`, 'latin1'), stream, Buffer.from('\nendstream', 'latin1')]),
  ];
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objects.forEach((o, i) => {
    offsets.push(at);
    const buf = Buffer.concat([Buffer.from(`${String(i + 1)} 0 obj\n`, 'latin1'), typeof o === 'string' ? Buffer.from(o, 'latin1') : o, Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(buf);
    at += buf.length;
  });
  const xref = [`xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${String(objects.length + 1)} /Root 1 0 R >>\nstartxref\n${String(at)}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

export const FIXTURES: Record<string, () => Buffer | string> = {
  'upload-note.txt': () => `${NOTE_LINES.join('\n')}\n`,
  'upload-note.json': () => `${JSON.stringify(NOTE_JSON, null, 2)}\n`,
  'upload-note.docx': () => makeDocx([NOTE_LINES[0]!, ['Customer', 'Sami Haddad'], ['Phone', '0551234567'], NOTE_LINES[3]!, NOTE_LINES[4]!]),
  'upload-note.pdf': () => makePdf(NOTE_LINES),
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = fileURLToPath(new URL('./fixtures/', import.meta.url));
  for (const [name, make] of Object.entries(FIXTURES)) {
    writeFileSync(`${dir}${name}`, make());
    console.log(`wrote test/fixtures/${name}`);
  }
}
