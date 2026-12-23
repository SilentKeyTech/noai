/**
 * Per-person policy and routing by sensitivity in the company gateway. Real
 * HTTP server on 127.0.0.1, both upstreams replaced by one recording function
 * that tells them apart by URL, the clock injected. No network.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { sha256 } from '../src/crypto.ts';
import { DEFAULT_LOCAL_KINDS, type GatewayConfig, gatewayConfigFromEnv, parseLocalKinds, type StreamTransport, type Transport } from '../src/gate.ts';
import { createGatewayServer, gatewayAccessOf } from '../src/gateway-serve.ts';
import { readLedger, readReceipts, verifyLedger } from '../src/ledger.ts';
import { alertsPath, bytesSent, readAlerts, utcDay } from '../src/policy.ts';
import { accessOf, addStaff, authenticateToken, parseKinds, policyOf, readStaff, setAccess, staffPath } from '../src/staff.ts';
import { main as staffCli, parseExportFlags, parseSetFlags } from '../src/staff-cli.ts';
import { createVault } from '../src/vault.ts';

const dirs: string[] = [];
const servers: Server[] = [];
after(async () => {
  // A test that fails before its own close() must not leave a server up, or the process never ends.
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const CLOUD = 'https://cloud.test/v1';
const LOCAL = 'https://local.test/v1';
const FALLBACK = 'https://backup.test/v1';
const lastUser = (body: string): string => (JSON.parse(body) as { messages: { content: string }[] }).messages.at(-1)?.content ?? '';
const hostOf = (url: string): string => new URL(url).host;

interface Options {
  local?: boolean;
  fallback?: boolean;
  localKinds?: string[];
  /** hosts that answer 500 */
  down?: string[];
}

