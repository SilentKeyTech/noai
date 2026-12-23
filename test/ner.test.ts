/**
 * The model reading in src/ner.ts, run against a fake model: a function that
 * hands back BIO logits for the pieces it is given. What is tested is the
 * part NOAI wrote, decoding labels into names in the text as written: pieces
 * merged back into words, offsets, the threshold, a span that opens on I-PER,
 * punctuation trimmed, long texts fed in windows, and the loader staying off
 * when no model is on disk or no hash is pinned. Then the whole way through
 * disclose(): a name the rules miss leaves the device as a placeholder.
 * No model file, no network.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ask } from '../src/agent.ts';
import { readings } from '../src/detect.ts';
import { type GateConfig, nameDetectors, type Transport } from '../src/gate.ts';
import { casedWords, labelsFrom, loadNer, NER_MODEL, NerDetector, type NerRun } from '../src/ner.ts';
import { redactAll } from '../src/redact.ts';
import { addNote, createVault } from '../src/vault.ts';
import { parseVocab } from '../src/vector.ts';

// The scripted replies below use bracket placeholders, so this file runs the gate in bracket mode.
process.env.NOAI_SURROGATES = '0';

process.env.NOAI_MODEL_DIR = join(tmpdir(), 'noai-no-model-here');

const dirs: string[] = [];
const tmp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'noai-ner-'));
  dirs.push(d);
  return d;
};
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const LABELS = ['O', 'B-PER', 'I-PER', 'B-ORG', 'I-ORG', 'B-LOC', 'I-LOC'];
const VOCAB_TEXT = [
  '[PAD]', '[UNK]', '[CLS]', '[SEP]',
  'The', 'flat', 'was', 'let', 'to', 'Zor', '##bek', 'Tam', '##arind', 'last', 'year', '.', ',', 'paid', 'the', 'deposit', 'in', 'Riyadh',
  'I', 'met', 'Dr', 'Haddad', 'at', 'King', 'Fahd', 'Road', 'and', 'Sami', 'Who', 'owns', '?', 'lives', 'there',
  'قال', 'زور', '##بك', 'الز', '##هراني', 'إن', '##ه', 'سيأتي', 'غدا',
].join('\n');
const vocab = parseVocab(VOCAB_TEXT);
const piece = new Map([...vocab].map(([p, id]) => [id, p]));

/** What the fake model "knows": which pieces are part of a person, and how sure it is. */
const PER: Record<string, 'B' | 'I'> = { Zor: 'B', '##bek': 'I', Tam: 'I', '##arind': 'I', Haddad: 'B', 'زور': 'B', '##بك': 'I', 'الز': 'I', '##هراني': 'I' };

/** Logits with `strength` on the chosen label and 0 elsewhere: 6 is about 99% sure, 0.6 about 30%. */
function fakeRun(opts: { strength?: number; per?: Record<string, 'B' | 'I'>; shape?: 'flat' | 'rows'; continuationsAs?: 'O' } = {}): NerRun & { calls: number[][] } {
  const strength = opts.strength ?? 6;
  const per = opts.per ?? PER;
  const calls: number[][] = [];
  const run = async (ids: number[]) => {
    calls.push(ids);
    const rows = ids.map((id) => {
      const p = piece.get(id) ?? '[UNK]';
      const row = new Array<number>(LABELS.length).fill(0);
      let label = 'O';
      if (p === 'Riyadh') label = 'B-LOC';
      else if (per[p]) label = opts.continuationsAs === 'O' && p.startsWith('##') ? 'O' : `${per[p]}-PER`;
      row[LABELS.indexOf(label)] = strength;
      return row;
    });
    if (opts.shape === 'rows') return rows;
    return Float32Array.from(rows.flat());
  };
  return Object.assign(run, { calls });
}

const detector = (run: NerRun, extra: { threshold?: number; maxTokens?: number } = {}): NerDetector => new NerDetector({ run, vocab, labels: LABELS, ...extra });

