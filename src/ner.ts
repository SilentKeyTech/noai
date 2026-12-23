/**
 * The model reading: an on-device token classifier that labels each word of a
 * text as part of a person, an organisation, a place or nothing (BIO labels),
 * trained on many languages, Arabic and English among them. It catches the
 * name that is in no list and next to no cue word.
 *
 * The model runs in this process as WebAssembly (onnxruntime-web), like the
 * embedding model in embed.ts, and is read from models/ner/. Its files are
 * fetched once by scripts/fetch-model.ts and must match the SHA-256 pinned in
 * NER_MODEL before a byte of them is executed. Until the hashes are pinned
 * (they are null while no model has been chosen and checked) the reading is
 * off: loadNer returns null and nothing is logged, and the rules and the
 * heuristic reading carry on alone.
 *
 * The pure part, decoding logits into name spans, takes an injected run()
 * so it is tested offline with a fake model. WordPiece and the vocabulary
 * format come from vector.ts; the basic tokenisation here is the cased one a
 * multilingual BERT uses, with the offset of every word kept, so a span maps
 * back to the text as written.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from './crypto.ts';
import type { NameDetector } from './detect.ts';
import { modelDir } from './embed.ts';
import { parseVocab, wordPiece } from './vector.ts';

export const NER_MODEL = {
  name: 'distilbert-base-multilingual-cased-ner-hrl (int8)',
  /** under modelDir() */
  dir: 'ner',
  onnx: 'model.onnx',
  vocab: 'vocab.txt',
  config: 'config.json',
  /** null until pinned: run `npm run model -- --pin` with the files on disk and paste what it prints */
  onnxSha256: null as string | null,
  vocabSha256: null as string | null,
  configSha256: null as string | null,
  maxTokens: 512,
  /** the mean probability of the PER labels over a span, below which it is not a name */
  threshold: 0.6,
};

export type NerModelSpec = typeof NER_MODEL;

/** One forward pass: token ids in, one row of logits per token out, flat [n * labels] or [n][labels]. */
export type NerRun = (tokens: number[]) => Promise<Float32Array | number[][]>;

export interface NerOptions {
  run: NerRun;
  vocab: Map<string, number>;
  /** the label of each output column, in order: O, B-PER, I-PER, B-ORG, ... */
  labels: string[];
  threshold?: number;
  maxTokens?: number;
}

export interface NerSpan {
  from: number;
  to: number;
  text: string;
  /** mean probability of the PER labels over the words of the span */
  score: number;
}

export function nerDir(): string {
  return join(modelDir(), NER_MODEL.dir);
}

/** The labels a model's config.json declares, by column: {"id2label": {"0": "O", "1": "B-PER", ...}}. */
export function labelsFrom(config: unknown): string[] {
  const map = (config as { id2label?: Record<string, unknown> } | null)?.id2label;
  if (!map || typeof map !== 'object') throw new Error('config.json has no id2label');
  const out: string[] = [];
  for (const [k, v] of Object.entries(map)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || typeof v !== 'string') throw new Error(`config.json id2label: bad entry ${k}`);
    out[i] = v;
  }
  for (let i = 0; i < out.length; i++) if (out[i] === undefined) throw new Error(`config.json id2label: no label ${String(i)}`);
  return out;
}

export interface CasedWord {
  text: string;
  from: number;
  to: number;
}

/**
 * BERT basic tokenisation for a cased model: whitespace splits, every
 * punctuation or symbol character is a word of its own, control characters
 * are dropped, letters keep their case and their accents. Offsets are into
 * the text given.
 */
export function casedWords(text: string): CasedWord[] {
  const out: CasedWord[] = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+|[\p{P}\p{S}]/gu)) out.push({ text: m[0], from: m.index, to: m.index + m[0].length });
  return out;
}

function softmax(row: ArrayLike<number>): number[] {
  let max = -Infinity;
  for (let i = 0; i < row.length; i++) max = Math.max(max, row[i]!);
  const e: number[] = [];
  let sum = 0;
  for (let i = 0; i < row.length; i++) {
    const v = Math.exp(row[i]! - max);
    e.push(v);
    sum += v;
  }
  return e.map((v) => v / sum);
}

const hasLetter = (s: string): boolean => /\p{L}/u.test(s);

export class NerDetector implements NameDetector {
  readonly name = 'ner';
  private readonly run: NerRun;
  private readonly vocab: Map<string, number>;
  private readonly labels: string[];
  private readonly threshold: number;
  private readonly maxTokens: number;
  private readonly cls: number;
  private readonly sep: number;

  constructor(opts: NerOptions) {
    this.run = opts.run;
    this.vocab = opts.vocab;
    this.labels = opts.labels;
    this.threshold = opts.threshold ?? NER_MODEL.threshold;
    this.maxTokens = opts.maxTokens ?? NER_MODEL.maxTokens;
    this.cls = opts.vocab.get('[CLS]') ?? 101;
    this.sep = opts.vocab.get('[SEP]') ?? 102;
    if (!this.labels.some((l) => /PER$/.test(l))) throw new Error('the NER label set has no PER label');
  }

  async detect(text: string): Promise<string[]> {
    return (await this.spans(text)).map((s) => s.text);
  }

