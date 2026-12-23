/**
 * The detector pipeline in src/detect.ts: what a candidate must look like to
 * become a hidden name, that a detector only ever adds, that a broken one is
 * skipped, and what NOAI_DETECT turns on. No model, no network.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { acceptCandidate, detectPeople, type NameDetector, readings } from '../src/detect.ts';
import { redactAll } from '../src/redact.ts';

const fixed = (name: string, ...out: string[]): NameDetector => ({ name, detect: () => out });
const asyncFixed = (name: string, ...out: string[]): NameDetector => ({ name, detect: async () => out });

describe('acceptCandidate: the bar a detector candidate must clear', () => {
  it('keeps a capitalised Latin name of one to five words, as written', () => {
    assert.equal(acceptCandidate('Zorbek Tamarind'), 'Zorbek Tamarind');
    assert.equal(acceptCandidate('  Zorbek   Tamarind  '), 'Zorbek Tamarind');
    assert.equal(acceptCandidate('Zorbek'), 'Zorbek');
    assert.equal(acceptCandidate("O'Neil Al-Rashid"), "O'Neil Al-Rashid");
  });
  it('keeps an Arabic name', () => {
    assert.equal(acceptCandidate('زوربك الزهراني'), 'زوربك الزهراني');
  });
  it('strips a title or relation the detector took along, like a contact name', () => {
    assert.equal(acceptCandidate('Dr. Zorbek Tamarind'), 'Zorbek Tamarind');
    assert.equal(acceptCandidate('my brother Zorbek'), 'Zorbek');
    assert.equal(acceptCandidate('السيد زوربك'), 'زوربك');
  });
  it('rejects a placeholder, a digit, a lower case word, a function word, a bare cue and an initial', () => {
    for (const bad of ['[PERSON_1]', 'Zorbek [PHONE_1]', 'Zorbek 2', 'zorbek', 'The', 'Monday', 'Dr', 'brother', 'Zorbek Monday', 'Al', 'في', 'قال', '', '   ', 'A B C D E F']) {
      assert.equal(acceptCandidate(bad), null, JSON.stringify(bad));
    }
  });
  it('takes invisible characters out of a candidate', () => {
    assert.equal(acceptCandidate('Zor\u200Bbek'), 'Zorbek');
  });
});

describe('detectPeople: the people list handed to redaction', () => {
  it('starts with the names the caller knew, then what the rules find, then the candidates', async () => {
    const people = await detectPeople(['My brother Rami came. Zorbek Tamarind paid.'], [fixed('t', 'Zorbek Tamarind')], { people: ['Sami Haddad'] });
    assert.deepEqual(people, ['Sami Haddad', 'Rami', 'Zorbek Tamarind']);
  });
  it('lists each person once, whichever reading found them and however they were written', async () => {
    const people = await detectPeople(['Sami Haddad paid.'], [fixed('a', 'Sami Haddad', 'sami haddad', 'Zorbek'), asyncFixed('b', 'Zorbek', 'ZORBEK')], { people: ['Sami Haddad'] });
    assert.deepEqual(people, ['Sami Haddad', 'Zorbek']);
  });
  it('filters every candidate through acceptCandidate', async () => {
    const people = await detectPeople(['text'], [fixed('t', '[PERSON_1]', 'Monday', 'the', 'Zorbek 7', 'Zorbek')]);
    assert.deepEqual(people, ['Zorbek']);
  });
  it('never removes a name the rules found, whatever a detector says', async () => {
    const texts = ['My brother Rami paid.'];
    const people = await detectPeople(texts, [fixed('quiet'), fixed('wrong', 'Monday', 'the')]);
    assert.deepEqual(people, ['Rami']);
    const r = redactAll(texts, { people });
    assert.equal(r.texts[0], 'My brother [PERSON_1] paid.');
  });
  it('a candidate only adds: the rule pass inside redaction still finds what it found before', async () => {
    const texts = ['Zorbek Tamarind paid Dr. Rami Haddad.'];
    const before = redactAll(texts);
    assert.equal(before.texts[0], 'Zorbek Tamarind paid Dr. [PERSON_1].');
    const people = await detectPeople(texts, [fixed('t', 'Zorbek Tamarind')]);
    const after = redactAll(texts, { people });
    assert.equal(after.texts[0], '[PERSON_1] paid Dr. [PERSON_2].');
  });
  it('skips a detector that throws and keeps the others', async () => {
    const broken: NameDetector = { name: 'broken', detect: () => Promise.reject(new Error('no model')) };
    const people = await detectPeople(['Zorbek paid.'], [broken, fixed('ok', 'Zorbek')]);
    assert.deepEqual(people, ['Zorbek']);
  });
  it('with rules off, hands over only the known people and the candidates', async () => {
    const people = await detectPeople(['My brother Rami came.'], [fixed('t', 'Zorbek')], { people: ['Sami'], rules: false });
    assert.deepEqual(people, ['Sami', 'Zorbek']);
  });
  it('runs every detector over every text', async () => {
    const seen: string[] = [];
    const spy: NameDetector = { name: 'spy', detect: (t) => { seen.push(t); return []; } };
    await detectPeople(['one', 'two', 'three'], [spy]);
    assert.deepEqual(seen, ['one', 'two', 'three']);
  });
});

describe('NOAI_DETECT', () => {
  it('unset or empty means all three readings', () => {
    assert.deepEqual([...readings(undefined)], ['rules', 'guess', 'ner']);
    assert.deepEqual([...readings('')], ['rules', 'guess', 'ner']);
    assert.deepEqual([...readings('  ')], ['rules', 'guess', 'ner']);
  });
  it('a comma list names the readings, in any case and with spaces', () => {
    assert.deepEqual([...readings('rules')], ['rules']);
    assert.deepEqual([...readings('guess')], ['guess']);
    assert.deepEqual([...readings('ner')], ['ner']);
    assert.deepEqual([...readings('rules, GUESS')], ['rules', 'guess']);
    assert.deepEqual([...readings('ner,rules')], ['ner', 'rules']);
  });
  it('a word that names no reading is ignored, and a list of only such words means all three', () => {
    assert.deepEqual([...readings('rules,magic')], ['rules']);
    assert.deepEqual([...readings('magic')], ['rules', 'guess', 'ner']);
  });
});
