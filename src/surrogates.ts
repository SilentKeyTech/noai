/**
 * Realistic stand-ins for the values the redactor hides. A model answers
 * better when it reads "Daniel Foster" than "[PERSON_1]": it keeps the gender
 * and the culture of a name, it does not echo brackets, and it does not treat
 * the text as suspicious. So each hidden value leaves as a value of the same
 * shape and script, and the map back to the real one stays on the device.
 *
 * Every stand-in is drawn from a keyed PRF (HMAC-SHA256 under a key derived
 * from the vault's master key), so the same real value gets the same stand-in
 * in every session of one vault, and another vault gets different ones. The
 * key is derived in memory and nothing is written to the vault file. Without a
 * vault, as in a standalone call, a key made once per process is used.
 *
 * What stays a bracket on purpose: a secret (nothing should ever look like a
 * working password or key) and a medical term (no diagnosis is invented).
 *
 * NOAI_SURROGATES=0 turns stand-ins off everywhere and brings the brackets back.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { GIVEN_ARABIC_GROUPS, GIVEN_LATIN_GROUPS, JOIN_ARABIC, JOIN_LATIN, LEAD_ARABIC, LEAD_LATIN, normToken } from './names.ts';
import { COMPANY_GENERIC, COMPANY_GENERIC_ARABIC, fold, LEGAL_FORM, type RedactOptions, type Stand, type Surrogates } from './redact.ts';
import type { OpenVault } from './vault.ts';

const KEY_LABEL = 'noai.surrogates.v1';
/** how many re-draws before a value keeps its bracket because every stand-in met something real */
const TRIES = 64;

export const surrogatesOn = (): boolean => process.env.NOAI_SURROGATES !== '0';

/** The stand-in key of a vault, derived from its master key and never stored. */
export function surrogateKey(masterKey: Uint8Array): Buffer {
  return createHmac('sha256', masterKey).update(KEY_LABEL).digest();
}

let processKey: Buffer | null = null;

// ---------------------------------------------------------------- the draw

/** Numbers and choices drawn from the PRF for one value: HMAC(key, kind, value, try, block). */
class Draw {
  private readonly key: Uint8Array;
  private readonly seed: string;
  private block = 0;
  private buf = Buffer.alloc(0);
  private at = 0;

  constructor(key: Uint8Array, seed: string) {
    this.key = key;
    this.seed = seed;
  }

  /** an integer in [0, n), without modulo bias */
  int(n: number): number {
    if (n <= 1) return 0;
    const limit = 0x100000000 - (0x100000000 % n);
    for (;;) {
      if (this.at + 4 > this.buf.length) {
        this.buf = createHmac('sha256', this.key).update(`${this.seed}\u0000${String(this.block++)}`).digest();
        this.at = 0;
      }
      const x = this.buf.readUInt32BE(this.at);
      this.at += 4;
      if (x < limit) return x % n;
    }
  }

  pick<T>(list: readonly T[]): T {
    return list[this.int(list.length)]!;
  }

  digit(): string {
    return String(this.int(10));
  }

  digits(n: number): string {
    let s = '';
    for (let i = 0; i < n; i++) s += this.digit();
    return s;
  }

  letter(): string {
    return String.fromCharCode(65 + this.int(26));
  }
}

// ---------------------------------------------------------------- pools

