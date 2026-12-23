/**
 * Enough of the zip format to read one file out of a .docx. The central
 * directory at the end of the archive names every entry and says where its
 * local header is; an entry is either stored as is or deflated. Deflate is
 * undone by the browser's own DecompressionStream, so no compression code
 * is shipped with the extension. Zip64 archives are not read; a document
 * that large is over the size cap anyway.
 */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  /** where the local header starts */
  offset: number;
}

const u16 = (b: Uint8Array, at: number): number => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, at: number): number => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

/** The archive's table of contents, in the order the central directory lists it. */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  // The end record is at least 22 bytes and may be followed by a comment of up to 65535 bytes.
  const stop = Math.max(0, bytes.length - 22 - 65535);
  let end = -1;
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (u32(bytes, i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('not a zip archive');
  const count = u16(bytes, end + 10);
  let at = u32(bytes, end + 16);
  const out: ZipEntry[] = [];
  const names = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (u32(bytes, at) !== CENTRAL) throw new Error('zip central directory is damaged');
    const nameLength = u16(bytes, at + 28);
    const extraLength = u16(bytes, at + 30);
    const commentLength = u16(bytes, at + 32);
    out.push({
      name: names.decode(bytes.subarray(at + 46, at + 46 + nameLength)),
      method: u16(bytes, at + 10),
      compressedSize: u32(bytes, at + 20),
      size: u32(bytes, at + 24),
      offset: u32(bytes, at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The bytes of one entry, or null when the archive has no entry of that name. */
export async function readZipEntry(bytes: Uint8Array, name: string): Promise<Uint8Array | null> {
  const entry = zipEntries(bytes).find((e) => e.name === name);
  if (!entry) return null;
  if (u32(bytes, entry.offset) !== LOCAL) throw new Error('zip entry header is damaged');
  const start = entry.offset + 30 + u16(bytes, entry.offset + 26) + u16(bytes, entry.offset + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) throw new Error('zip entry is cut short');
  if (entry.method === 0) return data;
  if (entry.method === 8) {
    const out = await inflateRaw(data);
    if (out.length !== entry.size) throw new Error('zip entry did not inflate to its stated size');
    return out;
  }
  throw new Error(`zip compression method ${String(entry.method)} is not supported`);
}
