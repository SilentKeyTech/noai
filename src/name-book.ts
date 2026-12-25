/**
 * The names a company wants hidden no matter what: its customers, its staff.
 *
 * The name finder is good at names it can recognise and cannot promise the
 * rest. A listed name is a promise. Somebody enters it once, the other
 * spellings are worked out (src/spellings.ts), and from the next message it is
 * hidden for everybody who uses the gateway.
 *
 * The list is a list of customers, so it is handled as one: each name is
 * sealed under the vault's master key in its own file beside the vault, its id
 * bound in, and nothing readable is on the disk but how many there are and when
 * they were added. Names are never logged and never go on a receipt.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { newId, open as unseal, seal } from './crypto.ts';
import { normToken } from './names.ts';
import { NameIndex, spellingsFor, tidyName, whyNotAName } from './spellings.ts';
import type { Sealed } from './types.ts';
import type { OpenVault } from './vault.ts';

export const MAX_NAMES = 20_000;
/** At most this many lines in one go. A longer list is added in parts. */
export const MAX_AT_ONCE = 1000;
/** Spellings a person may add to one name by hand, on top of the ones worked out. */
const MAX_ADDED = 10;

export interface ListedName {
  id: string;
  name: string;
  /** other spellings, worked out or added by hand */
  spellings: string[];
  /** whose list it is on */
  by: string;
  addedAt: string;
}

/** Something the person can put right, in words for them. */
export class NameBookError extends Error {}

interface SealedName {
  id: string;
  addedAt: string;
  sealed: Sealed;
}

interface BookFile {
  version: 1;
  product: 'noai-names';
  names: SealedName[];
}

export interface Added {
  added: ListedName[];
  /** names that were on the list already, as entered */
  already: string[];
  refused: { line: string; why: string }[];
}

const keyOf = (name: string): string => name.split(' ').map(normToken).join(' ');

export class NameBook {
  private readonly path: string;
  private readonly vault: OpenVault;
  private names: Map<string, ListedName> | null = null;
  private index: NameIndex | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(vault: OpenVault, root: string) {
    this.vault = vault;
    this.path = join(resolve(root), 'names.json');
  }

  private async load(): Promise<Map<string, ListedName>> {
    if (this.names) return this.names;
    const out = new Map<string, ListedName>();
    if (existsSync(this.path)) {
      const file = JSON.parse(await readFile(this.path, 'utf8')) as BookFile;
      if (file.version !== 1 || file.product !== 'noai-names') throw new Error('names.json is not a list of names this build can read.');
      for (const s of file.names) {
        const plain = JSON.parse(unseal(this.vault.masterKey, s.sealed, Buffer.from(s.id, 'utf8')).toString('utf8')) as Pick<ListedName, 'name' | 'spellings' | 'by'>;
        out.set(s.id, { id: s.id, addedAt: s.addedAt, ...plain });
      }
    }
    // Two first calls at once read the same file; the one that finished first is the one kept.
    return (this.names ??= out);
  }

  /** Atomic write: new file, then rename over the old one. What is in memory changes only once the disk has. */
  private async save(names: Map<string, ListedName>): Promise<void> {
    const file: BookFile = {
      version: 1,
      product: 'noai-names',
      names: [...names.values()].map(({ id, addedAt, name, spellings, by }) => ({
        id,
        addedAt,
        sealed: seal(this.vault.masterKey, Buffer.from(JSON.stringify({ name, spellings, by }), 'utf8'), Buffer.from(id, 'utf8')),
      })),
    };
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(`${this.path}.tmp`, `${JSON.stringify(file)}\n`, { mode: 0o600 });
    await rename(`${this.path}.tmp`, this.path);
    this.names = names;
    this.index = null;
  }

  /** One change at a time, so two people adding at once both keep their names. */
  private change<T>(work: (names: Map<string, ListedName>) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => work(new Map(await this.load())));
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Newest first. With `by`, only the names that person added. */
  async list(by?: string): Promise<ListedName[]> {
    const all = [...(await this.load()).values()].reverse();
    return by === undefined ? all : all.filter((n) => n.by === by);
  }

  /** Add names, one on each line. Commas and semicolons separate too, as in a pasted list. */
  add(by: string, text: string): Promise<Added> {
    return this.change(async (names) => {
      const lines = text.split(/[\r\n,;،؛\t]+/).map((l) => l.trim()).filter(Boolean);
      if (lines.length === 0) throw new NameBookError('Write at least one name.');
      if (lines.length > MAX_AT_ONCE) throw new NameBookError(`That is ${String(lines.length)} names. Add up to ${String(MAX_AT_ONCE)} at a time.`);
      const out: Added = { added: [], already: [], refused: [] };
      const have = new Set([...names.values()].map((n) => keyOf(n.name)));
      for (const line of lines) {
        const why = whyNotAName(line);
        if (why) {
          out.refused.push({ line: line.slice(0, 80), why });
          continue;
        }
        const name = tidyName(line);
        if (have.has(keyOf(name))) {
          out.already.push(name);
          continue;
        }
        if (names.size >= MAX_NAMES) throw new NameBookError(`The list is full at ${String(MAX_NAMES)} names.`);
        have.add(keyOf(name));
        const listed: ListedName = { id: newId(), name, spellings: spellingsFor(name), by, addedAt: new Date().toISOString() };
        names.set(listed.id, listed);
        out.added.push(listed);
      }
      if (out.added.length > 0) await this.save(names);
      return out;
    });
  }

  /** Add a spelling or a nickname nobody could work out: Abu Fahad, Hamoudi. */
  addSpelling(id: string, by: string, spelling: string): Promise<ListedName | null> {
    return this.change(async (names) => {
      const n = names.get(id);
      if (!n || n.by !== by) return null;
      const why = whyNotAName(spelling);
      if (why) throw new NameBookError(why);
      const clean = tidyName(spelling);
      if ([n.name, ...n.spellings].some((s) => s.toLowerCase() === clean.toLowerCase())) return n;
      if (n.spellings.length >= spellingsFor(n.name).length + MAX_ADDED) throw new NameBookError(`Up to ${String(MAX_ADDED)} spellings can be added to one name.`);
      const next = { ...n, spellings: [...n.spellings, clean] };
      names.set(id, next);
      await this.save(names);
      return next;
    });
  }

  /** A real delete of the sealed entry. With `by`, only from that person's own list. */
  remove(id: string, by?: string): Promise<boolean> {
    return this.change(async (names) => {
      const n = names.get(id);
      if (!n || (by !== undefined && n.by !== by)) return false;
      names.delete(id);
      await this.save(names);
      return true;
    });
  }

  /** The listed names that are in these texts, as they are written there, ready for redactAll's `people`. */
  async find(texts: string[]): Promise<string[]> {
    const names = await this.load();
    if (names.size === 0) return [];
    this.index ??= new NameIndex([...names.values()].map((n) => ({ name: n.name, also: n.spellings })));
    return this.index.find(texts);
  }
}
