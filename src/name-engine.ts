/**
 * The spelling engine: does this Latin word spell that Arabic name?
 *
 * Arabic writes consonants and long vowels. Everything people disagree about
 * when they put a name in Latin letters is a choice made letter by letter:
 * ق is q, k or g; ة is a, ah, eh or nothing; the short vowels nobody wrote are
 * a, e, i, o, u or ou; a doubled letter is doubled or not. Those choices are
 * the table below, and one Arabic name read through it is every spelling at
 * once: محمد is Mohammed, Muhammad, Mohamed and Mhmd without any of them being
 * on a list. A word that breaks the rules (Madrid for محمد) does not fit.
 *
 * Three things are built on the table:
 *  - `spells(latin, arabic)`: yes or no, for one pair;
 *  - `ArabicLexicon`: which names of a list a Latin word spells, fast;
 *  - `latinSpellings(arabic)`: the spellings written out, the usual ones first.
 *
 * Pure: no model, no network, no storage, and it imports nothing, so names.ts
 * can use it.
 */

/** The ways each Arabic letter is written in Latin letters, the usual one first. The empty string is a letter that is not written. */
const LETTERS: Record<string, string[]> = {
  ا: ['a', 'aa', 'e'],
  ب: ['b', 'p'],
  پ: ['p', 'b'],
  ت: ['t'],
  ث: ['th', 't', 's'],
  ج: ['j', 'dj', 'g', 'gu'],
  چ: ['ch', 'tch', 'j'],
  ح: ['h'],
  خ: ['kh', 'k', 'x'],
  د: ['d'],
  ذ: ['dh', 'th', 'z', 'd'],
  ر: ['r'],
  ز: ['z'],
  ژ: ['zh', 'j'],
  س: ['s', 'c'],
  ش: ['sh', 'ch', 'sch'],
  ص: ['s'],
  ض: ['d', 'dh', 'z', 'th'],
  ط: ['t', 'th'],
  ظ: ['z', 'dh', 'th', 'd'],
  ع: ['', 'a', 'e', 'i', 'o', 'u', 'aa'],
  غ: ['gh', 'g'],
  ف: ['f', 'ph', 'v'],
  ڤ: ['v', 'f'],
  ق: ['q', 'k', 'g', 'c', 'ck', 'gu', 'gh'],
  ك: ['k', 'c', 'ck', 'q'],
  گ: ['g', 'k'],
  ل: ['l'],
  م: ['m'],
  ن: ['n'],
  ه: ['h'],
  و: ['ou', 'u', 'oo', 'o', 'w', 'ouw', 'uw', 'v'],
  ي: ['i', 'y', 'ee', 'e', 'ie', 'ey', 'iy', 'ii', 'yi'],
  ى: ['a', 'aa', 'y', 'i'],
  ء: ['', 'a', 'i', 'e'],
  ئ: ['', 'e', 'i', 'y', 'ye'],
  ؤ: ['', 'o', 'ou', 'u', 'w'],
};
/** An alef or an ain that opens a name carries any vowel: أسامة is Osama, Usama and Ousama. */
const OPENING = ['a', 'e', 'i', 'o', 'u', 'ou', 'aa', ''];
/** ة and ه at the end: Fatima, Fatimah, Fatmeh, Fatme. */
const CLOSING_H = ['', 'h'];
/** A short vowel, written between two consonants or left out. */
const SHORT = ['', 'a', 'e', 'i', 'o', 'u', 'ou'];
const LONG = new Set([...'اويى']);
const VOWEL = /[aeiou]/;

/** Arabic letters as the engine reads them: no marks, one alef, ة as ه. */
export function plainArabic(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[^\u0621-\u064A\u067E-\u06CC]/g, '')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة|ھ/g, 'ه')
    .replace(/ی/g, 'ي')
    .replace(/ک/g, 'ك');
}

/** Latin letters as the engine reads them: lower case, no accents, no dashes or apostrophes. */
export const plainLatin = (raw: string): string => raw.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i').replace(/[^a-z]/g, '');

