/**
 * Exports of the company gateway's record: JSON Lines, syslog and the PDPL
 * processing report. A real gateway on 127.0.0.1 with a recording upstream
 * writes the record; the exports are read from the files it left. No network.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { type ExportRecord, PDPL_CATEGORIES, readRecord, SD_ID, selectRecords, toJsonl, toReport, toSyslog } from '../src/exports.ts';
import type { GatewayConfig, Transport } from '../src/gate.ts';
import { createGatewayServer } from '../src/gateway-serve.ts';
import { readReceipts, receiptsPath } from '../src/ledger.ts';
import { addStaff, setAccess } from '../src/staff.ts';
import { main as staffCli } from '../src/staff-cli.ts';
import { createVault } from '../src/vault.ts';

const dirs: string[] = [];
const servers: Server[] = [];
after(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const PASSWORD = 'correct horse battery staple';
const EMAIL = 'sami@example.com';
const SECRETS = ['sami@example.com', '0551234567', 'SA0380000000608010167519', 'diabetes', 'rent', 'Mail', 'You wrote'];

/**
 * A record with two people, a failed call, a sensitive request and one alert:
 * omar mails about rent (EMAIL), omar's second call fails upstream, amal sends
 * an IBAN and a phone, and amal's medical note trips her alert.
 */
