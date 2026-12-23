/**
 * The deny list in the browser: the same shape as deny.json on the desktop,
 * kept as one record in this origin's store, next to the vault. Source titles
 * are kept as keys bound to the vault's master key (core/deny.js), never as
 * text. Read before every question, written by the preview's "never" and the
 * vault panel. Nothing here sends.
 */
import { allowEntry, classifyDeny, denyEntry, emptyDeny, parseDeny, resolveDeny, sourceKey } from './core/deny.js';
import { sha256 } from './wcrypto.js';

const KEY = 'deny';

export async function readDenyList(store) {
  const raw = await store.get(KEY);
  return raw ? parseDeny(JSON.stringify(raw)) : emptyDeny();
}

export const writeDenyList = (store, list) => store.put(KEY, list);

/** The list resolved against this vault, ready for the retriever. */
export async function deniedFor(v, notes) {
  return resolveDeny(await readDenyList(v.store), notes, v.masterKey, sha256);
}

/** The preview's "never": these passage ids stay on this device for good. Returns how many were new. */
export async function denyPassages(store, ids) {
  const list = await readDenyList(store);
  let added = 0;
  for (const id of ids) if (denyEntry(list, 'passage', id)) added++;
  if (added) await writeDenyList(store, list);
  return added;
}

/** A passage id, a note id or a source title, classified against the open vault, denied or allowed again. */
export async function deny(v, notes, arg) {
  const c = classifyDeny(arg, notes);
  const list = await readDenyList(v.store);
  const changed = denyEntry(list, c.kind, c.kind === 'source' ? (c.key ?? sourceKey(v.masterKey, c.value, sha256)) : c.value);
  if (changed) await writeDenyList(v.store, list);
  return { ...c, changed };
}

export async function allow(v, notes, arg) {
  const c = classifyDeny(arg, notes);
  const list = await readDenyList(v.store);
  const changed = allowEntry(list, c.kind, c.kind === 'source' ? (c.key ?? sourceKey(v.masterKey, c.value, sha256)) : c.value);
  if (changed) await writeDenyList(v.store, list);
  return { ...c, changed };
}

/** The list as the owner reads it, titles filled in from the open vault. Each line carries the argument `allow` takes to undo it. */
export function describeDeny(v, list, notes) {
  const byId = new Map(notes.map((n) => [n.id, n.title]));
  const byKey = new Map(notes.map((n) => [sourceKey(v.masterKey, n.title, sha256), n.title]));
  return [
    ...list.notes.map((id) => ({ kind: 'note', value: id, title: byId.get(id) ?? null, undo: `note:${id}` })),
    ...list.passages.map((p) => ({ kind: 'passage', value: p, title: byId.get(p.split(':')[0]) ?? null, undo: `passage:${p}` })),
    ...list.sources.map((k) => ({ kind: 'source', value: k, title: byKey.get(k) ?? null, undo: `sourcekey:${k}` })),
  ];
}
