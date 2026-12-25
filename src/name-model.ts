/**
 * Names found from the sentence around them, by a small model on this machine.
 *
 * The lists and the spelling engine know names; this knows what a sentence does
 * with one. "The branch called, Zorvath wants the file" points at a person even
 * though no list holds the word. What it finds is handed to the redactor as
 * known people, so it only ever adds to what the rules hide.
 *
 * Model: decima-pii v0.2.1 (Apache-2.0), int8, about 143 MB, trained by its
 * author on generated messages in Arabic, Persian, Urdu, Turkish and English.
 * It is fetched by `npm run name-model`, never at runtime, and its SHA-256 is
 * checked before it runs. It runs as WebAssembly in this process, like
 * embed.ts, so no text leaves the machine to be read. Without it NOAI works as
 * before, on its lists and rules.
 *
 * It does not read Chinese, Japanese or Korean names; script-names.ts does.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './crypto.ts';
import { modelDir } from './embed.ts';

export const NAME_MODEL = {
  name: 'decima-pii v0.2.1 (int8)',
  onnx: 'decima-pii-int8.onnx',
  onnxSha256: '75d1ddc8cbb2470225aaeef92977ffabb0e6c7aecab5546c986ab36439257e6d',
  tokenizer: 'decima-pii-tokenizer.json',
  tokenizerSha256: '4379fe7f4a7af10b1ac15ffc8ae90f446f92082393699e9dd54b8c3b5ec0abad',
  /** Tokens read at once, the two markers included, and how far each window moves on. */
  atOnce: 256,
  stride: 192,
  /** The least the model must be sure of a name, from 0 to 1. */
  sure: 0.8,
} as const;

/** Places of the labels O, B-PERSON_NAME and I-PERSON_NAME in the model's answer. */
const BEGIN = 1;
const INSIDE = 2;

const SPACE = '▁';

interface Token {
  id: number;
  from: number;
  to: number;
}

export interface Tokenizer {
  /** The tokens of a text, each with the characters it stands for. */
  encode(text: string): Token[];
  bos: number;
  eos: number;
}

