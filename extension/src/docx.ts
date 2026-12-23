/**
 * The text of a Word document, paragraph by paragraph, in the order the file
 * stores it. A .docx is a zip; the words are in word/document.xml as runs of
 * <w:t> inside <w:p> paragraphs, with <w:tab/> and <w:br/> between them.
 * Table cells are paragraphs too, so they come out in reading order. Headers,
 * footers, footnotes and comments live in other parts and are not read.
 */
import { readZipEntry } from './zip.ts';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (m, name: string) => {
    if (name.startsWith('#x')) return String.fromCodePoint(parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number(name.slice(1)));
    return ENTITIES[name] ?? m;
  });
}

const PARAGRAPH = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>|<w:p(?:\s[^>]*)?\/>/g;
const PROPERTIES = /<w:pPr>[\s\S]*?<\/w:pPr>/g;
const PIECE = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab(?:\s[^>]*)?\/>|<w:br(?:\s[^>]*)?\/>|<w:cr(?:\s[^>]*)?\/>/g;

/** Paragraph text from the XML of word/document.xml. Pure, so it is tested without a zip. */
export function paragraphsOf(xml: string): string {
  const out: string[] = [];
  for (const p of xml.matchAll(PARAGRAPH)) {
    const body = (p[1] ?? '').replace(PROPERTIES, '');
    let line = '';
    for (const piece of body.matchAll(PIECE)) {
      if (piece[1] !== undefined) line += decodeXml(piece[1]);
      else if (piece[0].startsWith('<w:tab')) line += '\t';
      else line += '\n';
    }
    out.push(line);
  }
  return out.join('\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

export async function docxText(bytes: Uint8Array): Promise<string> {
  const xml = await readZipEntry(bytes, 'word/document.xml');
  if (!xml) throw new Error('not a Word document: it has no word/document.xml');
  return paragraphsOf(new TextDecoder().decode(xml));
}
