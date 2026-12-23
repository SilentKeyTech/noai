/**
 * The heuristic reading: names guessed from the shape of the text, with no
 * list of names and no model. It looks for what the rules in redact.ts cannot
 * see, a name that is in no list and next to no cue word, and it is built to
 * stay quiet rather than to catch everything:
 *
 *  1. two to four capitalised words in a row, in the middle of a sentence, that
 *     are not function words, places, months, brands or the words a note is
 *     headed with ("Zorbek Tamarind paid the deposit yesterday" is missed when
 *     it opens the sentence, and caught as "with Zorbek Tamarind");
 *  2. a capitalised word after a verb of contact ("met", "called", "emailed",
 *     "spoke to") or before a verb of speech ("said", "told", "asked"), or
 *     owning a relation or a detail ("Zorbek's wife", "Zorbek's number"), or
 *     paired with the owner ("Zorbek and I");
 *  3. an Arabic word after a verb of speech or contact (قال، اتصلت ب، قابلت),
 *     with the attached preposition taken off, and the family name after it;
 *  4. a capitalised word that appears twice and is once listed with a known
 *     name ("Sami and Zorbek", "سامي وزوربك");
 *  5. a word shaped like a transliterated Arabic name: Abdul-, -allah,
 *     -eddine, AlRashid, Abu-, Bou-, -aoui.
 *
 * Every candidate goes through acceptCandidate in detect.ts before it is used,
 * and a candidate only adds a name: nothing here can unhide anything. Pure.
 */
import type { NameDetector } from './detect.ts';
import {
  CUE_ARABIC,
  CUE_LATIN_RELATION,
  CUE_LATIN_TITLE,
  FILLER_LATIN,
  GIVEN_ARABIC,
  GIVEN_LATIN,
  INVISIBLE,
  JOIN_ARABIC,
  JOIN_LATIN,
  LEAD_ARABIC,
  PLACE_AFTER_LATIN,
  PLACE_AL,
  PLACE_BEFORE_ARABIC,
  PLACE_BEFORE_LATIN,
  POSSESSIVE_LATIN,
  STOP_ARABIC,
  STOP_LATIN,
  normToken,
} from './names.ts';

const words = (s: string): Set<string> => new Set(s.trim().split(/\s+/).map(normToken));

/**
 * Capitalised words that are not people: places, nationalities, brands,
 * organisations and their generic words, products, the words a note or a
 * message is headed with, pronouns, and the ordinary words that open a
 * sentence before "said" or "replied" ("Support replied", "Everyone said").
 */
