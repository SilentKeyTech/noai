/**
 * The preview and the deny list: what the owner is shown before anything
 * leaves, what they can refuse or drop, what never reaches the preview at
 * all, and the CLI that asks on the terminal. Offline; fake transports.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { after, describe, it } from 'node:test';
import { ask } from '../src/agent.ts';
import { classifyDeny, denyEntry, emptyDeny, parseDeny, passageId, resolveDeny, sourceKey } from '../src/deny.ts';
import { allow, deniedFor, deny, denyPassages, denyPathFor, describeDeny, readDenyList, writeDenyList } from '../src/deny-file.ts';
import { type GateConfig, GateRefused, kindsIn, type Preview, type Transport } from '../src/gate.ts';
import { readLedger } from '../src/ledger.ts';
import { parseAnswer, renderPreview, terminalPreview } from '../src/preview-cli.ts';
import { Bm25Retriever } from '../src/retrieve.ts';
import { addNote, createVault, readNotes } from '../src/vault.ts';

process.env.NOAI_MODEL_DIR = join(tmpdir(), 'noai-no-model-here');

const dirs: string[] = [];
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'noai-preview-'));
  dirs.push(d);
  return d;
}
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const PASS = 'correct horse battery staple';
const cfg = (root: string): GateConfig => ({ root, baseUrl: 'https://api.tokenfactory.nebius.com/v1', apiKey: 'test-key', model: 'nvidia/Nemotron-3.5-Super-VL', maxPayloadBytes: 8000, maxTokens: 4096 });

function fakeNebius(reply: string): { transport: Transport; sent: string[] } {
  const sent: string[] = [];
  const transport: Transport = async (_url, init) => {
    sent.push(init.body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  };
  return { transport, sent };
}

/** Two notes that both match a question about Sami's birthday and the lawyer's email; the lawyer ranks first. */
async function vaultWithTwo(root: string) {
  const v = await createVault(root, PASS);
  const family = await addNote(v, 'Family', 'Sami birthday is 22 November. Sami number +961 70 123 456.');
  const lawyer = await addNote(v, 'Lawyer', 'Sami Haddad case file with the lawyer. Email karim@lawfirm.example, fee 850 USD.');
  return { v, family, lawyer };
}

