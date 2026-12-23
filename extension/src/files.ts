/**
 * What happens to a file between the person attaching it and the website
 * reading it. The file's text is read in the tab, hidden with the same
 * engine and the same table of placeholders as typed text, and the website
 * is handed a plain text copy named <name>.redacted.txt. The original never
 * reaches the page's scripts.
 *
 * Fail closed: a kind of file this module cannot read, a file over the size
 * cap, a scanned PDF with no text layer and a file that will not parse are
 * refused with a notice, never passed through.
 *
 * No DOM here. The content script wraps File objects as FileLike and turns
 * deliveries back into Files; this file is tested with plain objects.
 */
import type { About, Choices, Ui } from './guard.ts';
import type { Hidden, Protected } from './protect.ts';

/** a file larger than this is refused */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** text longer than this is refused: hiding runs on the page's thread, and this much takes about two seconds */
export const MAX_TEXT_CHARS = 250_000;

export type Kind = 'pdf' | 'text' | 'json' | 'docx';

const BY_EXTENSION: Record<string, Kind> = {
  pdf: 'pdf',
  txt: 'text',
  text: 'text',
  md: 'text',
  markdown: 'text',
  csv: 'text',
  tsv: 'text',
  log: 'text',
  json: 'json',
  docx: 'docx',
};

const BY_MIME: Record<string, Kind> = {
  'application/pdf': 'pdf',
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/csv': 'text',
  'application/json': 'json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

export const KINDS_PLAIN = 'PDF, Word (.docx), text, Markdown, CSV and JSON';

/**
 * What kind of file this is, by its extension; the MIME type counts only when
 * there is no extension. A name whose extension is not on the list is refused
 * whatever its type says, so an .xlsx with a text MIME type does not get in.
 */
export function kindOf(name: string, type = ''): Kind | null {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1]?.toLowerCase();
  if (ext !== undefined) return BY_EXTENSION[ext] ?? null;
  return BY_MIME[type.toLowerCase().split(';')[0]?.trim() ?? ''] ?? null;
}

/** report.pdf becomes report.pdf.redacted.txt: the website sees a text file, and the person still sees which file it was */
export function redactedName(name: string): string {
  return `${name.trim() || 'file'}.redacted.txt`;
}

export interface FileLike {
  name: string;
  size: number;
  type: string;
  bytes(): Promise<Uint8Array>;
}

export interface Readers {
  pdf(bytes: Uint8Array): Promise<string>;
  docx(bytes: Uint8Array): Promise<string>;
}

export type Protect = (text: string, note: boolean) => Protected;

export type Why = 'type' | 'size' | 'long' | 'scanned' | 'empty' | 'unreadable';

export interface Refused {
  ok: false;
  name: string;
  why: Why;
  /** shown to the person as is */
  message: string;
}

export interface Redacted {
  ok: true;
  name: string;
  /** the name of the text copy the website gets */
  copy: string;
  kind: Kind;
  /** the text the website gets */
  text: string;
  hidden: Hidden[];
  counts: Record<string, number>;
}

export type Outcome = Redacted | Refused;

const refuse = (name: string, why: Why, message: string): Refused => ({ ok: false, name, why, message });

export const mb = (n: number): string => `${String(Math.round(n / 1024 / 1024))} MB`;

export interface JsonRedacted {
  text: string;
  hidden: Hidden[];
  counts: Record<string, number>;
}

/** unlikely inside a value: a record separator between two line breaks */
const SEP = '\n\u001E\n';

function merge(into: JsonRedacted, p: Protected): void {
  for (const h of p.hidden) if (!into.hidden.some((x) => x.ph === h.ph)) into.hidden.push(h);
  for (const [k, v] of Object.entries(p.counts)) into.counts[k] = (into.counts[k] ?? 0) + v;
}

/**
 * Hide values inside JSON and keep its shape: keys, numbers, booleans and
 * nesting stay, string values are hidden. The strings are hidden in one pass
 * so a name in one field gets the same placeholder in another. Null when the
 * text is not JSON; the caller then treats it as plain text.
 */
export function redactJson(text: string, protect: Protect): JsonRedacted | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const slots: { get(): string; set(v: string): void }[] = [];
  const walk = (node: unknown, set: (v: unknown) => void): void => {
    if (typeof node === 'string') slots.push({ get: () => node, set });
    else if (Array.isArray(node)) node.forEach((item, i) => walk(item, (v) => (node[i] = v)));
    else if (node && typeof node === 'object') {
      const o = node as Record<string, unknown>;
      for (const k of Object.keys(o)) walk(o[k], (v) => (o[k] = v));
    }
  };
  let root = value;
  walk(root, (v) => (root = v));
  const out: JsonRedacted = { text: '', hidden: [], counts: {} };
  if (slots.length > 0) {
    const p = protect(slots.map((s) => s.get()).join(SEP), false);
    const parts = p.text.split(SEP);
    if (parts.length === slots.length) {
      slots.forEach((s, i) => s.set(parts[i] ?? ''));
      merge(out, p);
    } else {
      // a value held the separator itself: hide each one on its own
      for (const s of slots) {
        const one = protect(s.get(), false);
        s.set(one.text);
        merge(out, one);
      }
    }
  }
  out.text = JSON.stringify(root, null, 2);
  return out;
}

const decodeText = (bytes: Uint8Array): string => new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

