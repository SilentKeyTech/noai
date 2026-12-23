/**
 * deny.json, next to vault.json. Read on every question, written only by
 * `noai deny`, `noai allow`, a "never" at the preview, or the local server.
 * The vault file itself is not touched: the list is its own small file, so
 * a vault from before this feature opens unchanged.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { sha256 } from './crypto.ts';
import { allowEntry, classifyDeny, type DenyKind, type DenyList, denyEntry, emptyDeny, parseDeny, resolveDeny, sourceKey } from './deny.ts';
import type { OpenVault } from './vault.ts';
import { readNotes } from './vault.ts';

export const denyPathFor = (root: string): string => join(resolve(root), 'deny.json');

/** No file means an empty list. A damaged file is an error the owner sees, not a list that silently allows everything. */
export async function readDenyList(root: string): Promise<DenyList> {
  const path = denyPathFor(root);
  if (!existsSync(path)) return emptyDeny();
  return parseDeny(await readFile(path, 'utf8'));
}

/** Atomic write, like the vault: new file, then rename over the old one. */
export async function writeDenyList(root: string, list: DenyList): Promise<void> {
  const path = denyPathFor(root);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${String(process.pid)}.tmp`;
  await writeFile(tmp, `${JSON.stringify(list, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, path);
}

const hashBytes = (b: Uint8Array): string => sha256(Buffer.from(b));

/** The deny list resolved against this vault, ready for the retriever. */
export async function deniedFor(v: OpenVault, root: string, notes = readNotes(v)): Promise<ReturnType<typeof resolveDeny>> {
  return resolveDeny(await readDenyList(root), notes, v.masterKey, hashBytes);
}

export interface DenyChange {
  kind: DenyKind;
  /** the id, or the title as typed */
  value: string;
  /** whether anything in the vault matches it today */
  known: boolean;
  changed: boolean;
}

/** `noai deny <id|source>`: what the owner typed, classified against the open vault, added to the file. */
export async function deny(v: OpenVault, root: string, arg: string): Promise<DenyChange> {
  const c = classifyDeny(arg, readNotes(v));
  const list = await readDenyList(root);
  const changed = denyEntry(list, c.kind, c.kind === 'source' ? (c.key ?? sourceKey(v.masterKey, c.value, hashBytes)) : c.value);
  if (changed) await writeDenyList(root, list);
  return { ...c, changed };
}

/** `noai allow <id|source>`: the reverse. */
export async function allow(v: OpenVault, root: string, arg: string): Promise<DenyChange> {
  const c = classifyDeny(arg, readNotes(v));
  const list = await readDenyList(root);
  const changed = allowEntry(list, c.kind, c.kind === 'source' ? (c.key ?? sourceKey(v.masterKey, c.value, hashBytes)) : c.value);
  if (changed) await writeDenyList(root, list);
  return { ...c, changed };
}

/** Deny these passage ids, as the preview's "never" does. Returns how many were new. */
export async function denyPassages(root: string, ids: string[]): Promise<number> {
  const list = await readDenyList(root);
  let added = 0;
  for (const id of ids) if (denyEntry(list, 'passage', id)) added++;
  if (added) await writeDenyList(root, list);
  return added;
}

export interface DenyLine {
  kind: DenyKind;
  /** the stored value: an id, or a source key */
  value: string;
  /** what it points at in the open vault: a title, or null for an entry that matches nothing now */
  title: string | null;
}

/** The list as the owner reads it, with titles filled in from the open vault. */
export function describeDeny(v: OpenVault, list: DenyList): DenyLine[] {
  const notes = readNotes(v);
  const byId = new Map(notes.map((n) => [n.id, n.title]));
  const byKey = new Map(notes.map((n) => [sourceKey(v.masterKey, n.title, hashBytes), n.title]));
  return [
    ...list.notes.map((id): DenyLine => ({ kind: 'note', value: id, title: byId.get(id) ?? null })),
    ...list.passages.map((p): DenyLine => ({ kind: 'passage', value: p, title: byId.get(p.split(':')[0] ?? '') ?? null })),
    ...list.sources.map((k): DenyLine => ({ kind: 'source', value: k, title: byKey.get(k) ?? null })),
  ];
}
