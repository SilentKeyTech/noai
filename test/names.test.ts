/**
 * The names screen. Each test is one claim: a listed name never reaches the
 * provider in any usual spelling, everyday text is left alone, and the list
 * is sealed on the disk and private to the person who made it. No network.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { GatewayConfig, Transport } from '../src/gate.ts';
import { createGatewayServer, parseTokens } from '../src/gateway-serve.ts';
import { NameBook } from '../src/name-book.ts';
import { redact } from '../src/redact.ts';
import { NameIndex, spellingsFor, whyNotAName } from '../src/spellings.ts';
import { addStaff } from '../src/staff.ts';
import { createVault, openVault } from '../src/vault.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
const PASS = 'a passphrase used only by this test';
const A = 'amal-secret-0123456789abcdef';
const B = 'omar-secret-0123456789abcdef';
const ADMIN = 'an admin password for tests';

async function start() {
  const root = await mkdtemp(join(tmpdir(), 'noai-names-'));
  dirs.push(root);
  const vault = await createVault(root, PASS);
  await addStaff(root, 'boss', 'admin', ADMIN);
  const sent: string[] = [];
  const transport: Transport = async (_url, init) => {
    sent.push(init.body);
    const said = (JSON.parse(init.body) as { messages: { content: string }[] }).messages.at(-1)!.content;
    const body = JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }], usage: null });
    return { ok: true, status: 200, text: async () => body };
  };
  const cfg: GatewayConfig = { root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'm', maxPayloadBytes: 200_000, timeoutMs: 5000 };
  const server = createGatewayServer({ vault, cfg, tokens: parseTokens(`amal:${A},omar:${B}`), transport });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const call = async (method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, cookie: r.headers.get('set-cookie') ?? '', json: (await r.json()) as any };
  };
  const chat = async (content: string, token = B): Promise<string> => (await call('POST', '/v1/chat/completions', token, { messages: [{ role: 'user', content }] })).json.choices[0].message.content as string;
  return { root, vault, sent, call, chat, stop: () => new Promise((ok) => server.close(ok)) };
}

describe('the names screen', () => {
  it('hides a listed name from the provider in every spelling, for everybody, from the next message', async () => {
    const g = await start();
    const r = await g.call('POST', '/v1/names', A, { names: 'رفعة الجعيد\nZorbek Tamarind\n' });
    assert.equal(r.status, 200);
    assert.equal(r.json.added.length, 2);
    assert.ok(r.json.added[1].spellings.length >= 1);
    for (const p of r.json.added as { name: string; spellings: string[] }[]) {
      for (const s of [p.name, ...p.spellings]) {
        const text = `reply: ${s} (today)`;
        assert.equal(await g.chat(text), text, 'the answer has the name as it was typed');
        for (const w of s.split(' ')) assert.ok(!g.sent.at(-1)!.includes(w), `${s} left as ${g.sent.at(-1)!}`);
      }
    }
    // A spelling nobody listed, in lower case, and one inside a sentence with an Arabic prefix.
    await g.chat('please ask zorbak tamareend about the loan');
    assert.ok(!/zorbak|tamareend/.test(g.sent.at(-1)!));
    await g.chat('حول المبلغ لرفعة الجعيد');
    assert.ok(!/رفعة|الجعيد/.test(g.sent.at(-1)!));
    await g.stop();
  });

  it('keeps the list sealed on the disk, and reads it back with the vault', async () => {
    const g = await start();
    await g.call('POST', '/v1/names', A, { names: 'Zorbek Tamarind' });
    await g.stop();
    const file = await readFile(join(g.root, 'names.json'), 'utf8');
    assert.ok(!/zorbek|tamarind|amal/i.test(file));
    const again = new NameBook(await openVault(g.root, PASS), g.root);
    assert.deepEqual((await again.list()).map((n) => [n.name, n.by]), [['Zorbek Tamarind', 'amal']]);
    assert.deepEqual(await again.find(['Zorbak Tamarind paid']), ['Zorbak Tamarind', 'Tamarind']);
  });

  it('shows a person only the names they added, and lets only them or an admin remove one', async () => {
    const g = await start();
    const id = (await g.call('POST', '/v1/names', A, { names: 'Zorbek Tamarind' })).json.added[0].id as string;
    assert.deepEqual((await g.call('GET', '/v1/names', B)).json.names, []);
    assert.equal((await g.call('DELETE', `/v1/names/${id}`, B)).status, 404);
    assert.equal((await g.call('POST', `/v1/names/${id}/spellings`, B, { spelling: 'Zoro' })).status, 404);
    assert.equal((await g.call('GET', '/v1/names', null)).status, 401);
    assert.equal((await g.call('GET', '/admin/api/names', A)).status, 401);
    const { cookie } = await g.call('POST', '/admin/api/login', null, { name: 'boss', password: ADMIN });
    const all = await g.call('GET', '/admin/api/names', null, undefined, { cookie: cookie.split(';')[0]! });
    assert.equal(all.json.names[0].by, 'amal');
    assert.equal((await g.call('POST', '/admin/api/names/remove', null, { id }, { cookie: cookie.split(';')[0]! })).status, 200);
    assert.deepEqual((await g.call('GET', '/v1/names', A)).json.names, []);
    await g.stop();
  });

  it('hides a nickname added by hand, and stops hiding a name that is removed', async () => {
    const g = await start();
    const id = (await g.call('POST', '/v1/names', A, { names: 'Zorbek Tamarind' })).json.added[0].id as string;
    assert.ok((await g.call('POST', `/v1/names/${id}/spellings`, A, { spelling: 'Zoro' })).json.name.spellings.includes('Zoro'));
    await g.chat('Tell Zoro the card is ready');
    assert.ok(!g.sent.at(-1)!.includes('Zoro'));
    assert.equal((await g.call('DELETE', `/v1/names/${id}`, A)).status, 200);
    await g.chat('Tell Zoro the card is ready');
    assert.ok(g.sent.at(-1)!.includes('Zoro'));
    await g.stop();
  });

  it('takes a pasted list, says what it did not keep and why, and adds nobody twice', async () => {
    const g = await start();
    const r = (await g.call('POST', '/v1/names', A, { names: 'Dr. Zorbek Tamarind, مسفر الأحمري؛ the\n0501234567\nZORBEK tamarind' })).json;
    assert.deepEqual(r.added.map((n: { name: string }) => n.name), ['Zorbek Tamarind', 'مسفر الأحمري']);
    assert.deepEqual(r.already, ['ZORBEK tamarind']);
    assert.equal(r.refused.length, 2);
    assert.equal((await g.call('POST', '/v1/names', A, { names: ' \n ' })).status, 400);
    // Two people adding at the same moment both keep their names.
    await Promise.all([g.call('POST', '/v1/names', A, { names: 'Ada Quill' }), g.call('POST', '/v1/names', B, { names: 'Bo Quill' })]);
    assert.equal((await new NameBook(g.vault, g.root).list()).length, 4);
    await g.stop();
  });
});

describe('spellings of one name', () => {
  const NAMES = ['مسفر الأحمري', 'محمد بن عبدالله بن سعد الراجحي', 'Fahad Al-Otaibi', 'عبد الله الشليل', 'Abdul Rahman Al Subaie', 'Maria Santos', 'أبو فهد', 'Li Wei', 'وعد البلوي'];

  it('writes a name in the other script and finds every spelling it shows', () => {
    assert.ok(spellingsFor('مسفر الأحمري').includes('Musfer Al-Ahmari'));
    assert.ok(spellingsFor('Fahad Al-Otaibi').includes('فهد العتيبي'));
    for (const name of NAMES) {
      const also = spellingsFor(name);
      assert.ok(also.length > 0, name);
      const ix = new NameIndex([{ name, also }]);
      for (const s of [name, ...also]) {
        const text = `: ${s} .`;
        assert.equal(redact(text, { people: ix.find([text]) }).text.replace(/\[PERSON_\d\]/g, '').trim(), ':  .', `${name}: ${s}`);
      }
    }
  });

  it('finds spellings it does not show', () => {
    const ix = new NameIndex([{ name: 'مسفر الأحمري' }, { name: 'عبدالرحمن السلمي' }]);
    for (const s of ['Mosfir Alahmary', 'mesfr al ahmaree', 'Musfer bin Al-Ahmari', 'Abdurrahman As-Sulami', 'Abd El Rahman Solami']) assert.ok(ix.find([`ask ${s} today`]).some((f) => f.split(' ').length >= 2), s);
  });

  it('leaves another person, and everyday words that sound alike, readable', () => {
    const ix = new NameIndex([{ name: 'علي سعد' }, { name: 'نور حسن' }, { name: 'مسفر الأحمري' }]);
    assert.deepEqual(ix.find(['She said all sides agreed on the measure for the red car.', 'النور حسن في هذا المكتب والعمل سعيد.', 'Ali went. Saad stayed.', 'Musfer Al-Ghamdi and Khalid Al-Harbi']), []);
  });

  it('will not hide an everyday word because somebody listed it', () => {
    for (const w of ['the', 'bank', 'loan', 'من', 'a', '', '12345678']) assert.ok(whyNotAName(w), w);
    for (const w of ['Zorbek', 'مسفر', 'Will Smith']) assert.equal(whyNotAName(w), null, w);
  });

  it('looks through five thousand names in well under a second', () => {
    const many = Array.from({ length: 5000 }, (_, i) => ({ name: `Name${String.fromCharCode(97 + (i % 26), 97 + ((i / 26) % 26), 97 + ((i / 676) % 26))} Khalid Al-Harbi` }));
    const ix = new NameIndex(many);
    const text = 'Khalid Al-Harbi asked about the loan and the card. '.repeat(400);
    const t = performance.now();
    ix.find([text]);
    assert.ok(performance.now() - t < 1000);
  });
});
