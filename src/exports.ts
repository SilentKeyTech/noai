/**
 * Exports of the company gateway's record, for the people who audit it.
 *
 * Everything here is read from receipts.jsonl, ledger.jsonl and alerts.jsonl
 * and nothing else. Those files hold hashes, counts, names of staff and
 * models, and times. They hold no text of any request or answer, so neither
 * does anything exported from them. Nothing is written.
 *
 *   jsonl    one line per receipt (with its chain entry) and per alert, in time order
 *   syslog   one RFC 5424 line per receipt and per alert, for a SIEM
 *   report   a processing report in Markdown, in the words of the Saudi PDPL
 */
import { hostname } from 'node:os';
import { readLedger, readReceipts, verifyLedger } from './ledger.ts';
import { type Alert, readAlerts } from './policy.ts';
import type { DisclosureReceipt, LedgerEntry, SignedDisclosure } from './types.ts';

export interface ExportFilter {
  /** first day or moment included, YYYY-MM-DD or an ISO time */
  from?: string;
  /** last day included (whole day, YYYY-MM-DD) or last moment (ISO time) */
  to?: string;
  /** only this person's receipts and alerts */
  person?: string;
}

/** "2026-12-01" -> the first moment of that UTC day; a full ISO time is kept as it is. */
const startOf = (s: string): number => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00.000Z`) : Date.parse(s));
/** "2026-12-01" -> the last moment of that UTC day. */
const endOf = (s: string): number => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T00:00:00.000Z`) + 86_400_000 - 1 : Date.parse(s));

/** A filter the user typed, checked. A date that does not parse is an error, not an empty export. */
export function checkFilter(f: ExportFilter): ExportFilter {
  if (f.from !== undefined && Number.isNaN(startOf(f.from))) throw new Error(`"${f.from}" is not a date. Use YYYY-MM-DD.`);
  if (f.to !== undefined && Number.isNaN(endOf(f.to))) throw new Error(`"${f.to}" is not a date. Use YYYY-MM-DD.`);
  return f;
}

const within = (at: string, f: ExportFilter): boolean => {
  const t = Date.parse(at);
  if (f.from !== undefined && !(t >= startOf(f.from))) return false;
  if (f.to !== undefined && !(t <= endOf(f.to))) return false;
  return true;
};

/** A receipt as the record holds it, with where it sits in the chain. */
export interface ReceiptRecord {
  type: 'receipt';
  /** the chain entry's number, or null when the receipt has no entry (the chain is then broken there) */
  seq: number | null;
  entryHash: string | null;
  receipt: DisclosureReceipt;
  signature: string;
}

export interface AlertRecord extends Alert {
  type: 'alert';
}

export type ExportRecord = ReceiptRecord | AlertRecord;

export interface GatewayRecord {
  receipts: SignedDisclosure[];
  entries: LedgerEntry[];
  alerts: Alert[];
}

export async function readRecord(root: string): Promise<GatewayRecord> {
  return { receipts: await readReceipts(root), entries: await readLedger(root), alerts: await readAlerts(root) };
}

/** The receipts and alerts the filter keeps, oldest first, receipts before alerts at the same moment. */
export function selectRecords(record: GatewayRecord, f: ExportFilter = {}): ExportRecord[] {
  checkFilter(f);
  const bySeq = new Map(record.entries.map((e) => [e.receiptId, e]));
  const out: ExportRecord[] = [];
  for (const r of record.receipts) {
    if (r.receipt.kind !== 'noai.disclosure') continue;
    if (f.person !== undefined && r.receipt.client !== f.person) continue;
    if (!within(r.receipt.at, f)) continue;
    const e = bySeq.get(r.receipt.receiptId);
    out.push({ type: 'receipt', seq: e ? e.seq : null, entryHash: e ? e.entryHash : null, receipt: r.receipt, signature: r.signature });
  }
  for (const a of record.alerts) {
    if (f.person !== undefined && a.client !== f.person) continue;
    if (!within(a.at, f)) continue;
    out.push({ type: 'alert', ...a });
  }
  const at = (x: ExportRecord): string => (x.type === 'receipt' ? x.receipt.at : x.at);
  return out.sort((a, b) => at(a).localeCompare(at(b)) || (a.type === b.type ? 0 : a.type === 'receipt' ? -1 : 1));
}