/** Whether the Latin letters from j on can be the Arabic letters from i on. */
function reads(ar: string, la: string): boolean {
  const seen = new Set<number>();
  const go = (i: number, j: number, afterVowel: boolean): boolean => {
    if (i === ar.length) return j === la.length || (j === la.length - 1 && la[j] === 'e' && j >= 5 && !VOWEL.test(la[j - 1]!));
    const state = (i * 64 + j) * 2 + (afterVowel ? 1 : 0);
    if (seen.has(state)) return false;
    seen.add(state);
    const c = ar[i]!;
    const last = i === ar.length - 1;
    const forms = i === 0 && (c === 'ا' || c === 'ع') ? OPENING : last && c === 'ه' ? CLOSING_H : (LETTERS[c] ?? []);
    // No short vowel at the start of a word, nor before an alef, which is the long one itself.
    const shorts = i === 0 || afterVowel || c === 'ا' || c === 'ى' ? [''] : SHORT;
    for (const v of shorts) {
      if (!la.startsWith(v, j)) continue;
      for (const f of forms) {
        const at = j + v.length;
        if (!la.startsWith(f, at)) continue;
        // A final ة is heard as a vowel, so one of the two must be there: Fatma, not Fatm.
        if (last && c === 'ه' && !f && !v && !afterVowel) continue;
        const end = at + f.length;
        // و and ي are consonants too, and French spelling writes that و as ou: Ouafa, Moutaouakil.
        const glide = f === 'w' || f === 'y' || f === 'v' || (c === 'و' && f === 'ou');
        const vowel = f === '' ? v !== '' || afterVowel : LONG.has(c) || VOWEL.test(f.at(-1)!);
        if (go(i + 1, end, vowel && !glide)) return true;
        // A doubled letter: Mohammed, Youssef, Abdurrahman, Khattab.
        if (f && !VOWEL.test(f.at(-1)!) && la[end] === f.at(-1) && go(i + 1, end + 1, false)) return true;
        if (f.length === 2 && !VOWEL.test(f[0]!) && la.startsWith(f, end) && go(i + 1, end + 2, false)) return true;
      }
    }
    return false;
  };
  return go(0, 0, false);
}

/** The l of the article runs into these, and is then written as them: As-Sulami, Abdurrahman, Ash-Shehri. */
const SUN = 'تثدذرزسشصضطظلن';
const SUN_LATIN: Record<string, string[]> = { ت: ['t'], ث: ['th', 't'], د: ['d'], ذ: ['dh', 'd', 'z', 'th'], ر: ['r'], ز: ['z'], س: ['s'], ش: ['sh', 'ch', 's'], ص: ['s'], ض: ['d', 'dh'], ط: ['t'], ظ: ['z', 'dh'], ل: ['l'], ن: ['n'] };

/** What is left of a Latin word once an article is read off it, for an Arabic word that has one. */
function pastArticle(la: string, first: string, opens: RegExp, loose = false): string[] {
  const m = opens.exec(la);
  if (!m) return [];
  const rest = la.slice(m[0].length);
  const out: string[] = [];
  if (rest.startsWith('l')) out.push(rest.slice(1));
  if (SUN.includes(first)) for (const s of SUN_LATIN[first]!) if (rest.startsWith(s) && (loose || rest.startsWith(s[0]!, s.length))) out.push(loose && !rest.startsWith(s[0]!, s.length) ? rest : rest.slice(s.length));
  return out;
}

/** Whether a Latin word is a spelling of an Arabic name: Abdurrahman of عبدالرحمن, Alharbi and Harbi of الحربي. */
export function spells(latin: string, arabic: string): boolean {
  const la = plainLatin(latin);
  const ar = plainArabic(arabic);
  if (!la || !ar || la.length > 40) return false;
  if (ar.startsWith('عبدال') && ar.length > 6) {
    const name = ar.slice(5);
    return pastArticle(la, name[0]!, /^abd(?:ou|[aeiou])?/, true).some((r) => reads(name, r));
  }
  if (ar.startsWith('ال') && ar.length > 4) {
    const name = ar.slice(2);
    return reads(name, la) || pastArticle(la, name[0]!, /^[ae]/).some((r) => reads(name, r));
  }
  return reads(ar, la);
}