describe('P1 the preview hook in the gate', () => {
  it('P1.1 is shown redacted text only, with ids and kinds, and a yes sends exactly what it saw', async () => {
    const root = await tmp();
    const { v } = await vaultWithTwo(root);
    const { transport, sent } = fakeNebius('22 November. [P1]');
    let seen: Preview | null = null;
    const r = await ask(v, cfg(root), 'When is Sami birthday and the lawyer email?', 3, transport, null, null, {
      preview: (p) => {
        seen = p;
        return true;
      },
    });
    assert.ok(seen, 'the hook was not called');
    const p = seen as Preview;
    const all = JSON.stringify(p);
    for (const raw of ['123 456', 'karim@', 'Sami', 'Haddad']) assert.ok(!all.includes(raw), `${raw} reached the preview unredacted`);
    assert.equal(p.passages.length, 2);
    assert.match(p.passages[0]!.id, /^[A-Za-z0-9_-]{12}:\d+$/);
    assert.deepEqual(new Set(p.passages.map((x) => x.source)), new Set(['Family', 'Lawyer']));
    const kinds = Object.assign({}, ...p.passages.map((x) => x.kinds)) as Record<string, number>;
    assert.ok(kinds.PHONE === 1 && kinds.EMAIL === 1 && kinds.PERSON, JSON.stringify(kinds));
    assert.equal(p.totals.passages, 2);
    assert.deepEqual(p.totals.redactions, r.signed.receipt.redactions);
    assert.equal(p.prompt, r.disclosed, 'what the preview showed is what left');
    assert.ok(sent[0]!.includes(p.passages[0]!.redactedText));
    assert.equal(r.signed.receipt.dropped, undefined, 'nothing dropped, so no dropped field');
  });

  it('P1.2 drop takes a passage out before the payload is built; the receipt counts it and names only the rest', async () => {
    const root = await tmp();
    const { v, lawyer } = await vaultWithTwo(root);
    const { transport, sent } = fakeNebius('22 November. [P1]');
    const r = await ask(v, cfg(root), 'When is Sami birthday and the lawyer email?', 3, transport, null, null, {
      preview: (p) => ({ send: true, drop: p.passages.filter((x) => x.source === 'Lawyer').map((x) => x.id) }),
    });
    assert.equal(sent.length, 1);
    assert.ok(!sent[0]!.includes('Lawyer') && !sent[0]!.includes('case file') && !sent[0]!.includes('fee 850'), 'the dropped passage still left');
    const user = (JSON.parse(sent[0]!) as { messages: { content: string }[] }).messages[1]!.content;
    assert.ok(user.includes('[P1] Family') && !user.includes('[P2]'), 'the prompt was not rebuilt from what was kept');
    assert.equal(r.signed.receipt.dropped, 1);
    assert.deepEqual(r.signed.receipt.sources.map((s) => s.noteId).includes(lawyer.id), false);
    assert.equal(r.signed.receipt.sources.length, 1);
    assert.deepEqual(r.signed.receipt.redactions, { PHONE: 1, PERSON: 1 }, 'the redaction counts are of what left, not of what was previewed');
    assert.ok(!JSON.stringify(r.signed.receipt).includes('case file'), 'the receipt carries no dropped text');
    assert.equal(r.used, 1);
  });

  it('P1.3 a no sends nothing, writes no receipt, and is a GateRefused like any other refusal', async () => {
    const root = await tmp();
    const { v } = await vaultWithTwo(root);
    const { transport, sent } = fakeNebius('x');
    await assert.rejects(ask(v, cfg(root), 'Sami birthday', 3, transport, null, null, { preview: async () => false }), (e: unknown) => e instanceof GateRefused && /preview.*Nothing was sent/.test((e as Error).message));
    await assert.rejects(ask(v, cfg(root), 'Sami birthday', 3, transport, null, null, { preview: () => ({ send: false }) }), GateRefused);
    assert.equal(sent.length, 0);
    assert.equal((await readLedger(root)).length, 0);
    assert.deepEqual(Object.keys(v.data.disclosures), []);
  });

  it('P1.4 dropping everything still sends the question alone, and says so', async () => {
    const root = await tmp();
    const { v } = await vaultWithTwo(root);
    const { transport, sent } = fakeNebius('I do not know.');
    const r = await ask(v, cfg(root), 'When is Sami birthday and the lawyer email?', 3, transport, null, null, { preview: (p) => ({ send: true, drop: p.passages.map((x) => x.id) }) });
    assert.ok(sent[0]!.includes('(none matched)'));
    assert.equal(r.signed.receipt.dropped, 2);
    assert.deepEqual(r.signed.receipt.sources, []);
  });

  it('P1.5 kindsIn counts each placeholder once, by kind', () => {
    assert.deepEqual(kindsIn('[PERSON_1] met [PERSON_2] and [PERSON_1] again, call [PHONE_1]'), { PERSON: 2, PHONE: 1 });
    assert.deepEqual(kindsIn('nothing hidden here'), {});
  });
});

