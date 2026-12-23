/**
 * The red team harness (scripts/redteam.ts) measured against itself and
 * against the redactor. The ceilings are what main achieves with headroom; a
 * change that lets more planted values through, or hides more decoys, fails
 * here before it reaches CI's larger run. Numbers are in docs/LEAK-RATE.md.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GENERATORS, Rng, align, card, iban, ibanValid, luhnOk, makeCase, runRedteam, scoreCase, tellsSomething, type Case } from '../scripts/redteam.ts';
import { redact } from '../src/redact.ts';

const CASES = 500;
const LEAK_CEILING = 0.15;
const OVERHIDE_CEILING = 0.09;

describe('the red team harness', () => {
  it('plants every value exactly where it says, in every generator', () => {
    const rng = new Rng(11);
    for (const [name, gen] of Object.entries(GENERATORS)) {
      for (let i = 0; i < 8; i++) {
        const c = gen(rng.fork(i));
        assert.equal(c.generator, name);
        assert.ok(c.spans.length > 0, `${name} planted nothing`);
        for (const s of c.spans) {
          assert.equal(c.text.slice(s.from, s.to), s.value, `${name}: span does not match the text`);
          assert.ok(s.value.length > 0, `${name}: empty value`);
        }
        assert.ok(c.spans.some((s) => !s.decoy), `${name} planted no private value`);
      }
    }
  });

  it('makes IBANs that pass mod 97 and cards that pass Luhn', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 60; i++) {
      assert.ok(ibanValid(iban(rng)));
      assert.ok(luhnOk(card(rng)));
    }
    assert.equal(ibanValid('SA0380000000608010167518'), false);
    assert.equal(luhnOk('4111111111111112'), false);
  });

  it('gives the same documents and the same numbers for the same seed', () => {
    const a = runRedteam({ seed: 3, cases: 40 });
    const b = runRedteam({ seed: 3, cases: 40 });
    assert.deepEqual(a, b);
    assert.equal(makeCase(3, 7).text, makeCase(3, 7).text);
    assert.notEqual(makeCase(3, 7).text, makeCase(4, 7).text);
  });

  it('lines the redacted text up with the input, placeholder by placeholder', () => {
    const text = 'Call Sami Haddad on 055 123 4567 or 055-123-4567, IBAN SA03 8000 0000 6080 1016 7519.';
    const r = redact(text);
    const { hidden, ok } = align(text, r.text, r.map);
    assert.equal(ok, true);
    assert.deepEqual(
      hidden.map((h) => [h.kind, text.slice(h.from, h.to)]),
      [['PERSON', 'Sami Haddad'], ['PHONE', '055 123 4567'], ['PHONE', '055-123-4567'], ['IBAN', 'SA03 8000 0000 6080 1016 7519']],
    );
    let unaligned = 0;
    for (let i = 0; i < 300; i++) if (!scoreCase(makeCase(1, i)).aligned) unaligned += 1;
    assert.equal(unaligned, 0);
  });

  it('calls a surviving piece a leak only when it tells something', () => {
    assert.equal(tellsSomething('Haddad'), true);
    assert.equal(tellsSomething('4567'), true);
    assert.equal(tellsSomething('12 34'), true);
    assert.equal(tellsSomething('+966'), false);
    assert.equal(tellsSomething(' Street, '), false);
    assert.equal(tellsSomething('@gmail.com'), false);
    assert.equal(tellsSomething('bin'), false);
    assert.equal(tellsSomething('الرشيد'), true);
  });

  it('scores hidden, leaked, partly leaked and over-hidden spans', () => {
    const text = 'Call 0551234567. Sami Haddad lives on King Fahd Road. DB_PASSWORD=hunter2. Reem al-Rashid came.';
    const at = (v: string) => text.indexOf(v);
    const span = (value: string, kind: string, decoy = false) => ({ from: at(value), to: at(value) + value.length, value, kind, decoy });
    const c: Case = { generator: 'hand', text, spans: [span('0551234567', 'PHONE'), span('Sami Haddad', 'PERSON'), span('King Fahd Road', 'PLACE', true), span('hunter2', 'SECRET'), span('Reem al-Rashid', 'PERSON')] };
    const r = scoreCase(c);
    assert.equal(r.aligned, true);
    assert.deepEqual(r.results.map((x) => x.verdict), ['hidden', 'hidden', 'kept', 'leak', 'partial']);
    assert.equal(r.results[4]!.survived, ' al-Rashid');
  });

  it(`keeps the leak rate under ${LEAK_CEILING} and the over-hide rate under ${OVERHIDE_CEILING} on ${CASES} cases`, () => {
    const r = runRedteam({ cases: CASES });
    assert.equal(r.unaligned, 0);
    assert.ok(r.overall.spans > 1500 && r.overall.decoys > 700, `too few values to measure: ${r.overall.spans} planted, ${r.overall.decoys} decoys`);
    assert.ok(r.leakRate <= LEAK_CEILING, `leak rate ${r.leakRate.toFixed(4)} (${r.overall.leaks}/${r.overall.spans}) is over ${LEAK_CEILING}`);
    assert.ok(r.overhideRate <= OVERHIDE_CEILING, `over-hide rate ${r.overhideRate.toFixed(4)} (${r.overall.overhides}/${r.overall.decoys}) is over ${OVERHIDE_CEILING}`);
  });
});
