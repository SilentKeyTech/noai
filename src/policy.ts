/**
 * What the company gateway counts and notes for its per-person policy.
 *
 * The daily limit is counted from receipts.jsonl, which already says who sent
 * how many bytes and when. Nothing new is stored for it. The file is read once
 * and then only from where the last read stopped: receipts are append-only, so
 * the bytes before that point do not change. A file that got shorter is read
 * again from the start.
 *
 * alerts.jsonl is the one file this module adds. A line says who sent a request
 * bigger than their alert threshold, when, how many bytes, what kinds of value
 * were hidden and which receipt it was. Never any text of the request.
 */
import { existsSync } from 'node:fs';
import { appendFile, mkdir, open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const alertsPath = (root: string): string => join(root, 'alerts.jsonl');

/** The UTC day a moment falls on, as YYYY-MM-DD. Days turn over at midnight UTC everywhere. */
export const utcDay = (at: Date | string | number = new Date()): string => new Date(at).toISOString().slice(0, 10);

interface Usage {
  /** bytes of the receipts file already counted */
  offset: number;
  /** day -> client -> bytes on the receipts already read */
  days: Map<string, Map<string, number>>;
  /** client -> bytes of requests under way, counted until their receipt is written */
  inFlight: Map<string, number>;
}

const usage = new Map<string, Usage>();

const usageOf = (root: string): Usage => {
  let u = usage.get(root);
  if (!u) {
    u = { offset: 0, days: new Map(), inFlight: new Map() };
    usage.set(root, u);
  }
  return u;
};

/** Add what the receipts file has gained since the last read. */
async function refresh(root: string): Promise<Usage> {
  const u = usageOf(root);
  const path = join(root, 'receipts.jsonl');
  if (!existsSync(path)) {
    u.offset = 0;
    u.days.clear();
    return u;
  }
  const { size } = await stat(path);
  if (size < u.offset) {
    u.offset = 0;
    u.days.clear();
  }
  if (size === u.offset) return u;
  const fh = await open(path, 'r');
  let text: string;
  try {
    const buf = Buffer.alloc(size - u.offset);
    await fh.read(buf, 0, buf.length, u.offset);
    text = buf.toString('utf8');
  } finally {
    await fh.close();
  }
  // Only whole lines count. A line still being written is read next time, from its start.
  const end = text.lastIndexOf('\n');
  if (end < 0) return u;
  for (const line of text.slice(0, end).split('\n')) {
    if (!line.trim()) continue;
    let parsed: { receipt?: { kind?: unknown; client?: unknown; at?: unknown; payloadBytes?: unknown } };
    try {
      parsed = JSON.parse(line) as typeof parsed;
    } catch {
      continue;
    }
    const r = parsed?.receipt;
    if (!r || r.kind !== 'noai.disclosure' || typeof r.client !== 'string' || typeof r.at !== 'string' || typeof r.payloadBytes !== 'number') continue;
    const day = utcDay(r.at);
    if (day === 'Invalid Date') continue;
    let clients = u.days.get(day);
    if (!clients) {
      clients = new Map();
      u.days.set(day, clients);
    }
    clients.set(r.client, (clients.get(r.client) ?? 0) + r.payloadBytes);
  }
  u.offset += Buffer.byteLength(text.slice(0, end + 1), 'utf8');
  return u;
}

/**
 * How many bytes `client` has sent through this gateway on `day`, from the
 * receipts, plus the bytes of their requests under way right now. Failed and
 * timed-out calls count: the bytes left.
 */
export async function bytesSent(root: string, client: string, day: string = utcDay()): Promise<number> {
  const u = await refresh(root);
  return (u.days.get(day)?.get(client) ?? 0) + (day === utcDay() ? (u.inFlight.get(client) ?? 0) : 0);
}

/**
 * Count a request's bytes against the person until its receipt is on disk, so
 * two requests sent at once cannot both squeeze under the limit. Returns the
 * function that lets them go; call it once the receipt is written.
 */
export function reserveBytes(root: string, client: string, bytes: number): () => void {
  const u = usageOf(root);
  u.inFlight.set(client, (u.inFlight.get(client) ?? 0) + bytes);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (u.inFlight.get(client) ?? 0) - bytes;
    if (left > 0) u.inFlight.set(client, left);
    else u.inFlight.delete(client);
  };
}

/** Forget what was read, so the next check reads the file again. For tests, and after a file is replaced. */
export function forgetUsage(root?: string): void {
  if (root === undefined) usage.clear();
  else usage.delete(root);
}

/** One line of alerts.jsonl. Who, when, how much and what kinds: never a word of the request. */
export interface Alert {
  at: string;
  client: string;
  receiptId: string;
  payloadBytes: number;
  /** the threshold the request went over */
  alertAbove: number;
  /** how many values of each kind were hidden before sending */
  redactions: Record<string, number>;
  model: string;
  route: 'cloud' | 'local';
}

const isAlert = (x: unknown): x is Alert => {
  const a = x as Alert | null;
  return !!a && typeof a === 'object' && typeof a.at === 'string' && typeof a.client === 'string' && typeof a.receiptId === 'string' && typeof a.payloadBytes === 'number';
};

export async function appendAlert(root: string, alert: Alert): Promise<void> {
  await mkdir(root, { recursive: true });
  await appendFile(alertsPath(root), `${JSON.stringify(alert)}\n`, { mode: 0o600 });
}

/** Every alert, oldest first. A line that is not an alert is left out. */
export async function readAlerts(root: string): Promise<Alert[]> {
  const p = alertsPath(root);
  if (!existsSync(p)) return [];
  const out: Alert[] = [];
  for (const line of (await readFile(p, 'utf8')).split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (isAlert(parsed)) out.push(parsed);
    } catch {
      // a damaged line is skipped; alerts are notes, not the record
    }
  }
  return out;
}