describe('P2 the deny list', () => {
  it('P2.1 a denied passage is not ranked, so it never reaches the preview or the gate', async () => {
    const root = await tmp();
    const { v, lawyer } = await vaultWithTwo(root);
    await denyPassages(root, [`${lawyer.id}:0`]);
    const { transport, sent } = fakeNebius('22 November. [P1]');
    let seen: Preview | null = null;
    const r = await ask(v, cfg(root), 'When is Sami birthday and the lawyer email?', 3, transport, null, null, { preview: (p) => ((seen = p), true) });
    assert.equal((seen as unknown as Preview).passages.length, 1);
    assert.equal((seen as unknown as Preview).passages[0]!.source, 'Family');
    assert.ok(!sent[0]!.includes('case file'));
    assert.equal(r.denied, 1);
    assert.equal(r.signed.receipt.dropped, undefined, 'denied is not dropped: it was never a candidate');
  });

  it('P2.2 a denied source keeps every note with that title out, and deny.json never holds the title', async () => {
    const root = await tmp();
    const { v } = await vaultWithTwo(root);
    await addNote(v, 'Lawyer', 'Second lawyer note about Sami and the hearing on 3 March.');
    const r = await deny(v, root, 'Lawyer');
    assert.deepEqual([r.kind, r.known, r.changed], ['source', true, true]);
    const file = await readFile(denyPathFor(root), 'utf8');
    assert.ok(!/lawyer/i.test(file), 'the title is readable in deny.json');
    assert.match(file, /"sources": \[\s*"[0-9a-f]{64}"/);
    const { transport, sent } = fakeNebius('22 November.');
    const out = await ask(v, cfg(root), 'Sami lawyer hearing', 3, transport);
    assert.ok(!sent[0]!.includes('3 March') && !sent[0]!.includes('case file'), 'a passage of a denied source left');
    assert.equal(out.denied, 2);
    // The same title again is a no-op; a second deny of the same thing says so.
    assert.equal((await deny(v, root, 'lawyer ')).changed, false, 'titles compare case and space insensitively');
    assert.equal((await allow(v, root, 'Lawyer')).changed, true);
    assert.equal((await readDenyList(root)).sources.length, 0);
  });

  it('P2.3 a denied note, by id, and the list read back with titles from the open vault', async () => {
    const root = await tmp();
    const { v, family, lawyer } = await vaultWithTwo(root);
    assert.deepEqual((await deny(v, root, family.id)).kind, 'note');
    assert.deepEqual((await deny(v, root, `passage:${lawyer.id}:0`)).kind, 'passage');
    await deny(v, root, 'Taxes');
    const lines = describeDeny(v, await readDenyList(root));
    assert.deepEqual(lines.map((l) => [l.kind, l.title]), [['note', 'Family'], ['passage', 'Lawyer'], ['source', null]]);
    // A source that matches nothing is removed by its key, which --list prints.
    const key = lines[2]!.value;
    assert.equal((await allow(v, root, `sourcekey:${key}`)).changed, true);
    assert.equal((await readDenyList(root)).sources.length, 0);
    const d = await deniedFor(v, root);
    assert.equal(d.notes.has(family.id), true);
    assert.equal(d.skip({ noteId: family.id, index: 3, title: 'Family', text: '' }), true);
    assert.equal(d.skip({ noteId: lawyer.id, index: 1, title: 'Lawyer', text: '' }), false);
    assert.equal(d.skip({ noteId: lawyer.id, index: 0, title: 'Lawyer', text: '' }), true);
  });

  it('P2.4 the retriever drops skipped passages from the corpus, not only from the results', () => {
    const notes = [
      { id: 'aaaaaaaaaaaa', title: 'Travel', body: 'Passport expires in November 2027.', addedAt: '' },
      { id: 'bbbbbbbbbbbb', title: 'Family', body: 'Sami turns 30 on 22 November.', addedAt: '' },
    ];
    const r = new Bm25Retriever(notes, (c) => c.noteId === 'bbbbbbbbbbbb');
    assert.deepEqual(r.chunks.map((c) => c.noteId), ['aaaaaaaaaaaa']);
    assert.deepEqual(r.search('sami birthday november', 5).map((h) => h.chunk.noteId), ['aaaaaaaaaaaa']);
  });

  it('P2.5 the pure core: shapes, keys and a damaged file', () => {
    const notes = [{ id: 'Ab3_dEf9GhIj', title: 'Health' }];
    assert.deepEqual(classifyDeny('Ab3_dEf9GhIj', notes), { kind: 'note', value: 'Ab3_dEf9GhIj', known: true });
    assert.deepEqual(classifyDeny('Ab3_dEf9GhIj:2', notes), { kind: 'passage', value: 'Ab3_dEf9GhIj:2', known: true });
    assert.deepEqual(classifyDeny('health', notes), { kind: 'source', value: 'health', known: true });
    assert.deepEqual(classifyDeny('Appointments', notes), { kind: 'source', value: 'Appointments', known: false });
    assert.deepEqual(classifyDeny('note:Zz3_dEf9GhIj', notes), { kind: 'note', value: 'Zz3_dEf9GhIj', known: false });
    assert.throws(() => classifyDeny('passage:nope', notes), /passage id/);
    const key = new Uint8Array(32).fill(7);
    const hash = (b: Uint8Array): string => Buffer.from(b).toString('hex').slice(0, 64);
    assert.equal(sourceKey(key, ' Health ', hash), sourceKey(key, 'health', hash));
    assert.notEqual(sourceKey(key, 'Health', hash), sourceKey(new Uint8Array(32).fill(8), 'Health', hash), 'the key is bound to the vault');
    const list = emptyDeny();
    assert.equal(denyEntry(list, 'source', sourceKey(key, 'Health', hash)), true);
    const d = resolveDeny(list, notes, key, hash);
    assert.equal(d.notes.has('Ab3_dEf9GhIj'), true);
    assert.equal(d.stale, 0);
    assert.equal(resolveDeny({ version: 1, passages: ['nope:0'], notes: ['gone'], sources: ['ff'] }, notes, key, hash).stale, 3);
    assert.equal(passageId({ noteId: 'x', index: 4 }), 'x:4');
    assert.deepEqual(parseDeny(undefined), emptyDeny());
    assert.throws(() => parseDeny('{not json'), /valid JSON/);
    assert.throws(() => parseDeny('{"version":2}'), /this build can read/);
    assert.deepEqual(parseDeny('{"version":1,"passages":["a:1",3],"notes":null}'), { version: 1, passages: ['a:1'], notes: [], sources: [] });
  });

  it('P2.6 a damaged deny.json is an error before anything is sent, not an empty list', async () => {
    const root = await tmp();
    const { v } = await vaultWithTwo(root);
    await writeDenyList(root, emptyDeny());
    const { writeFile } = await import('node:fs/promises');
    await writeFile(denyPathFor(root), '{ broken');
    const { transport, sent } = fakeNebius('x');
    await assert.rejects(ask(v, cfg(root), 'Sami birthday', 3, transport), /deny\.json/);
    assert.equal(sent.length, 0);
  });
});

/** A terminal stand-in: lines the owner types, and what they see. */
function terminal(answers: string[]) {
  const input = new PassThrough();
  let out = '';
  const output = { write: (s: string) => (out += s) };
  for (const a of answers) input.write(`${a}\n`);
  input.end();
  return { input, output, shown: () => out };
}

const preview = (): Preview => ({
  passages: [
    { id: 'aaaaaaaaaaaa:0', source: 'Family', redactedText: '[PERSON_1] turns 30 on 22 November. [PERSON_1] number [PHONE_1].', kinds: { PERSON: 1, PHONE: 1 } },
    { id: 'bbbbbbbbbbbb:0', source: 'Lawyer', redactedText: '[PERSON_1] case file. Lawyer email [EMAIL_1], fee 850 USD.', kinds: { PERSON: 1, EMAIL: 1 } },
    { id: 'cccccccccccc:2', source: 'Health', redactedText: 'Penicillin allergy.', kinds: {} },
  ],
  question: 'When is [PERSON_1] birthday?',
  prompt: 'PASSAGES ...',
  totals: { passages: 3, redactions: { PERSON: 1, PHONE: 1, EMAIL: 1 }, bytes: 300 },
});

describe('P3 noai ask --preview on the terminal', () => {
  it('P3.1 prints every passage numbered, with its id and what was hidden, then the question', async () => {
    const text = renderPreview(preview());
    assert.match(text, /\[1\] Family {2}\(aaaaaaaaaaaa:0\)\n {4}\[PERSON_1\] turns 30/);
    assert.match(text, /\[2\] Lawyer/);
    assert.match(text, /\[3\] Health[\s\S]*hidden: nothing/);
    assert.match(text, /QUESTION\n {4}When is \[PERSON_1\] birthday\?/);
    assert.match(text, /3 passages, hidden across the prompt: PERSON 1, PHONE 1, EMAIL 1/);
  });

  it('P3.2 reads y, n, drop and never, and nothing else', () => {
    assert.deepEqual(parseAnswer(' Y '), { kind: 'send' });
    assert.deepEqual(parseAnswer('no'), { kind: 'refuse' });
    assert.deepEqual(parseAnswer('drop 2,5 3'), { kind: 'drop', numbers: [2, 5, 3] });
    assert.deepEqual(parseAnswer('never 3'), { kind: 'never', numbers: [3] });
    assert.deepEqual(parseAnswer('drop'), { kind: 'unknown' });
    assert.deepEqual(parseAnswer('send it all'), { kind: 'unknown' });
  });

  it('P3.3 y sends everything; n sends nothing', async () => {
    const t = terminal(['y']);
    assert.deepEqual(await terminalPreview({ ...t, interactive: true })(preview()), { send: true, drop: [] });
    assert.match(t.shown(), /Send\? y \/ n \/ drop 2,5 \/ never 3: $/);
    const no = terminal(['n']);
    await assert.rejects(terminalPreview({ ...no, interactive: true })(preview()), (e: unknown) => e instanceof GateRefused && /Refused at the preview/.test((e as Error).message));
  });

  it('P3.4 drop takes passages out and asks again; never also writes the deny list', async () => {
    const written: string[][] = [];
    const t = terminal(['drop 2', 'never 3', 'y']);
    const d = await terminalPreview({ ...t, interactive: true, never: (ids) => void written.push(ids) })(preview());
    assert.deepEqual(d, { send: true, drop: ['bbbbbbbbbbbb:0', 'cccccccccccc:2'] });
    assert.deepEqual(written, [['cccccccccccc:2']]);
    const shown = t.shown();
    assert.match(shown, /1 passage dropped for this question\./);
    assert.match(shown, /1 passage added to the deny list/);
    // After the drops only [1] is listed, and the prompt was asked three times.
    const last = shown.slice(shown.lastIndexOf('--- preview'));
    assert.ok(/\[1\] Family/.test(last) && !/\[2\] Lawyer/.test(last) && !/\[3\] Health/.test(last));
    assert.equal(shown.split('Send? y / n').length - 1, 3);
  });

  it('P3.5 a number that is not there, or a word it does not know, is explained and asked again', async () => {
    const t = terminal(['drop 9', 'maybe', 'y']);
    assert.deepEqual(await terminalPreview({ ...t, interactive: true })(preview()), { send: true, drop: [] });
    assert.match(t.shown(), /No passage has that number\./);
    assert.match(t.shown(), /Answer y to send, n to cancel/);
  });

  it('P3.6 end of input is a refusal, and a stdin that is not a terminal refuses before showing anything', async () => {
    const t = terminal([]);
    await assert.rejects(terminalPreview({ ...t, interactive: true })(preview()), /No answer at the preview\. Nothing was sent\./);
    const quiet = terminal(['y']);
    await assert.rejects(terminalPreview({ ...quiet, interactive: false })(preview()), (e: unknown) => e instanceof GateRefused && /needs a terminal[\s\S]*Nothing was sent/.test((e as Error).message));
    assert.equal(quiet.shown(), '', 'nothing was printed to a stdin that cannot answer');
  });

  it('P3.7 noai ask --preview as a process with stdin closed: exit 1, says why, no ledger, no network', { timeout: 120_000 }, async () => {
    const home = await tmp();
    const data = join(home, 'data');
    const cli = new URL('../src/cli.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const run = (args: string[], stdin: 'ignore' | 'pipe' = 'ignore') =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
        const env: Record<string, string> = { HOME: home, NOAI_HOME: data, NOAI_MODEL_DIR: join(home, 'no-model'), NOAI_PASSPHRASE: PASS, NEBIUS_API_KEY: 'test-key-never-used', NEBIUS_BASE_URL: 'http://127.0.0.1:9/v1' };
        for (const k of ['PATH', 'SYSTEMROOT', 'SystemRoot']) if (process.env[k]) env[k] = process.env[k]!;
        const child = spawn(process.execPath, [cli, ...args], { cwd: home, env, stdio: [stdin, 'pipe', 'pipe'] });
        let stdout = '';
        let stderr = '';
        child.stdout!.on('data', (c: Buffer) => (stdout += c.toString()));
        child.stderr!.on('data', (c: Buffer) => (stderr += c.toString()));
        child.on('error', reject);
        child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
      });
    assert.equal((await run(['init'])).code, 0);
    assert.equal((await run(['add', 'Family', 'Sami turns 30 on 22 November.'])).code, 0);
    const r = await run(['ask', '--preview', 'When is Sami birthday?']);
    assert.equal(r.code, 1, r.stderr);
    assert.match(r.stderr, /needs a terminal[\s\S]*Nothing was sent/);
    assert.ok(!/^\s+at /m.test(r.stderr), 'a stack trace reached the user');
    assert.equal(r.stdout, '');
    assert.ok(!existsSync(join(data, 'ledger.jsonl')), 'a ledger entry was written for a refused preview');
    // deny and allow, as processes: the title never lands in deny.json, and --list reads it back through the vault.
    const d = await run(['deny', 'Family']);
    assert.equal(d.code, 0, d.stderr);
    assert.match(d.stdout, /Denied: every note titled "Family"/);
    assert.ok(!(await readFile(join(data, 'deny.json'), 'utf8')).includes('Family'));
    const l = await run(['deny', '--list']);
    assert.match(l.stdout, /1 entry in .*deny\.json[\s\S]*source {2}Family/);
    const a = await run(['allow', 'Family']);
    assert.match(a.stdout, /Allowed again/);
    assert.match((await run(['deny', '--list'])).stdout, /^0 entries/);
    assert.match((await run(['allow'])).stderr, /^Usage: noai allow/);
    assert.match((await run(['deny'])).stderr, /^Usage: noai deny/);
  });
});

describe('P4 the vault is untouched by all of this', () => {
  it('P4.1 deny.json is a separate file; vault.json keeps its format and reopens', async () => {
    const root = await tmp();
    const { v, family } = await vaultWithTwo(root);
    await deny(v, root, family.id);
    const vault = JSON.parse(await readFile(join(root, 'vault.json'), 'utf8')) as Record<string, unknown>;
    assert.deepEqual(Object.keys(vault).sort(), ['check', 'createdAt', 'device', 'disclosures', 'kdf', 'masterKey', 'notes', 'product', 'version']);
    assert.equal(readNotes(v).length, 2, 'denying is not forgetting');
  });
});