/** One JSON object per line. Each line is self-contained, so a SIEM can take the file as a stream. */
export const toJsonl = (records: ExportRecord[]): string => records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : '');

// RFC 5424. PRI = facility * 8 + severity. Facility 16 is local0; severities: 4 warning, 5 notice, 6 informational.
const FACILITY = 16;
/** The structured-data id. 32473 is the enterprise number IANA reserves for documentation and private use. */
export const SD_ID = 'noai@32473';
const HOST = hostname().split(' ')[0] || '-';

/** An SD-PARAM value: the three characters RFC 5424 escapes, and no line break. */
const sdValue = (v: string | number): string => String(v).replace(/[\\"\]]/g, (c) => `\\${c}`).replace(/[\r\n]/g, ' ');
const sdParam = (k: string, v: string | number): string => `${k}="${sdValue(v)}"`;
/** SD-NAME is 1..32 printable ASCII characters, none of = ] " or space. */
const sdName = (k: string): string => k.replace(/[^\x21-\x7e]|[=\]"]/g, '_').slice(0, 32) || '_';

export interface SyslogOptions {
  /** the HOSTNAME field; this machine's own name unless given */
  host?: string;
  /** the APP-NAME field */
  app?: string;
}

/**
 * One RFC 5424 line per record. No content: the message part repeats the
 * structured data in words. A receipt is informational, a failed call a
 * warning, an alert a notice.
 */
export function toSyslog(records: ExportRecord[], opts: SyslogOptions = {}): string {
  const host = opts.host ?? HOST;
  const app = opts.app ?? 'noai-gateway';
  const lines: string[] = [];
  for (const x of records) {
    if (x.type === 'receipt') {
      const r = x.receipt;
      const kinds = Object.entries(r.redactions).sort(([a], [b]) => a.localeCompare(b));
      const hidden = kinds.reduce((n, [, c]) => n + c, 0);
      const sd = [
        sdParam('receiptId', r.receiptId),
        sdParam('seq', x.seq ?? -1),
        sdParam('client', r.client ?? '-'),
        sdParam('model', r.model),
        sdParam('endpoint', r.endpoint),
        sdParam('route', r.route ?? 'cloud'),
        sdParam('bytes', r.payloadBytes),
        sdParam('payloadHash', r.payloadHash),
        sdParam('outcome', r.outcome ?? 'answered'),
        sdParam('fellBack', r.fellBack ? 'true' : 'false'),
        sdParam('hidden', hidden),
        ...kinds.map(([k, c]) => sdParam(`kind.${sdName(k)}`, c)),
      ];
      const pri = FACILITY * 8 + (r.outcome ? 4 : 6);
      const what = r.outcome ? `failed (${r.outcome})` : 'answered';
      lines.push(`<${String(pri)}>1 ${r.at} ${host} ${app} - disclosure [${SD_ID} ${sd.join(' ')}] ${r.client ?? '-'} sent ${String(r.payloadBytes)} bytes to ${r.model} at ${r.endpoint} (${r.route ?? 'cloud'}), ${String(hidden)} value(s) hidden, ${what}`);
    } else {
      const kinds = Object.entries(x.redactions).sort(([a], [b]) => a.localeCompare(b));
      const sd = [
        sdParam('receiptId', x.receiptId),
        sdParam('client', x.client),
        sdParam('model', x.model),
        sdParam('route', x.route),
        sdParam('bytes', x.payloadBytes),
        sdParam('alertAbove', x.alertAbove),
        ...kinds.map(([k, c]) => sdParam(`kind.${sdName(k)}`, c)),
      ];
      lines.push(`<${String(FACILITY * 8 + 5)}>1 ${x.at} ${host} ${app} - alert [${SD_ID} ${sd.join(' ')}] ${x.client} sent ${String(x.payloadBytes)} bytes, over their alert threshold of ${String(x.alertAbove)}`);
    }
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

/**
 * Each redaction kind as a category of personal data, in the vocabulary of the
 * Saudi Personal Data Protection Law. MEDICAL is sensitive data under the law's
 * definition (health data); the rest is personal data.
 */
export const PDPL_CATEGORIES: Record<string, { category: string; sensitive: boolean }> = {
  PERSON: { category: 'Names of natural persons (identity data)', sensitive: false },
  EMAIL: { category: 'Email addresses (contact data)', sensitive: false },
  PHONE: { category: 'Telephone numbers (contact data)', sensitive: false },
  ADDRESS: { category: 'Postal and national addresses (location data)', sensitive: false },
  ID: { category: 'National ID and iqama numbers (identity documents)', sensitive: false },
  PASSPORT: { category: 'Passport numbers (identity documents)', sensitive: false },
  DOB: { category: 'Dates of birth (identity data)', sensitive: false },
  IBAN: { category: 'Bank account numbers (financial data)', sensitive: false },
  CARD: { category: 'Payment card numbers (financial data)', sensitive: false },
  MEDICAL: { category: 'Health information (sensitive data)', sensitive: true },
  SECRET: { category: 'Passwords, keys and tokens (credentials)', sensitive: false },
  IP: { category: 'IP addresses (online identifiers)', sensitive: false },
  RECORD: { category: 'Record and file numbers (reference data)', sensitive: false },
  COMPANY: { category: 'Names of organisations (business data, may identify a person)', sensitive: false },
  FACILITY: { category: 'Names of facilities and branches (business data)', sensitive: false },
};

export interface ReportOptions {
  /** the controller as named in the report; the company that runs the gateway */
  controller?: string;
  /** when the report was made; now unless given */
  generatedAt?: string;
}

const md = (s: string): string => s.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
const n = (x: number): string => x.toLocaleString('en-US');
const count = <K extends string>(items: Iterable<K>): Map<K, number> => {
  const out = new Map<K, number>();
  for (const k of items) out.set(k, (out.get(k) ?? 0) + 1);
  return out;
};

/**
 * A processing report in Markdown. Every number is derived from the record;
 * the controller's name is the one thing the caller supplies. The chain is
 * verified over the whole record, whatever the filter, because a filtered
 * chain cannot be verified.
 */
export function toReport(record: GatewayRecord, f: ExportFilter = {}, opts: ReportOptions = {}): string {
  const selected = selectRecords(record, f);
  const receipts = selected.filter((x): x is ReceiptRecord => x.type === 'receipt').map((x) => x.receipt);
  const alerts = selected.filter((x): x is AlertRecord => x.type === 'alert');
  const verdict = verifyLedger(record.entries, record.receipts);
  const controller = opts.controller ?? '(not set: pass --controller "Company name")';
  const generated = opts.generatedAt ?? new Date().toISOString();
  const times = receipts.map((r) => r.at).sort();
  const period = f.from || f.to ? `${f.from ?? 'the first receipt'} to ${f.to ?? 'the last receipt'} (UTC)` : times.length ? `${times[0] ?? ''} to ${times[times.length - 1] ?? ''} (the whole record)` : 'no receipts';

  const bytes = receipts.reduce((s, r) => s + r.payloadBytes, 0);
  const failed = receipts.filter((r) => r.outcome).length;
  const local = receipts.filter((r) => r.route === 'local').length;
  const fellBack = receipts.filter((r) => r.fellBack).length;
  const people = count(receipts.map((r) => r.client ?? '(not the gateway)'));
  const models = count(receipts.map((r) => `${r.model} at ${r.endpoint}`));
  const kinds = new Map<string, { values: number; requests: number }>();
  for (const r of receipts) {
    for (const [k, c] of Object.entries(r.redactions)) {
      const k2 = kinds.get(k) ?? { values: 0, requests: 0 };
      k2.values += c;
      k2.requests += 1;
      kinds.set(k, k2);
    }
  }
  const sensitiveRequests = receipts.filter((r) => Object.keys(r.redactions).some((k) => PDPL_CATEGORIES[k]?.sensitive)).length;

  const lines: string[] = [];
  const h = (s: string): void => void lines.push('', s, '');
  lines.push('# Processing report: AI requests through the NOAI+ gateway');
  lines.push('');
  lines.push(`Generated ${generated}. Prepared in the vocabulary of the Saudi Personal Data Protection Law (PDPL). Every figure below is derived from the gateway's signed receipts, its hash chain and its alert log. None of those files holds the text of any request or answer, and neither does this report.`);
  h('## 1. Controller and processor');
  lines.push(`| | |`, `|---|---|`);
  lines.push(`| Controller | ${md(controller)} |`);
  lines.push(`| Processing activity | Staff requests to AI language models, forwarded by the NOAI+ gateway after personal data is replaced with placeholders on the controller's own machine |`);
  lines.push(`| Processors | ${models.size ? [...models.keys()].map(md).join('; ') : 'none in this period'} |`);
  lines.push(`| Period | ${md(period)} |`);
  lines.push(`| Persons filter | ${f.person ? md(f.person) : 'all staff'} |`);
  h('## 2. Processing activity');
  lines.push(`| Measure | Value |`, `|---|---|`);
  lines.push(`| Requests forwarded (receipts) | ${n(receipts.length)} |`);
  lines.push(`| Requests answered | ${n(receipts.length - failed)} |`);
  lines.push(`| Requests that left but failed or timed out | ${n(failed)} |`);
  lines.push(`| Bytes forwarded, after redaction | ${n(bytes)} |`);
  lines.push(`| Sent to the local upstream | ${n(local)} |`);
  lines.push(`| Sent to a cloud upstream | ${n(receipts.length - local)} |`);
  lines.push(`| Answered by the fallback upstream | ${n(fellBack)} |`);
  lines.push(`| Requests that held sensitive data (hidden before sending) | ${n(sensitiveRequests)} |`);
  lines.push(`| Staff members who made requests | ${n(people.size)} |`);
  lines.push(`| Alerts (requests over a person's threshold) | ${n(alerts.length)} |`);
  h('## 3. Categories of personal data');
  lines.push('Counted by the kind of value the gateway recognised and replaced with a placeholder before the request left. A value is counted once per request in which it appears. The model saw the placeholder, not the value.');
  lines.push('');
  lines.push(`| Kind | Category under the PDPL | Values hidden | Requests |`, `|---|---|---|---|`);
  for (const [k, c] of [...kinds].sort(([a], [b]) => a.localeCompare(b))) {
    const cat = PDPL_CATEGORIES[k];
    lines.push(`| ${md(k)} | ${cat ? md(cat.category) + (cat.sensitive ? ' **(sensitive)**' : '') : 'Other recognised value'} | ${n(c.values)} | ${n(c.requests)} |`);
  }
  if (!kinds.size) lines.push('| (none) | No recognised personal data was found in this period | 0 | 0 |');
  lines.push('');
  lines.push('Free text that the gateway does not recognise as one of these kinds is sent as written. The gateway reduces what the processor sees; it does not make the data anonymous.');
  h('## 4. Processing by staff member');
  lines.push(`| Staff member | Requests |`, `|---|---|`);
  for (const [p, c] of [...people].sort(([a], [b]) => a.localeCompare(b))) lines.push(`| ${md(p)} | ${n(c)} |`);
  if (!people.size) lines.push('| (none) | 0 |');
  h('## 5. Retention');
  lines.push('The receipts, the chain and the alert log are append-only files on the machine that runs the gateway. The gateway sets no retention period and deletes nothing. The controller decides how long to keep them under Article 18 of the PDPL and its own retention schedule, and deletes or anonymises them when the purpose ends. The redacted text of each request is kept sealed in the vault, readable only with the vault passphrase; it is not part of this report.');
  h('## 6. Integrity of the record');
  lines.push(`| | |`, `|---|---|`);
  lines.push(`| Chain verified | ${verdict.valid ? 'yes' : '**no**'} |`);
  lines.push(`| Entries in the chain | ${n(verdict.length)} |`);
  lines.push(`| Result | ${md(verdict.reason)} |`);
  if (verdict.brokenAt !== null) lines.push(`| Broken at entry | ${String(verdict.brokenAt)} |`);
  lines.push('');
  lines.push('The chain is verified over the whole record, not only the period above: a filtered chain cannot be verified. A valid chain shows that no receipt was edited, removed from the middle or reordered after it was written. It does not show that nothing was cut from the end; a checkpoint kept elsewhere does that.');
  return lines.join('\n') + '\n';
}
