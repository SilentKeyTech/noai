/**
 * One person, however the name is typed.
 *
 * A bank types the same customer as مسفر الأحمري, Musfer Al-Ahmari, Musfir
 * Alahmari and Mesfer Ahmari. Two things are worked out here from the one
 * spelling somebody entered:
 *
 *  - `spellingsFor`: the usual other spellings, in both scripts, to show them;
 *  - `NameIndex`: a finder that recognises the name in a text by how it sounds,
 *    so a spelling nobody thought of is found too.
 *
 * It compares consonants. Short vowels are not written in Arabic and are what
 * people vary most in Latin letters, so Musfer, Mesfir and مسفر are all m-s-f-r.
 * Two parts of a name in a row must agree (given and family name, say), because
 * one part alone, such as Ali, sounds like too much else.
 *
 * Pure: no model, no network, no storage.
 */
import { CUE_ARABIC, CUE_LATIN_TITLE, GIVEN_ARABIC, INVISIBLE, STOP_ARABIC, STOP_LATIN, isArabicWord, isEnglish, normToken, spellingsOf, worldKey } from './names.ts';

const ARABIC = /[\u0600-\u06FF]/;
const WORD = /[\p{L}\p{M}\u0640]+(?:['’-][\p{L}\p{M}\u0640]+)*/gu;

/** Words that join or open a name and carry none of its sound. */
const JOINERS = new Set('al el bin ibn bint ben de da di du del van von der den la le ال بن بنت ابن'.split(' ').map(normToken));
/** Words that belong to the word after them: Abu Fahad, عبد الله. */
const LEADS = new Set('abu abou abo umm um abd abdul abdel abdal ابو ام عبد'.split(' ').map(normToken));

const LETTER: Record<string, string> = {
  ب: 'B', پ: 'B', ت: 'T', ط: 'T', ث: 'T|S', ج: 'J', چ: 'J', ح: 'H', ه: 'H', خ: 'X', د: 'D', ض: 'D|Z', ذ: 'D|Z', ظ: 'Z|D', ر: 'R', ز: 'Z', ژ: 'Z',
  س: 'S', ص: 'S', ش: 'C', غ: 'G', ف: 'F', ڤ: 'F', ق: 'K', ك: 'K', گ: 'K|J', ل: 'L', م: 'M', ن: 'N',
};
const LATIN: [string, string][] = [
  ['tsch', 'C'], ['sch', 'C'], ['sh', 'C'], ['ch', 'C|K'], ['kh', 'X'], ['gh', 'G'], ['dh', 'D|Z'], ['th', 'T|D|S'], ['ph', 'F'], ['dj', 'J'], ['ck', 'K'],
  ['b', 'B'], ['p', 'B'], ['t', 'T'], ['j', 'J'], ['h', 'H'], ['d', 'D'], ['r', 'R'], ['z', 'Z'], ['s', 'S'], ['f', 'F'], ['v', 'F'], ['q', 'K'], ['k', 'K'],
  ['c', 'K|S'], ['g', 'K|J|G'], ['x', 'KS'], ['l', 'L'], ['m', 'M'], ['n', 'N'],
];
/** At most this many readings of one word are kept: c, g and th can each be two or three sounds. */
const MAX_READINGS = 24;

function sounds(letters: string[]): string[] {
  let out = [''];
  for (const l of letters) {
    const next: string[] = [];
    for (const o of out) for (const s of l.split('|')) next.push(o + s);
    out = next.slice(0, MAX_READINGS);
  }
  return out;
}

/** How one word may sound, as consonants. Several readings when a letter has several sounds. */
export function soundsOf(word: string): string[] {
  let w = normToken(word);
  // A family of spellings sounds like its first member: Mohd is Mohammed.
  if (ARABIC.test(w)) {
    if (w.startsWith('ال') && w.length > 4) w = w.slice(2);
    // ة is written ه or not at all, and is not heard; و and ي are heard only at the start.
    const body = w.replace(/ه$/, '').replace(/[ءئؤ]/g, '');
    const letters: string[] = [];
    [...body].forEach((c, i) => {
      if (c === 'و' && i === 0) letters.push('W');
      else if (c === 'ي' && i === 0) letters.push('Y');
      else if (LETTER[c] && letters.at(-1) !== LETTER[c]) letters.push(LETTER[c]);
      else if (LETTER[c] && body[i - 1] !== c) letters.push(LETTER[c]);
    });
    return sounds(letters);
  }
  const plain = worldKey(w).replace(/[^a-z]/g, '');
  const forms = [plain];
  // Al written onto the name: Alahmari, As-Sulami, Ash-Shehri.
  const dashed = /^(?:a|e)(?:l|sh|s|d|z|t|th|n|r|dh)-(.{3,})$/.exec(worldKey(w));
  if (dashed) forms.splice(0, 1, dashed[1]!.replace(/[^a-z]/g, ''));
  else if (/^al.{4,}/.test(plain)) forms.push(plain.slice(2));
  const out = new Set<string>();
  for (const f of forms) {
    const letters: string[] = [];
    let i = 0;
    const body = f.length > 3 ? f.replace(/(?<=[aeiou])h$/, '') : f;
    if (/^(?:w|ou[aei])/.test(body)) letters.push('W');
    else if (/^y/.test(body)) letters.push('Y');
    while (i < body.length) {
      const hit = LATIN.find(([l]) => body.startsWith(l, i));
      if (!hit) {
        i += 1;
        continue;
      }
      letters.push(hit[1]);
      i += hit[0].length;
      // A doubled letter is one sound: Hassan, Abdullah.
      while (body.startsWith(hit[0], i)) i += hit[0].length;
    }
    for (const s of sounds(letters)) {
      out.add(s);
      // The l of Abdul runs into a sun letter: Abdurrahman, Abdussalam.
      const run = /^BD([RSZDTNC])(.*)$/.exec(s);
      if (run && /^abdu?e?(r|s|z|d|t|n)/.test(body)) out.add(`BDL${run[1]!}${run[2]!}`);
    }
  }
  return [...out];
}

interface Part {
  from: number;
  to: number;
  text: string;
  cap: boolean;
}

/** The parts of a name or a text that carry sound, with Abdul and Abu joined to the word after them. */
function partsOf(text: string): (Part & { gap: boolean })[] {
  const raw = [...text.matchAll(WORD)].map((m) => ({ from: m.index, to: m.index + m[0].length, text: /['’]s$/i.test(m[0]) && m[0].length > 3 ? m[0].slice(0, -2) : m[0] }));
  const out: (Part & { gap: boolean })[] = [];
  let end = -1;
  for (let i = 0; i < raw.length; i++) {
    let w = raw[i]!;
    const n = normToken(w.text);
    // gap: this part does not follow straight after the one before it
    const near = (a: number, b: number): boolean => /^[ \t\u00A0]*$/.test(text.slice(a, b));
    const next = raw[i + 1];
    const joiner = JOINERS.has(n);
    if (joiner) {
      if (end >= 0 && near(end, w.from)) end = w.to;
      continue;
    }
    if (LEADS.has(n) && next && near(w.to, next.from)) {
      // Abdul Al Rahman is not written, but عبد ال رحمن is.
      let k = i + 1;
      while (raw[k + 1] && JOINERS.has(normToken(raw[k]!.text)) && near(raw[k]!.to, raw[k + 1]!.from)) k += 1;
      w = { from: w.from, to: raw[k]!.to, text: w.text + raw[k]!.text.replace(/^al-/i, '') };
      i = k;
    }
    out.push({ from: w.from, to: w.from + w.text.length > w.to ? w.to : Math.max(w.from + w.text.length, raw[i]!.from + raw[i]!.text.length), text: w.text, cap: ARABIC.test(w.text) || /^\p{Lu}/u.test(w.text), gap: end < 0 || !near(end, w.from) });
    end = out.at(-1)!.to;
  }
  return out;
}

// ---------------------------------------------------------------- spellings to show

/** Common names in both scripts, the usual Latin spellings first. Families of the same name in names.ts are added to these. */
const PAIRS = new Map<string, string[]>();
const LATIN_TO_ARABIC = new Map<string, string>();
for (const line of `
مسفر Musfer Mesfer Misfer|مناحي Manahi Menahi|هزاع Hazza Hazaa|بتال Battal Bataal|طراد Traad Trad|ذعار Thaar Dhaar|معيض Moeed Muaidh|عايض Ayed Ayedh|عائض Ayedh Aaidh
مشعل Mishaal Meshal Mishal|مشاري Mishari Meshari|سعود Saud Saoud|تركي Turki Turky|بندر Bandar Bander|بدر Badr Bader|نايف Nayef Naif|نواف Nawaf Nawwaf|متعب Mutaib Miteb
سلطان Sultan|سعد Saad Sa'ad|سعيد Saeed Said Saied|صالح Saleh Salih|سالم Salem Salim|سامي Sami Samy|حمد Hamad|حامد Hamed Hamid|ماجد Majed Majid|طلال Talal|راشد Rashed Rashid
ناصر Nasser Nasir Naser|منصور Mansour Mansoor|عادل Adel Adil|علي Ali Aly|عمرو Amr Amro|رائد Raed Raid|زكي Zaki|وائل Wael Wail|هاني Hani Hany|هشام Hisham Hesham
سليمان Sulaiman Suleiman Soliman|يعقوب Yaqoub Yacoub|موسى Mousa Musa|عيسى Issa Eisa|انس Anas|معاذ Muath Moaz Muadh|غانم Ghanem Ghanim|فالح Faleh Falih|مبارك Mubarak Mobarak
عبدالمجيد Abdulmajeed Abdulmajid|عبدالكريم Abdulkarim Abdulkareem|عبداللطيف Abdullatif Abdulatif|عبدالمحسن Abdulmohsen Abdulmuhsin|عبدالملك Abdulmalik Abdulmalek|عبدالاله Abdulelah Abdulilah|عبدالسلام Abdulsalam Abdussalam|عبدالهادي Abdulhadi|عبدالوهاب Abdulwahab|عبدالرزاق Abdulrazzaq Abdulrazak
منيره Munira Muneera Monira|موضي Moudi Modhi|لطيفه Latifa Lateefa|لولوه Lulwa Lolwah|العنود Alanoud Al-Anoud|الجوهره Aljawhara Al-Johara|هيفاء Haifa Hayfa|هند Hind|غاده Ghada|امل Amal|نوف Nouf Nof|ندى Nada|دانه Dana Danah|شيخه Sheikha Shaikha|بدريه Badriah Badria|جواهر Jawaher Jawahir|مها Maha|منى Mona Muna|سلمى Salma|رنا Rana|هيا Haya|ابتسام Ibtisam Ebtisam|اسماء Asma Asmaa|امنه Amna Amina
القحطاني Al-Qahtani Alkahtani Gahtani|العتيبي Al-Otaibi Al-Utaibi|المطيري Al-Mutairi Al-Mutayri|الدوسري Al-Dosari Al-Dossary Al-Dawsari|الغامدي Al-Ghamdi Al-Ghamedi|الزهراني Al-Zahrani Az-Zahrani|الحربي Al-Harbi
الشهري Al-Shehri Al-Shahri Ash-Shehri|الشمري Al-Shammari Al-Shamri|العنزي Al-Anazi Al-Enezi Al-Anezi|الراجحي Al-Rajhi Al-Rajehi|السبيعي Al-Subaie Al-Sebaie|المالكي Al-Malki Al-Maliki|البلوي Al-Balawi Al-Blewi|الجهني Al-Juhani Al-Johani
العسيري Al-Asiri Al-Aseeri|الاحمري Al-Ahmari Al-Ahmary|اليامي Al-Yami|العمري Al-Omari Al-Amri|القرني Al-Qarni Al-Garni|الشهراني Al-Shahrani|الرشيدي Al-Rashidi Al-Rasheedi|التميمي Al-Tamimi|السلمي Al-Sulami As-Sulami|الثقفي Al-Thaqafi|الخالدي Al-Khaldi Al-Khalidi|الهاجري Al-Hajri|العجمي Al-Ajmi
`
  .trim()
  .split(/[|\n]/)) {
  const [ar, ...latin] = line.trim().split(/\s+/);
  PAIRS.set(normToken(ar!), latin);
  for (const l of latin) LATIN_TO_ARABIC.set(bareLatin(l), ar!);
}

function bareLatin(w: string): string {
  return worldKey(w.toLowerCase().replace(/’/g, "'")).replace(/^(?:al|az|as|ash|el)-/, '').replace(/[^a-z]/g, '');
}

const title = (w: string): string => w.replace(/(^|-)(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

const ROMAN: Record<string, string> = {
  ا: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'j', ح: 'h', خ: 'kh', د: 'd', ذ: 'dh', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't', ظ: 'dh', ع: 'a', غ: 'gh',
  ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ء: '', ئ: 'e', ؤ: 'o', ى: 'a', پ: 'p', چ: 'ch', گ: 'g', ژ: 'zh', ڤ: 'v',
};

/** An Arabic word in Latin letters, when it is on no list: long vowels as written, a short a where two consonants meet. */
function romanise(raw: string): string {
  const w = [...normToken(raw)];
  let out = '';
  w.forEach((c, i) => {
    const vowel = /[aeiou]$/.test(out);
    if (c === 'و') out += i === 0 || /^[اوي]$/.test(w[i + 1] ?? '') ? 'w' : vowel ? 'w' : 'ou';
    else if (c === 'ي') out += i === 0 || w[i + 1] === 'ا' ? 'y' : vowel ? 'i' : i === w.length - 1 ? 'i' : 'ee';
    else if (c === 'ه' && i === w.length - 1) out += vowel ? 'h' : 'ah';
    else if (c === 'ع') out += vowel || w[i + 1] === 'ا' || w[i + 1] === 'و' || w[i + 1] === 'ي' ? '' : 'a';
    else if (c === 'ا') out += vowel ? '' : 'a';
    else {
      const s = ROMAN[c] ?? '';
      if (out && !vowel && i > 0 && (i === 1 || i === w.length - 1)) out += 'a';
      out += s;
    }
  });
  return out;
}

const ARABISE: [string, string][] = [
  ['sch', 'ش'], ['sh', 'ش'], ['ch', 'تش'], ['kh', 'خ'], ['gh', 'غ'], ['dh', 'ذ'], ['th', 'ث'], ['ph', 'ف'], ['ck', 'ك'], ['oo', 'و'], ['ou', 'و'], ['ee', 'ي'], ['ai', 'اي'], ['ay', 'اي'],
  ['ei', 'اي'], ['ey', 'ي'], ['ie', 'ي'], ['aa', 'ا'], ['a', 'ا'], ['b', 'ب'], ['c', 'ك'], ['d', 'د'], ['e', 'ي'], ['f', 'ف'], ['g', 'ج'], ['h', 'ه'], ['i', 'ي'], ['j', 'ج'], ['k', 'ك'],
  ['l', 'ل'], ['m', 'م'], ['n', 'ن'], ['o', 'و'], ['p', 'ب'], ['q', 'ق'], ['r', 'ر'], ['s', 'س'], ['t', 'ت'], ['u', 'و'], ['v', 'ف'], ['w', 'و'], ['x', 'كس'], ['y', 'ي'], ['z', 'ز'],
];

/** A Latin word in Arabic letters, when it is on no list: Santos, سانتوس. */
function arabise(raw: string): string {
  const w = worldKey(raw.toLowerCase()).replace(/[^a-z]/g, '').replace(/([bcdfghjklmnpqrstvwxz])\1/g, '$1');
  let out = /^[eiou]/.test(w) ? 'ا' : '';
  let i = 0;
  while (i < w.length) {
    const hit = ARABISE.find(([l]) => w.startsWith(l, i))!;
    // A short e inside a word is not written: Fernandes, فرناندس.
    if (!(hit[0] === 'e' && i > 0 && i < w.length - 1)) out += hit[1];
    i += hit[0].length;
  }
  return out;
}

/** The spellings of one part of a name, the one entered first, then the other script. */
function partSpellings(raw: string): { same: string[]; other: string[] } {
  const ar = ARABIC.test(raw);
  const n = normToken(raw);
  const family = spellingsOf(raw);
  const latinFamily = family.filter((f) => !ARABIC.test(f)).map(title);
  const arabicFamily = family.filter((f) => ARABIC.test(f));
  if (ar) {
    const listed = PAIRS.get(n) ?? PAIRS.get(`ال${n}`);
    const article = n.startsWith('ال') && n.length > 4;
    const latin = latinFamily.length ? latinFamily : listed ? listed : [article ? `Al-${title(romanise(n.slice(2)))}` : title(romanise(n))];
    const own = n.startsWith('عبد') && n.length > 4 ? [`عبد ${n.slice(3)}`] : [];
    return { same: [raw, ...own], other: latin };
  }
  const bare = bareLatin(raw);
  const known = LATIN_TO_ARABIC.get(bare);
  const listed = known ? PAIRS.get(normToken(known))! : [];
  const article = /^(?:al|el)-/i.test(raw);
  return {
    same: [raw, ...latinFamily, ...listed],
    other: arabicFamily.length ? arabicFamily.slice(0, 1) : known ? [known] : [article ? `ال${arabise(bare)}` : arabise(raw)],
  };
}

/** The ways an Al- name is written: Al-Ahmari, Al Ahmari, Alahmari, Ahmari. */
const articled = (w: string): string[] => {
  const m = /^(Al|El)-(.+)$/.exec(w);
  return m ? [w, `${m[1]!} ${m[2]!}`, m[1]! + m[2]!.toLowerCase(), m[2]!] : [w];
};

export const MAX_SPELLINGS = 14;

/**
 * The usual other ways to write a name, the entered one left out: other Latin
 * spellings, the Arabic for a Latin name and the Latin for an Arabic one, with
 * Al- written each way, and the first and last name without the middle ones.
 */
export function spellingsFor(name: string): string[] {
  const clean = tidyName(name);
  const words = clean.split(' ');
  // Al Ahmari, عبد الله and Abdul Rahman are one part of a name each.
  const parts: string[] = [];
  const joins: boolean[] = [];
  for (let i = 0; i < words.length; i++) {
    const n = normToken(words[i]!);
    const next = words[i + 1];
    if ((n === 'al' || n === 'el') && next) {
      parts.push(`${title(n)}-${title(next)}`);
      i += 1;
    } else if ((n === 'عبد' || n === 'ال' || /^abd[aeu]?l?$/.test(n)) && next) {
      parts.push(ARABIC.test(next) ? words[i]!.replace(/^آل$/, 'ال') + next : title(n.length === 3 ? `${n}ul` : n) + next.toLowerCase().replace(/^al-/, ''));
      i += 1;
    } else parts.push(words[i]!);
    joins.push(JOINERS.has(n) && parts.at(-1) === words[i]);
  }
  const seen = new Set([clean.toLowerCase()]);
  const out: string[] = [];
  const add = (s: string): void => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (!t || seen.has(t.toLowerCase()) || out.length >= MAX_SPELLINGS) return;
    seen.add(t.toLowerCase());
    out.push(t);
  };
  const joiner: Record<string, string> = { بن: 'bin', بنت: 'bint', ابن: 'ibn', ابو: 'Abu', ام: 'Umm', bin: 'بن', bint: 'بنت', ibn: 'ابن', abu: 'أبو', abou: 'أبو', umm: 'أم' };
  const split = parts.map((p, i) => {
    const j = joiner[normToken(p)];
    if (j) return { same: [p], other: [j] };
    if (joins[i]) return { same: [p], other: [] };
    return partSpellings(p);
  });
  const pick = (side: 'same' | 'other', turn: number): string => split.map((s) => (s[side].length ? s[side][turn % s[side].length]! : '')).join(' ');
  const last = split.length - 1;
  const arabic = ARABIC.test(clean);
  // The other script first: it is the one a list never has.
  const latin = arabic ? 'other' : 'same';
  add(pick('other', 0));
  const widest = Math.max(...split.map((s) => s[latin].length));
  for (let t = 0; t < Math.min(widest, 5); t++) add(pick(latin, t));
  const base = split.map((s) => s[latin][0] ?? '');
  if (last > 0) for (const f of articled(base[last]!)) add([...base.slice(0, last), f].join(' '));
  if (arabic) for (let t = 1; t < 3; t++) add(pick('same', t));
  const content = split.map((_, i) => i).filter((i) => !joins[i] && !joiner[normToken(parts[i]!)]);
  if (content.length > 2) {
    const [a, z] = [content[0]!, content.at(-1)!];
    for (const side of ['same', 'other'] as const) add(`${split[a]![side][0] ?? ''} ${split[z]![side][0] ?? ''}`);
  }
  return out;
}

// ---------------------------------------------------------------- a name as entered

/** A name as staff type or paste it, tidied: no title, no number, single spaces. */
export function tidyName(raw: string): string {
  const words = [...raw.normalize('NFKC').replace(INVISIBLE, '').matchAll(WORD)].map((m) => m[0]);
  while (words.length > 1 && (CUE_LATIN_TITLE.has(normToken(words[0]!)) || (CUE_ARABIC.has(normToken(words[0]!)) && !/^[اأ]مير/.test(words[0]!)))) words.shift();
  return words.join(' ');
}

/** Why a line cannot be kept as a name, or null when it can. */
export function whyNotAName(raw: string): string | null {
  const name = tidyName(raw);
  const words = name.split(' ').filter(Boolean);
  if (words.length === 0) return 'There is no name in it.';
  if (/\d{4,}/.test(raw.normalize('NFKC'))) return 'It has a number in it. Numbers are hidden without being listed.';
  if (words.length > 9 || name.length > 120) return 'It is too long for a name.';
  if (words.length === 1) {
    const n = normToken(words[0]!);
    if (n.length < 2) return 'It is too short.';
    // One everyday word would be hidden in everybody's messages.
    if (STOP_LATIN.has(n) || STOP_ARABIC.has(n) || (!/^\p{Lu}/u.test(words[0]!) && isEnglish(n))) return 'It is an everyday word. Add the full name.';
  }
  return null;
}

// ---------------------------------------------------------------- finding them

interface Entry {
  /** how each part may sound */
  parts: Set<string>[];
  /** the parts as compared, letter for letter */
  words: string[];
}

/** Finds listed names in a text, in any spelling. Thousands of names cost no more than a few: only those whose first name is in the text are looked at. */
export class NameIndex {
  private readonly first = new Map<string, Entry[]>();
  private readonly single = new Set<string>();
  /** every listed spelling, word for word, by its first word */
  private readonly exact = new Map<string, string[][]>();
  /** a family name, or an unusual given name, that is enough on its own */
  private readonly alone = new Set<string>();

  constructor(names: { name: string; also?: string[] }[]) {
    for (const { name, also } of names) {
      for (const n of [name, ...(also ?? [])]) this.addExact(n);
      this.add(name);
    }
  }

  private addExact(name: string): void {
    const words = partsOf(name).map((p) => normToken(p.text));
    if (words.length === 1) this.single.add(words[0]!);
    if (words.length < 2) return;
    const at = this.exact.get(words[0]!);
    if (!at) this.exact.set(words[0]!, [words]);
    else if (!at.some((o) => o.join(' ') === words.join(' '))) at.push(words);
  }

  private add(name: string): void {
    const parts = partsOf(name);
    if (parts.length === 0) return;
    if (parts.length === 1) {
      const { same, other } = partSpellings(parts[0]!.text);
      for (const s of [...same, ...other].flatMap(articled)) if (!s.includes(' ')) this.single.add(normToken(s));
      return;
    }
    const entry: Entry = { parts: parts.map((p) => new Set(soundsOf(p.text))), words: parts.map((p) => normToken(p.text)) };
    for (const s of entry.parts[0]!) {
      const at = this.first.get(s);
      if (at) at.push(entry);
      else this.first.set(s, [entry]);
    }
    for (const w of entry.words) {
      const everyday = ARABIC.test(w) ? isArabicWord(w) || isArabicWord(w.replace(/^ال/, '')) : isEnglish(w);
      if (w.length >= 4 && !everyday && !STOP_LATIN.has(w) && !STOP_ARABIC.has(w)) this.alone.add(w);
    }
  }

  /** Every listed name in the texts, as it is written there. */
  find(texts: string[]): string[] {
    const out = new Set<string>();
    for (const raw of texts) {
      const text = raw.replace(INVISIBLE, ' ');
      const toks = partsOf(text);
      const sound = toks.map((t) => soundsOf(t.text));
      toks.forEach((t, i) => {
        const n = normToken(t.text);
        // و, ب, ل attached to an Arabic name: ومسفر, لمسفر.
        const prefixed = ARABIC.test(n) && /^[وبلفك]/.test(n) && n.length > 3 ? n.slice(1) : null;
        for (const w of prefixed ? [n, prefixed] : [n]) if (this.single.has(w) || (this.alone.has(w) && t.cap)) out.add(text.slice(w === n ? t.from : t.from + 1, t.to));
        for (const shift of prefixed ? [0, 1] : [0]) {
          const heard = shift ? soundsOf(t.text.slice(1)) : sound[i]!;
          let far = -1;
          for (const words of this.exact.get(shift ? prefixed! : n) ?? []) {
            if (words.every((w, x) => x === 0 || (toks[i + x] && !toks[i + x]!.gap && normToken(toks[i + x]!.text) === w))) far = Math.max(far, i + words.length - 1);
          }
          for (const s of heard) for (const e of this.first.get(s) ?? []) if (sameArticle(shift ? prefixed! : n, e.words[0]!)) far = Math.max(far, reach(e, toks, sound, i, heard));
          if (far > i) out.add(text.slice(t.from + shift, toks[far]!.to));
        }
      });
    }
    return [...out];
  }
}

/** النور is the light and نور is a woman: between Arabic spellings, the article on a first name counts. */
const sameArticle = (a: string, b: string): boolean => !ARABIC.test(a) || !ARABIC.test(b) || a.startsWith('ال') === b.startsWith('ال');

/** A word that is in ordinary sentences too: "the parent" must not sound like anybody. Spelled as listed, it is still found. */
const isEveryday = (t: Part): boolean => {
  const n = normToken(t.text);
  return ARABIC.test(n) ? isArabicWord(n) && !GIVEN_ARABIC.has(n) : !t.cap && isEnglish(n);
};

/** The last token of a run from i that is this person: the first part, then later ones in order, at least two in all. */
function reach(e: Entry, toks: (Part & { gap: boolean })[], sound: string[][], i: number, first: string[]): number {
  let p = 0;
  let j = i;
  let weight = Math.max(...first.filter((s) => e.parts[0]!.has(s)).map((s) => s.length));
  let caps = toks[i]!.cap;
  let everyday = isEveryday(toks[i]!);
  while (j + 1 < toks.length && !toks[j + 1]!.gap) {
    const heard = sound[j + 1]!;
    let q = p + 1;
    while (q < e.parts.length && !heard.some((s) => e.parts[q]!.has(s))) q += 1;
    if (q >= e.parts.length) break;
    weight += Math.max(...heard.filter((s) => e.parts[q]!.has(s)).map((s) => s.length));
    caps = caps && toks[j + 1]!.cap;
    everyday = everyday && isEveryday(toks[j + 1]!);
    p = q;
    j += 1;
  }
  // Two short words that happen to sound alike ("all said", Ali Saad) are not enough, less so in lower case.
  return j > i && !everyday && weight >= (caps ? 3 : 5) ? j : -1;
}