export const NOT_NAME_LATIN = words(`
saudi arabia arabian emirates uae dubai dhabi sharjah ajman fujairah qatar doha kuwait bahrain manama oman muscat yemen sanaa aden iraq baghdad basra erbil
syria damascus aleppo lebanon beirut tripoli sidon tyre jordan amman aqaba egypt cairo alexandria giza libya tunisia tunis algeria algiers morocco rabat
casablanca marrakech sudan khartoum palestine gaza jerusalem ramallah israel turkey istanbul ankara iran tehran pakistan karachi lahore islamabad india delhi
mumbai bangalore chennai bangladesh dhaka china beijing shanghai japan tokyo korea seoul singapore malaysia kuala lumpur indonesia jakarta thailand bangkok
philippines manila vietnam hanoi hong kong taiwan nepal everest australia sydney melbourne europe england london manchester birmingham liverpool britain uk scotland edinburgh glasgow
ireland dublin wales cardiff france paris lyon marseille germany berlin munich frankfurt hamburg italy rome milan venice spain madrid barcelona portugal lisbon
netherlands holland amsterdam belgium brussels switzerland geneva zurich austria vienna sweden stockholm norway oslo denmark copenhagen finland helsinki
poland warsaw greece athens cyprus russia moscow ukraine kyiv america american americas usa united states york angeles francisco chicago boston washington
seattle texas houston dallas austin florida miami orlando california nevada vegas arizona phoenix canada toronto vancouver montreal mexico brazil argentina
africa nigeria lagos kenya nairobi ethiopia somalia ghana south north east west central northern southern eastern western middle asia asian european african
gulf atlantic pacific mediterranean sahara nile nil sea ocean river lake mount mountain mountains island islands bay valley desert coast beach port harbour
harbor airport mall tower towers city town village district road street avenue boulevard square park garden gardens bridge highway junction exit corniche
riyadh jeddah jiddah makkah mecca madinah medina dammam khobar dhahran taif tabuk abha buraidah buraydah hail jazan jizan najran jubail yanbu qatif hofuf
ahsa hasa khamis mushait neom alula diriyah qassim olaya malaz sulaimaniyah sulimaniyah rawdah nakheel hamra aziziyah salam naseem faisaliyah kingdom
arabic english french spanish german italian turkish indian pakistani bangladeshi egyptian lebanese syrian jordanian palestinian emirati kuwaiti bahraini
qatari omani yemeni iraqi iranian british canadian australian chinese japanese korean filipino filipina indonesian malaysian sudanese moroccan tunisian
algerian muslim muslims christian christians islamic islam sunni shia jewish hindu catholic
amazon google apple microsoft meta facebook instagram whatsapp twitter telegram snapchat tiktok youtube netflix spotify uber careem noon jahez hungerstation
talabat mrsool aramco sabic stc mobily zain etisalat samsung huawei xiaomi sony toyota honda nissan hyundai kia ford chevrolet bmw mercedes audi lexus
tesla porsche jeep ikea zara nike adidas visa mastercard mada paypal stripe slack zoom teams outlook gmail hotmail yahoo linkedin github openai chatgpt
nvidia intel amd dell lenovo oracle salesforce adobe airbnb booking emirates flynas flyadeal saudia etihad airways lufthansa marriott hilton hyatt sheraton
starbucks mcdonalds kfc pizza hut dominos carrefour panda lulu danube tamimi extra jarir nahdi almarai alrajhi rajhi riyad snb alinma albilad alahli ncb
sab anb hsbc citibank chase barclays absher tawakkalna nafath tamm ejar sadad stcpay
bank airline airlines ministry authority council department agency committee commission office administration embassy consulate pharmacy institute
foundation association organisation organization corporation company companies group holding holdings limited ltd inc llc plc industries enterprises
partners capital ventures labs systems solutions technologies technology services consulting trading contracting logistics motors electronics telecom
media network news channel press store stores market markets supermarket restaurant cafe hotel resort club gym spa salon
windows word excel powerpoint office chrome edge safari firefox android ios iphone ipad macbook galaxy pixel playstation xbox kindle alexa siri wifi
bluetooth gps sim esim app apps website web internet online cloud drive dropbox maps visual studio code server notion figma photoshop illustrator
meeting meetings notes note reminder reminders todo invoice invoices receipt receipts payment payments total subtotal amount balance contract agreement
project projects report reports summary appointment appointments schedule agenda update updates status plan plans budget deadline task tasks list order
orders delivery shipping address phone mobile email password login account card number subject re fwd fw attached attachment draft memo minutes
who what when where why how which whose whom someone somebody anyone anybody everyone everybody nobody none people person customer customers client
clients team staff management support reception security maintenance accounting finance sales marketing legal hr admin supplier vendor tenant government
police court judge insurance service services member members family parents kids children baby doctor nurse teacher student students employee employees
colleague colleagues neighbour neighbor friend friends guest guests visitor visitors owner buyer seller agent broker
spring summer autumn fall winter eid ramadan hijri christmas easter weekend week month months quarter year years day days morning afternoon evening night
tonight tomorrow
best sincerely cheers ok okay yes no please thank sorry congratulations happy good great fine well also just only even still already always never
god allah lord inshallah mashallah alhamdulillah bismillah subhanallah
riyal riyals sar usd eur gbp aed dirham dirhams dollar dollars euro euros pound pounds
`);

