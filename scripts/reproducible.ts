/**
 * What the build scripts share so that two builds of the same commit are the
 * same bytes: a fixed time for every output file, directory listings in one
 * order, and a manifest (sha256 of every file) a reader can check with
 * `sha256sum -c`. Nothing here depends on the clock or the machine.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile, stat, utimes } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** The one modification time every built file gets: SOURCE_DATE_EPOCH when set, else 2000-01-01T00:00:00Z. */
export const FIXED_TIME = new Date(Number(process.env.SOURCE_DATE_EPOCH ?? 946684800) * 1000);

/** Every file under a directory, as paths relative to it with forward slashes, in byte order. */
export async function sortedFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    out.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Set every file and directory under a path, and the path itself, to the fixed time. A missing path is left alone. */
export async function fixTimes(path: string): Promise<void> {
  let s;
  try {
    s = await stat(path);
  } catch {
    return;
  }
  if (s.isDirectory()) {
    for (const entry of await readdir(path, { withFileTypes: true })) await fixTimes(join(path, entry.name));
  }
  await utimes(path, FIXED_TIME, FIXED_TIME);
}

export const sha256File = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

/** sha256 of every file under a directory, by relative path, in order. */
export async function manifestOf(dir: string, prefix = ''): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const f of await sortedFiles(dir)) out.set(`${prefix}${f}`, await sha256File(join(dir, f)));
  return out;
}

/** The manifest as text, in the format sha256sum reads: hash, two spaces, path, one per line. */
export const manifestText = (m: Map<string, string>): string => [...m.entries()].map(([path, hash]) => `${hash}  ${path}`).join('\n') + (m.size ? '\n' : '');

export function parseManifest(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split('\n')) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trimEnd());
    if (m) out.set(m[2]!, m[1]!);
  }
  return out;
}

export interface Difference {
  path: string;
  /** missing: in theirs, not in ours. extra: in ours, not in theirs. changed: in both, different bytes. */
  kind: 'missing' | 'extra' | 'changed';
}

/** Where two manifests disagree, in path order. Empty when they are the same. */
export function compareManifests(ours: Map<string, string>, theirs: Map<string, string>): Difference[] {
  const out: Difference[] = [];
  for (const path of new Set([...ours.keys(), ...theirs.keys()])) {
    const a = ours.get(path);
    const b = theirs.get(path);
    if (a === undefined) out.push({ path, kind: 'missing' });
    else if (b === undefined) out.push({ path, kind: 'extra' });
    else if (a !== b) out.push({ path, kind: 'changed' });
  }
  return out.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0));
}
