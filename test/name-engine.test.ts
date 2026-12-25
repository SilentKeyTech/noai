/** The spelling engine: one Arabic name, every Latin spelling of it, and nothing else. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ArabicLexicon, spells } from '../src/name-engine.ts';
import { redact } from '../src/redact.ts';

const SAME: Record<string, string> = {
  محمد: 'Mohammed Muhammad Mohamed Mohammad Mouhamed Mhmd',
  'عبد الرحمن': 'Abdulrahman Abdurrahman Abd-Al-Rahman Abderrahmane Abdelrahman Abdirahman',
  الحربي: 'Alharbi Al-Harbi Harbi Elharbi',
  رمزي: 'Ramzi Ramzy Remzi',
  يوسف: 'Youssef Yousef Yusuf Yousuf Youcef',
  خوري: 'Khoury Khouri Koury',
  الشهري: 'Al-Shehri Ash-Shehri Alshahri Shehri',
  قحطاني: 'Qahtani Kahtani Gahtani',
  فاطمة: 'Fatima Fatma Fatimah Fatme',
  معاذ: 'Muath Moaz Muadh',
  متوكل: 'Moutaouakil Mutawakil',
  سليماني: 'Slimani Sulaimani',
  أسامة: 'Osama Usama Oussama',
};

describe('the spelling engine', () => {
  it('reads every usual Latin spelling of an Arabic name', () => {
    for (const [ar, latin] of Object.entries(SAME)) for (const l of latin.split(' ')) assert.ok(spells(l, ar), `${l} is ${ar}`);
  });

  it('does not read one name as another', () => {
    for (const [l, ar] of [['Madrid', 'محمد'], ['Hamed', 'محمد'], ['Hussein', 'حسن'], ['Karam', 'كريم'], ['Khaled', 'وليد'], ['Fatm', 'فاطمة'], ['', 'محمد'], ['Ramzi', '']] as const) assert.ok(!spells(l, ar), `${l} is not ${ar}`);
  });

  it('finds the names a word spells in a list', () => {
    const lex = new ArabicLexicon(['خوري', 'الحربي', 'عبدالرحمن', 'حداد']);
    assert.deepEqual(lex.find('Koury'), ['خوري']);
    assert.deepEqual(lex.find('ALHARBI'), ['الحربي']);
    assert.deepEqual(lex.find('Abderrahmane'), ['عبدالرحمن']);
    assert.deepEqual(lex.find('Kraków'), []);
  });

  it('hides a name on its own, in a spelling that is on no list', () => {
    for (const n of ['Ramzy', 'Alharbi', 'Khoury', 'Khouri', 'Koury', 'Moutaouakil', 'Abderrahmane', 'Roudaina', 'Trabelsi']) {
      assert.ok(!redact(`Yesterday ${n} asked about the loan.`).text.includes(n), n);
    }
    for (const n of ['ramzy khouri', 'moutaz alharbi']) assert.ok(!redact(`pls call ${n} today`).text.includes(n.split(' ')[1]!), n);
  });

  it('leaves words that only look like one', () => {
    for (const s of [
      'The Murabaha rate and the Tawarruq fee are due before Ramadan, in Shaaban or Shawwal.',
      'Pay it with Mada or Sadad, then sign in to Absher and Nafath.',
      'Our Jeddah, Tabuk and Najran branches open after Isha.',
      'Open a Retail account and review the Clause on Saudi residents.',
    ]) assert.equal(redact(s).text, s);
  });

  it('takes a prefix drawn out with a tatweel off a name', () => {
    assert.ok(!redact('أرسل البطاقة لـفيصل اليوم').text.includes('فيصل'));
  });
});