async function start(o: Options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'noai-policy-'));
  dirs.push(root);
  const vault = await createVault(root, 'a passphrase used only by this test');
  const sent: { host: string; body: string }[] = [];
  const isDown = (url: string): boolean => (o.down ?? []).includes(hostOf(url));
  const transport: Transport = async (url, init) => {
    sent.push({ host: hostOf(url), body: init.body });
    if (isDown(url)) return { ok: false, status: 500, text: async () => '{"error":"down"}' };
    const model = (JSON.parse(init.body) as { model: string }).model;
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model, choices: [{ index: 0, message: { role: 'assistant', content: `You wrote: ${lastUser(init.body)}` }, finish_reason: 'stop' }], usage: null }) };
  };
  const streamTransport: StreamTransport = async (url, init) => {
    sent.push({ host: hostOf(url), body: init.body });
    if (isDown(url)) return { ok: false, status: 500, body: null, text: async () => 'down' };
    const wire = ['You wrote: ', lastUser(init.body)].map((p) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })}\n\n`).join('') + 'data: [DONE]\n\n';
    async function* body(): AsyncGenerator<Uint8Array> {
      const b = Buffer.from(wire);
      for (let i = 0; i < b.length; i += 7) yield b.subarray(i, i + 7);
    }
    return { ok: true, status: 200, body: body(), text: async () => '' };
  };
  const cfg: GatewayConfig = {
    root,
    baseUrl: CLOUD,
    apiKey: 'cloud-key',
    model: 'cloud-model',
    maxPayloadBytes: 200_000,
    timeoutMs: 5000,
    ...(o.local ? { local: { baseUrl: LOCAL, apiKey: '', model: 'local-model' } } : {}),
    ...(o.localKinds ? { localKinds: o.localKinds } : {}),
    ...(o.fallback ? { fallback: { baseUrl: FALLBACK, apiKey: 'backup-key', model: 'backup-model' }, fallbackAfterMs: 400 } : {}),
  };
  // The clock the daily limit is counted by. Tests move it; receipts keep the real time.
  const clock = { now: new Date() };
  const server = createGatewayServer({ vault, cfg, transport, streamTransport, now: () => clock.now });
  servers.push(server);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const call = (path: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) =>
    fetch(base + path, { method: init.method ?? 'GET', headers: { 'content-type': 'application/json', ...init.headers }, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
  const ask = (token: string, content: string, extra: Record<string, unknown> = {}) =>
    call('/v1/chat/completions', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: { messages: [{ role: 'user', content }], ...extra } });
  const person = async (name: string, patch: Parameters<typeof setAccess>[2] = {}) => {
    const { token } = await addStaff(root, name);
    if (Object.keys(patch).length) await setAccess(root, name, patch);
    return token;
  };
  return { root, cfg, sent, clock, call, ask, person, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

type Json = { choices: { message: { content: string } }[]; noai: { receiptId: string; route: string; model: string; redactions: Record<string, number> }; error?: { message: string } };
const json = async (r: Response): Promise<Json> => (await r.json()) as Json;
const text = async (r: Response): Promise<string> => (await json(r)).choices[0]!.message.content;
const message = async (r: Response): Promise<string> => ((await r.json()) as { error: { message: string } }).error.message;

const EMAIL = 'sami@example.com';
const PHONE = '0551234567';
const IBAN = 'SA0380000000608010167519';
const DAY = 86_400_000;

describe('the daily byte limit', () => {
  it('allows a request that lands exactly on the limit, refuses the next one, and sends nothing when refusing', async () => {
    const g = await start();
    const probe = await g.person('probe');
    assert.equal((await g.ask(probe, 'hello')).status, 200);
    const bytes = (await readReceipts(g.root))[0]!.receipt.payloadBytes;
    assert.ok(bytes > 0);

    const token = await g.person('omar', { dailyBytes: bytes * 2 });
    assert.equal((await g.ask(token, 'hello')).status, 200, 'first request, well under');
    assert.equal((await g.ask(token, 'hello')).status, 200, 'second request lands exactly on the limit');
    assert.equal(await bytesSent(g.root, 'omar'), bytes * 2);
    const sentBefore = g.sent.length;
    const r = await g.ask(token, 'hello');
    assert.equal(r.status, 429);
    const m = await message(r);
    assert.match(m, /daily limit/);
    assert.match(m, /Nothing was sent/);
    assert.ok(!m.includes('hello'), 'the refusal repeated the request');
    assert.equal(g.sent.length, sentBefore, 'a refused request reached an upstream');
    assert.equal((await readReceipts(g.root)).filter((x) => x.receipt.client === 'omar').length, 2, 'a refusal was receipted');
    // Streaming is refused the same way, before any event is written.
    const s = await g.ask(token, 'hello', { stream: true });
    assert.equal(s.status, 429);
    assert.equal(g.sent.length, sentBefore);
    await g.close();
  });

  it('refuses a request one byte over the limit, even the first of the day', async () => {
    const g = await start();
    const probe = await g.person('probe');
    await g.ask(probe, 'hello');
    const bytes = (await readReceipts(g.root))[0]!.receipt.payloadBytes;
    const token = await g.person('lina', { dailyBytes: bytes - 1 });
    assert.equal((await g.ask(token, 'hello')).status, 429);
    assert.equal(g.sent.length, 1, 'only the probe reached the upstream');
    const exact = await g.person('noor', { dailyBytes: bytes });
    assert.equal((await g.ask(exact, 'hello')).status, 200, 'exactly the limit is allowed');
    await g.close();
  });

  it('starts again at midnight UTC', async () => {
    const g = await start();
    const probe = await g.person('probe');
    await g.ask(probe, 'hello');
    const bytes = (await readReceipts(g.root))[0]!.receipt.payloadBytes;
    const token = await g.person('omar', { dailyBytes: bytes });
    assert.equal((await g.ask(token, 'hello')).status, 200);
    assert.equal((await g.ask(token, 'hello')).status, 429);
    // Receipts carry the real time, so moving the clock a day on shows a day with nothing counted against it yet.
    g.clock.now = new Date(Date.now() + DAY);
    assert.equal((await g.ask(token, 'hello')).status, 200, 'a new UTC day did not reset the count');
    assert.equal(await bytesSent(g.root, 'omar', utcDay(g.clock.now)), 0, 'the new day counted the old day');
    g.clock.now = new Date();
    assert.equal((await g.ask(token, 'hello')).status, 429, 'back on the first day, still spent');
    assert.equal(await bytesSent(g.root, 'omar'), bytes * 2, 'every request that left counts on the day it left, and refusals do not');
    assert.equal(utcDay('2026-12-23T23:59:59.999Z'), '2026-12-23');
    assert.equal(utcDay('2026-12-24T00:00:00.000Z'), '2026-12-24');
    await g.close();
  });

  it('counts failed calls too, because the bytes left, and counts only this person', async () => {
    const g = await start({ down: ['cloud.test'] });
    const token = await g.person('omar', { dailyBytes: 10_000 });
    const other = await g.person('amal', { dailyBytes: 10_000 });
    assert.equal((await g.ask(token, 'hello')).status, 502);
    assert.equal((await g.ask(other, 'hello')).status, 502);
    const bytes = (await readReceipts(g.root))[0]!.receipt.payloadBytes;
    assert.equal(await bytesSent(g.root, 'omar'), bytes);
    assert.equal(await bytesSent(g.root, 'amal'), bytes);
    assert.equal(await bytesSent(g.root, 'nobody'), 0);
    await g.close();
  });

  it('leaves someone with no limit alone, and keeps the chain valid throughout', async () => {
    const g = await start();
    const token = await g.person('free');
    for (let i = 0; i < 5; i++) assert.equal((await g.ask(token, 'x'.repeat(2000))).status, 200);
    const receipts = await readReceipts(g.root);
    assert.equal(receipts.length, 5);
    assert.equal(verifyLedger(await readLedger(g.root), receipts).valid, true);
    await g.close();
  });
});

describe('blocked kinds', () => {
  it('refuses a request that holds a blocked kind before anything is sent, and lets the others through', async () => {
    const g = await start();
    const token = await g.person('omar', { kindsBlocked: ['IBAN', 'MEDICAL'] });
    const r = await g.ask(token, `Pay the rent to ${IBAN} please`);
    assert.equal(r.status, 403);
    const m = await message(r);
    assert.match(m, /IBAN/);
    assert.match(m, /Nothing was sent/);
    assert.ok(!m.includes(IBAN), 'the refusal repeated the value');
    assert.equal(g.sent.length, 0, 'the upstream was called');
    assert.equal(existsSync(join(g.root, 'receipts.jsonl')), false, 'a refusal was receipted');
    assert.equal((await g.ask(token, `Pay the rent to ${IBAN}`, { stream: true })).status, 403);
    assert.equal(g.sent.length, 0);
    assert.equal((await g.ask(token, `Mail ${EMAIL} about the rent`)).status, 200, 'an email is not blocked for this person');
    assert.equal(g.sent.length, 1);
    await g.close();
  });

  it('is case-insensitive when set and refuses something that is not a kind', async () => {
    const g = await start();
    await g.person('omar', { kindsBlocked: ['iban', ' medical '] });
    assert.deepEqual(policyOf((await readStaff(g.root))[0]).kindsBlocked, ['IBAN', 'MEDICAL']);
    await assert.rejects(setAccess(g.root, 'omar', { kindsBlocked: ['not a kind'] }), /not a redaction kind/);
    assert.deepEqual(parseKinds(['email', 'EMAIL', '']), ['EMAIL']);
    await g.close();
  });
});

describe('reveal kinds', () => {
  it('puts back only the listed kinds for a person whose real values are hidden', async () => {
    const g = await start();
    const token = await g.person('omar', { showReal: false, revealKinds: ['EMAIL'] });
    const t = await text(await g.ask(token, `Mail ${EMAIL} and call ${PHONE}`));
    assert.ok(t.includes(EMAIL), 'the revealed kind came back as a placeholder');
    assert.ok(!t.includes(PHONE), 'a kind not on the list was revealed');
    assert.match(t, /\[PHONE_1\]/);
    assert.ok(!g.sent.some((s) => s.body.includes(EMAIL) || s.body.includes(PHONE)), 'a value left the machine');
    await g.close();
  });

  it('does the same when streaming', async () => {
    const g = await start();
    const token = await g.person('omar', { showReal: false, revealKinds: ['EMAIL'] });
    const body = await (await g.ask(token, `Mail ${EMAIL} and call ${PHONE}`, { stream: true })).text();
    assert.ok(body.includes(EMAIL));
    assert.ok(!body.includes(PHONE));
    assert.match(body, /PHONE_1/);
    await g.close();
  });

  it('changes nothing for someone who sees real values, and with no list hides everything as before', async () => {
    const g = await start();
    const all = await g.person('amal', { revealKinds: ['EMAIL'] });
    assert.ok((await text(await g.ask(all, `Mail ${EMAIL} and call ${PHONE}`))).includes(PHONE), 'showReal true still means everything');
    const none = await g.person('omar', { showReal: false });
    const t = await text(await g.ask(none, `Mail ${EMAIL} and call ${PHONE}`));
    assert.ok(!t.includes(EMAIL) && !t.includes(PHONE));
    await g.close();
  });
});

describe('alerts', () => {
  it('notes a request over the threshold in alerts.jsonl with who, when, bytes, kinds and receipt, and no content', async () => {
    const g = await start();
    const token = await g.person('omar', { alertAbove: 10 });
    const quiet = await g.person('amal', { alertAbove: 1_000_000 });
    const r = await json(await g.ask(token, `Mail ${EMAIL} about the rent`));
    await g.ask(quiet, `Mail ${EMAIL} about the rent`);
    const alerts = await readAlerts(g.root);
    assert.equal(alerts.length, 1, 'the person under their threshold was alerted on too');
    const a = alerts[0]!;
    const receipt = (await readReceipts(g.root)).find((x) => x.receipt.receiptId === r.noai.receiptId)!.receipt;
    assert.equal(a.client, 'omar');
    assert.equal(a.receiptId, receipt.receiptId);
    assert.equal(a.at, receipt.at);
    assert.equal(a.payloadBytes, receipt.payloadBytes);
    assert.equal(a.alertAbove, 10);
    assert.deepEqual(a.redactions, { EMAIL: 1 });
    assert.equal(a.route, 'cloud');
    const raw = await readFile(alertsPath(g.root), 'utf8');
    for (const word of [EMAIL, 'rent', 'Mail', 'messages', 'content']) assert.ok(!raw.includes(word), `"${word}" is in the alerts file`);
    assert.equal(raw.trim().split('\n').length, 1);
    await g.close();
  });

  it('alerts on a streamed request and on a failed one, since the bytes left either way', async () => {
    const g = await start({ down: ['cloud.test'] });
    const token = await g.person('omar', { alertAbove: 0 });
    assert.equal((await g.ask(token, 'hello')).status, 502);
    assert.equal((await g.ask(token, 'hello', { stream: true })).status, 502);
    assert.equal((await readAlerts(g.root)).length, 2);
    await g.close();
  });

  it('writes no alerts file at all for people with no threshold', async () => {
    const g = await start();
    const token = await g.person('omar');
    await g.ask(token, 'x'.repeat(5000));
    assert.equal(existsSync(alertsPath(g.root)), false);
    await g.close();
  });
});

describe('routing by sensitivity', () => {
  it('sends a request with a local kind to the local upstream, under its model, and the receipt says so', async () => {
    const g = await start({ local: true });
    const token = await g.person('omar');
    const r = await json(await g.ask(token, `Pay ${IBAN} for the rent`, { model: 'cloud-model' }));
    assert.equal(r.noai.route, 'local');
    assert.equal(r.noai.model, 'local-model');
    assert.equal(r.choices[0]!.message.content, `You wrote: Pay ${IBAN} for the rent`, 'the real value was not put back');
    assert.deepEqual(g.sent.map((s) => s.host), ['local.test']);
    assert.equal((JSON.parse(g.sent[0]!.body) as { model: string }).model, 'local-model');
    assert.ok(!g.sent[0]!.body.includes(IBAN), 'the IBAN left for the local upstream in clear; it is hidden on every route');
    const receipt = (await readReceipts(g.root))[0]!.receipt;
    assert.equal(receipt.route, 'local');
    assert.equal(receipt.endpoint, 'local.test');
    assert.equal(receipt.model, 'local-model');
    assert.equal(receipt.payloadHash, sha256(g.sent[0]!.body));
    await g.close();
  });

  it('sends everything else to the cloud, with route cloud on the receipt', async () => {
    const g = await start({ local: true });
    const token = await g.person('omar');
    const r = await json(await g.ask(token, `Mail ${EMAIL} about the rent`));
    assert.equal(r.noai.route, 'cloud');
    assert.equal(r.noai.model, 'cloud-model');
    assert.deepEqual(g.sent.map((s) => s.host), ['cloud.test']);
    assert.equal((await readReceipts(g.root))[0]!.receipt.route, 'cloud');
    await g.close();
  });

  it('routes every default local kind local, and a custom list replaces the default', async () => {
    assert.deepEqual([...DEFAULT_LOCAL_KINDS], ['MEDICAL', 'SECRET', 'IBAN', 'CARD', 'ID']);
    const g = await start({ local: true });
    const token = await g.person('omar');
    for (const [content, kind] of [[`ID 1012345678`, 'ID'], [`card 4111 1111 1111 1111`, 'CARD'], [`token github_pat_11ABCDEFG0abcdefghijkl_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6A7b8C9d`, 'SECRET']] as const) {
      const r = await json(await g.ask(token, `Note: ${content}`));
      assert.ok(r.noai.redactions[kind], `${kind} was not found in "${content}"`);
      assert.equal(r.noai.route, 'local', kind);
    }
    await g.close();
    const g2 = await start({ local: true, localKinds: ['EMAIL'] });
    const t2 = await g2.person('omar');
    assert.equal((await json(await g2.ask(t2, `Mail ${EMAIL}`))).noai.route, 'local');
    assert.equal((await json(await g2.ask(t2, `Pay ${IBAN}`))).noai.route, 'cloud', 'the default list still applied');
    await g2.close();
  });

  it('streams through the local route too, naming the local model', async () => {
    const g = await start({ local: true });
    const token = await g.person('omar');
    const body = await (await g.ask(token, `Pay ${IBAN}`, { stream: true })).text();
    assert.ok(body.includes(IBAN), 'the staff member did not get the value back');
    const last = body.split('\n\n').filter((e) => e.startsWith('data: ') && e !== 'data: [DONE]').map((e) => JSON.parse(e.slice(6)) as { model?: string; noai?: { route: string; model: string } }).at(-1)!;
    assert.equal(last.noai!.route, 'local');
    assert.equal(last.noai!.model, 'local-model');
    assert.equal(last.model, 'local-model');
    assert.deepEqual(g.sent.map((s) => s.host), ['local.test']);
    await g.close();
  });

  it('never uses the fallback for a request routed local: a local upstream that is down fails closed', async () => {
    const g = await start({ local: true, fallback: true, down: ['local.test'] });
    const token = await g.person('omar');
    const r = await g.ask(token, `Pay ${IBAN}`);
    assert.equal(r.status, 502);
    assert.doesNotMatch(await message(r), /fallback/);
    const s = await g.ask(token, `Pay ${IBAN}`, { stream: true });
    assert.equal(s.status, 502);
    assert.deepEqual(g.sent.map((x) => x.host), ['local.test', 'local.test'], 'the fallback or the cloud was tried');
    const receipts = await readReceipts(g.root);
    assert.deepEqual(receipts.map((x) => [x.receipt.route, x.receipt.outcome, x.receipt.fellBack]), [['local', 'error', undefined], ['local', 'error', undefined]]);
    // A plain request still falls back from the cloud as before.
    const g2 = await start({ local: true, fallback: true, down: ['cloud.test'] });
    const t2 = await g2.person('omar');
    const j = await json(await g2.ask(t2, `Mail ${EMAIL}`));
    assert.equal(j.noai.model, 'backup-model');
    assert.deepEqual(g2.sent.map((x) => x.host), ['cloud.test', 'backup.test']);
    await g.close();
    await g2.close();
  });

  it('with no local upstream set, a sensitive request goes to the cloud as it always did', async () => {
    const g = await start();
    const token = await g.person('omar');
    const r = await json(await g.ask(token, `Pay ${IBAN}`));
    assert.equal(r.noai.route, 'cloud');
    assert.deepEqual(g.sent.map((s) => s.host), ['cloud.test']);
    await g.close();
  });
});

describe('local only', () => {
  it('sends every request of a local-only person to the local upstream, sensitive or not', async () => {
    const g = await start({ local: true });
    const token = await g.person('omar', { localOnly: true });
    const r = await json(await g.ask(token, 'What is a late fee?', { model: 'cloud-model' }));
    assert.equal(r.noai.route, 'local');
    assert.deepEqual(g.sent.map((s) => s.host), ['local.test']);
    assert.equal((await readReceipts(g.root))[0]!.receipt.route, 'local');
    await g.close();
  });

  it('refuses a local-only person when no local upstream is configured, and sends nothing', async () => {
    const g = await start();
    const token = await g.person('omar', { localOnly: true });
    const r = await g.ask(token, 'hello');
    assert.equal(r.status, 503);
    assert.match(await message(r), /local upstream.*Nothing was sent/);
    assert.equal((await g.ask(token, 'hello', { stream: true })).status, 503);
    assert.equal(g.sent.length, 0);
    assert.equal(existsSync(join(g.root, 'receipts.jsonl')), false);
    await g.close();
  });

  it('never falls back for a local-only person either', async () => {
    const g = await start({ local: true, fallback: true, down: ['local.test'] });
    const token = await g.person('omar', { localOnly: true });
    assert.equal((await g.ask(token, 'hello')).status, 502);
    assert.deepEqual(g.sent.map((s) => s.host), ['local.test']);
    await g.close();
  });
});

describe('policy in staff.json', () => {
  it('reads a staff.json from before policy as having no limits, and the tokens in it still work', async () => {
    const root = await mkdtemp(join(tmpdir(), 'noai-policy-old-'));
    dirs.push(root);
    const token = 'noai_old-token-from-before-policy-0123456789';
    const old = [
      { name: 'amal', role: 'staff', tokenHash: sha256(token), createdAt: '2026-01-01T00:00:00.000Z' },
      { name: 'omar', role: 'staff', access: { paused: false, models: ['m'], showReal: false }, tokenHash: sha256('other'), createdAt: '2026-01-01T00:00:00.000Z' },
      { name: 'boss', role: 'admin', tokenHash: sha256('admin'), password: { salt: 'c2FsdA', hash: 'aGFzaA' }, createdAt: '2026-01-01T00:00:00.000Z', revokedAt: '2026-02-01T00:00:00.000Z' },
    ];
    await writeFile(staffPath(root), JSON.stringify(old, null, 2));
    const list = await readStaff(root);
    assert.equal(list.length, 3);
    const none = { dailyBytes: null, kindsBlocked: [], revealKinds: null, alertAbove: null, localOnly: false };
    for (const s of list) assert.deepEqual(policyOf(s), none, s.name);
    assert.deepEqual(accessOf(list[1]), { paused: false, models: ['m'], showReal: false }, 'the old access fields still read as before');
    const who = await authenticateToken(root, `Bearer ${token}`);
    assert.deepEqual(who, { name: 'amal', role: 'staff', access: { paused: false, models: null, showReal: true }, policy: none });
    assert.deepEqual(gatewayAccessOf(who!.access, who!.policy, () => new Date()), { showReal: true }, 'the gate is told of no limits');
    // Setting one policy field leaves the old fields as they were and the file readable.
    await setAccess(root, 'omar', { dailyBytes: 1000 });
    const after = (await readStaff(root)).find((s) => s.name === 'omar')!;
    assert.deepEqual(after.access, { paused: false, models: ['m'], showReal: false, dailyBytes: 1000 });
  });

  it('changes only the fields given, lifts each limit with null, and refuses bad values', async () => {
    const root = await mkdtemp(join(tmpdir(), 'noai-policy-set-'));
    dirs.push(root);
    await addStaff(root, 'omar');
    await setAccess(root, 'omar', { dailyBytes: 500, kindsBlocked: ['medical'], revealKinds: ['email', 'phone'], alertAbove: 100, localOnly: true });
    const p = () => readStaff(root).then((l) => policyOf(l[0]));
    assert.deepEqual(await p(), { dailyBytes: 500, kindsBlocked: ['MEDICAL'], revealKinds: ['EMAIL', 'PHONE'], alertAbove: 100, localOnly: true });
    await setAccess(root, 'omar', { dailyBytes: null, alertAbove: null });
    assert.deepEqual(await p(), { dailyBytes: null, kindsBlocked: ['MEDICAL'], revealKinds: ['EMAIL', 'PHONE'], alertAbove: null, localOnly: true });
    await setAccess(root, 'omar', { kindsBlocked: [], revealKinds: null, localOnly: false });
    assert.deepEqual(await p(), { dailyBytes: null, kindsBlocked: [], revealKinds: null, alertAbove: null, localOnly: false });
    assert.deepEqual((await readStaff(root))[0]!.access, {}, 'lifted limits leave no field behind');
    await assert.rejects(setAccess(root, 'omar', { dailyBytes: -1 }), /whole number/);
    await assert.rejects(setAccess(root, 'omar', { dailyBytes: 1.5 }), /whole number/);
    await assert.rejects(setAccess(root, 'omar', { alertAbove: Number.NaN }), /whole number/);
    await assert.rejects(setAccess(root, 'omar', { revealKinds: ['e mail'] }), /not a redaction kind/);
    assert.equal(await setAccess(root, 'nobody', { dailyBytes: 1 }), null);
  });

  it('is set and shown through the receipts page, with the same checks', async () => {
    const g = await start({ local: true });
    await addStaff(g.root, 'admin1', 'admin', 'correct horse battery staple');
    const login = await g.call('/admin/api/login', { method: 'POST', body: { name: 'admin1', password: 'correct horse battery staple' } });
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
    const token = await g.person('omar');
    const set = (body: unknown) => g.call('/admin/api/access', { method: 'POST', headers: { cookie }, body });
    const r = await set({ name: 'omar', dailyBytes: 5000, kindsBlocked: ['IBAN'], revealKinds: ['EMAIL'], showReal: false, alertAbove: 10, localOnly: true });
    const rj = (await r.json()) as { policy: unknown };
    assert.equal(r.status, 200, JSON.stringify(rj));
    assert.deepEqual(rj.policy, { dailyBytes: 5000, kindsBlocked: ['IBAN'], revealKinds: ['EMAIL'], alertAbove: 10, localOnly: true });
    const s = (await (await g.call('/admin/api/summary', { headers: { cookie } })).json()) as { staff: { name: string; policy: unknown }[]; localUpstream: unknown; entries: { route: string | null }[] };
    assert.deepEqual(s.staff.find((p) => p.name === 'omar')?.policy, { dailyBytes: 5000, kindsBlocked: ['IBAN'], revealKinds: ['EMAIL'], alertAbove: 10, localOnly: true });
    assert.deepEqual(s.localUpstream, { model: 'local-model', kinds: ['MEDICAL', 'SECRET', 'IBAN', 'CARD', 'ID'] });
    assert.equal((await g.ask(token, `Pay ${IBAN}`)).status, 403, 'the block set from the page did not apply');
    assert.equal((await json(await g.ask(token, 'hello'))).noai.route, 'local', 'local only set from the page did not apply');
    assert.equal((await (await g.call('/admin/api/summary', { headers: { cookie } })).json() as typeof s).entries[0]!.route, 'local', 'the summary does not show the route');
    for (const bad of [{ dailyBytes: 'lots' }, { dailyBytes: -5 }, { alertAbove: 1.5 }, { kindsBlocked: 'IBAN' }, { revealKinds: [1] }, { localOnly: 'yes' }, { kindsBlocked: ['bad kind'] }]) {
      assert.equal((await set({ name: 'omar', ...bad })).status, 400, JSON.stringify(bad));
    }
    assert.equal((await set({ name: 'omar', dailyBytes: null, kindsBlocked: null, revealKinds: null, alertAbove: null, localOnly: false })).status, 200);
    assert.deepEqual(policyOf((await readStaff(g.root)).find((p) => p.name === 'omar')), { dailyBytes: null, kindsBlocked: [], revealKinds: null, alertAbove: null, localOnly: false });
    assert.equal((await g.call('/admin/api/access', { method: 'POST', body: { name: 'omar', dailyBytes: 1 } })).status, 401, 'set without signing in');
    await g.close();
  });
});

describe('the staff command', () => {
  it('turns set flags into a patch, and refuses what it does not understand', () => {
    assert.deepEqual(parseSetFlags(['--daily-bytes', '500000']), { dailyBytes: 500000 });
    assert.deepEqual(parseSetFlags(['--no-daily-limit']), { dailyBytes: null });
    assert.deepEqual(parseSetFlags(['--block-kinds', 'medical,iban']), { kindsBlocked: ['medical', 'iban'] });
    assert.deepEqual(parseSetFlags(['--block-none']), { kindsBlocked: null });
    assert.deepEqual(parseSetFlags(['--reveal-kinds', 'EMAIL']), { revealKinds: ['EMAIL'], showReal: false }, 'a reveal list hides the rest');
    assert.deepEqual(parseSetFlags(['--reveal-kinds', 'EMAIL', '--show-real']), { revealKinds: ['EMAIL'], showReal: true }, 'unless told otherwise');
    assert.deepEqual(parseSetFlags(['--reveal-none']), { revealKinds: null });
    assert.deepEqual(parseSetFlags(['--alert-above', '100000']), { alertAbove: 100000 });
    assert.deepEqual(parseSetFlags(['--no-alert']), { alertAbove: null });
    assert.deepEqual(parseSetFlags(['--local-only']), { localOnly: true });
    assert.deepEqual(parseSetFlags(['--any-route']), { localOnly: false });
    assert.deepEqual(parseSetFlags(['--pause', '--models', 'a,b', '--hide-real', '--daily-bytes', '10', '--local-only']), { paused: true, models: ['a', 'b'], showReal: false, dailyBytes: 10, localOnly: true });
    assert.throws(() => parseSetFlags([]), /Nothing to change/);
    assert.throws(() => parseSetFlags(['--daily-bytes']), /needs a number/);
    assert.throws(() => parseSetFlags(['--daily-bytes', '--pause']), /needs a number/);
    assert.throws(() => parseSetFlags(['--daily-bytes', '10MB']), /whole number/);
    assert.throws(() => parseSetFlags(['--daily-bytes', '-5']), /whole number/);
    assert.throws(() => parseSetFlags(['--block-kinds']), /needs a comma-separated list/);
    assert.throws(() => parseSetFlags(['--daily-bytes', '5', '--no-daily-limit']), /contradict/);
    assert.throws(() => parseSetFlags(['--local-only', '--any-route']), /contradict/);
    assert.throws(() => parseSetFlags(['--pause', '--resume']), /contradict/);
    assert.throws(() => parseSetFlags(['--daily']), /Unknown option --daily/);
    assert.throws(() => parseSetFlags(['--pause', 'extra']), /Unexpected "extra"/);
  });

  it('turns export flags into a filter', () => {
    assert.deepEqual(parseExportFlags([]), { filter: {} });
    assert.deepEqual(parseExportFlags(['--from', '2026-12-01', '--to', '2026-12-31', '--person', 'omar', '--out', 'x.jsonl', '--controller', 'Acme']), { filter: { from: '2026-12-01', to: '2026-12-31', person: 'omar' }, out: 'x.jsonl', controller: 'Acme' });
    assert.throws(() => parseExportFlags(['--from']), /needs a date/);
    assert.throws(() => parseExportFlags(['--since', '2026-01-01']), /Unknown option --since/);
  });

  it('sets, lists and lifts policy on the file through its commands', async () => {
    const root = await mkdtemp(join(tmpdir(), 'noai-policy-cli-'));
    dirs.push(root);
    const out: string[] = [];
    const run = (...argv: string[]) => staffCli(argv, root, (l) => out.push(l), {});
    await run('add', 'omar');
    assert.match(out[1] ?? '', /^Token, shown once: noai_/);
    out.length = 0;
    await run('set', 'omar', '--daily-bytes', '500000', '--block-kinds', 'medical,iban', '--alert-above', '100000', '--local-only', '--reveal-kinds', 'email');
    assert.equal(out[0], 'omar: AI on, all models, sees real EMAIL only, 500000 bytes/day, blocks MEDICAL,IBAN, alert above 100000 bytes, local only. Takes effect on their next call.');
    assert.deepEqual(policyOf((await readStaff(root))[0]), { dailyBytes: 500000, kindsBlocked: ['MEDICAL', 'IBAN'], revealKinds: ['EMAIL'], alertAbove: 100000, localOnly: true });
    out.length = 0;
    await run('list');
    assert.match(out[0] ?? '', /^omar\s+staff\s+active, AI on, all models, sees real EMAIL only, 500000 bytes\/day, blocks MEDICAL,IBAN, alert above 100000 bytes, local only$/);
    out.length = 0;
    await run('set', 'omar', '--no-daily-limit', '--block-none', '--no-alert', '--any-route', '--reveal-none', '--show-real');
    assert.equal(out[0], 'omar: AI on, all models, sees real values. Takes effect on their next call.');
    assert.deepEqual((await readStaff(root))[0]!.access, { showReal: true });
    await assert.rejects(run('set', 'omar', '--daily-bytes', 'lots'), /whole number of bytes/);
    await assert.rejects(run('set', 'omar'), /Nothing to change/);
    await assert.rejects(run('set'), /Who\?/);
    await assert.rejects(run('export', 'csv'), /Which format\?/);
    await assert.rejects(run('frobnicate'), /add <name>/);
    out.length = 0;
    await run('set', 'nobody', '--local-only');
    assert.equal(out[0], 'nobody is not an active person.');
  });
});

describe('local upstream settings', () => {
  const keys = ['NOAI_GATEWAY_LOCAL_UPSTREAM', 'NOAI_GATEWAY_LOCAL_KEY', 'NOAI_GATEWAY_LOCAL_MODEL', 'NOAI_GATEWAY_LOCAL_KINDS', 'NOAI_MODEL'] as const;
  const withEnv = (env: Partial<Record<(typeof keys)[number], string>>, fn: () => void) => {
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, env);
    try {
      fn();
    } finally {
      for (const k of keys) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  };
  it('has no local upstream unless one is set, and then reads key, model and kinds, with the default list', () => {
    withEnv({}, () => {
      const c = gatewayConfigFromEnv('/x');
      assert.equal(c.local, undefined);
      assert.equal(c.localKinds, undefined);
    });
    withEnv({ NOAI_GATEWAY_LOCAL_UPSTREAM: 'http://127.0.0.1:11434/v1', NOAI_MODEL: 'cloud-m' }, () => {
      const c = gatewayConfigFromEnv('/x');
      assert.deepEqual(c.local, { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: '', model: 'cloud-m' }, 'no key is fine for a local server; the model defaults to the main one');
      assert.deepEqual(c.localKinds, ['MEDICAL', 'SECRET', 'IBAN', 'CARD', 'ID']);
    });
    withEnv({ NOAI_GATEWAY_LOCAL_UPSTREAM: 'http://127.0.0.1:11434/v1', NOAI_GATEWAY_LOCAL_KEY: 'k', NOAI_GATEWAY_LOCAL_MODEL: 'llama', NOAI_GATEWAY_LOCAL_KINDS: 'medical, phone,MEDICAL' }, () => {
      const c = gatewayConfigFromEnv('/x');
      assert.deepEqual(c.local, { baseUrl: 'http://127.0.0.1:11434/v1', apiKey: 'k', model: 'llama' });
      assert.deepEqual(c.localKinds, ['MEDICAL', 'PHONE']);
    });
    assert.deepEqual(parseLocalKinds(undefined), [...DEFAULT_LOCAL_KINDS]);
    assert.deepEqual(parseLocalKinds(' , '), [...DEFAULT_LOCAL_KINDS]);
  });
});