async function record() {
  const root = await mkdtemp(join(tmpdir(), 'noai-exports-'));
  dirs.push(root);
  const vault = await createVault(root, 'a passphrase used only by this test');
  let fail = false;
  const transport: Transport = async (_u, init) => {
    if (fail) return { ok: false, status: 500, text: async () => '{"error":"boom"}' };
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: (JSON.parse(init.body) as { model: string }).model, choices: [{ index: 0, message: { role: 'assistant', content: 'You wrote: ok' }, finish_reason: 'stop' }], usage: null }) };
  };
  const cfg: GatewayConfig = { root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'default-model', maxPayloadBytes: 200_000, timeoutMs: 5000, local: { baseUrl: 'https://local.test/v1', apiKey: '', model: 'local-model' } };
  const server = createGatewayServer({ vault, cfg, transport, controller: 'Acme Trading LLC' });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const call = (path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
    fetch(base + path, { method: init.method ?? 'GET', headers: { 'content-type': 'application/json', ...init.headers }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  const ask = (token: string, content: string) => call('/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: { messages: [{ role: 'user', content }] } });
  const { token: omar } = await addStaff(root, 'omar');
  const { token: amal } = await addStaff(root, 'amal');
  await setAccess(root, 'amal', { alertAbove: 1200 });
  await addStaff(root, 'admin1', 'admin', PASSWORD);
  assert.equal((await ask(omar, `Mail ${EMAIL} about the rent`)).status, 200);
  fail = true;
  assert.equal((await ask(omar, 'What is a late fee?')).status, 502);
  fail = false;
  assert.equal((await ask(amal, 'Pay SA0380000000608010167519 and call 0551234567')).status, 200);
  assert.equal((await ask(amal, `Patient note: diabetes, follow up next week. ${'More detail. '.repeat(100)}`)).status, 200);
  const login = await call('/admin/api/login', { method: 'POST', body: { name: 'admin1', password: PASSWORD } });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { root, call, cookie, receipts: await readReceipts(root) };
}

const noContent = (text: string): void => {
  for (const s of SECRETS) assert.ok(!text.includes(s), `"${s}" is in the export`);
};

describe('selecting records', () => {
  it('keeps every receipt and alert in time order, filtered by person and by day', async () => {
    const g = await record();
    const rec = await readRecord(g.root);
    const all = selectRecords(rec);
    assert.deepEqual(all.map((x) => x.type), ['receipt', 'receipt', 'receipt', 'receipt', 'alert']);
    const times = all.map((x) => (x.type === 'receipt' ? x.receipt.at : x.at));
    assert.deepEqual(times, [...times].sort());
    assert.deepEqual(all.filter((x) => x.type === 'receipt').map((x) => (x as { seq: number }).seq), [0, 1, 2, 3], 'each receipt carries its place in the chain');

    const amal = selectRecords(rec, { person: 'amal' });
    assert.deepEqual(amal.map((x) => x.type), ['receipt', 'receipt', 'alert']);
    assert.ok(amal.every((x) => (x.type === 'receipt' ? x.receipt.client : x.client) === 'amal'));
    assert.deepEqual(selectRecords(rec, { person: 'nobody' }), []);

    const today = new Date().toISOString().slice(0, 10);
    assert.equal(selectRecords(rec, { from: today, to: today }).length, 5, 'a day filter includes the whole day');
    assert.equal(selectRecords(rec, { from: '2030-01-01' }).length, 0);
    assert.equal(selectRecords(rec, { to: '2000-01-01' }).length, 0);
    assert.equal(selectRecords(rec, { from: '2000-01-01', to: '2030-12-31', person: 'omar' }).length, 2);
    assert.throws(() => selectRecords(rec, { from: 'yesterday' }), /not a date/);
    assert.throws(() => selectRecords(rec, { to: '2026-13-45' }), /not a date/);
  });
});

describe('JSON Lines export', () => {
  it('is one self-contained object per line, with the signed receipt, its chain entry or the alert, and no content', async () => {
    const g = await record();
    const text = toJsonl(selectRecords(await readRecord(g.root)));
    noContent(text);
    assert.ok(text.endsWith('\n'));
    const lines = text.trimEnd().split('\n').map((l) => JSON.parse(l) as ExportRecord);
    assert.equal(lines.length, 5);
    const first = lines[0] as { type: string; seq: number; entryHash: string; receipt: { receiptId: string; client: string; redactions: Record<string, number>; payloadHash: string; route: string }; signature: string };
    assert.equal(first.type, 'receipt');
    assert.equal(first.seq, 0);
    assert.match(first.entryHash, /^[0-9a-f]{64}$/);
    assert.equal(first.receipt.client, 'omar');
    assert.deepEqual(first.receipt.redactions, { EMAIL: 1 });
    assert.equal(first.receipt.route, 'cloud');
    assert.equal(first.receipt.receiptId, g.receipts[0]!.receipt.receiptId);
    assert.equal(first.signature, g.receipts[0]!.signature, 'the signature travels with the receipt, so a reader can verify it');
    const failed = lines[1] as { receipt: { outcome?: string } };
    assert.equal(failed.receipt.outcome, 'error');
    const local = lines[2] as { receipt: { route: string; model: string } };
    assert.deepEqual([local.receipt.route, local.receipt.model], ['local', 'local-model'], 'the IBAN request went local');
    const alert = lines[4] as { type: string; client: string; receiptId: string; payloadBytes: number; alertAbove: number; redactions: Record<string, number> };
    assert.equal(alert.type, 'alert');
    assert.equal(alert.client, 'amal');
    assert.equal(alert.receiptId, g.receipts[3]!.receipt.receiptId);
    assert.equal(alert.alertAbove, 1200);
    assert.ok(alert.payloadBytes > 1200);
    assert.ok(alert.redactions.MEDICAL);
    assert.equal(toJsonl([]), '');
  });
});

describe('syslog export', () => {
  const LINE = /^<(\d{1,3})>1 (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z) (\S+) (\S+) - (disclosure|alert) \[noai@32473((?: [\w.]+="(?:[^"\\\]]|\\[\\"\]])*")+)\] (.+)$/;
  const params = (sd: string): Record<string, string> => Object.fromEntries([...sd.matchAll(/ ([\w.]+)="((?:[^"\\\]]|\\[\\"\]])*)"/g)].map((m) => [m[1]!, m[2]!]));

  it('writes one RFC 5424 line per receipt and per alert, with the facts as structured data and no content', async () => {
    const g = await record();
    const text = toSyslog(selectRecords(await readRecord(g.root)), { host: 'gw01' });
    noContent(text);
    const lines = text.trimEnd().split('\n');
    assert.equal(lines.length, 5);
    for (const l of lines) assert.match(l, LINE, l);
    const parsed = lines.map((l) => LINE.exec(l)!);
    assert.deepEqual(parsed.map((m) => m[1]), ['134', '132', '134', '134', '133'], 'informational for an answer, warning for a failure, notice for an alert');
    assert.ok(parsed.every((m) => m[3] === 'gw01' && m[4] === 'noai-gateway'));
    assert.deepEqual(parsed.map((m) => m[5]), ['disclosure', 'disclosure', 'disclosure', 'disclosure', 'alert']);
    assert.equal(SD_ID, 'noai@32473');

    const first = params(parsed[0]![6]!);
    assert.equal(first.receiptId, g.receipts[0]!.receipt.receiptId);
    assert.equal(first.seq, '0');
    assert.equal(first.client, 'omar');
    assert.equal(first.model, 'default-model');
    assert.equal(first.endpoint, 'provider.test');
    assert.equal(first.route, 'cloud');
    assert.equal(first.bytes, String(g.receipts[0]!.receipt.payloadBytes));
    assert.equal(first.payloadHash, g.receipts[0]!.receipt.payloadHash);
    assert.equal(first.outcome, 'answered');
    assert.equal(first.fellBack, 'false');
    assert.equal(first.hidden, '1');
    assert.equal(first['kind.EMAIL'], '1');
    assert.match(parsed[0]![7]!, /^omar sent \d+ bytes to default-model at provider\.test \(cloud\), 1 value\(s\) hidden, answered$/);

    const failed = params(parsed[1]![6]!);
    assert.equal(failed.outcome, 'error');
    assert.match(parsed[1]![7]!, /failed \(error\)$/);
    const local = params(parsed[2]![6]!);
    assert.deepEqual([local.route, local.model, local.endpoint, local['kind.IBAN'], local['kind.PHONE'], local.hidden], ['local', 'local-model', 'local.test', '1', '1', '2']);
    const alert = params(parsed[4]![6]!);
    assert.equal(alert.client, 'amal');
    assert.equal(alert.alertAbove, '1200');
    assert.equal(alert.receiptId, g.receipts[3]!.receipt.receiptId);
    assert.ok(alert['kind.MEDICAL']);
    assert.match(parsed[4]![7]!, /^amal sent \d+ bytes, over their alert threshold of 1200$/);
  });

  it('escapes the three characters RFC 5424 reserves in a value, and uses the machine name unless told otherwise', () => {
    const awkward: ExportRecord = { type: 'alert', at: '2026-12-23T10:00:00.000Z', client: 'o"m]a\\r', receiptId: 'r1', payloadBytes: 5, alertAbove: 1, redactions: { 'WE IRD': 1 }, model: 'm', route: 'cloud' };
    const line = toSyslog([awkward]).trimEnd();
    assert.match(line, LINE, line);
    assert.ok(line.includes('client="o\\"m\\]a\\\\r"'), line);
    assert.ok(line.includes('kind.WE_IRD="1"'), 'a space in a param name');
    assert.match(line, /^<133>1 \S+ \S+ noai-gateway /);
    assert.equal(toSyslog([]), '');
  });
});

describe('PDPL processing report', () => {
  it('names the controller, the processors, the period, the counts, the categories by kind, retention and the chain result', async () => {
    const g = await record();
    const rec = await readRecord(g.root);
    const md = toReport(rec, {}, { controller: 'Acme Trading LLC', generatedAt: '2026-12-23T12:00:00.000Z' });
    noContent(md);
    assert.match(md, /^# Processing report: AI requests through the NOAI\+ gateway\n/);
    assert.match(md, /Generated 2026-12-23T12:00:00\.000Z/);
    assert.match(md, /\| Controller \| Acme Trading LLC \|/);
    assert.match(md, /\| Processors \| .*default-model at provider\.test.*local-model at local\.test.* \|/);
    assert.match(md, /\| Period \| .* \(the whole record\) \|/);
    assert.match(md, /\| Requests forwarded \(receipts\) \| 4 \|/);
    assert.match(md, /\| Requests answered \| 3 \|/);
    assert.match(md, /\| Requests that left but failed or timed out \| 1 \|/);
    assert.match(md, /\| Sent to the local upstream \| 2 \|/);
    assert.match(md, /\| Sent to a cloud upstream \| 2 \|/);
    assert.match(md, /\| Requests that held sensitive data \(hidden before sending\) \| 1 \|/);
    assert.match(md, /\| Staff members who made requests \| 2 \|/);
    assert.match(md, /\| Alerts \(requests over a person's threshold\) \| 1 \|/);
    assert.match(md, /\| EMAIL \| Email addresses \(contact data\) \| 1 \| 1 \|/);
    assert.match(md, /\| IBAN \| Bank account numbers \(financial data\) \| 1 \| 1 \|/);
    assert.match(md, /\| MEDICAL \| Health information \(sensitive data\) \*\*\(sensitive\)\*\* \| \d+ \| 1 \|/);
    assert.match(md, /\| amal \| 2 \|\n\| omar \| 2 \|/);
    assert.match(md, /## 5\. Retention\n\nThe receipts, the chain and the alert log are append-only/);
    assert.match(md, /Article 18 of the PDPL/);
    assert.match(md, /\| Chain verified \| yes \|/);
    assert.match(md, /\| Entries in the chain \| 4 \|/);
    assert.match(md, /\| Result \| All 4 disclosures are intact, signed and in order\. \|/);
    assert.ok(PDPL_CATEGORIES.MEDICAL?.sensitive === true && PDPL_CATEGORIES.EMAIL?.sensitive === false);
  });

  it('counts only the filtered period and person, but verifies the whole chain, and says so when it is broken', async () => {
    const g = await record();
    const rec = await readRecord(g.root);
    const md = toReport(rec, { person: 'omar', from: '2020-01-01' });
    assert.match(md, /\| Period \| 2020-01-01 to the last receipt \(UTC\) \|/);
    assert.match(md, /\| Persons filter \| omar \|/);
    assert.match(md, /\| Requests forwarded \(receipts\) \| 2 \|/);
    assert.match(md, /\| Entries in the chain \| 4 \|/, 'the chain is verified over the whole record');
    assert.match(md, /\| Controller \| \(not set: pass --controller "Company name"\) \|/);

    // Edit one receipt on disk: the report must say the chain no longer verifies.
    const raw = await readFile(receiptsPath(g.root), 'utf8');
    await rm(receiptsPath(g.root));
    const { writeFile } = await import('node:fs/promises');
    await writeFile(receiptsPath(g.root), raw.replace('"client":"omar"', '"client":"omer"'));
    const broken = toReport(await readRecord(g.root));
    assert.match(broken, /\| Chain verified \| \*\*no\*\* \|/);
    assert.match(broken, /\| Broken at entry \| 0 \|/);
    assert.match(broken, /fails its signature/);
    const empty = toReport({ receipts: [], entries: [], alerts: [] });
    assert.match(empty, /\| Period \| no receipts \|/);
    assert.match(empty, /\| \(none\) \| No recognised personal data was found in this period \| 0 \| 0 \|/);
    assert.match(empty, /Nothing has left this device yet/);
  });
});

describe('exports from the receipts page and the staff command', () => {
  it('downloads the three files to a signed-in admin, filtered by the query, and refuses everyone else', async () => {
    const g = await record();
    const get = (path: string, headers: Record<string, string> = { cookie: g.cookie }) => g.call(path, { headers });
    const jsonl = await get('/admin/api/export/receipts.jsonl');
    assert.equal(jsonl.status, 200);
    assert.equal(jsonl.headers.get('content-type'), 'application/x-ndjson');
    assert.match(jsonl.headers.get('content-disposition') ?? '', /attachment; filename="noai-receipts\.jsonl"/);
    const jl = await jsonl.text();
    noContent(jl);
    assert.equal(jl.trimEnd().split('\n').length, 5);
    const amal = await (await get('/admin/api/export/receipts.jsonl?person=amal&from=2020-01-01')).text();
    assert.equal(amal.trimEnd().split('\n').length, 3);
    const log = await get('/admin/api/export/syslog.log?person=omar');
    assert.equal(log.headers.get('content-type'), 'text/plain; charset=utf-8');
    const lines = (await log.text()).trimEnd().split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines.every((l) => /^<13[24]>1 /.test(l) && l.includes('client="omar"')));
    const report = await get('/admin/api/export/report.md?to=2030-01-01');
    assert.equal(report.headers.get('content-type'), 'text/markdown; charset=utf-8');
    const md = await report.text();
    assert.match(md, /\| Controller \| Acme Trading LLC \|/, 'the controller comes from the server options');
    assert.match(md, /\| Period \| the first receipt to 2030-01-01 \(UTC\) \|/);
    noContent(md);
    assert.equal((await get('/admin/api/export/report.md?from=someday')).status, 400);
    assert.equal((await get('/admin/api/export/everything.csv')).status, 404);
    assert.equal((await get('/admin/api/export/receipts.jsonl', {})).status, 401);
    const { token } = await addStaff(g.root, 'lina');
    assert.equal((await get('/admin/api/export/receipts.jsonl', { authorization: `Bearer ${token}` })).status, 401, 'a staff token read the exports');
  });

  it('writes the same files from the command line, to a file or to stdout', async () => {
    const g = await record();
    const out: string[] = [];
    const run = (...argv: string[]) => staffCli(argv, g.root, (l) => out.push(l), { NOAI_CONTROLLER: 'Acme from env' });
    const dir = await mkdtemp(join(tmpdir(), 'noai-exports-out-'));
    dirs.push(dir);
    await run('export', 'jsonl', '--out', join(dir, 'all.jsonl'));
    assert.equal(out[0], `5 record(s) written to ${join(dir, 'all.jsonl')}.`);
    assert.equal((await readFile(join(dir, 'all.jsonl'), 'utf8')).trimEnd().split('\n').length, 5);
    await run('export', 'syslog', '--person', 'amal', '--out', join(dir, 'amal.log'));
    const log = await readFile(join(dir, 'amal.log'), 'utf8');
    assert.equal(log.trimEnd().split('\n').length, 3);
    noContent(log);
    await run('export', 'report', '--from', '2020-01-01', '--to', '2030-01-01', '--out', join(dir, 'report.md'));
    const md = await readFile(join(dir, 'report.md'), 'utf8');
    assert.match(md, /\| Controller \| Acme from env \|/, 'NOAI_CONTROLLER names the controller when no flag does');
    assert.match(md, /\| Period \| 2020-01-01 to 2030-01-01 \(UTC\) \|/);
    await run('export', 'report', '--controller', 'Named on the line', '--out', join(dir, 'report2.md'));
    assert.match(await readFile(join(dir, 'report2.md'), 'utf8'), /\| Controller \| Named on the line \|/);
    await assert.rejects(run('export', 'jsonl', '--from', 'yesterday'), /not a date/);
    await assert.rejects(run('export', 'pdf'), /Which format\?/);
  });
});
