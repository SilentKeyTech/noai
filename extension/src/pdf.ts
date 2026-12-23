/**
 * The text layer of a PDF, read with pdf.js in the tab. The library is
 * vendored into extension/vendor/pdfjs by scripts/build-extension.ts and
 * loaded only when a PDF is attached. It runs on the page's thread: a worker
 * made from a content script would belong to the website's origin, so the
 * worker module is imported first and pdf.js then sees it needs no worker.
 * Fonts are never drawn and no URL is fetched: pdf.js is given the bytes and
 * nothing else.
 *
 * Lines are rebuilt from glyph positions by the same code the desktop import
 * uses (layoutPdfItems in src/ingest.ts), so Arabic drawn glyph by glyph
 * comes out in reading order here too.
 */
import { layoutPdfItems, type PdfItem } from '../../src/ingest.ts';

interface TextBit {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
}

interface PdfPage {
  getTextContent(): Promise<{ items: unknown[] }>;
  cleanup(): void;
}

interface PdfDocument {
  numPages: number;
  getPage(n: number): Promise<PdfPage>;
}

/** The part of pdf.js this module uses, so a test can pass the Node build and the extension the vendored one. */
export interface PdfLib {
  getDocument(params: Record<string, unknown>): { promise: Promise<PdfDocument>; destroy(): Promise<void> };
}

export async function pdfPagesText(bytes: Uint8Array, lib: PdfLib): Promise<string[]> {
  const task = lib.getDocument({
    data: bytes,
    // no worker, no eval, no fonts, no WebAssembly, no fetching of CMaps or standard fonts
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    useWasm: false,
    verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      const items: PdfItem[] = [];
      for (const bit of content.items as TextBit[]) {
        if (typeof bit.str !== 'string' || !bit.transform) continue;
        items.push({ str: bit.str, x: bit.transform[4] ?? 0, y: bit.transform[5] ?? 0, w: bit.width ?? 0, h: bit.height || Math.abs(bit.transform[3] ?? 0) });
      }
      pages.push(layoutPdfItems(items));
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

/** The whole text layer, pages separated by a blank line. Empty when the PDF is a scan with no text layer. */
export async function pdfText(bytes: Uint8Array, lib: PdfLib): Promise<string> {
  return (await pdfPagesText(bytes, lib)).map((p) => p.trim()).filter((p) => p.length > 0).join('\n\n');
}
