/**
 * `noai ask --preview`: the redacted passages and prompt on the terminal,
 * numbered, and one question before anything leaves. The answer is y, n,
 * "drop 2,5" or "never 3". drop and never take passages out and ask again;
 * never also writes them to deny.json, so they stay out of every future
 * question. Without a terminal to answer on, the gate refuses: a preview
 * nobody can see is not a preview.
 *
 * The streams are injected so the tests can drive it. Nothing here sends.
 */
import { createInterface } from 'node:readline';
import { GateRefused, type Preview, type PreviewDecision } from './gate.ts';

export interface TerminalPreviewOptions {
  input: NodeJS.ReadableStream;
  output: { write(s: string): unknown };
  /** false when stdin is not a terminal, in which case the gate refuses before anything is shown */
  interactive: boolean;
  /** called with the passage ids the owner marked "never"; the CLI writes them to deny.json */
  never?: (ids: string[]) => Promise<void> | void;
}

export type Answer =
  | { kind: 'send' }
  | { kind: 'refuse' }
  | { kind: 'drop'; numbers: number[] }
  | { kind: 'never'; numbers: number[] }
  | { kind: 'unknown' };

/** One line typed at the prompt. Numbers are as printed, from 1. */
export function parseAnswer(line: string): Answer {
  const s = line.trim().toLowerCase();
  if (s === 'y' || s === 'yes' || s === 'send') return { kind: 'send' };
  if (s === 'n' || s === 'no' || s === 'cancel') return { kind: 'refuse' };
  const m = /^(drop|never)\s+([\d\s,]+)$/.exec(s);
  if (!m) return { kind: 'unknown' };
  const numbers = [...new Set(m[2]!.split(/[\s,]+/).filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!numbers.length) return { kind: 'unknown' };
  return { kind: m[1] as 'drop' | 'never', numbers };
}

const kindsLine = (k: Record<string, number>): string => {
  const parts = Object.entries(k).map(([kind, n]) => `${kind} ${String(n)}`);
  return parts.length ? parts.join(', ') : 'nothing';
};

/** The preview as printed, with the passages still in. */
export function renderPreview(p: Preview, keep: Set<string> = new Set(p.passages.map((x) => x.id))): string {
  const lines = ['--- preview: what would leave this device, as redacted ---'];
  p.passages.forEach((x, i) => {
    if (!keep.has(x.id)) return;
    lines.push(`[${String(i + 1)}] ${x.source}  (${x.id})`);
    for (const l of x.redactedText.split('\n')) lines.push(`    ${l}`);
    lines.push(`    hidden: ${kindsLine(x.kinds)}`);
  });
  if (!p.passages.some((x) => keep.has(x.id))) lines.push('(no passages)');
  lines.push('QUESTION', `    ${p.question}`);
  const n = p.passages.filter((x) => keep.has(x.id)).length;
  lines.push(`${String(n)} passage${n === 1 ? '' : 's'}, hidden across the prompt: ${kindsLine(p.totals.redactions)}`);
  return `${lines.join('\n')}\n`;
}

export const PROMPT = 'Send? y / n / drop 2,5 / never 3: ';

/** Lines from a stream, one at a time, null at the end. */
function lineReader(input: NodeJS.ReadableStream): { next: () => Promise<string | null>; close: () => void } {
  const rl = createInterface({ input, terminal: false });
  const queue: string[] = [];
  const waiting: ((l: string | null) => void)[] = [];
  let ended = false;
  rl.on('line', (l) => {
    const w = waiting.shift();
    if (w) w(l);
    else queue.push(l);
  });
  rl.on('close', () => {
    ended = true;
    for (const w of waiting.splice(0)) w(null);
  });
  const next = (): Promise<string | null> =>
    new Promise((resolve) => {
      const l = queue.shift();
      if (l !== undefined) resolve(l);
      else if (ended) resolve(null);
      else waiting.push(resolve);
    });
  return { next, close: () => rl.close() };
}

export function terminalPreview(o: TerminalPreviewOptions): (p: Preview) => Promise<PreviewDecision> {
  return async (p) => {
    if (!o.interactive) {
      throw new GateRefused('noai ask --preview needs a terminal to ask you on, and stdin is not one, so nobody could approve what leaves. Nothing was sent.');
    }
    const { next, close } = lineReader(o.input);
    const keep = new Set(p.passages.map((x) => x.id));
    o.output.write(renderPreview(p, keep));
    try {
      for (;;) {
        o.output.write(PROMPT);
        const line = await next();
        if (line === null) {
          o.output.write('\n');
          throw new GateRefused('No answer at the preview. Nothing was sent.');
        }
        const a = parseAnswer(line);
        if (a.kind === 'refuse') throw new GateRefused('Refused at the preview. Nothing was sent.');
        if (a.kind === 'send') break;
        if (a.kind === 'unknown') {
          o.output.write('Answer y to send, n to cancel, "drop 2,5" to leave passages out this time, or "never 3" to keep a passage on this device for good.\n');
          continue;
        }
        const ids = a.numbers.map((n) => p.passages[n - 1]?.id).filter((id): id is string => !!id && keep.has(id));
        if (!ids.length) {
          o.output.write('No passage has that number.\n');
          continue;
        }
        for (const id of ids) keep.delete(id);
        if (a.kind === 'never') {
          await o.never?.(ids);
          o.output.write(`${String(ids.length)} passage${ids.length === 1 ? '' : 's'} added to the deny list. ${ids.length === 1 ? 'It' : 'They'} will not be retrieved again.\n`);
        } else {
          o.output.write(`${String(ids.length)} passage${ids.length === 1 ? '' : 's'} dropped for this question.\n`);
        }
        o.output.write(renderPreview(p, keep));
      }
    } finally {
      close();
    }
    return { send: true, drop: p.passages.map((x) => x.id).filter((id) => !keep.has(id)) };
  };
}