/** Read one attached file and hide what is in it. Never throws: anything that goes wrong is a refusal. */
export async function redactFile(file: FileLike, protect: Protect, readers: Readers): Promise<Outcome> {
  const { name } = file;
  const kind = kindOf(name, file.type);
  if (!kind) return refuse(name, 'type', `${name} was not attached. NOAI+ cannot read this kind of file, so it cannot check it. It reads ${KINDS_PLAIN}.`);
  if (file.size > MAX_FILE_BYTES) return refuse(name, 'size', `${name} was not attached. It is ${mb(file.size)}; NOAI+ reads files up to ${mb(MAX_FILE_BYTES)}.`);
  let text: string;
  try {
    const bytes = await file.bytes();
    if (bytes.length > MAX_FILE_BYTES) return refuse(name, 'size', `${name} was not attached. It is ${mb(bytes.length)}; NOAI+ reads files up to ${mb(MAX_FILE_BYTES)}.`);
    text = kind === 'pdf' ? await readers.pdf(bytes) : kind === 'docx' ? await readers.docx(bytes) : decodeText(bytes);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return refuse(name, 'unreadable', `${name} was not attached. NOAI+ could not read it (${why}).`);
  }
  if (kind === 'pdf' && text.trim().length === 0) {
    return refuse(name, 'scanned', `${name} was not attached. It is a scanned PDF with no text layer, so NOAI+ cannot see what is in it. Export it as a PDF with text, or type what you need.`);
  }
  if (kind === 'docx' && text.trim().length === 0) return refuse(name, 'empty', `${name} was not attached. NOAI+ found no text in it.`);
  if (text.length > MAX_TEXT_CHARS) {
    return refuse(name, 'long', `${name} was not attached. It holds ${String(text.length)} characters of text; NOAI+ protects up to ${String(MAX_TEXT_CHARS)} in the browser. Split it and attach the parts.`);
  }
  text = text.trimEnd();
  const copy = redactedName(name);
  if (kind === 'json') {
    const r = redactJson(text, protect);
    if (r) return { ok: true, name, copy, kind, text: r.text, hidden: r.hidden, counts: r.counts };
  }
  const p = protect(text, true);
  return { ok: true, name, copy, kind, text: p.text, hidden: p.hidden, counts: p.counts };
}

/** What the website gets for one attached file. */
export interface Delivery {
  /** the file as the website will see it */
  name: string;
  /** its text; empty when the original goes */
  text: string;
  /** set when the person chose to send the original as written */
  original: FileLike | null;
}

export interface FileSent {
  file: string;
  copy: string;
  text: string;
  hidden: Hidden[];
  counts: Record<string, number>;
  asWritten: boolean;
  /** the original, when it was sent as written, so the receipt can hash its bytes */
  original: FileLike | null;
}

export interface FileGuardOptions {
  confirmBeforeSend: boolean;
  allowSendAsWritten: boolean;
}

/**
 * The file hook's decisions. Given the files a person attached, it resolves
 * to what the website may have: text copies with placeholders, the originals
 * when the person chose "as written", or nothing when they cancelled or every
 * file was refused. The panel is the same one the send hook uses.
 */
export class FileGuard {
  private readonly ui: Ui;
  private readonly redact: (file: FileLike) => Promise<Outcome>;
  private readonly record: (sent: FileSent) => void;
  private readonly opts: FileGuardOptions;

  constructor(ui: Ui, redact: (file: FileLike) => Promise<Outcome>, record: (sent: FileSent) => void, opts: FileGuardOptions) {
    this.ui = ui;
    this.redact = redact;
    this.record = record;
    this.opts = opts;
  }

  async handle(files: FileLike[]): Promise<Delivery[]> {
    const outcomes = await Promise.all(
      files.map((f) => this.redact(f).catch((e: unknown) => refuse(f.name, 'unreadable', `${f.name} was not attached. NOAI+ could not read it (${e instanceof Error ? e.message : String(e)}).`))),
    );
    const good = outcomes.filter((o): o is Redacted => o.ok);
    const refused = outcomes.filter((o): o is Refused => !o.ok).map((o) => o.message);
    if (good.length === 0) {
      if (refused.length > 0) this.ui.warn(refused.join('\n\n'));
      return [];
    }
    const hidden: Hidden[] = [];
    for (const g of good) for (const h of g.hidden) if (!hidden.some((x) => x.ph === h.ph)) hidden.push(h);
    const about: About = { files: good.map((g) => ({ name: g.name, copy: g.copy })), refused };
    const copies = (): Delivery[] => {
      for (const g of good) this.record({ file: g.name, copy: g.copy, text: g.text, hidden: g.hidden, counts: g.counts, asWritten: false, original: null });
      return good.map((g) => ({ name: g.copy, text: g.text, original: null }));
    };
    if (hidden.length === 0 || !this.opts.confirmBeforeSend) {
      const out = copies();
      this.ui.notice(hidden, about);
      return out;
    }
    return new Promise<Delivery[]>((resolve) => {
      const choices: Choices = {
        send: () => {
          this.ui.close();
          resolve(copies());
        },
        cancel: () => {
          this.ui.close();
          resolve([]);
        },
      };
      if (this.opts.allowSendAsWritten) {
        choices.asWritten = () => {
          this.ui.close();
          const originals = good.map((g) => files.find((f) => f.name === g.name) ?? null);
          good.forEach((g, i) => this.record({ file: g.name, copy: g.name, text: g.text, hidden: g.hidden, counts: g.counts, asWritten: true, original: originals[i] ?? null }));
          resolve(good.map((g, i) => ({ name: g.name, text: '', original: originals[i] ?? null })));
        };
      }
      this.ui.review(hidden, choices, about);
    });
  }
}