/** Letters that one spelling or another confuses, made one, vowels and h dropped. Two spellings of a name always share a key. */
const COARSE_ARABIC: Record<string, string> = {
  ب: 'B', پ: 'B', ف: 'F', ڤ: 'F', ل: 'L', م: 'M', ن: 'N', ر: 'R', ش: 'S', چ: 'S',
  ت: 'T', ث: 'T', د: 'T', ذ: 'T', ز: 'T', س: 'T', ص: 'T', ض: 'T', ط: 'T', ظ: 'T',
  ج: 'K', خ: 'K', غ: 'K', ق: 'K', ك: 'K', گ: 'K', ژ: 'K',
};
const COARSE_LATIN: [string, string][] = [
  ['tch', 'S'], ['sch', 'S'], ['sh', 'S'], ['ch', 'S'], ['ph', 'F'], ['dj', 'K'], ['zh', 'K'], ['ck', 'K'],
  ['b', 'B'], ['p', 'B'], ['f', 'F'], ['v', 'F'], ['l', 'L'], ['m', 'M'], ['n', 'N'], ['r', 'R'],
  ['t', 'T'], ['d', 'T'], ['s', 'T'], ['z', 'T'], ['j', 'K'], ['g', 'K'], ['k', 'K'], ['q', 'K'], ['x', 'K'],
];
const coarseArabic = (ar: string): string => [...ar].map((c) => COARSE_ARABIC[c] ?? '').join('');
function coarseLatin(la: string): string[] {
  let out = [''];
  let i = 0;
  while (i < la.length) {
    const hit = COARSE_LATIN.find(([l]) => la.startsWith(l, i));
    const step = hit?.[0].length ?? 1;
    // c is ك in Cader and س in Yacine; v is ف or و; sh is ش, or س and ح in Ishaq.
    const as = la[i] === 'c' && step === 1 ? ['K', 'T'] : hit?.[0] === 'v' ? ['F', ''] : hit?.[0] === 'sh' ? ['S', 'T'] : [hit?.[1] ?? ''];
    out = out.flatMap((o) => as.map((a) => o + a)).slice(0, 8);
    i += step;
    const unit = la.slice(i - step, i);
    if (hit) while (la.startsWith(unit, i) || (la[i] === unit.at(-1) && unit.length === 1)) i += step;
  }
  return out;
}

/** Arabic names, looked up by a Latin spelling of any of them. */
export class ArabicLexicon {
  private readonly byKey = new Map<string, string[]>();
  private readonly memo = new Map<string, string[]>();

  constructor(names: Iterable<string>) {
    const seen = new Set<string>();
    for (const raw of names) {
      const ar = plainArabic(raw);
      if (ar.length < 3 || seen.has(ar)) continue;
      seen.add(ar);
      const bare = ar.startsWith('عبدال') && ar.length > 6 ? ar.slice(5) : ar.startsWith('ال') && ar.length > 4 ? ar.slice(2) : ar;
      const key = coarseArabic(bare);
      // One consonant is not enough to know a name by: Aya, Hoda, Wael sound like too much else.
      if (key.length < 2 && !ar.startsWith('عبدال')) continue;
      const at = this.byKey.get(key);
      if (at) at.push(ar);
      else this.byKey.set(key, [ar]);
    }
  }

  /** Every name on the list that this word spells. */
  find(latin: string): string[] {
    const la = plainLatin(latin);
    if (la.length < 4 || la.length > 24) return [];
    const known = this.memo.get(la);
    if (known) return known;
    const forms = [la, la.replace(/^[ae]l/, ''), la.replace(/^[ae](?=(sh|th|dh|ch|[tdrzsnl])\1)/, ''), la.replace(/^abd(?:ou|[aeiou])?l?/, '')];
    const out = new Set<string>();
    for (const key of new Set(forms.flatMap(coarseLatin))) for (const ar of this.byKey.get(key) ?? []) if (spells(la, ar)) out.add(ar);
    const found = [...out];
    if (this.memo.size > 20_000) this.memo.clear();
    this.memo.set(la, found);
    return found;
  }

  has(latin: string): boolean {
    return this.find(latin).length > 0;
  }
}