/** A word after a run that makes it a place or an organisation, not a person. */
const NOT_NAME_AFTER = words(`
road rd street st avenue ave boulevard highway district tower towers center centre mall hospital clinic university college school academy airport park
mosque church hotel bank stadium bridge square city complex building station restaurant cafe airlines airways ministry authority council group holdings
holding company co corp corporation inc incorporated ltd limited llc plc llp gmbh fze fzco est establishment industries enterprises partners capital
ventures labs systems solutions technologies technology services consulting trading contracting logistics motors electronics telecom media network
store stores market supermarket pharmacy institute foundation association organisation organization club resort
`);

/** Before a run: a place is named "in" or "at" something, and "the" names a thing, a sea or an organisation. */
const NOT_NAME_BEFORE = words('the in at near into via across around throughout onto within downtown');

/** A capitalised word after one of these is a person: who the owner met, called, paid or thanked. */
const AFTER_VERBS = words(`
met meet meets call called calling phone phoned text texted texting email emailed emailing message messaged tell told telling ask asked asking thank
thanks thanked remind reminded pay paid paying owe owes owed invite invited introduce introduced hire hired marry married dating dated hug hugged kiss
kissed love loves loved congratulate congratulated blame blamed dear hi hello hey cc attn
`);
/** Two words after which a person follows: "spoke to", "according to", "lunch with". */
const AFTER_PAIRS = new Set(
  ['spoke to', 'spoke with', 'talked to', 'talked with', 'speak to', 'speak with', 'talk to', 'talk with', 'according to', 'married to', 'engaged to', 'lunch with',
   'dinner with', 'coffee with', 'meeting with', 'call with', 'chat with', 'chatted with', 'date with', 'along with', 'together with'].map((p) => p.split(' ').map(normToken).join(' ')),
);
/** A capitalised word before one of these is a person: who said, asked or promised. */
const BEFORE_VERBS = words(`
said says saying told tells asked asks replied replies mentioned mentions wrote writes texted texts emailed emails calls phoned messaged thinks thought
wants wanted agreed agrees promised promises insisted insists suggested suggests recommended recommends apologised apologized complained answered refused
prefers likes loves hates forgot remembered
`);
/** After "Zorbek's": a relation or a detail that belongs to a person. */
const OWNED = words(`
wife husband brother sister mother father mom mum dad son daughter kids children family parents cousin uncle aunt friend boss colleague number phone
mobile email address birthday house home flat apartment car office wedding visa salary passport id iqama account iban appointment surgery health
medication doctor lawyer school work job
`);
const LEGAL_FORM = /^(?:co|corp|inc|ltd|llc|plc|llp|gmbh|fze|fzco|est)\.?$/i;

/**
 * Arabic: the name follows the verb (قال زوربك), so these are verbs of speech
 * and contact after which a word that is not a function word, not a definite
 * noun and not a known everyday word is a person.
 */
