/**
 * The heuristic reading in src/guess.ts. Half of this file is what it must
 * catch; the other half is a corpus of places, companies, products, days,
 * months, headings and ordinary sentences on which it must say nothing at all.
 * A heuristic that hides "Saudi Arabia" or "Google Chrome" would make the
 * answer worse than the leak it prevents. No model, no network.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GuessDetector, guessDetector } from '../src/guess.ts';
import { redactAll } from '../src/redact.ts';

const guess = (text: string, known: string[] = []): string[] => new GuessDetector(known).detect(text);

describe('what the heuristic reading catches', () => {
  it('a run of capitalised words in the middle of a sentence', () => {
    assert.deepEqual(guess('My accountant is Zorbek Tamarind and he lives in Riyadh.'), ['Zorbek Tamarind']);
    assert.deepEqual(guess('I spoke with Zorbek Tamarind Haddad about the lease.'), ['Zorbek Tamarind Haddad']);
    assert.deepEqual(guess('The flat was let to Zorbek Al-Tamarind last year.'), ['Zorbek Al-Tamarind']);
  });
  it('a capitalised word after a verb of contact, and the words that continue it', () => {
    assert.deepEqual(guess('I met Zorbek yesterday and paid him.'), ['Zorbek']);
    assert.deepEqual(guess('Call Zorbek Tamarind about the invoice.'), ['Zorbek Tamarind']);
    assert.deepEqual(guess('I emailed Zorbek, then texted Qarnelia.'), ['Zorbek', 'Qarnelia']);
    assert.deepEqual(guess('We spoke to Zorbek bin Tamarind this morning.'), ['Zorbek bin Tamarind']);
    assert.deepEqual(guess('Had lunch with Zorbek at the mall.'), ['Zorbek']);
    assert.deepEqual(guess('Dear Zorbek, thanks for the help.'), ['Zorbek']);
  });
  it('a capitalised word before a verb of speech, even at the start of a sentence', () => {
    assert.deepEqual(guess('Zorbek said he would come on Monday.'), ['Zorbek']);
    assert.deepEqual(guess('Yesterday Qarnelia asked about the deposit.'), ['Qarnelia']);
  });
  it("a capitalised word that owns a relation or a detail: Zorbek's wife, Zorbek's number", () => {
    assert.deepEqual(guess("Zorbek's wife called about the flat."), ['Zorbek']);
    assert.deepEqual(guess("Save Qarnelia's number in the phone."), ['Qarnelia']);
  });
  it('a capitalised word paired with the owner: Zorbek and I', () => {
    assert.deepEqual(guess('Zorbek and I went to Jeddah.'), ['Zorbek']);
  });
  it('a word seen twice and once listed with a known name', () => {
    assert.deepEqual(guess('Sami and Zorbek came. Zorbek paid.'), ['Zorbek']);
    assert.deepEqual(guess('Zorbek, Sami and Rami came. Zorbek paid.'), ['Zorbek']);
    assert.deepEqual(guess('Qarnelia or Zorbek will drive. Qarnelia has the keys.', ['Zorbek Tamarind']), ['Qarnelia']);
    // seen once only, or listed with no known name: nothing
    assert.deepEqual(guess('Sami and Zorbek came.'), []);
    assert.deepEqual(guess('Qarnelia and Zorbek came. Zorbek paid.'), []);
  });
  it('the shape of a transliterated Arabic name, anywhere in the sentence', () => {
    assert.deepEqual(guess('Nasrallah signed the lease.'), ['Nasrallah']);
    assert.deepEqual(guess('Nureddine Boutros and Abu-Ghazaleh signed.'), ['Nureddine Boutros', 'Abu-Ghazaleh']);
    assert.deepEqual(guess('Abdulkhaleq arrived late.'), ['Abdulkhaleq']);
    assert.deepEqual(guess('AlRashid owns the building.'), ['AlRashid']);
    assert.deepEqual(guess('Salahuddin Chaoui called.'), ['Salahuddin Chaoui']);
    assert.deepEqual(guess('Bou Saab and Ould Ahmed came.'), ['Bou Saab', 'Ould Ahmed']);
  });
  it('an Arabic word after a verb of speech or contact, with the attached preposition taken off', () => {
    assert.deepEqual(guess('قال زوربك إنه سيأتي غدا.'), ['زوربك']);
    assert.deepEqual(guess('اتصلت بزوربك اليوم.'), ['زوربك']);
    assert.deepEqual(guess('قالت لزوربك إن الموعد غدا.'), ['زوربك']);
    assert.deepEqual(guess('قابلت وليد في المكتب.'), ['وليد'], 'the و of وليد is not a prefix');
    assert.deepEqual(guess('اتصلت صباحا وسألت عن الموعد.'), [], 'after a ب verb the object carries the ب');
    assert.deepEqual(guess('تحدثت مع زوربك الزهراني عن الإيجار.'), ['زوربك الزهراني']);
    assert.deepEqual(guess('سألت قرنيليا عن الموعد.'), ['قرنيليا']);
  });
  it('an Arabic word seen twice and once joined to a known name with و', () => {
    assert.deepEqual(guess('سامي وزوربك جاءا. دفع زوربك الإيجار.'), ['زوربك']);
    assert.deepEqual(guess('سامي و زوربك جاءا. دفع زوربك الإيجار.'), ['زوربك']);
    assert.deepEqual(guess('سامي، زوربك ورامي جاءوا. دفع زوربك الإيجار.'), ['زوربك']);
  });
  it('reads through invisible characters', () => {
    assert.deepEqual(guess('I met Zor\u200Bbek yesterday.'), ['Zorbek']);
  });
  it('the default detector has no known names and still reads the shape of the text', () => {
    assert.deepEqual(guessDetector.detect('I met Zorbek yesterday.'), ['Zorbek']);
    assert.equal(guessDetector.name, 'guess');
  });
  it('hands redaction a name the rules miss', () => {
    const text = 'The flat was let to Zorbek Tamarind last year. Zorbek paid the deposit.';
    assert.equal(redactAll([text]).texts[0], text, 'the rules alone should miss this name, or the test proves nothing');
    const r = redactAll([text], { people: guess(text) });
    assert.equal(r.texts[0], 'The flat was let to [PERSON_1] last year. [PERSON_1] paid the deposit.');
  });
});

/** Sentences on which the reading must stay quiet. */
const QUIET = [
  // places
  'We flew to Kuala Lumpur and then on to Hong Kong.',
  'The office moved from Riyadh to Al Khobar last year.',
  'They live in New York but the family is in Los Angeles.',
  'I visited Saudi Arabia, the United Arab Emirates and Qatar.',
  'The Red Sea is warm in October and the Arabian Gulf is warmer.',
  'The hotel is on King Fahd Road near the Kingdom Tower.',
  'We watched the match at King Abdullah Sports City.',
  'Take the exit towards Prince Sultan Street and the Corniche.',
  'The Burj Khalifa is in Dubai and the Eiffel Tower is in Paris.',
  'She studied at King Saud University and then at Imperial College London.',
  'Drive past Al Nakheel Mall and turn left at Olaya Street.',
  'The flight lands at King Khalid International Airport at noon.',
  'Mount Everest is in Nepal, which is in South Asia.',
  // companies and organisations
  'The invoice from Sandpiper Fitout Co. arrived this morning.',
  'Harbourline Contracting LLC and Gulf Trading Group signed the contract.',
  'I called Saudi Arabian Airlines and then Emirates about the refund.',
  'The transfer went through Al Rajhi Bank to Riyad Bank on Sunday.',
  'The Ministry of Health and the General Authority of Zakat sent letters.',
  'Amazon said the parcel is late and Apple replied that the warranty is void.',
  'Support replied that the refund is on its way.',
  'Customer Service asked for the order number.',
  'The Saudi Central Bank raised rates, and the Capital Market Authority agreed.',
  'Aramco and Sabic both reported results on Tuesday.',
  // products
  'Open Google Chrome, then Microsoft Word, and paste it into Excel.',
  'I bought a Samsung Galaxy and an Apple Watch on Black Friday.',
  'The update to Windows Server broke Visual Studio again.',
  'Use Apple Pay or Mada at the till, not PayPal.',
  'The PlayStation Plus subscription renews on the first of the month.',
  // days, months, holidays
  'The meeting is on Monday, not Tuesday, and the deadline is in January.',
  'Eid al-Fitr falls in April this year, and Ramadan begins in March.',
  'From Sunday to Thursday the office opens at nine.',
  'Happy New Year to everyone at the office.',
  // headings, subject lines, title case
  'Meeting Notes From Monday Morning',
  'Quarterly Budget Review and Planning Session',
  'Subject: Invoice Overdue Payment Reminder',
  'Terms And Conditions Of Sale',
  // ordinary English with capitals
  'Everyone said the weather was fine, and Nobody complained.',
  'Dear Sir, Please find the attached Invoice and the Delivery Note.',
  'Thanks, Best Regards, and see you on Monday.',
  'The Doctor said the Patient should rest, and the Nurse agreed.',
  'The Landlord asked the Tenant for the Deposit.',
  'He speaks Arabic, English and some French.',
  'Total Amount Due: see the attached Summary Report.',
  'I said yes. She said no. They said maybe.',
  'The Company and the Contractor agree as follows.',
  // Arabic
  'قالت لي إن الموعد غدا الساعة الخامسة.',
  'اتصلت بالمستشفى وسألت عن الموعد.',
  'ذهبنا إلى الرياض ثم إلى جدة يوم الخميس.',
  'قال إنه سيرسل الفاتورة بعد العيد.',
  'تحدثت مع الشركة عن العقد الجديد.',
  'راسلت الدعم الفني وقال أحدهم إن المشكلة معروفة.',
  'اتصلت بشركة الاتصالات السعودية وقالت الموظفة إن الخط سيعمل غدا.',
  'سامي ومحمد جاءا اليوم.',
  // not words
  'Transfer 5,000 SAR to IBAN SA03 8000 0000 6080 1016 7519 by Friday.',
  'Version 2.1.0 of the app shipped; see CHANGELOG and README.',
];

describe('what the heuristic reading leaves alone', () => {
  for (const text of QUIET) {
    it(text, () => {
      assert.deepEqual(guess(text, ['Sami Haddad']), [], text);
    });
  }
  it('says nothing on an empty or lower case text', () => {
    assert.deepEqual(guess(''), []);
    assert.deepEqual(guess('nobody here but us chickens'), []);
  });
});