describe('the cased basic tokeniser', () => {
  it('splits on white space and makes each punctuation mark a word, keeping case and offsets', () => {
    const w = casedWords('Dr. Haddad, at King Fahd Road!');
    assert.deepEqual(w.map((x) => x.text), ['Dr', '.', 'Haddad', ',', 'at', 'King', 'Fahd', 'Road', '!']);
    assert.deepEqual(w.map((x) => [x.from, x.to]).slice(0, 3), [[0, 2], [2, 3], [4, 10]]);
  });
  it('keeps Arabic letters together with their marks', () => {
    assert.deepEqual(casedWords('قال زوربكُ إنه.').map((x) => x.text), ['قال', 'زوربكُ', 'إنه', '.']);
  });
});

describe('labels from config.json', () => {
  it('reads id2label by column', () => {
    assert.deepEqual(labelsFrom({ id2label: { '1': 'B-PER', '0': 'O', '2': 'I-PER' } }), ['O', 'B-PER', 'I-PER']);
  });
  it('refuses a config with no labels or a gap in them', () => {
    assert.throws(() => labelsFrom({}), /id2label/);
    assert.throws(() => labelsFrom({ id2label: { '0': 'O', '2': 'I-PER' } }), /no label 1/);
    assert.throws(() => new NerDetector({ run: fakeRun(), vocab, labels: ['O', 'B-LOC'] }), /no PER label/);
  });
});

describe('decoding the model output into names', () => {
  it('finds an English name the rules miss, whole, with its offsets in the text as written', async () => {
    const text = 'The flat was let to Zorbek Tamarind last year.';
    assert.equal(redactAll([text]).texts[0], text, 'the rules alone must miss this name, or the test proves nothing');
    const spans = await detector(fakeRun()).spans(text);
    assert.equal(spans.length, 1);
    assert.equal(spans[0]!.text, 'Zorbek Tamarind');
    assert.equal(spans[0]!.from, text.indexOf('Zorbek'));
    assert.equal(spans[0]!.to, text.indexOf('Zorbek') + 'Zorbek Tamarind'.length);
    assert.ok(spans[0]!.score > 0.9);
    assert.deepEqual(await detector(fakeRun()).detect(text), ['Zorbek Tamarind']);
  });
  it('finds an Arabic name, with the family name', async () => {
    const text = 'قال زوربك الزهراني إنه سيأتي غدا.';
    assert.equal(redactAll([text]).texts[0], text);
    assert.deepEqual(await detector(fakeRun()).detect(text), ['زوربك الزهراني']);
  });
  it('a word is labelled by its first piece: ## continuations never split a word', async () => {
    const text = 'The flat was let to Zorbek Tamarind last year.';
    assert.deepEqual(await detector(fakeRun({ continuationsAs: 'O' })).detect(text), ['Zorbek Tamarind']);
  });
  it('a place is not a person', async () => {
    assert.deepEqual(await detector(fakeRun()).detect('The flat in Riyadh was let last year.'), []);
  });
  it('drops a span the model is not sure of, and keeps it when the threshold is lowered', async () => {
    const text = 'The flat was let to Zorbek Tamarind last year.';
    assert.deepEqual(await detector(fakeRun({ strength: 0.6 })).detect(text), []);
    assert.deepEqual(await detector(fakeRun({ strength: 0.6 }), { threshold: 0.2 }).detect(text), ['Zorbek Tamarind']);
  });
  it('B-PER after a name opens a new one; I-PER with nothing open opens one too', async () => {
    assert.deepEqual(await detector(fakeRun()).detect('Haddad Zorbek paid.'), ['Haddad', 'Zorbek']);
    assert.deepEqual(await detector(fakeRun({ per: { Tam: 'I', '##arind': 'I' } })).detect('The Tamarind deposit.'), ['Tamarind']);
  });
  it('trims punctuation the model swept into a span', async () => {
    assert.deepEqual(await detector(fakeRun({ per: { ...PER, ',': 'I', '.': 'I' } })).detect('I met Zorbek Tamarind, last year.'), ['Zorbek Tamarind']);
  });
  it('takes logits as rows or as one flat array, and refuses the wrong amount', async () => {
    const text = 'I met Zorbek.';
    assert.deepEqual(await detector(fakeRun({ shape: 'rows' })).detect(text), ['Zorbek']);
    const short: NerRun = async (ids) => new Float32Array(ids.length * LABELS.length - 1);
    await assert.rejects(detector(short).detect(text), /returned/);
    const fewRows: NerRun = async () => [[1, 0, 0, 0, 0, 0, 0]];
    await assert.rejects(detector(fewRows).detect(text), /rows/);
  });
  it('feeds a long text in windows that fit the model and still finds the names in each', async () => {
    const run = fakeRun();
    const text = 'The flat was let to Zorbek Tamarind last year. Haddad paid the deposit in Riyadh.';
    const found = await detector(run, { maxTokens: 8 }).detect(text);
    assert.deepEqual(found, ['Zorbek Tamarind', 'Haddad']);
    assert.ok(run.calls.length >= 3, `expected several windows, got ${String(run.calls.length)}`);
    for (const ids of run.calls) {
      assert.ok(ids.length <= 8, 'a window must fit the model');
      assert.equal(ids[0], vocab.get('[CLS]'));
      assert.equal(ids[ids.length - 1], vocab.get('[SEP]'));
    }
  });
  it('says nothing on an empty text', async () => {
    assert.deepEqual(await detector(fakeRun()).detect(''), []);
  });
});