const AR_AFTER_VERBS = words(`
قال قالت يقول تقول قلت سأل سألت سألني سألتني اخبر اخبرت اخبرني اخبرتني اتصل اتصلت اتصلنا التقيت التقى رحبت مررت كلمني كلمتني كلمت راسلني راسلتني
راسلت قابلت قابلني قابل دعوت دعاني زارني زرت شكرت ذكر ذكرت رد ردت وعد وعدني وعدتني ارسلت ارسل بعثت كتبت رديت رددت عزيزي عزيزتي حبيبي حبيبتي
`);
/** Verbs whose object takes an attached ب (اتصلت بزوربك) or ل (قالت لزوربك). After a ب verb the ب must be there, or the word is not the object. */
const AR_B_VERBS = words('اتصلت اتصل اتصلنا التقيت التقى رحبت مررت');
const AR_L_VERBS = words('قلت قال قالت ارسلت ارسل بعثت كتبت رديت رددت');
/** A verb that takes مع: تحدثت مع, اجتمعت مع. */
const AR_WITH_VERBS = words('تحدثت تكلمت اجتمعت تغديت تعشيت جلست تواصلت تقابلت اتفقت');
/** Everyday Arabic words that follow those verbs and are not names. */
const NOT_NAME_ARABIC = words(`
ان انه انها انهم اني انك لي له لها لهم لنا لك لكم عني عنه عنها فيه فيها منه منها اليه اليها عليه عليها معه معها معي معك بان بانه بانها
كل بعض احد شخص واحد واحده الجميع امس اليوم غدا بكره الان ثم لكن اذا لو ما لا نعم رساله رسائل ايميل ايميلا بريد رقم شيء شي حاجه كلام موعد مكالمه
اتصال خبر اخبار شكرا جدا كثيرا ايضا فقط مره مرتين اخيرا
شركه مؤسسه بنك مستشفى مكتب مدرسه جامعه وزاره هيئه مجلس دائره صديق صديقه زميل زميله مدير مديره طبيب طبيبه محامي محاميه موظف موظفه خدمه دعم عميل
زبون سائق مهندس مهندسه معلم معلمه استاذ استاذه جار جاره ابو ام اخ اخت اب زوج زوجه ابن ابنه بنت ولد اولاد اطفال اهل عائله ناس احدهم
السعوديه الرياض جده مكه المدينه الدمام الخبر الظهران الطائف تبوك ابها بريده حائل جازان نجران الجبيل ينبع القطيف الهفوف الاحساء خميس مشيط
دبي ابوظبي الشارقه قطر الدوحه الكويت البحرين المنامه عمان مسقط اليمن صنعاء العراق بغداد سوريا دمشق لبنان بيروت الاردن عمان مصر القاهره
ليبيا تونس الجزائر المغرب الرباط السودان الخرطوم فلسطين غزه القدس تركيا اسطنبول ايران طهران الهند باكستان الصين اليابان امريكا بريطانيا لندن
فرنسا باريس المانيا ايطاليا اسبانيا كندا استراليا اوروبا افريقيا اسيا
امازون قوقل جوجل ابل مايكروسوفت واتساب انستقرام تويتر سناب تيك توك يوتيوب نتفلكس اوبر كريم نون جاهز هنقرستيشن ارامكو سابك اتصالات موبايلي زين
سامسونج هواوي تويوتا هوندا نيسان هيونداي فورد ايكيا زارا نايك فيزا ماستركارد مدى سداد ابشر توكلنا نفاذ ايجار
`);

/** Patterns a transliterated Arabic name is shaped like, on a capitalised word. */
const ARABIC_SHAPES: RegExp[] = [
  /^(?:Abd|Abdel|Abdul|Abdal|Abdur|Abdou|Abdo)[a-z]{3,}$/,
  /^[A-Z][a-z]{2,}(?:allah|ullah|ellah|illah)$/,
  /^[A-Z][a-z]{2,}(?:eddine|eddin|uddin|iddin|aldin|eldin|addin|uddine)$/,
  /^[A-Z][a-z]{2,}aoui$/,
  /^(?:Abu|Abou|Bou|Ben|Bin|Ibn|Ould|Ait)-[A-Z][a-z]{2,}$/,
  /^(?:Al|El)[A-Z][a-z]{3,}$/,
];
/** Words that open a name and belong to it, beyond the ones the rules know: Bou Saab, Ould Ahmed, Ait Benhaddou. */
const LEAD_MORE = words('bou ould ait ben');

interface Tok {
  /** as written */
  s: string;
  /** normalised, see normToken */
  n: string;
  from: number;
  to: number;
  ar: boolean;
  /** a Latin word written like a name: a capital, then lower case, hyphens and apostrophes allowed */
  shaped: boolean;
  /** written with a possessive 's, which is not part of the word */
  poss: boolean;
  /** opens a sentence, a line, a quote or a bracket */
  start: boolean;
  /** which sentence it is in */
  sentence: number;
}

