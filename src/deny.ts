/**
 * The deny list: passages, notes and sources the owner never wants to leave
 * the device, whatever the question. It is honoured before ranking, so a
 * denied passage never reaches the preview, let alone the gate.
 *
 * Pure text handling, shared by the Node agent and the browser build. Where
 * the list lives is the caller's business: deny.json next to the vault on the
 * desktop (deny-file.ts), a record in IndexedDB in the browser.
 *
 * A source is a note title, and a title is private: it is sealed in the vault.
 * So the list never holds the title itself, only a key derived from it and the
 * vault's master key. The file next to the vault stays noise without the
 * passphrase, and the owner reads the titles back through the open vault.
 */
import type { Chunk } from './types.ts';

export interface DenyList {
  version: 1;
  /** passage ids, noteId:index */
  passages: string[];
  /** note ids: the whole note, every passage */
  notes: string[];
  /** sourceKey() of a note title: every note with that title */
  sources: string[];
}

/** hex digest of some bytes; crypto.ts on the desktop, wcrypto.js in the browser */
export type Hash = (bytes: Uint8Array) => string;

export type DenyKind = 'passage' | 'note' | 'source';

export const emptyDeny = (): DenyList => ({ version: 1, passages: [], notes: [], sources: [] });

/** A deny.json that does not parse or is not ours counts as empty, and is said so by the caller, not silently rewritten. */
export function parseDeny(text: string | null | undefined): DenyList {
  if (!text) return emptyDeny();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('deny.json is not valid JSON.');
  }
  const o = (raw ?? {}) as Partial<Record<keyof DenyList, unknown>>;
  if (o.version !== 1) throw new Error('deny.json is not a NOAI deny list this build can read.');
  const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
  return { version: 1, passages: strings(o.passages), notes: strings(o.notes), sources: strings(o.sources) };
}

export const passageId = (c: { noteId: string; index: number }): string => `${c.noteId}:${String(c.index)}`;

/** One id, one index. A note id is 12 base64url characters (crypto.ts newId). */
export const PASSAGE_ID = /^([A-Za-z0-9_-]{12}):(\d+)$/;

export const normaliseSource = (title: string): string => title.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/** The key a title is kept under: bound to this vault's master key, so the file alone says nothing about the title. */
export function sourceKey(masterKey: Uint8Array, title: string, hash: Hash): string {
  const label = new TextEncoder().encode(`noai.deny.source\u0000${normaliseSource(title)}`);
  const bytes = new Uint8Array(masterKey.length + label.length);
  bytes.set(masterKey);
  bytes.set(label, masterKey.length);
  return hash(bytes);
}

export interface Denied {
  notes: Set<string>;
  passages: Set<string>;
  /** true for a passage that must not leave: given to the retriever, so it is never ranked */
  skip(c: Chunk): boolean;
  /** how many entries matched nothing in the vault, for the owner to tidy */
  stale: number;
}

/** Turn the list into sets the retriever can check per passage. A denied source adds every note with that title. */
export function resolveDeny(list: DenyList, notes: { id: string; title: string }[], masterKey: Uint8Array, hash: Hash): Denied {
  const ids = new Set(notes.map((n) => n.id));
  const noteSet = new Set(list.notes);
  let stale = list.notes.filter((id) => !ids.has(id)).length + list.passages.filter((p) => !ids.has(p.split(':')[0] ?? '')).length;
  if (list.sources.length) {
    const wanted = new Set(list.sources);
    const seen = new Set<string>();
    for (const n of notes) {
      const k = sourceKey(masterKey, n.title, hash);
      if (wanted.has(k)) {
        noteSet.add(n.id);
        seen.add(k);
      }
    }
    stale += list.sources.filter((k) => !seen.has(k)).length;
  }
  const passages = new Set(list.passages);
  return { notes: noteSet, passages, stale, skip: (c) => noteSet.has(c.noteId) || passages.has(passageId(c)) };
}

const field = (kind: DenyKind): keyof Omit<DenyList, 'version'> => (kind === 'passage' ? 'passages' : kind === 'note' ? 'notes' : 'sources');

/** Add one entry. Returns false if it was already there. The list is changed in place. */
export function denyEntry(list: DenyList, kind: DenyKind, value: string): boolean {
  const arr = list[field(kind)];
  if (arr.includes(value)) return false;
  arr.push(value);
  arr.sort();
  return true;
}

/** Remove one entry. Returns false if it was not there. */
export function allowEntry(list: DenyList, kind: DenyKind, value: string): boolean {
  const arr = list[field(kind)];
  const at = arr.indexOf(value);
  if (at < 0) return false;
  arr.splice(at, 1);
  return true;
}

export const denyCount = (list: DenyList): number => list.passages.length + list.notes.length + list.sources.length;

/**
 * What the owner typed after `noai deny`: a passage id, a note id, or a title.
 * `note:`, `passage:` and `source:` force the reading; otherwise the shape and
 * the open vault decide. A title that no note carries yet is still accepted,
 * so a source can be denied before it is imported.
 */
export function classifyDeny(arg: string, notes: { id: string; title: string }[]): { kind: DenyKind; value: string; known: boolean; key?: string } {
  // sourcekey:<hex> names a stored source entry by its key, for removing one whose title no note carries any more.
  const byKey = /^sourcekey:([0-9a-f]{64})$/.exec(arg);
  if (byKey) return { kind: 'source', value: byKey[1]!, key: byKey[1]!, known: false };
  const forced = /^(note|passage|source):(.+)$/s.exec(arg);
  const text = forced ? forced[2]! : arg;
  const want = forced ? (forced[1] as DenyKind) : null;
  if (want === 'note' || (!want && notes.some((n) => n.id === text))) return { kind: 'note', value: text, known: notes.some((n) => n.id === text) };
  if (want === 'passage' || (!want && PASSAGE_ID.test(text))) {
    const m = PASSAGE_ID.exec(text);
    if (!m) throw new Error(`"${text}" is not a passage id. A passage id looks like <note id>:<number>, as the preview prints it.`);
    return { kind: 'passage', value: text, known: notes.some((n) => n.id === m[1]) };
  }
  const norm = normaliseSource(text);
  return { kind: 'source', value: text, known: notes.some((n) => normaliseSource(n.title) === norm) };
}