const list = (s: string): string[] => s.trim().split(/\s+/);
const titled = (s: string): string => s.replace(/(^|[-'’])(\p{Ll})/gu, (_, b: string, c: string) => b + c.toUpperCase());
const fromGroup = (g: ReadonlySet<string>): string[] => [...g].map(titled);

/** Given names in Latin script come from the finder's own lists, so a stand-in is a name it also knows. */
const LATIN_GIVEN = {
  arab: { m: fromGroup(GIVEN_LATIN_GROUPS.arabMen), f: fromGroup(GIVEN_LATIN_GROUPS.arabWomen) },
  en: { m: fromGroup(GIVEN_LATIN_GROUPS.men), f: fromGroup(GIVEN_LATIN_GROUPS.women) },
};
/** In Arabic script the finder's lists are stored without hamza and taa marbuta, so these are spelled out. */
const ARABIC_GIVEN = {
  m: list(`
محمد أحمد محمود مصطفى علي عمر عثمان خالد عبدالله عبدالرحمن عبدالعزيز فيصل فهد سعود سلطان تركي ناصر سلمان سامي سمير رامي فادي هادي هاني زياد زيد
يوسف إبراهيم إسماعيل موسى عيسى سليمان حمزة حمد ماجد وليد وائل طارق بسام بلال أنس أيمن عامر أمير عدنان عمار بدر بندر بشار فارس فواز فراس غسان
هيثم حسين حسام عماد إياد جمال خليل ماهر مالك منصور مروان مازن نبيل نادر نواف أسامة قاسم رائد راكان راشد ريان رياض سعد صلاح سليم طلال تامر وسيم ياسر يونس هشام
`),
  f: list(`
فاطمة عائشة خديجة مريم زينب نورة سارة ريم لينا لانا دانة ديما دينا رنا رانيا هالة هناء هبة ليلى لمى مها منال نادية نجلاء نوال نسرين رشا روان رزان
ريهام رولا ربى رهف سحر سلمى سمر سميرة سناء شهد شيماء سهام سهى سمية سعاد تالا تمارا وداد يارا ياسمين زهراء جمانة جنى لجين غادة غدير عبير أفنان أماني
أميرة أروى أسماء بيان بشرى دلال دعاء إيمان حصة هيفاء هند جميلة جواهر جود خلود لبنى ميسون نهلة نوف نهى رغد رندة صفاء سماح شذى وجدان العنود مشاعل
`),
};
/** family names after Al- or Al, and on their own, in both scripts; English family names */
const ARAB_FAMILY_CORE = list(`
Harbi Qahtani Dossari Shehri Ghamdi Zahrani Amri Shamsi Hashimi Najjar Sayegh Juhani Balawi Harthi Rashidi Shammari Anazi Mutairi Subaie Ahmadi
Hamdani Maliki Yami Asiri Qurashi Sharif Khatib Masri Tamimi Hajri Kaabi Mansoori Suwaidi Marri Kuwari Zayani
`);
const ARAB_FAMILY_PLAIN = list(`
Haddad Khoury Saleh Mansour Nassar Farah Khalil Aoun Saab Karam Daher Sabbagh Attieh Barakat Hamdan Jaber Kassab Maalouf Rahal Sleiman Tannous
Yazbek Zaidan Mikhael Nakhle Khalaf Shammas Abboud Azar Bitar Chidiac Dagher Fakhoury Ghanem Habib Issa Jabbour Kanaan Matar Nahas Saliba Tabet Wehbe
`);
const EN_FAMILY = list(`
Whitaker Foster Hargreaves Pemberton Ashworth Caldwell Dunmore Ellery Fairbanks Garland Holloway Kendrick Langley Merritt Norwood Oakley Prescott
Radley Stanton Thornbury Underhill Vance Wexford Yardley Abernathy Blakemore Cresswell Davenport Easton Fenwick Granger Hawthorne Ingram Jarvis
Kimball Lockwood Marlowe Nightingale Oswald Pickering
`);
const AR_FAMILY_CORE = list(`
حربي قحطاني دوسري شهري غامدي زهراني عمري شمسي هاشمي نجار صايغ جهني بلوي حارثي رشيدي شمري عنزي مطيري سبيعي أحمدي حمداني مالكي يامي عسيري قرشي
شريف خطيب مصري تميمي هاجري كعبي منصوري سويدي مري كواري زياني
`);
const AR_FAMILY_PLAIN = list(`
حداد خوري صالح منصور نصار فرح خليل عون صعب كرم ضاهر صباغ عطية بركات حمدان جابر كساب معلوف رحال سليمان طنوس يزبك زيدان ميخائيل نخلة خلف شماس عبود
عازار بيطار دغر فاخوري غانم حبيب عيسى جبور كنعان مطر نحاس صليبا ثابت وهبة
`);
/** what follows Abd, Abdul, عبد */
const ATTRIBUTE = {
  latin: list('Rahman Aziz Karim Latif Majid Malik Hadi Salam Rahim Wahab Jabbar Ghani Hamid Razzaq Samad Qader'),
  arabic: list('الرحمن العزيز الكريم اللطيف المجيد الملك الهادي السلام الرحيم الوهاب الجبار الغني الحميد الرزاق الصمد القادر'),
};

const COMPANY_WORD = list(`
Bluegate Harbourline Stonebridge Ridgeway Northwind Silvermere Oakhaven Greyfield Brightwater Ironleaf Saltmarsh Copperhill Ashgrove Hollowmere
Thistlebrook Larkspur Redcliff Windrose Goldcrest Moorland Pinecrest Seabrook Summitline Crestway Glenmoor Lakeshore Hillcrest Westbrook Elmridge
Kestrel Ambergate Foxhollow Driftwood Cedarline Marigold Quillstone Tidewater Umberfield Vantage Wrenfield
`);
const AR_COMPANY_WORD = list(`
الأفق الرواسي السنابل الواحة الريادة الإتقان المرجان اللؤلؤة الصفوة التميز الإنجاز الأصالة البراري السواحل القمم الينابيع الفجر الشروق المسار الدرب
الرواد المدار النبراس الميناء الجسر الأرز السرو الصنوبر الضياء النهضة
`);
const FACILITY_WORD = list(`
Northfield Riverside Hillcrest Lakeside Parkview Oakwood Meadowbrook Greenfield Westgate Eastbrook Brookside Highfield Fairview Springfield Woodland
Clearwater Sunridge Valleyview Stonefield Maplewood
`);
const AR_FACILITY_WORD = list('الربيع الواحة الرعاية النور السلام الحياة الهدى العافية الأمل الشفاء الروضة الزهور الياسمين الفردوس الأندلس');
const STREET_NAME = list('Juniper Willow Harbour Orchard Meadow Chestnut Birch Linden Poplar Hazel Rowan Aspen Cedar Laurel Maple Alder Heather Bramble Clover Fern');
const STREET_TYPE = list('Street Road Avenue Lane Drive');
const AR_STREET = list('الياسمين الزيتون النرجس الورود الفيحاء الربيع الأندلس السلام الروابي الصفا');
const AR_DISTRICT = list('الربوة الروضة الياسمين الواحة النزهة الفيحاء الزهور المروج الرحاب الصفا');
const EMAIL_DOMAIN = ['example.com', 'example.net', 'example.org'];
/** the address blocks reserved for documentation (RFC 5737) */
const TEST_NET = ['192.0.2', '198.51.100', '203.0.113'];
const MONTHS = list('January February March April May June July August September October November December');

// ---------------------------------------------------------------- helpers

const HAS_ARABIC = /[\u0600-\u06FF]/;
const LEGAL = new RegExp(`^${LEGAL_FORM}$`);
const lower = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
const normWords = (s: string): string => s.trim().split(/\s+/).map(normToken).join(' ');

/** A digit in the script the original digit was written in. */
function digitLike(orig: string, d: string): string {
  const c = orig.charCodeAt(0);
  if (c >= 0x0660 && c <= 0x0669) return String.fromCharCode(0x0660 + Number(d));
  if (c >= 0x06f0 && c <= 0x06f9) return String.fromCharCode(0x06f0 + Number(d));
  if (c >= 0xff10 && c <= 0xff19) return String.fromCharCode(0xff10 + Number(d));
  return d;
}

const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/;

/** The value with its digits replaced by `digits`, in order, every other character as written. */
function withDigits(value: string, digits: string): string {
  let i = 0;
  return value.replace(new RegExp(DIGIT.source, 'g'), (c) => digitLike(c, digits[i++] ?? '0'));
}

const digitsOf = (value: string): string => fold(value).replace(/\D/g, '');

/** A same-length run of digits, the first `keep` kept from the original. */
function reDigits(value: string, keep: number, draw: Draw): string {
  const d = digitsOf(value);
  return withDigits(value, d.slice(0, keep) + draw.digits(Math.max(0, d.length - keep)));
}

/** ISO 7064 mod 97-10 over an IBAN with its check digits as given. */
function mod97(s: string): number {
  let mod = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) {
    for (const d of /\d/.test(c) ? c : String(c.charCodeAt(0) - 55)) mod = (mod * 10 + Number(d)) % 97;
  }
  return mod;
}

function luhnCheckDigit(partial: string): string {
  let sum = 0;
  for (let i = 0; i < partial.length; i++) {
    let n = Number(partial[partial.length - 1 - i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return String((10 - (sum % 10)) % 10);
}

/** How many digits of a number that starts with + are its country code. */
function countryCodeLength(digits: string): number {
  if (digits.startsWith('1') || digits.startsWith('7')) return 1;
  const two = new Set(list('20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98'));
  return two.has(digits.slice(0, 2)) ? 2 : 3;
}

const pickOther = (draw: Draw, pool: readonly string[], used: Set<string>): string => {
  for (let i = 0; i < 8; i++) {
    const w = draw.pick(pool);
    if (!used.has(normToken(w))) {
      used.add(normToken(w));
      return w;
    }
  }
  return draw.pick(pool);
};

// ---------------------------------------------------------------- kinds

type Gender = 'm' | 'f';

function person(value: string, draw: Draw): Stand {
  const arabic = HAS_ARABIC.test(value);
  const pieces = value.trim().split(/(\s+)/);
  const toks = pieces.filter((_, i) => i % 2 === 0);
  // The first given name on a list decides culture and gender; a name on no list is drawn.
  let culture: 'arab' | 'en' = arabic ? 'arab' : 'en';
  let gender: Gender | null = null;
  const groupOf = (n: string): [typeof culture, Gender] | null => {
    if (arabic) return GIVEN_ARABIC_GROUPS.men.has(n) ? ['arab', 'm'] : GIVEN_ARABIC_GROUPS.women.has(n) ? ['arab', 'f'] : null;
    if (GIVEN_LATIN_GROUPS.arabMen.has(n)) return ['arab', 'm'];
    if (GIVEN_LATIN_GROUPS.arabWomen.has(n)) return ['arab', 'f'];
    if (GIVEN_LATIN_GROUPS.men.has(n)) return ['en', 'm'];
    if (GIVEN_LATIN_GROUPS.women.has(n)) return ['en', 'f'];
    return null;
  };
  for (const t of toks) {
    const g = groupOf(normToken(t));
    if (g) {
      [culture, gender] = g;
      break;
    }
  }
  const anyGiven = gender !== null;
  gender ??= draw.int(2) ? 'm' : 'f';
  const given = (g: Gender): readonly string[] => (arabic ? ARABIC_GIVEN[g] : LATIN_GIVEN[culture][g]);
  const used = new Set<string>(toks.map(normToken));
  const parts: [string, string][] = [];
  const forms: string[] = [];
  const out: string[] = [];
  let lead: 'given' | 'attribute' | null = null;
  let join: string | null = null;
  toks.forEach((t, i) => {
    const n = normToken(t);
    let w: string | null = null;
    if (lead) {
      w = lead === 'attribute' ? pickOther(draw, arabic ? ATTRIBUTE.arabic : ATTRIBUTE.latin, used) : pickOther(draw, given('m'), used);
      lead = null;
    } else if ((arabic ? LEAD_ARABIC : LEAD_LATIN).has(n)) {
      lead = n === 'abd' || n === 'abdul' || n === 'abdel' || n === 'عبد' ? 'attribute' : 'given';
    } else if ((arabic ? JOIN_ARABIC : JOIN_LATIN).has(n)) {
      join = n;
    } else {
      const m = /^(al|el)-(\p{L}+)$/iu.exec(t);
      const g = groupOf(n);
      if (m) w = `${titled(m[1]!.toLowerCase())}-${pickOther(draw, ARAB_FAMILY_CORE, used)}`;
      else if (join === 'al' || join === 'el') w = pickOther(draw, ARAB_FAMILY_CORE, used);
      else if (join !== null) w = pickOther(draw, given('m'), used);
      else if (g) w = pickOther(draw, given(g[1]), used);
      else if (!anyGiven && i === 0) w = pickOther(draw, given(gender!), used);
      else if (arabic) w = n.startsWith('ال') ? `ال${pickOther(draw, AR_FAMILY_CORE, used)}` : pickOther(draw, AR_FAMILY_PLAIN, used);
      else w = pickOther(draw, culture === 'arab' ? ARAB_FAMILY_PLAIN : EN_FAMILY, used);
      join = null;
    }
    const word = w ?? t;
    out.push(word);
    parts.push([t, word]);
    if (w !== null) forms.push(normToken(word), word.toLowerCase());
  });
  let full = '';
  pieces.forEach((p, i) => (full += i % 2 === 0 ? (out[i / 2] ?? '') : p));
  forms.push(lower(full), normWords(full));
  return { full, parts, forms };
}

function email(value: string, draw: Draw): Stand {
  const local = value.split('@')[0] ?? '';
  const gender: Gender = draw.int(2) ? 'm' : 'f';
  const ascii = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '');
  const first = ascii(draw.pick(LATIN_GIVEN.en[gender]));
  const last = ascii(draw.pick(EN_FAMILY));
  const sep = /[._-]/.exec(local)?.[0];
  let user: string;
  if (sep) user = `${first}${sep}${last}`;
  else if (/\d/.test(local)) user = `${first}${draw.digits(2)}`;
  else user = local.length <= 6 ? first : `${first}${last}`;
  const full = `${user}@${draw.pick(EMAIL_DOMAIN)}`;
  return { full, forms: [full, user, first] };
}

function phone(value: string, draw: Draw): Stand {
  const d = digitsOf(value);
  const plus = /^\s*(?:\+|00)/.test(fold(value));
  const international = plus ? d.replace(/^00/, '') : null;
  let digits: string;
  if (international && international.startsWith('1') && international.length === 11) {
    // North America: the 555-01XX range is reserved for fiction
    digits = `${d.slice(0, d.length - 7)}55501${draw.digits(2)}`;
  } else {
    const keep = international ? d.length - international.length + countryCodeLength(international) + 1 : Math.min(2, d.length - 4);
    digits = d.slice(0, keep) + draw.digits(d.length - keep);
  }
  const full = withDigits(value, digits);
  return { full, forms: [digits, lower(full)] };
}

function iban(value: string, draw: Draw): Stand | null {
  const compact = value.replace(/\s/g, '');
  if (compact.length < 15) return null;
  const country = compact.slice(0, 2).toUpperCase();
  let bban = '';
  for (let i = 4; i < compact.length; i++) {
    const c = compact[i]!;
    if (i < 8) bban += c.toUpperCase();
    else bban += /\d/.test(c) ? draw.digit() : draw.letter();
  }
  const check = String(98 - mod97(`${country}00${bban}`)).padStart(2, '0');
  const fresh = `${country}${check}${bban}`;
  let j = 0;
  const full = value.replace(/\S/g, (c) => {
    const n = fresh[j++]!;
    return /[a-z]/.test(c) ? n.toLowerCase() : n;
  });
  return { full, forms: [fresh.toLowerCase(), digitsOf(fresh)] };
}

function card(value: string, draw: Draw): Stand {
  const d = digitsOf(value);
  const partial = d[0]! + draw.digits(d.length - 2);
  const digits = partial + luhnCheckDigit(partial);
  return { full: withDigits(value, digits), forms: [digits] };
}

function dob(value: string, draw: Draw): Stand | null {
  const folded = fold(value);
  const shift = draw.pick([-3, -2, -1, 1, 2, 3]);
  const day = draw.int(28) + 1;
  const month = draw.int(12) + 1;
  const pad = (n: number, like: string): string => String(n).padStart(like.length, '0').slice(-Math.max(like.length, String(n).length));
  const numeric = /^(\d{4}|\d{1,2})([./-])(\d{1,2})\2(\d{4}|\d{1,2})(?!\d)(.*)$/s.exec(folded);
  if (numeric) {
    const [, a, sep, b, c, rest] = numeric as unknown as [string, string, string, string, string, string];
    const yearFirst = a.length === 4;
    const year = Number(yearFirst ? a : c) + shift;
    const out = yearFirst ? `${String(year)}${sep}${pad(month, b)}${sep}${pad(day, c)}` : `${pad(day, a)}${sep}${pad(month, b)}${sep}${String(year)}`;
    const full = withDigits(value.slice(0, value.length - rest.length), digitsOf(out)) + rest;
    return { full, forms: [digitsOf(out)] };
  }
  const ordinal = (n: number): string => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  const monthName = (like: string): string => {
    const name = MONTHS[month - 1]!;
    const short = like.length <= 3 ? name.slice(0, 3) : name;
    return /^\p{Ll}/u.test(like) ? short.toLowerCase() : short;
  };
  const dayFirst = /^(\d{1,2})(st|nd|rd|th)?(\s+)([A-Za-z]{3,9})(,?\s+)(\d{4})$/.exec(value);
  if (dayFirst) {
    const [, , suffix, gap, mon, gap2, y] = dayFirst as unknown as [string, string, string | undefined, string, string, string, string];
    const full = `${String(day)}${suffix ? ordinal(day) : ''}${gap}${monthName(mon)}${gap2}${String(Number(y) + shift)}`;
    return { full, forms: [lower(full)] };
  }
  const monthFirst = /^([A-Za-z]{3,9})(\s+)(\d{1,2})(st|nd|rd|th)?(,?\s+)(\d{4})$/.exec(value);
  if (monthFirst) {
    const [, mon, gap, , suffix, gap2, y] = monthFirst as unknown as [string, string, string, string, string | undefined, string, string];
    const full = `${monthName(mon)}${gap}${String(day)}${suffix ? ordinal(day) : ''}${gap2}${String(Number(y) + shift)}`;
    return { full, forms: [lower(full)] };
  }
  return null;
}

function address(value: string, draw: Draw): Stand {
  if (/^[A-Z]{4}\d{4}$/.test(value)) {
    const full = `${draw.letter()}${draw.letter()}${draw.letter()}${draw.letter()}${draw.digits(4)}`;
    return { full, forms: [full.toLowerCase()] };
  }
  if (/^\d{5}(?:-\d{4})?$/.test(fold(value))) {
    const full = reDigits(value, 1, draw);
    return { full, forms: [digitsOf(full)] };
  }
  const unit = /^(.*?\s)(\d{1,5})([A-Za-z]?)$/su.exec(fold(value));
  if (unit && /^(?:Plot|Building|Bldg\.?|Villa|Apartment|Apt\.?|Flat|قطعة|القطعة|مبنى|فيلا|شقة)\b/u.test(unit[1]!)) {
    const n = String(draw.int(Math.min(10 ** unit[2]!.length - 1, 199)) + 1);
    const full = `${value.slice(0, unit[1]!.length)}${n}`;
    return { full, forms: [lower(full)] };
  }
  if (HAS_ARABIC.test(value)) {
    const street = draw.pick(AR_STREET);
    const full = `حي ${draw.pick(AR_DISTRICT)}، شارع ${street} ${String(draw.int(90) + 1)}`;
    return { full, forms: [lower(full), normToken(street)] };
  }
  const name = draw.pick(STREET_NAME);
  const full = `${String(draw.int(180) + 1)} ${name} ${draw.pick(STREET_TYPE)}`;
  return { full, forms: [lower(full), normToken(name)] };
}

function company(value: string, draw: Draw): Stand {
  const arabic = HAS_ARABIC.test(value);
  const pieces = value.trim().split(/(\s+)/);
  const used = new Set<string>(pieces.map(normToken));
  const parts: [string, string][] = [];
  const forms: string[] = [];
  let replaced = 0;
  const out = pieces.map((p, i) => {
    if (i % 2 === 1) return p;
    const n = normToken(p);
    let keep: boolean;
    if (arabic) keep = i === 0 || n.startsWith('لل') || COMPANY_GENERIC_ARABIC.has(n) || JOIN_ARABIC.has(n);
    else keep = LEGAL.test(p) || p === '&' || n === 'and' || n === 'the' || COMPANY_GENERIC.has(n);
    if (keep) {
      parts.push([p, p]);
      return p;
    }
    const w = pickOther(draw, arabic ? AR_COMPANY_WORD : COMPANY_WORD, used);
    replaced++;
    parts.push([p, w]);
    forms.push(normToken(w), w.toLowerCase());
    return w;
  });
  // A name made of generic words only still gets one word of its own, or it would leave as written.
  if (replaced === 0) {
    const at = arabic ? 2 : 0;
    if (out[at] !== undefined) {
      const w = pickOther(draw, arabic ? AR_COMPANY_WORD : COMPANY_WORD, used);
      parts[at / 2] = [out[at]!, w];
      forms.push(normToken(w), w.toLowerCase());
      out[at] = w;
    }
  }
  const full = out.join('');
  forms.push(lower(full), normWords(full));
  return { full, parts, forms };
}

function facility(value: string, draw: Draw): Stand | null {
  if (HAS_ARABIC.test(value)) {
    const m = /^([وبلف]?(?:مستشفى|مستوصف|عيادة|عيادات|مجمع عيادات|مدينة الملك|مدينة الأمير|مدينة الامير))(\s+)(.+)$/su.exec(value);
    if (!m) return null;
    const [, head, gap, name] = m as unknown as [string, string, string, string];
    const royal = /(?:الملك|الأمير|الامير)$/.test(head);
    const word = draw.pick(royal ? ARABIC_GIVEN.m : AR_FACILITY_WORD);
    const full = `${head}${gap}${word}`;
    const parts: [string, string][] | undefined = name.includes(' ') ? undefined : [[name, word]];
    return { full, ...(parts ? { parts } : {}), forms: [lower(full), normToken(word)] };
  }
  const m = /^(.+?)(\s+)((?:Medical\s+City|Medical\s+(?:Center|Centre|Complex)|(?:Specialist\s+|General\s+|Children'?s\s+|Maternity\s+)?Hospital|Polyclinic|Clinics?|Health\s+(?:Center|Centre)))$/i.exec(value);
  if (!m) return null;
  const [, name, gap, type] = m as unknown as [string, string, string, string];
  const word = draw.pick(FACILITY_WORD);
  const full = `${word}${gap}${type}`;
  const parts: [string, string][] | undefined = name.includes(' ') ? undefined : [[name, word]];
  return { full, ...(parts ? { parts } : {}), forms: [lower(full), normToken(word)] };
}

function make(kind: string, value: string, draw: Draw): Stand | null {
  switch (kind) {
    case 'PERSON':
      return person(value, draw);
    case 'EMAIL':
      return email(value, draw);
    case 'PHONE':
      return phone(value, draw);
    case 'IBAN':
      return iban(value, draw);
    case 'CARD':
      return card(value, draw);
    case 'ID': {
      const full = reDigits(value, 1, draw);
      return { full, forms: [digitsOf(full)] };
    }
    case 'PASSPORT':
    case 'RECORD': {
      const full = reDigits(value, 0, draw);
      return { full, forms: [digitsOf(full), lower(full)] };
    }
    case 'IP': {
      const full = `${draw.pick(TEST_NET)}.${String(draw.int(254) + 1)}`;
      return { full, forms: [full] };
    }
    case 'DOB':
      return dob(value, draw);
    case 'ADDRESS':
      return address(value, draw);
    case 'COMPANY':
      return company(value, draw);
    case 'FACILITY':
      return facility(value, draw);
    default:
      // SECRET and MEDICAL, and any kind added later until it is given a shape here
      return null;
  }
}

// ---------------------------------------------------------------- the maker

/** Stand-ins drawn under one key: the same value gives the same stand-in for the life of the key. */
export class KeyedSurrogates implements Surrogates {
  private readonly key: Uint8Array;

  /** Without a key, one made once for this process is used, so standalone redaction is still consistent within a run. */
  constructor(key?: Uint8Array) {
    this.key = key ?? (processKey ??= randomBytes(32));
  }

  standFor(kind: string, value: string, avoid: ReadonlySet<string>): Stand | null {
    const seed = `${kind}\u0000${kind === 'PERSON' || kind === 'COMPANY' || kind === 'FACILITY' ? normWords(value) : digitsOf(value) || lower(value)}`;
    for (let n = 0; n < TRIES; n++) {
      const stand = make(kind, value, new Draw(this.key, `${seed}\u0000${String(n)}`));
      if (!stand) return null;
      if (lower(stand.full) !== lower(value) && !stand.forms.some((f) => avoid.has(f))) return stand;
    }
    return null;
  }
}

const byVault = new WeakMap<OpenVault, KeyedSurrogates>();

/** The maker for a vault, keyed from its master key, or undefined when NOAI_SURROGATES=0. */
export function surrogatesFor(v: OpenVault): KeyedSurrogates | undefined {
  if (!surrogatesOn()) return undefined;
  let s = byVault.get(v);
  if (!s) {
    s = new KeyedSurrogates(surrogateKey(v.masterKey));
    byVault.set(v, s);
  }
  return s;
}

/** Redaction options with the vault's stand-ins added, or with none when they are switched off. */
export function withSurrogates(v: OpenVault, known: RedactOptions): RedactOptions {
  const { surrogates: _given, ...rest } = known;
  const s = surrogatesFor(v);
  return s ? { ...rest, surrogates: s } : rest;
}