const WORD = /[\p{L}\p{M}\u0640]+(?:['’-][\p{L}\p{M}\u0640]+)*/gu;
const ARABIC = /[\u0600-\u06FF]/;
const SHAPED = /^(?:\p{Lu}[\p{Ll}\p{M}]+(?:['’-]\p{Lu}?[\p{Ll}\p{M}]+)*|(?:Al|El)\p{Lu}\p{Ll}{3,})$/u;
const BOUNDARY = /[.!?؟؛:;\n\r"“”«»()[\]{}•*#>|…\p{N}]/u;
const SENTENCE_END = /[.!?؟\n\r]/;

function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  let sentence = 0;
  let prev: Tok | undefined;
  for (const m of text.matchAll(WORD)) {
    let s = m[0];
    const gap = prev ? text.slice(prev.to, m.index) : '';
    if (prev && SENTENCE_END.test(gap)) sentence += 1;
    const ar = ARABIC.test(s);
    const poss = !ar && s.length > 3 && /['’]s$/i.test(s);
    if (poss) s = s.slice(0, -2);
    out.push({ s, n: normToken(s), from: m.index, to: m.index + s.length, ar, shaped: !ar && SHAPED.test(s), poss, start: !prev || BOUNDARY.test(gap), sentence });
    prev = out[out.length - 1];
  }
  return out;
}

/** Sentences written in title case, where a capital says nothing: a heading, a subject line, a list of products. */
function titleCased(tok: Tok[]): Set<number> {
  const count = new Map<number, [number, number]>();
  for (const t of tok) {
    if (t.ar) continue;
    const c = count.get(t.sentence) ?? [0, 0];
    c[0] += 1;
    if (/^\p{Lu}/u.test(t.s)) c[1] += 1;
    count.set(t.sentence, c);
  }
  const out = new Set<number>();
  for (const [s, [n, cap]] of count) if (n >= 3 && cap / n >= 0.7) out.add(s);
  return out;
}

const adjacent = (text: string, a: Tok, b: Tok): boolean => /^[ \t\u00A0]+$/.test(text.slice(a.to + (a.poss ? 2 : 0), b.from));
/** Adjacent, or across a comma: "Sami, Zorbek and Rami". */
const listed = (text: string, a: Tok, b: Tok): boolean => /^[,،]?[ \t\u00A0]+$/.test(text.slice(a.to + (a.poss ? 2 : 0), b.from));

/** A Latin word that could be a name: shaped like one, and in none of the lists of things that are not. */
function latinNameable(t: Tok): boolean {
  if (t.ar || !t.shaped) return false;
  const n = t.n;
  if (STOP_LATIN.has(n) || NOT_NAME_LATIN.has(n) || PLACE_AFTER_LATIN.has(n) || PLACE_BEFORE_LATIN.has(n) || PLACE_AL.has(n)) return false;
  if (CUE_LATIN_TITLE.has(n) || CUE_LATIN_RELATION.has(n) || POSSESSIVE_LATIN.has(n) || FILLER_LATIN.has(n)) return false;
  if (LEGAL_FORM.test(t.s)) return false;
  const camel = /^(?:Al|El)(\p{Lu}\p{Ll}{3,})$/u.exec(t.s);
  if (camel && PLACE_AL.has(normToken(camel[1]!))) return false;
  return true;
}

/** The Arabic word without its attached prefix letter, when the context says one is there; diacritics after it are skipped too. */
function stripPrefix(t: Tok, prefix: string): { n: string; from: number } {
  if (!prefix || !t.s.startsWith(prefix) || t.n.length < 4) return { n: t.n, from: t.from };
  let from = t.from + 1;
  while (/[\u064B-\u065F\u0670\u0640]/.test(t.s[from - t.from] ?? '')) from += 1;
  return { n: normToken(t.s.slice(1)), from };
}

/** An Arabic word that could open a name: three letters or more, not definite, not a function word, not an everyday noun. */
function arabicNameable(n: string): boolean {
  return n.length >= 3 && !n.startsWith('ال') && !STOP_ARABIC.has(n) && !CUE_ARABIC.has(n) && !NOT_NAME_ARABIC.has(n) && !JOIN_ARABIC.has(n) && !LEAD_ARABIC.has(n);
}

/** An Arabic word that continues a name: a family name with the article (الزهراني), a known given name, or a lead word (عبد). */
function arabicContinues(n: string): boolean {
  if (STOP_ARABIC.has(n) || CUE_ARABIC.has(n) || NOT_NAME_ARABIC.has(n)) return false;
  return (n.startsWith('ال') && n.length >= 5 && !PLACE_BEFORE_ARABIC.has(n)) || GIVEN_ARABIC.has(n) || LEAD_ARABIC.has(n);
}

const isKnownLatin = (t: Tok): boolean => GIVEN_LATIN.has(t.n) || GIVEN_LATIN.has(t.n.replace(/['-]/g, ''));

export class GuessDetector implements NameDetector {
  readonly name = 'guess';
  /** names already known (the vault's people), as normalised words, for the pairing rule */
  private readonly known: Set<string>;

  constructor(known: string[] = []) {
    this.known = new Set(known.flatMap((p) => p.split(/\s+/)).map(normToken).filter((w) => w.length >= 2));
  }

  detect(text: string): string[] {
    const clean = text.replace(INVISIBLE, '');
    const tok = tokenize(clean);
    const titled = titleCased(tok);
    const found: { from: number; to: number }[] = [];
    const take = (from: number, to: number): void => {
      if (to > from && !found.some((f) => f.from === from && f.to === to)) found.push({ from, to });
    };

    const isKnown = (t: Tok): boolean => this.known.has(t.n) || (t.ar ? GIVEN_ARABIC.has(t.n) : isKnownLatin(t));

    /** Extend a Latin name from token i over the words that continue it, up to four, and say where it ends (inclusive), or -1 when a place word follows. */
    const latinRun = (i: number): number => {
      let j = i;
      while (j - i < 3) {
        const a = tok[j]!;
        const b = tok[j + 1];
        if (!b || b.ar || !adjacent(clean, a, b)) break;
        const c = tok[j + 2];
        if (JOIN_LATIN.has(b.n) && c && !c.ar && adjacent(clean, b, c) && (latinNameable(c) || isKnownLatin(c))) j += 2;
        else if (latinNameable(b) || isKnownLatin(b)) j += 1;
        else break;
      }
      const next = tok[j + 1];
      if (next && !next.ar && adjacent(clean, tok[j]!, next) && (NOT_NAME_AFTER.has(next.n) || LEGAL_FORM.test(next.s))) return -1;
      const before = tok[i - 1];
      if (before && !before.ar && adjacent(clean, before, tok[i]!) && PLACE_BEFORE_LATIN.has(before.n)) return -1;
      return j;
    };

    /** Extend an Arabic name from token i: family names with the article, known given names, بن and بنت. */
    const arabicRun = (i: number): number => {
      let j = i;
      while (j - i < 3) {
        const a = tok[j]!;
        const b = tok[j + 1];
        if (!b || !b.ar || !adjacent(clean, a, b)) break;
        const c = tok[j + 2];
        if (JOIN_ARABIC.has(b.n) && c && c.ar && adjacent(clean, b, c) && (arabicContinues(c.n) || arabicNameable(c.n))) j += 2;
        else if (arabicContinues(b.n)) j += 1;
        else break;
      }
      return j;
    };

    // How often each word that could be a name appears; an Arabic word counts with and without a leading و.
    const counts = new Map<string, number>();
    const bump = (n: string): void => void counts.set(n, (counts.get(n) ?? 0) + 1);
    for (const t of tok) {
      if (!t.ar) {
        if (latinNameable(t)) bump(t.n);
        continue;
      }
      if (arabicNameable(t.n)) bump(t.n);
      const waw = stripPrefix(t, 'و');
      if (waw.from > t.from && arabicNameable(waw.n)) bump(waw.n);
    }

    for (let i = 0; i < tok.length; i++) {
      const t = tok[i]!;
      const prev = tok[i - 1];
      const prev2 = tok[i - 2];
      const next = tok[i + 1];

      if (t.ar) {
        const adj = !!prev && prev.ar && adjacent(clean, prev, t);
        // 3. after a verb of speech or contact: قال زوربك، اتصلت بزوربك، قالت لزوربك، تحدثت مع زوربك
        const afterVerb = adj && ((AR_AFTER_VERBS.has(prev.n) && !(AR_B_VERBS.has(prev.n) && !t.s.startsWith('ب'))) || (prev.n === 'مع' && !!prev2 && AR_WITH_VERBS.has(prev2.n)));
        // 4. seen twice, and once listed with a known name: سامي وزوربك، سامي و زوربك، سامي، زوربك
        const withKnown = adj && isKnown(prev) && t.s.startsWith('و');
        const afterBareWaw = adj && prev.n === 'و' && !!prev2 && adjacent(clean, prev2, prev) && isKnown(prev2);
        const afterComma = !!prev && prev.ar && isKnown(prev) && /^،[ \t\u00A0]+$/.test(clean.slice(prev.to, t.from));
        const prefix = adj && AR_B_VERBS.has(prev.n) ? 'ب' : adj && AR_L_VERBS.has(prev.n) ? 'ل' : withKnown ? 'و' : '';
        const core = stripPrefix(t, prefix);
        if (!arabicNameable(core.n)) continue;
        const paired = (counts.get(core.n) ?? 0) >= 2 && ((withKnown && core.from > t.from) || afterBareWaw || afterComma);
        if (afterVerb || paired) {
          const j = arabicRun(i);
          take(core.from, tok[j]!.to);
          i = j;
        }
        continue;
      }

      // 5. Bou Saab, Ould Ahmed: a lead word the rules do not know, then a name.
      if (t.shaped && LEAD_MORE.has(t.n) && next && adjacent(clean, t, next) && latinNameable(next)) {
        const j = latinRun(i + 1);
        if (j >= 0) {
          take(t.from, tok[j]!.to);
          i = j;
          continue;
        }
      }
      if (!latinNameable(t)) continue;

      let hit = false;
      // 5. the shape of a transliterated Arabic name, anywhere
      if (ARABIC_SHAPES.some((re) => re.test(t.s))) hit = true;
      // 2. after a verb of contact, or a pair like "spoke to"
      if (!hit && prev && !prev.ar && adjacent(clean, prev, t)) {
        if (AFTER_VERBS.has(prev.n)) hit = true;
        else if (prev2 && !prev2.ar && adjacent(clean, prev2, prev) && AFTER_PAIRS.has(`${prev2.n} ${prev.n}`)) hit = true;
      }
      // 2. before a verb of speech, owning something, or "and I"
      if (!hit && next && !next.ar && adjacent(clean, t, next)) {
        if (!t.poss && BEFORE_VERBS.has(next.n)) hit = true;
        else if (t.poss && OWNED.has(next.n)) hit = true;
        else if (!t.poss && next.n === 'and' && tok[i + 2] && adjacent(clean, next, tok[i + 2]!) && /^(?:I|me)$/.test(tok[i + 2]!.s)) hit = true;
      }
      // 4. seen twice, and once listed with a known name
      if (!hit && (counts.get(t.n) ?? 0) >= 2) {
        const before = prev && listed(clean, prev, t) ? prev : undefined;
        const after = next && listed(clean, t, next) ? next : undefined;
        const conj = (x: Tok | undefined): boolean => !!x && !x.ar && /^(?:and|or|&)$/.test(x.n);
        if (before && conj(before) && prev2 && listed(clean, prev2, before) && isKnown(prev2)) hit = true;
        else if (before && isKnown(before) && clean.slice(before.to, t.from).startsWith(',')) hit = true;
        else if (after && conj(after) && tok[i + 2] && listed(clean, after, tok[i + 2]!) && isKnown(tok[i + 2]!)) hit = true;
        else if (after && isKnown(after) && clean.slice(t.to, after.from).startsWith(',')) hit = true;
      }
      if (hit) {
        const j = latinRun(i);
        if (j >= 0) {
          take(t.from, tok[j]!.to);
          i = j;
        }
        continue;
      }
      // 1. a run of capitalised words in the middle of a sentence
      if (t.start || titled.has(t.sentence)) continue;
      if (prev && !prev.ar && adjacent(clean, prev, t) && NOT_NAME_BEFORE.has(prev.n)) continue;
      const j = latinRun(i);
      if (j < 0 || j === i) continue;
      take(t.from, tok[j]!.to);
      i = j;
    }
    return found.sort((a, b) => a.from - b.from).map((f) => clean.slice(f.from, f.to));
  }
}

/** The detector with no known names: the shape of the text alone. */
export const guessDetector: NameDetector = new GuessDetector();