describe('loading the real model', () => {
  it('is off, without a word, when the model files are not there', async () => {
    const dir = await tmp();
    const said: string[] = [];
    const orig = { log: console.log, error: console.error, warn: console.warn };
    console.log = console.error = console.warn = (...a: unknown[]) => void said.push(a.join(' '));
    try {
      assert.equal(await loadNer(join(dir, 'ner')), null);
    } finally {
      Object.assign(console, orig);
    }
    assert.deepEqual(said, []);
  });
  it('is off while no hash is pinned, even with files on disk', async () => {
    const dir = await tmp();
    await writeFile(join(dir, NER_MODEL.onnx), 'not a model');
    await writeFile(join(dir, NER_MODEL.vocab), VOCAB_TEXT);
    await writeFile(join(dir, NER_MODEL.config), JSON.stringify({ id2label: Object.fromEntries(LABELS.map((l, i) => [String(i), l])) }));
    assert.equal(NER_MODEL.onnxSha256, null, 'no model has been pinned yet; when one is, change this test to use an unpinned spec');
    assert.equal(await loadNer(dir), null);
  });
  it('refuses a file that does not match its pinned hash', async () => {
    const dir = await tmp();
    await writeFile(join(dir, NER_MODEL.onnx), 'not a model');
    await writeFile(join(dir, NER_MODEL.vocab), VOCAB_TEXT);
    await writeFile(join(dir, NER_MODEL.config), '{}');
    const pinned = { ...NER_MODEL, onnxSha256: 'a'.repeat(64), vocabSha256: 'b'.repeat(64), configSha256: 'c'.repeat(64) };
    await assert.rejects(loadNer(dir, pinned), /does not match its pinned SHA-256/);
  });
});

const PASS = 'a passphrase used only by this test';
const cfg = (root: string, detectors?: NerDetector[]): GateConfig => ({
  root, baseUrl: 'https://api.tokenfactory.nebius.com/v1', apiKey: 'test', model: 'nvidia/Nemotron-3.5-Super-VL', maxPayloadBytes: 8000, maxTokens: 4096,
  ...(detectors ? { detectors } : {}),
});
function capture(reply: string): { transport: Transport; sent: string[] } {
  const sent: string[] = [];
  const transport: Transport = async (_u, init) => {
    sent.push(init.body);
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: reply }, finish_reason: 'stop' }], usage: null }) };
  };
  return { transport, sent };
}