interface TokenizerFile {
  added_tokens: { id: number; content: string; special: boolean }[];
  model: { vocab: Record<string, number>; merges: ([string, string] | string)[] };
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The model's own byte pair tokenizer: spaces become ▁, words are split at them, and pairs join in the order they were learned. */
export function readTokenizer(json: string): Tokenizer {
  const file = JSON.parse(json) as TokenizerFile;
  const vocab = new Map(Object.entries(file.model.vocab));
  const rank = new Map<string, number>();
  file.model.merges.forEach((m, i) => rank.set(typeof m === 'string' ? m : `${m[0]} ${m[1]}`, i));
  const added = new Map(file.added_tokens.map((t) => [t.content, t.id]));
  // A marker such as <eos> typed in a message is read as plain text, never as the end of it.
  const plain = file.added_tokens.filter((t) => !t.special).map((t) => t.content).sort((a, b) => b.length - a.length);
  const whole = plain.length ? new RegExp(plain.map(escaped).join('|'), 'g') : null;
  const unknown = vocab.get('<unk>') ?? 0;
  const seen = new Map<string, { id: number; size: number }[]>();
  const utf8 = new TextEncoder();

  const word = (w: string): { id: number; size: number }[] => {
    const hit = seen.get(w);
    if (hit) return hit;
    const parts = [...w];
    for (;;) {
      let best = Infinity;
      let at = -1;
      for (let i = 0; i + 1 < parts.length; i++) {
        const r = rank.get(`${parts[i]!} ${parts[i + 1]!}`);
        if (r !== undefined && r < best) {
          best = r;
          at = i;
        }
      }
      if (at < 0) break;
      parts.splice(at, 2, parts[at]! + parts[at + 1]!);
    }
    const out = parts.flatMap((p) => {
      const id = vocab.get(p);
      if (id !== undefined) return [{ id, size: p.length }];
      // A character the model has no token for is read as its bytes. All of them stand for that one character.
      return [...utf8.encode(p)].map((b) => ({ id: vocab.get(`<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`) ?? unknown, size: -p.length }));
    });
    if (w.length <= 40) {
      if (seen.size > 20_000) seen.clear();
      seen.set(w, out);
    }
    return out;
  };

  const encode = (text: string): Token[] => {
    const out: Token[] = [];
    const stretch = (from: number, to: number): void => {
      if (from >= to) return;
      const s = text.slice(from, to).replaceAll(' ', SPACE);
      // The first word is given the space it would have had inside a sentence.
      const lead = s.startsWith(SPACE) ? 0 : 1;
      const marked = lead ? SPACE + s : s;
      for (const m of marked.matchAll(/▁[^▁]*/g)) {
        // Long unbroken runs, such as a pasted key, are read in pieces so that they stay quick.
        for (let p = 0; p < m[0].length; p += 200) {
          let at = from - lead + m.index + p;
          for (const t of word(m[0].slice(p, p + 200))) {
            const size = Math.abs(t.size);
            out.push({ id: t.id, from: Math.max(from, at), to: Math.max(from, at + size) });
            if (t.size > 0) at += size;
            else if (out.length > 1 && t.size < 0) {
              // The next token moves on once the last byte of this character is out.
              const bytes = utf8.encode(text.slice(at, at + size)).length;
              let run = 0;
              for (let k = out.length - 1; k >= 0 && out[k]!.from === Math.max(from, at) && out[k]!.to === Math.max(from, at + size); k--) run += 1;
              if (run >= bytes) at += size;
            }
          }
        }
      }
    };
    let last = 0;
    if (whole) {
      for (const m of text.matchAll(whole)) {
        stretch(last, m.index);
        out.push({ id: added.get(m[0])!, from: m.index, to: m.index + m[0].length });
        last = m.index + m[0].length;
      }
    }
    stretch(last, text.length);
    return out;
  };
  return { encode, bos: added.get('<bos>') ?? 2, eos: added.get('<eos>') ?? 1 };
}

const LETTER = /[\p{L}\p{M}\p{N}]/u;
/** One letter joined to the front of an Arabic word: and, by, to, so, as. */
const JOINED = /[وبلفك]/;

/** The spans the model marked as people, trimmed to the name, without those that cut a word in half. */
export function nameSpans(text: string, tokens: Token[], sure: number[], begins: boolean[]): { from: number; to: number }[] {
  const raw: { from: number; to: number; sure: number[] }[] = [];
  let open: { from: number; to: number; sure: number[] } | null = null;
  tokens.forEach((t, i) => {
    if (t.from === t.to) return;
    if (sure[i]! <= 0) {
      // A space the model left unmarked between two halves of a name does not end it.
      if (open && !text.slice(t.from, t.to).trim()) return;
      open = null;
      return;
    }
    if (open && !begins[i]) {
      open.to = t.to;
      open.sure.push(sure[i]!);
    } else {
      open = { from: t.from, to: t.to, sure: [sure[i]!] };
      raw.push(open);
    }
  });
  const out: { from: number; to: number }[] = [];
  for (const s of raw) {
    if (Math.max(...s.sure) < NAME_MODEL.sure) continue;
    let { from, to } = s;
    while (from < to && !LETTER.test(text[from]!)) from += 1;
    while (to > from && !LETTER.test(text[to - 1]!)) to -= 1;
    if (to - from < 2 || !/\p{L}/u.test(text.slice(from, to))) continue;
    const before = text[from - 1] ?? '';
    const cutsLeft = LETTER.test(before) && !(JOINED.test(before) && !LETTER.test(text[from - 2] ?? ''));
    if (cutsLeft || LETTER.test(text[to] ?? '')) continue;
    out.push({ from, to });
  }
  return out;
}

export interface NameModel {
  name: string;
  /** The people these texts name, as written in them. */
  find(texts: string[]): Promise<string[]>;
}

type Ort = typeof import('onnxruntime-web');

/** Read results kept, by the hash of the text, so that a long chat is read once and not again at every message. */
const KEPT = 2000;

/**
 * Null when the model is not installed. Files that are there and do not match
 * their hash are an error: a changed model is never run, and never quietly
 * left out.
 */
export async function loadNameModel(dir = modelDir()): Promise<NameModel | null> {
  const onnxPath = join(dir, NAME_MODEL.onnx);
  const tokenizerPath = join(dir, NAME_MODEL.tokenizer);
  if (!existsSync(onnxPath) || !existsSync(tokenizerPath)) return null;
  const onnxBytes = readFileSync(onnxPath);
  const tokenizerBytes = readFileSync(tokenizerPath);
  if (sha256(onnxBytes) !== NAME_MODEL.onnxSha256 || sha256(tokenizerBytes) !== NAME_MODEL.tokenizerSha256) {
    throw new Error(`The name model in ${dir} does not match its pinned SHA-256. Refusing to run it.`);
  }
  const ort: Ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(onnxBytes);
  const tokenizer = readTokenizer(tokenizerBytes.toString('utf8'));

  /** For each token, how sure the model is of a name (0 when it is not one) and whether a name begins there. */
  const read = async (tokens: Token[]): Promise<{ sure: number; begins: boolean }[]> => {
    const ids = [tokenizer.bos, ...tokens.map((t) => t.id), tokenizer.eos];
    const n = ids.length;
    const tensor = (a: number[]) => new ort.Tensor('int64', BigInt64Array.from(a, (x) => BigInt(x)), [1, n]);
    const out = await session.run({ input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)) });
    const logits = out[session.outputNames[0] as string] as InstanceType<Ort['Tensor']>;
    const data = logits.data as Float32Array;
    const labels = logits.dims[2] as number;
    return tokens.map((_, i) => {
      const row = data.subarray((i + 1) * labels, (i + 2) * labels);
      const top = Math.max(...row);
      const sum = row.reduce((a, x) => a + Math.exp(x - top), 0);
      const isName = row[BEGIN] === top || row[INSIDE] === top;
      return { sure: isName ? (Math.exp(row[BEGIN]! - top) + Math.exp(row[INSIDE]! - top)) / sum : 0, begins: row[BEGIN] === top };
    });
  };

  const one = async (text: string): Promise<{ from: number; to: number }[]> => {
    const tokens = tokenizer.encode(text);
    const n = tokens.length;
    const w = NAME_MODEL.atOnce - 2;
    const best = new Array<number>(n).fill(-1);
    const sure = new Array<number>(n).fill(0);
    const begins = new Array<boolean>(n).fill(false);
    const starts = [0];
    while (starts.at(-1)! + w < n) starts.push(Math.min(starts.at(-1)! + NAME_MODEL.stride, n - w));
    // Windows overlap, and each token is judged in the one where it has the most around it.
    for (const s of starts) {
      const part = await read(tokens.slice(s, s + w));
      part.forEach((p, k) => {
        const around = Math.min(k, part.length - 1 - k);
        if (around <= best[s + k]!) return;
        best[s + k] = around;
        sure[s + k] = p.sure;
        begins[s + k] = p.begins;
      });
      // Let the other requests of the gateway through between two windows.
      await new Promise((r) => setImmediate(r));
    }
    return nameSpans(text, tokens, sure, begins);
  };

  const kept = new Map<string, { from: number; to: number }[]>();
  let queue: Promise<unknown> = Promise.resolve();
  const find = async (texts: string[]): Promise<string[]> => {
    const names = new Set<string>();
    for (const text of new Set(texts)) {
      if (!/\p{L}{2}/u.test(text)) continue;
      const key = createHash('sha256').update(text).digest('base64');
      let spans = kept.get(key);
      if (!spans) {
        const turn = queue.then(() => one(text));
        queue = turn.catch(() => undefined);
        spans = await turn;
        if (kept.size >= KEPT) kept.delete(kept.keys().next().value!);
        kept.set(key, spans);
      }
      for (const s of spans) names.add(text.slice(s.from, s.to));
    }
    return [...names];
  };
  return { name: NAME_MODEL.name, find };
}