  /**
   * Every person span above the threshold, with offsets into the text. Words
   * are fed in windows that fit the model; a span never crosses a window.
   * The label of a word is the label of its first piece; a ## continuation
   * never splits a word. B-PER opens a span, I-PER continues one (or opens
   * one when none is open), anything else closes it.
   */
  async spans(text: string): Promise<NerSpan[]> {
    const words = casedWords(text);
    const pieces = words.map((w) => wordPiece(w.text, this.vocab));
    const out: NerSpan[] = [];
    const room = this.maxTokens - 2;
    let start = 0;
    while (start < words.length) {
      let end = start;
      let n = 0;
      while (end < words.length && (end === start || n + pieces[end]!.length <= room)) {
        n += pieces[end]!.length;
        end += 1;
      }
      const ids = [this.cls, ...pieces.slice(start, end).flat().slice(0, room), this.sep];
      const rows = this.rows(await this.run(ids), ids.length);
      // row of the first piece of each word in this window
      let at = 1;
      const perWord: { label: string; p: number }[] = [];
      for (let w = start; w < end; w++) {
        const row = rows[Math.min(at, rows.length - 2)]!;
        let best = 0;
        for (let i = 1; i < row.length; i++) if (row[i]! > row[best]!) best = i;
        perWord.push({ label: this.labels[best] ?? 'O', p: row[best]! });
        at += pieces[w]!.length;
      }
      let open: { first: number; last: number; ps: number[] } | null = null;
      const close = (): void => {
        if (!open) return;
        let { first, last } = open;
        while (first <= last && !hasLetter(words[first]!.text)) first += 1;
        while (last >= first && !hasLetter(words[last]!.text)) last -= 1;
        const score = open.ps.reduce((a, b) => a + b, 0) / open.ps.length;
        if (first <= last && score >= this.threshold) {
          const from = words[first]!.from;
          const to = words[last]!.to;
          out.push({ from, to, text: text.slice(from, to), score });
        }
        open = null;
      };
      for (let k = 0; k < perWord.length; k++) {
        const { label, p } = perWord[k]!;
        const w = start + k;
        if (label === 'B-PER' || (label === 'I-PER' && !open)) {
          close();
          open = { first: w, last: w, ps: [p] };
        } else if (label === 'I-PER' && open) {
          open.last = w;
          open.ps.push(p);
        } else close();
      }
      close();
      start = end;
    }
    return out;
  }

  /** Logits as one softmaxed row per token, whichever shape run() gave them in. */
  private rows(logits: Float32Array | number[][], n: number): number[][] {
    const L = this.labels.length;
    if (Array.isArray(logits)) {
      if (logits.length !== n) throw new Error(`NER model returned ${String(logits.length)} rows for ${String(n)} tokens`);
      return logits.map((r) => softmax(r));
    }
    if (logits.length !== n * L) throw new Error(`NER model returned ${String(logits.length)} values for ${String(n)} tokens and ${String(L)} labels`);
    const out: number[][] = [];
    for (let i = 0; i < n; i++) out.push(softmax(logits.subarray(i * L, (i + 1) * L)));
    return out;
  }
}

type Ort = typeof import('onnxruntime-web');

/**
 * The real model from disk, or null when it is not there, is not pinned, or
 * the runtime is absent. A file that does not match its pinned hash is an
 * error, never run. Nothing is logged either way.
 */
export async function loadNer(dir = nerDir(), spec: NerModelSpec = NER_MODEL): Promise<NerDetector | null> {
  const paths = { onnx: join(dir, spec.onnx), vocab: join(dir, spec.vocab), config: join(dir, spec.config) };
  if (!existsSync(paths.onnx) || !existsSync(paths.vocab) || !existsSync(paths.config)) return null;
  if (!spec.onnxSha256 || !spec.vocabSha256 || !spec.configSha256) return null;

  const onnxBytes = readFileSync(paths.onnx);
  const vocabText = readFileSync(paths.vocab, 'utf8');
  const configText = readFileSync(paths.config, 'utf8');
  if (sha256(onnxBytes) !== spec.onnxSha256 || sha256(vocabText) !== spec.vocabSha256 || sha256(configText) !== spec.configSha256) {
    throw new Error(`The NER model in ${dir} does not match its pinned SHA-256. Refusing to run it.`);
  }
  const labels = labelsFrom(JSON.parse(configText));
  const vocab = parseVocab(vocabText);

  let ort: Ort;
  try {
    ort = await import('onnxruntime-web');
  } catch {
    return null;
  }
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(onnxBytes);

  // One inference at a time: overlapping run() calls on a single-threaded WASM session never settle.
  let queue: Promise<unknown> = Promise.resolve();
  const run: NerRun = (ids) => {
    const next = queue.then(async () => {
      const tensor = (a: number[]) => new ort.Tensor('int64', BigInt64Array.from(a, (x) => BigInt(x)), [1, ids.length]);
      const feeds: Record<string, InstanceType<Ort['Tensor']>> = { input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)) };
      if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = tensor(ids.map(() => 0));
      const out = await session.run(feeds);
      const logits = out[session.outputNames[0] as string] as InstanceType<Ort['Tensor']>;
      return logits.data as Float32Array;
    });
    queue = next.catch(() => undefined);
    return next;
  };
  return new NerDetector({ run, vocab, labels, threshold: spec.threshold, maxTokens: spec.maxTokens });
}