describe('the second reading through the gate', () => {
  it('a name the rules miss is hidden end to end, and comes back to the owner', async () => {
    const root = await tmp();
    const v = await createVault(root, PASS);
    const body = 'The flat was let to Zorbek Tamarind last year.';
    await addNote(v, 'Flat', body);
    assert.equal(redactAll([body]).texts[0], body, 'the rules alone must miss this name');
    const { transport, sent } = capture('It was let to [PERSON_1]. [P1]');
    const r = await ask(v, cfg(root, [detector(fakeRun())]), 'Who was the flat let to?', 1, transport, null);
    assert.equal(sent.length, 1);
    assert.ok(!sent[0]!.includes('Zorbek') && !sent[0]!.includes('Tamarind'), `the name left the device: ${sent[0]!}`);
    assert.ok(sent[0]!.includes('[PERSON_1]'), sent[0]);
    assert.match(r.answer, /let to Zorbek Tamarind\./);
    assert.equal(r.signed.receipt.redactions.PERSON, 1);
  });
  it('a candidate from the second reading never unhides what the rules found', async () => {
    const root = await tmp();
    const v = await createVault(root, PASS);
    await addNote(v, 'Flat', 'My brother Rami let the flat to Zorbek Tamarind.');
    const { transport, sent } = capture('ok [P1]');
    await ask(v, cfg(root, [detector(fakeRun())]), 'Who let the flat?', 1, transport, null);
    assert.ok(!sent[0]!.includes('Rami') && !sent[0]!.includes('Zorbek'), sent[0]);
    assert.ok(sent[0]!.includes('[PERSON_1]') && sent[0]!.includes('[PERSON_2]'), sent[0]);
  });
});

describe('NOAI_DETECT through the gate', () => {
  const was = process.env.NOAI_DETECT;
  after(() => {
    if (was === undefined) delete process.env.NOAI_DETECT;
    else process.env.NOAI_DETECT = was;
  });

  it('unset: the heuristic reading runs, and the model reading is left out while no model is installed', async () => {
    const { detectors, rules } = await nameDetectors({}, undefined);
    assert.deepEqual(detectors.map((d) => d.name), ['guess']);
    assert.equal(rules, true);
    assert.deepEqual([...readings(undefined)], ['rules', 'guess', 'ner']);
  });
  it('rules: no second reading at all', async () => {
    const { detectors, rules } = await nameDetectors({}, 'rules');
    assert.deepEqual(detectors, []);
    assert.equal(rules, true);
  });
  it('guess: the heuristic reading alone', async () => {
    const { detectors, rules } = await nameDetectors({ people: ['Sami Haddad'] }, 'guess');
    assert.deepEqual(detectors.map((d) => d.name), ['guess']);
    assert.equal(rules, false);
  });
  it('ner: nothing while no model is installed, and the rules still run inside redaction', async () => {
    const { detectors, rules } = await nameDetectors({}, 'ner');
    assert.deepEqual(detectors, []);
    assert.equal(rules, false);
  });
  it('decides what disclose() hides: with rules alone a guessed name leaves, with guess it does not', async () => {
    const root = await tmp();
    const v = await createVault(root, PASS);
    const body = 'I met Zorbek yesterday about the flat.';
    await addNote(v, 'Flat', body);
    assert.equal(redactAll([body]).texts[0], body, 'the rules alone must miss this name');

    process.env.NOAI_DETECT = 'rules';
    let c = capture('ok [P1]');
    await ask(v, cfg(root), 'Who did I meet about the flat?', 1, c.transport, null);
    assert.ok(c.sent[0]!.includes('Zorbek'), 'with NOAI_DETECT=rules the second reading must be off');

    process.env.NOAI_DETECT = 'rules,guess';
    c = capture('You met [PERSON_1]. [P1]');
    const r = await ask(v, cfg(root), 'Who did I meet about the flat?', 1, c.transport, null);
    assert.ok(!c.sent[0]!.includes('Zorbek'), `with the heuristic reading on, the name left: ${c.sent[0]!}`);
    assert.match(r.answer, /You met Zorbek\./);
  });
});
