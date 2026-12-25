/**
 * Names in the scripts that need rules of their own: Cyrillic, Devanagari and
 * Bengali, Urdu, Chinese, Japanese and Korean. src/redact.ts reads Arabic and
 * Latin; this file reads the rest and hands back where each name sits.
 *
 * Each script gives a name away differently:
 *  - Russian bends a name to its place in the sentence (Марии, Орлову), and a
 *    patronymic is a name whatever comes before it;
 *  - Hindi, Bengali and Urdu have no capitals, but the small words after a
 *    person (ने, को, نے, کو) and before one (श्री, جناب) say what stands there;
 *  - Chinese and Japanese put no spaces between words, so a family name counts
 *    only where no longer everyday word covers it (高 in 提高 is not Mr Gao);
 *  - Korean writes a name as three syllables with its particle glued on.
 *
 * Pure: no model, no network. Lists and where they come from: names-scripts.ts.
 */
import {
  BENGALI_FAMILY, BENGALI_GIVEN, CHINESE_COMPOUND, CHINESE_GIVEN_CHARS, CHINESE_SURNAMES, CHINESE_TRANSLITERATED, CHINESE_WORDS, CYRILLIC_FAMILY, CYRILLIC_GIVEN,
  HINDI_FAMILY, HINDI_GIVEN, JAPANESE_FAMILY, JAPANESE_GIVEN, KOREAN_GIVEN, URDU_FAMILY, URDU_GIVEN,
} from './names-scripts.ts';

export interface ScriptName {
  from: number;
  to: number;
  /** the parts of the name as compared, in order */
  parts: string[];
}

const set = (s: string): Set<string> => new Set(s.trim().split(/\s+/));
const lazy = <T>(make: () => T): (() => T) => {
  let v: T | undefined;
  return () => (v ??= make());
};

interface Word {
  from: number;
  to: number;
  raw: string;
  n: string;
}
function wordsOf(text: string, pattern: RegExp, norm: (s: string) => string): Word[] {
  return [...text.matchAll(pattern)].map((m) => ({ from: m.index, to: m.index + m[0].length, raw: m[0], n: norm(m[0]) }));
}
const beside = (text: string, a: Word | undefined, b: Word | undefined): boolean => !!a && !!b && /^[ \t\u00A0]+$/.test(text.slice(a.to, b.from));

// ---------------------------------------------------------------- Cyrillic

/** The forms one first name takes: Мария, Марии, Марию, Марией. The name it belongs to is the value. */
const cyrillicForms = lazy(() => {
  const out = new Map<string, string>();
  const add = (form: string, name: string): void => {
    if (!out.has(form)) out.set(form, name);
  };
  const names = [...set(CYRILLIC_GIVEN)];
  for (const n of names) out.set(n, n);
  for (const n of names) {
    const cut = n.slice(0, -1);
    if (/а$/.test(n)) for (const e of ['ы', 'и', 'е', 'у', 'ой', 'ою', 'і']) add(cut + e, n);
    else if (/[яь]$/.test(n)) for (const e of ['и', 'ю', 'ей', 'ём', 'ем', 'я', 'е', 'ї', 'і', 'єю', 'ью']) add(cut + e, n);
    else if (/[йї]$/.test(n)) for (const e of ['я', 'ю', 'ем', 'е', 'и', 'єм', 'ї']) add(cut + e, n);
    else if (/[бвгджзклмнпрстфхцчшщ]$/.test(n)) {
      for (const e of ['а', 'у', 'ом', 'ем', 'е', 'і', 'ові']) add(n + e, n);
      // Павел, Павла; Пётр, Петра.
      if (/[ое][кцл]$/.test(n)) for (const e of ['а', 'у', 'ом', 'е']) add(n.slice(0, -2) + n.at(-1)! + e, n);
    }
  }
  for (const f of ['петра', 'петру', 'петром', 'петре', 'петр']) out.set(f, 'пётр');
  for (const f of ['льва', 'льву', 'львом', 'льве']) out.set(f, 'лев');
  return out;
});
const cyrillicFamily = lazy(() => set(CYRILLIC_FAMILY));
const PATRONYMIC = /^\p{L}{2,}(?:(?:ович|евич|ьич|йович|овић|евић)(?:а|у|ем|ом|е|і|ові)?|(?:овн|евн|ївн|івн|инишн|иничн)(?:а|ы|е|у|ой|ою|и|і))$/u;
/** Family names by their ending, in every case. */
const FAMILY_END = /^\p{L}{2,}(?:(?:ов|ев|ёв|єв|їв|ин|ын|ін|їн)(?:а|у|ым|им|ом|е|ой|ою|ых|ыми|і)?|(?:[сз]к|цк|ськ|цьк)(?:ий|ій|ая|а|ого|ому|им|ом|ой|ую|у|их|ої|ою)|(?:енко|чук|щук|ишин|дзе|швили|ович|евич|ић|овски|евски)|(?:чук|щук|юк|ян|янц|ец|ук|як)(?:а|у|ом|ем|е|ові)?)$/u;
/** A family name without its case, so Орлову and Орлов are one person. */
const familyStem = (n: string): string =>
  n.replace(/((?:ов|ев|ёв|єв|ин|ын|ін))(?:а|у|ым|им|ом|е|ой|ою|і)$/u, '$1').replace(/((?:ск|цк|ськ|цьк))(?:ий|ій|ая|а|ого|ому|им|ом|ой|ую|у|ої|ою|и)$/u, '$1').replace(/((?:чук|щук|юк|ян|ук|як))(?:а|у|ом|ем|е|ові)$/u, '$1');
/** Cities, months and words of business that end like a family name or are spelled like a first one. */
const CYRILLIC_NOT = set(`
москва москвы москве москву петербург петербурга петербурге санкт ростов ростова ростове саратов саратова саратове тамбов тамбове псков псков киев киева киеве харьков харькова харькове львов львова львове чернигов краков берлин берлина берлине
казань казани самара самаре самару уфа уфе пермь перми омск омске омска томск томске томска иркутск иркутске красноярск красноярске хабаровск хабаровске мурманск мурманске архангельск архангельске новосибирск новосибирске новосибирска челябинск челябинске
владивосток владивостоке екатеринбург екатеринбурге екатеринбурга новгород новгорода новгороде нижний нижнем нижнего минск минске брянск брянске курск курске смоленск смоленске липецк липецке донецк донецке луганск луганске днепр одесса одессе
германия грузия россия россии украина украине украины беларусь болгария сербия франция италия испания китай турция польша македонија софия софии софію азов азова пушкин химки сочи тула туле тверь твери рязань рязани владимир владимире
января февраля марта апреля мая июня июля августа сентября октября ноября декабря январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь август августе
банк банка сбербанк альфа тинькофф магазин магазина магазины кредитов вкладов клиентов отделов филиалов договоров платежей счетов документов рублёв рублев условия основа основе основу один одна одной одному причин причина причины причине
картин картина машин машина машине машины половина половине медицина медицине страница странице господин господина гражданин гражданина хозяин магазин термин терминал новый новая нового русский русская русского английский английском
российский российская российского московский московская московского городской городская городского детский детская детского банковский банковская банковского банковскую банковской банковские клиентский клиентская клиентского клиентской юридический
технический техническая медицинский медицинская медицинского практический пасха рождество рождеством рождества курбан ураза рамадан новым новом
`);
/** First names that are everyday words, a month or a city: only beside another part of a name, or in the middle of a sentence. */
const CYRILLIC_WEAK = set(`
вера веры вере веру верой надежда надежды надежде надежду надеждой любовь любви любовью роман романа романе лев льва слава славы славе славу мира мир мире миру майя майи майе май мая рада рады раде раду злата роза розы розе розу лилия лилии
лия марк марка марке марки марку сила силы силе силу дар дары дара света свет свете свету лада лады ладе ладу лиры лира лилия ум дан дана дано дани данные данных там том тома томе тому дома дом доме мила мило милы мили добра добро добре
зоря зора заря кора коре коры рай рая рима рим риме алло аллы инна инне яна я гор гора горы горе гору рок рон рода род роде роду кира кире дина дине динам юн юна юли юля ян январь яна карт карта карты карте карту счет час часа часе ада аде
лимит лина лине эра эры эре эру эй ион иона ия нил нила нина один оле оля иди ида иде дели деля веста вести весте ника ники нике полина
`);
const CYRILLIC_TITLE = set('господин господина господину господином госпожа госпожи госпоже госпожу доктор доктора доктору доктором пан пана пану пані гражданин гражданина гражданка гражданки дядя тётя тетя');

function cyrillic(text: string): ScriptName[] {
  const tok = wordsOf(text, /[\p{Script=Cyrillic}\u0301]+(?:[-'’ʼ][\p{Script=Cyrillic}\u0301]+)*/gu, (s) => s.toLowerCase().replace(/\u0301/g, '').normalize('NFC'));
  const cap = (w: Word): boolean => /^\p{Lu}/u.test(w.raw) && (w.raw.length < 3 || w.raw !== w.raw.toUpperCase() || w.raw.length > 5);
  const opens = (i: number): boolean => {
    const before = text.slice(i ? tok[i - 1]!.to : 0, tok[i]!.from);
    return i === 0 && !/[\p{L}\p{N}]/u.test(before) ? true : /[.!?…:\n«"“(]/.test(before);
  };
  const stop = (w: Word): boolean => CYRILLIC_NOT.has(w.n) && !cyrillicForms().has(w.n);
  const given = (w: Word): string | undefined => (cap(w) ? (cyrillicForms().get(w.n) ?? (w.n.includes('-') && !w.n.split('-').some((x) => CYRILLIC_NOT.has(x) || /^байрам/.test(x)) ? cyrillicForms().get(w.n.split('-')[0]!) : undefined)) : undefined);
  const family = (w: Word): boolean => cap(w) && w.n.length >= 4 && !CYRILLIC_NOT.has(w.n) && (FAMILY_END.test(w.n) || cyrillicFamily().has(w.n) || cyrillicFamily().has(familyStem(w.n)));
  const listed = (w: Word): boolean => cap(w) && w.n.length >= 4 && !CYRILLIC_NOT.has(w.n) && (cyrillicFamily().has(w.n) || cyrillicFamily().has(familyStem(w.n)));
  const patronymic = (w: Word): boolean => cap(w) && PATRONYMIC.test(w.n);
  const out: ScriptName[] = [];
  let i = 0;
  while (i < tok.length) {
    const t = tok[i]!;
    const near = (a: number): boolean => beside(text, tok[a], tok[a + 1]);
    let end = -1;
    const g = given(t);
    const titled = i > 0 && CYRILLIC_TITLE.has(tok[i - 1]!.n) && near(i - 1) && cap(t);
    const next = near(i) ? tok[i + 1]! : undefined;
    if (patronymic(t)) end = i;
    else if (titled) end = i;
    else if (g) {
      // Владимир is a city and a man; Вера is faith and a woman. Alone at the start of a sentence, or as a city, they stay.
      const joined = !!next && (patronymic(next) || family(next) || !!given(next) || (cap(next) && !stop(next)));
      const weak = CYRILLIC_WEAK.has(t.n) || CYRILLIC_NOT.has(t.n);
      if (joined || !weak || (!opens(i) && CYRILLIC_WEAK.has(t.n) && t.n.length > 3 && !CYRILLIC_NOT.has(t.n))) end = i;
    } else if (family(t) && next && (given(next) || patronymic(next))) end = i;
    else if (listed(t) && (!opens(i) || !!next && family(next))) end = i;
    // Гузель Яхина: two capitalised words, the second shaped like a family name.
    else if (cap(t) && !opens(i) && t.n.length >= 3 && !stop(t) && !CYRILLIC_NOT.has(t.n) && next && family(next) && !/(?:ий|ый|ой|ая|ое|ого|ому|ей|ую|ых|их|ские|ский)$/.test(t.n)) end = i + 1;
    if (end < 0) {
      i += 1;
      continue;
    }
    while (end - i < 3 && beside(text, tok[end], tok[end + 1])) {
      const b = tok[end + 1]!;
      if (!cap(b) || (CYRILLIC_NOT.has(b.n) && !given(b))) break;
      end += 1;
    }
    const parts = tok.slice(i, end + 1);
    out.push({ from: parts[0]!.from, to: parts.at(-1)!.to, parts: parts.map((p) => cyrillicForms().get(p.n) ?? familyStem(p.n)) });
    i = end + 1;
  }
  return out;
}

// ---------------------------------------------------------------- Hindi, Bengali, Urdu: words with spaces and no capitals

interface Caseless {
  word: RegExp;
  norm: (s: string) => string;
  given: () => Set<string>;
  family: () => Set<string>;
  /** first names that are everyday words, and count only beside a sign of a person */
  weak: Set<string>;
  /** family names that are everyday words */
  weakFamily: Set<string>;
  /** words that never belong to a name */
  common: Set<string>;
  /** stands before a person: Mr, Dr */
  before: Set<string>;
  /** stands right after a person */
  after: Set<string>;
  /** little words that also follow a person, but follow things as often: का, سے */
  link: Set<string>;
  /** stands after a name when the word before it is a place or an institution: Nagar, Road, Bank */
  place: Set<string>;
}

function caseless(text: string, c: Caseless): ScriptName[] {
  const tok = wordsOf(text, c.word, c.norm);
  const near = (a: number): boolean => a >= 0 && beside(text, tok[a], tok[a + 1]);
  const given = (i: number): boolean => c.given().has(tok[i]!.n) || c.weak.has(tok[i]!.n);
  const family = (i: number): boolean => c.family().has(tok[i]!.n);
  const common = (i: number): boolean => c.common.has(tok[i]!.n) || c.before.has(tok[i]!.n) || c.after.has(tok[i]!.n) || c.place.has(tok[i]!.n);
  const out: ScriptName[] = [];
  let i = 0;
  while (i < tok.length) {
    let start = -1;
    let end = -1;
    const n = tok[i]!.n;
    const next = near(i) ? i + 1 : -1;
    const sign = (at: number): boolean => near(at) && c.after.has(tok[at + 1]!.n);
    const titled = i > 0 && near(i - 1) && c.before.has(tok[i - 1]!.n) && !common(i);
    const strongGiven = given(i) && !c.weak.has(n) && !common(i);
    const pair = next > 0 && !common(next) && (family(next) || given(next));
    if (titled || strongGiven) start = end = i;
    else if ((given(i) || !common(i)) && !common(i) && pair && ((family(next) && !c.weakFamily.has(tok[next]!.n)) || (given(i) && (!c.weak.has(tok[next]!.n) || sign(next))))) {
      start = i;
      end = next;
    } else if (given(i) && !common(i) && sign(i)) start = end = i;
    else if (family(i) && !c.weakFamily.has(n) && !common(i)) start = end = i;
    if (start < 0) {
      i += 1;
      continue;
    }
    while (end - start < 3 && near(end) && !common(end + 1) && (family(end + 1) || given(end + 1))) end += 1;
    // A word nobody knows, between a first name and the little word that follows a person, is the family name.
    if (end === start && near(end) && !common(end + 1) && (sign(end + 1) || (strongGiven && near(end + 1) && c.link.has(tok[end + 2]!.n))) && (given(end) || titled)) end += 1;
    if (near(end) && c.place.has(tok[end + 1]!.n)) {
      i = end + 2;
      continue;
    }
    const parts = tok.slice(start, end + 1);
    out.push({ from: parts[0]!.from, to: parts.at(-1)!.to, parts: parts.map((p) => p.n) });
    i = end + 1;
  }
  return out;
}

/** Nukta and candrabindu are written or not: फ़ातिमा and फातिमा, चाँद and चांद. */
const normIndic = (s: string): string => s.normalize('NFD').replace(/[\u093C\u09BC\u200C\u200D]/g, '').replace(/\u0901/g, '\u0902').replace(/\u0981/g, '\u0982').normalize('NFC');
const indic = (s: string): Set<string> => new Set(s.trim().split(/\s+/).map(normIndic));

const HINDI: Caseless = {
  word: /[\u0900-\u0963\u0971-\u097F\u200C\u200D]+/g,
  norm: normIndic,
  given: lazy(() => indic(HINDI_GIVEN)),
  family: lazy(() => indic(HINDI_FAMILY)),
  weak: indic(`
आशा पूजा राजा विजय जय प्रेम शांति शान्ति सुंदर सुन्दर आनंद आनन्द संतोष ज्योति कविता किरण सीमा रेखा माया दीप प्रकाश विकास विवेक संध्या उषा निशा तारा कमल मंगल गीता वर्षा सागर आकाश धन सुमन भारत भारती शक्ति आरती उत्तम अमर प्रभात लक्ष्मी
मुक्ता मोती रत्न रचना कल्पना प्रतिभा प्रगति उपासना साधना अर्चना वंदना भावना प्रेरणा प्रार्थना श्रद्धा करुणा शोभा आभा प्रभा छाया काया सपना स्वप्न मधु मधुर शीतल निर्मल विमल सरल उज्ज्वल नवीन प्रवीण अनुभव अभिनव अक्षय अजय अभय अनंत अनन्त अमृत
आदर्श आदित्य रवि सोम बुध गुरु शुक्र शनि मोहन राम कृष्ण शिव गणेश दुर्गा काली सरस्वती गंगा यमुना नर्मदा बल बादल पवन समीर सूरज चंदा चांद चन्द्र नील नीला लाल हीरा सोना चांदी रजत स्वर्ण मीना नैना ईश्वर देव देवी सत्य धर्म कर्म भक्ति मुक्ति तृप्ति
कीर्ति स्मृति श्रुति प्रीति नीति रीति दिव्य नव्य काव्य ऋतु बसंत वसंत सावन होली दीपावली दिवाली समानता विनय विनोद प्रमोद आमोद अशोक मनोहर मनोरमा सुविधा सुरक्षा एकता ममता क्षमा दया कृपा आकांक्षा इच्छा तेज वीर राज युग नवरात्रि मेघ मेघा प्रिय
`),
  weakFamily: indic('लाल राज देव दास नाथ राम भारती प्रसाद कुमारी गुरु जन वन मान धर गौर सागर राजा राणा बाबू साहू साहब पंडित ठाकुर सेठ मालिक नेता भगत वैद्य मुंशी सोनी दवे पाल चंद शाह अली मलिक सेन सरकार'),
  common: indic(`
अंदर अपना अपनी अपने अभी आदि आप इन इनका इनकी इनके इन्हें इस इसका इसकी इसके इसमें इसे उन उनका उनकी उनके उनको उन्हें उस उसका उसकी उसके उसी उसे एक एवं ऐसे और ओर कई कर करता करते करना करने करें कहते कहा का काफी कि कितना किन्हें किया किर किस किसी किसे
की कुछ कुल के को कोई कौन कौनसा गया गई गए घर जब जहां जा जिन जिस जिसे जैसा जैसे जो तक तब तरह तो था थी थे दिया दी दिए दूसरे दो द्वारा न नहीं ना नीचे ने पर पहले पूरा पे फिर बनी बहुत बाद भी मगर मानो मे में यदि यह यहां या ये रखें रहा रही रहे लिए लेकिन व वगैरह वर्ग
वह वहां वाले वाला वाली वे संग सकता सकते सबसे सभी साथ साबुत सारा से सो ही हुआ हुई हुए है हैं हो होता होती होते होना होने हम हमें हमारा हमारे हमारी मैं मुझे मेरा मेरी मेरे तुम आज कल अब सब बस अगर समय मदद काम नया नई नए पुराना पुरानी बड़ा बड़ी छोटा छोटी अच्छा
खाता खाते बैंक बैंकिंग ऋण लोन कार्ड क्रेडिट डेबिट ब्याज दर दरें राशि रकम जमा भुगतान चेक शाखा ब्रांच ग्राहक ग्राहकों आवेदन फॉर्म दस्तावेज फाइल रिपोर्ट सूची बीमा दावा दावे पॉलिसी अस्पताल मरीज डॉक्टर विभाग कार्यालय बैठक ईमेल फोन मोबाइल नंबर पता
जनवरी फरवरी मार्च अप्रैल मई जून जुलाई अगस्त सितंबर अक्टूबर नवंबर दिसंबर सोमवार मंगलवार बुधवार गुरुवार शुक्रवार शनिवार रविवार दिल्ली मुंबई कोलकाता चेन्नई बेंगलुरु हैदराबाद पुणे अहमदाबाद जयपुर लखनऊ पटना भोपाल इंदौर नागपुर सूरत कानपुर भारत
कृपया धन्यवाद जल्द तुरंत जांच जानकारी संबंधित अनुसार हेतु प्रति अधिक कम सही गलत शुरू बंद चालू पास फेल हर दिन माह महीने साल वर्ष सुबह शाम रात अपडेट सिस्टम सॉफ्टवेयर सर्वर ऐप वेबसाइट ऑनलाइन एप्लीकेशन अकाउंट गोल्ड होम कार पर्सनल शिक्षा
कर्मचारी कर्मचारियों छुट्टी वेतन सैलरी भर्ती इंटरव्यू टीम मैनेजर प्रबंधक अधिकारी सेवा केंद्र योजना नीति नियम शर्तें तारीख समय शुल्क फीस कुंजी पासवर्ड पिन ओटीपी केवाईसी एफडी ईएमआई एटीएम यूपीआई जरा क्या क्यों कैसे कहां कब
`),
  before: indic('श्री श्रीमती श्रीमान सुश्री डॉ डॉक्टर मिस्टर मिसेज कुमारी प्रो प्रोफेसर पंडित'),
  after: indic('ने जी साहब साहिब को'),
  link: indic('का के की से द्वारा'),
  place: indic('नगर रोड मार्ग कॉलोनी विहार चौक बैंक अस्पताल विश्वविद्यालय कॉलेज स्कूल एयरपोर्ट हवाई स्टेशन भवन पार्क मंदिर जयंती पुरम गंज बाग योजना नदी त्योहार'),
};

const BENGALI: Caseless = {
  word: /[\u0980-\u09E3\u200C\u200D]+/g,
  // The case ending is written on: রহিমের, রহিমকে.
  norm: (s) => {
    const n = normIndic(s);
    const has = (w: string): boolean => BENGALI.given().has(w) || BENGALI.family().has(w);
    if (has(n)) return n;
    for (const e of [/কে$/, /এর$/, /ের$/, /র$/, /য়ের$/, /েরও$/]) if (e.test(n) && has(n.replace(e, ''))) return n.replace(e, '');
    return n;
  },
  given: lazy(() => indic(BENGALI_GIVEN)),
  family: lazy(() => indic(BENGALI_FAMILY)),
  weak: indic('আশা আলো আকাশ সাগর নদী বর্ষা শান্তি আনন্দ কবিতা মুক্তি জয় বিজয় প্রেম মায়া ছায়া তারা কমল সুমন স্বপ্ন রতন মানিক মিলন সুখ সোনা রূপা হীরা লতা মধু চাঁদ সূর্য রবি প্রভাত সন্ধ্যা নিশা বৃষ্টি জ্যোতি কিরণ প্রকাশ বিকাশ সীমা রেখা উন্নতি শক্তি ভক্তি মুক্তা'),
  weakFamily: indic('মালিক সরকার প্রধান মন্ডল মণ্ডল দাস বর্মন শাহ দে কর ধর পাল নাগ শীল দত্ত মিত্র নাথ'),
  common: indic('এবং ও এই সেই একটি এর তার আমার আমি আপনি আমাদের তাদের করে করা করুন হয় হবে হয়েছে আছে না কি কেন কখন জন্য থেকে সঙ্গে সাথে পর আগে মধ্যে নতুন ব্যাংক ঋণ কার্ড হিসাব টাকা শাখা গ্রাহক আবেদন ফর্ম রিপোর্ট অফিস ঢাকা চট্টগ্রাম সিলেট খুলনা রাজশাহী আজ কাল দয়া দিন মাস বছর সুদ হার'),
  before: indic('জনাব জনাবা শ্রী শ্রীমতী ডাঃ ডা মিস্টার মিসেস মোঃ মো'),
  link: new Set(),
  after: indic('সাহেব সাহেবের বাবু ভাই আপা'),
  place: indic('রোড সড়ক নগর ব্যাংক হাসপাতাল বিশ্ববিদ্যালয় কলেজ স্কুল বাজার গঞ্জ পুর জেলা'),
};

/** Urdu letters as compared: no marks, one kaf, one yeh, one heh. */
export const normUrdu = (s: string): string =>
  s.normalize('NFKC').replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F]/g, '').replace(/[أإٱ]/g, 'ا').replace(/ك/g, 'ک').replace(/[يى]/g, 'ی').replace(/[هۀةۃە]/g, 'ہ').replace(/ۂ/g, 'ہ').replace(/ؤ/g, 'و').replace(/ء$/, '');
const urdu = (s: string): Set<string> => new Set(s.trim().split(/\s+/).map(normUrdu));
/** Letters Urdu writes and Arabic does not. Two of them in a line, or a word such as ہے, and the line is Urdu. */
const URDU_LETTER = /[ٹڈڑںےہۂۃ]/g;
export const isUrdu = (line: string): boolean => (line.match(URDU_LETTER)?.length ?? 0) >= 2;

const URDU: Caseless = {
  word: /[\u0621-\u063A\u0640-\u0655\u0670-\u06D3\u06D5]+/g,
  norm: normUrdu,
  given: lazy(() => urdu(URDU_GIVEN)),
  family: lazy(() => urdu(URDU_FAMILY)),
  weak: urdu(`
امید خوشی نور روشن امن وفا حیا دعا صبا شمع سحر شام شبنم بہار گل کرن ستارہ چاند نصیب قسمت منظور مقبول مبارک معروف مشہور ممتاز افضل اعلی کامل مکمل صحیح صادق امین شریف نذیر بشیر وکیل کفیل ضامن حاضر غائب ظاہر باطن ناظر شاہد گواہ واحد احد اول ثانی
جدید قدیم عزیز لطیف کریم رحیم قادر مالک خالق رازق عادل عدل انصاف احسان انعام اکرام اعزاز افتخار فخر ناز شان عظمت عزت دولت شہرت حرمت برکت رحمت نعمت راحت فرحت مسرت صحت نزہت حکمت ہمت محبت الفت شفقت عنایت ہدایت کفایت
جمال کمال جلال اقبال ارشاد امداد اعتماد اعتبار اختیار انتظار اظہار اقرار انکار اصرار اسرار انوار آثار تنویر تصویر تحریر تقریر توقیر تاثیر تسلیم تعظیم تنظیم ترنم تبسم عید رمضان محرم صفر رجب شعبان جمعہ ہلال بدر نجم شمس قمر آفتاب مہتاب
فضل عطا شکیل جمیل حسین حسن نادر خالص عام خاص کوثر تسنیم جنت مدینہ کعبہ اخلاق راہ منزل مقصود مراد حاصل فاضل عالم عارف زاہد عابد ساجد راشد ماہر طاہر پاک دل جان جہاں زمان وقت ضیا آرزو تمنا آمنہ سیما ثنا رضا صدا ندا ادا زینت اسلام ایمان
`),
  weakFamily: urdu('ملک شاہ میر بیگ جان گل دین حق رضا نور شریف کریم رحیم عالم اسلام امین ضیا کمال جمال اقبال احسان حسن حسین علی نواز رانا راجہ سردار حکیم منشی فاضل عارف عابد غنی وحید نصیر منیر ظفر مغل عزیز لطیف مجید حمید رشید سعید مسعود محمود مقصود منظور مقبول ترین'),
  common: urdu(`
ہے ہیں تھا تھی تھے ہو ہوا ہوئی ہوئے ہوگا ہوگی ہونا ہونے ہوتا ہوتی ہوتے کر کرنا کرنے کرنی کرتا کرتے کرتی کریں کرو کی کا کے کو سے میں پر تک نے اور یا یہ وہ اس ان اپنا اپنی اپنے ہم ہمارا ہماری ہمارے آپ میرا میری میرے مجھے انہیں انہوں جو جس جن کیا کیوں کب کہاں کیسے کون کس
نہیں نہ مت بھی ہی تو اگر لیکن مگر کہ ایک دو تین چار پانچ سب کچھ کوئی ہر بہت زیادہ کم نیا نئی نئے پرانا پہلے پہلی بعد ساتھ لیے لئے طرف پاس اندر باہر اوپر نیچے آج کل اب ابھی جب تب پھر دیں دے دی دیا دیے لیں لے لی لیا گیا گئی گئے جا جائے جانا رہا رہی رہے سکتا سکتی سکتے چاہیے چاہتے براہ کرم مہربانی
بینک بینکنگ برانچ اکاؤنٹ اکاؤنٹس کھاتہ قرض قرضہ قرضے لون کارڈ کارڈز کریڈٹ ڈیبٹ رقم رقوم ادائیگی قسط قسطیں منافع نفع شرح مارک اپ چیک درخواست درخواستیں درخواستوں منظوری فارم فائل رپورٹ فہرست لسٹ دستاویزات صارف صارفین کسٹمر کسٹمرز سسٹم سافٹ ویئر ایپ آن لائن
ای میل فون موبائل نمبر پتہ دفتر محکمہ شعبہ میٹنگ ٹیم مینیجر افسر ملازم ملازمین تنخواہ چھٹی چھٹیوں تعطیلات انشورنس بیمہ کلیم پالیسی ہسپتال ڈاکٹر مریض مریضوں وارڈ معائنہ ٹیسٹ دوا نسخہ رجسٹریشن تصدیق تصدیقی اپ ڈیٹ ڈیٹا
جنوری فروری مارچ اپریل مئی جون جولائی اگست ستمبر اکتوبر نومبر دسمبر پیر منگل بدھ جمعرات ہفتہ اتوار کراچی لاہور اسلام آباد راولپنڈی پشاور کوئٹہ ملتان فیصل حیدرآباد سیالکوٹ گوجرانوالہ پاکستان سعودی عرب ریاض جدہ مکہ
واجب الادا الحرام المبارک الفطر الاضحی الاضحیٰ اسلامی ڈویژن ریجن زون شہر صوبہ گولڈ پلاٹینم کار ہوم آٹو پرسنل تازہ فوری جلد مکمل شروع بند جاری کام دن مہینے سال صبح دوپہر رات وقت تاریخ معلومات تفصیلات مسئلہ مسائل حل
`),
  before: urdu('جناب محترم محترمہ مسٹر مسز مس ڈاکٹر پروفیسر بیگم سیدہ مولانا حاجی'),
  link: urdu('کا کے کی سے'),
  after: urdu('نے کو صاحب صاحبہ بھائی باجی'),
  place: urdu('روڈ سٹریٹ آباد ٹاؤن کالونی چوک بینک ہسپتال یونیورسٹی کالج سکول ایئرپورٹ ائیرپورٹ مسجد پارک مارکیٹ نگر گنج پور شریف الفطر المبارک الاضحی'),
};

// ---------------------------------------------------------------- Chinese

const HAN = /\p{Script=Han}/u;
const chineseWords = lazy(() => new Set(CHINESE_WORDS.split(' ')));
const surnames = lazy(() => new Set([...CHINESE_SURNAMES]));
const compounds = lazy(() => set(CHINESE_COMPOUND));
/** How often a character is used in first names, 0 to 9. */
const givenChars = lazy(() => {
  const out = new Map<string, number>();
  CHINESE_GIVEN_CHARS.split(' ').forEach((run, i, all) => {
    for (const c of run) out.set(c, all.length - i);
  });
  return out;
});
const transliterated = lazy(() => new Set([...CHINESE_TRANSLITERATED]));
/** What stands right before a person, or right after one. */
const CHINESE_BEFORE = /(?:客户|患者|病人|员工|同事|先生|女士|小姐|医生|经理|老师|联系|通知|提醒|告诉|询问|转告|发给|交给|寄给|转给|联系|致电|叫|是|给|找|问|帮|让|请|和|与|跟|由|向|对|为|替|把|被|将|客戶|病患|員工|醫生|經理|聯繫|聯絡|發給|轉給|給|幫|讓|請|與|對|為|把|將)$/;
const CHINESE_AFTER = /^(?:先生|女士|小姐|太太|医生|经理|老师|主任|护士|总|醫生|經理|老師|護士|的|说|要|想|来|在|已|刚|是|和|与|本人|昨天|今天|明天|上周|申请|提交|預約|预约|來|說|剛|與|申請|反映|询问|詢問|希望|打电话|没有|还|還|也|需要|于|於|這|这|那|，|。|、|？|！|,|\s|$)/;
const CHINESE_TITLE = /^(?:先生|女士|小姐|太太|医生|经理|老师|主任|护士|醫生|經理|老師|護士)/;

/** Family names that open many everyday phrases: 高 high, 元 yuan, 方 side. They need more around them. */
const CHINESE_WEAK = new Set([...'元全关關常文方时時明白石江管简簡金钟鐘钱錢银高黄黃何和于万萬车車路单單安温溫汤湯解许許周易戴任成谢謝严嚴江林包应曲段费費党左米华華水项項顾顧宁寧向']);

/** Whether an everyday word covers the character at i, starting before it. */
function insideWord(text: string, i: number): boolean {
  for (let back = 1; back <= 3; back++) for (let len = back + 1; len <= 4; len++) if (i - back >= 0 && chineseWords().has(text.slice(i - back, i - back + len))) return true;
  return false;
}
function chinese(text: string): ScriptName[] {
  const out: ScriptName[] = [];
  let i = 0;
  while (i < text.length) {
    if (!HAN.test(text[i]!)) {
      i += 1;
      continue;
    }
    const two = compounds().has(text.slice(i, i + 2)) ? 2 : 0;
    const head = two || (surnames().has(text[i]!) ? 1 : 0);
    // 萨曼莎·史密斯: a foreign name spelled with characters used for their sound, joined by a dot.
    const foreign = /^\p{Script=Han}{1,8}(?:[·•‧・]\p{Script=Han}{1,8})+/u.exec(text.slice(i));
    if (foreign) {
      let from = i;
      const first = foreign[0].split(/[·•‧・]/)[0]!;
      const sounds = [...first].map((c) => transliterated().has(c));
      while (from - i < first.length - 1 && !sounds.slice(from - i).every(Boolean)) from += 1;
      let to = i + foreign[0].length;
      const lastDot = text.slice(i, to).search(/[^·•‧・]*$/) + i;
      while (to > lastDot + 1 && !transliterated().has(text[to - 1]!)) to -= 1;
      out.push({ from, to, parts: [text.slice(from, to)] });
      i = to;
      continue;
    }
    // 给钱 is a word, and 给钱思佳 is "to Qian Sijia": a word that opens with "to" or "for" counts against the name and does not rule it out.
    const covered = head > 0 && !two && insideWord(text, i);
    const doubt = covered && i > 0 && /[给给是找问帮让请和与跟由向对为替把被将給幫讓請與對為將]/.test(text[i - 1]!) && !insideWord(text, i - 1) && !chineseWords().has(text.slice(i - 1, i + 2));
    if (!head || (covered && !doubt)) {
      i += 1;
      continue;
    }
    const before = text.slice(Math.max(0, i - 4), i);
    const cued = i > 0 && (!HAN.test(text[i - 1]!) || CHINESE_BEFORE.test(before));
    let best = 0;
    let score = 0;
    for (const len of [2, 1]) {
      const g = text.slice(i + head, i + head + len);
      if (g.length < len || ![...g].every((c) => HAN.test(c))) continue;
      const rest = text.slice(i + head + len);
      const whole = text.slice(i, i + head + len);
      if (chineseWords().has(whole) || (len === 1 && [2, 3].some((x) => chineseWords().has(text.slice(i, i + 1 + x))))) continue;
      const opensWord = len === 2 && !two && chineseWords().has(text.slice(i, i + 2)) && !CHINESE_TITLE.test(rest);
      const w = [...g].map((c) => givenChars().get(c) ?? 0);
      if (w.some((x) => x === 0) && !(CHINESE_TITLE.test(rest) && cued)) continue;
      // The last character may open the word after the name: 陈伟申请 is 陈伟 and 申请.
      const tail = i + head + len - 1;
      const runs = [2, 3, 4].some((x) => chineseWords().has(text.slice(tail, tail + x)));
      const mean = w.reduce((a, b) => a + b, 0) / len;
      const s = mean + (cued ? 2 : 0) + (CHINESE_AFTER.test(rest) ? 3 : 0) + (CHINESE_TITLE.test(rest) ? 4 : 0) + (len === 2 ? 1.5 : 0) + (two ? 4 : 0) - (runs ? 4 : 0) - (opensWord ? (cued && CHINESE_AFTER.test(rest) && Math.min(...w) >= 5 ? 4 : 20) : 0) - (CHINESE_WEAK.has(text[i]!) && !two && !CHINESE_BEFORE.test(before) ? 2 : 0) - (doubt ? 2 : 0) - (len === 2 && g[0] !== g[1] && chineseWords().has(g) ? 5 : 0);
      if (s > score) {
        score = s;
        best = len;
      }
    }
    if (best && score >= 7) {
      const to = i + head + best;
      out.push({ from: i, to, parts: [text.slice(i, to)] });
      i = to;
    } else i += 1;
  }
  return out;
}

// ---------------------------------------------------------------- Japanese and Korean

const japaneseFamily = lazy(() => set(JAPANESE_FAMILY));
const japaneseGiven = lazy(() => set(JAPANESE_GIVEN));
const JAPANESE_TITLE = /^\s?(?:さん|様|さま|氏|くん|君|ちゃん|先生|課長|部長|社長|係長|主任)/;
/** How most first names end: 花子, 健一, 太郎, 美咲. */
const JAPANESE_END = /^\p{Script=Han}{0,2}[子美郎一太介也雄夫樹人斗香奈菜花恵代江二三平治志司之輔真優翔咲穂紀彦](?=[\s　、。のはがをにともへ]|さん|様|から|まで|より|$)/u;
function japanese(text: string): ScriptName[] {
  const out: ScriptName[] = [];
  let i = 0;
  const run = (at: number, from: Set<string>, max: number): number => {
    for (let len = max; len >= 1; len--) if (from.has(text.slice(at, at + len))) return len;
    return 0;
  };
  while (i < text.length) {
    if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text[i]!)) {
      i += 1;
      continue;
    }
    const f = run(i, japaneseFamily(), 5);
    const gap = f && /[\s　]/.test(text[i + f] ?? '') ? 1 : 0;
    const g = f ? run(i + f + gap, japaneseGiven(), 6) || (f >= 2 ? (JAPANESE_END.exec(text.slice(i + f + gap, i + f + gap + 6))?.[0].length ?? 0) : 0) : 0;
    const alone = f || run(i, japaneseGiven(), 6);
    const inside = i > 0 && /[\p{Script=Han}]/u.test(text[i - 1]!);
    let to = 0;
    if (f && g && f + g >= 3 && !inside) to = i + f + gap + g;
    else if (alone && !inside && JAPANESE_TITLE.test(text.slice(i + alone))) to = i + alone;
    if (to) {
      out.push({ from: i, to, parts: text.slice(i, to).split(/[\s　]+/) });
      i = to;
    } else i += 1;
  }
  return out;
}

const koreanGiven = lazy(() => set(KOREAN_GIVEN));
const KOREAN_SURNAME = new Set([...'김이박최정강조윤장임한오서신권황안송류유전홍고문양손배백허남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반라왕금옥육인맹제모탁국어은편용']);
const KOREAN_COMPOUND = set('남궁 황보 제갈 사공 선우 독고');
const KOREAN_TAIL = /^(?:(?:씨|님|고객님|선생님|과장님|부장님|대리님|환자분)?(?:은|는|이|가|을|를|의|에게|께|께서|께서는|한테|와|과|도|만|으로|로|에게서|이라고|라고|이고|이며|입니다|이에요|예요|이신|께도)?)$/;
function korean(text: string): ScriptName[] {
  const out: ScriptName[] = [];
  const tok = wordsOf(text, /\p{Script=Hangul}+/gu, (s) => s.normalize('NFC'));
  tok.forEach((t, i) => {
    const head = KOREAN_COMPOUND.has(t.n.slice(0, 2)) ? 2 : KOREAN_SURNAME.has(t.n[0]!) ? 1 : 0;
    const next = beside(text, t, tok[i + 1]) ? tok[i + 1]!.n : '';
    const titled = (rest: string): boolean => /^(?:씨|님|고객님|선생님|과장|부장|대리|환자)/.test(rest || next);
    for (const len of [2, 1, 3]) {
      if (!head) break;
      const given = t.n.slice(head, head + len);
      const rest = t.n.slice(head + len);
      if (given.length < len || !KOREAN_TAIL.test(rest)) continue;
      if (koreanGiven().has(given) ? len >= 2 || titled(rest) : len === 2 && titled(rest)) {
        out.push({ from: t.from, to: t.from + head + len, parts: [t.n.slice(0, head + len)] });
        return;
      }
    }
    // 지훈 씨, 서연이가: a first name on its own needs a sign of a person.
    for (const len of [2, 3]) if (koreanGiven().has(t.n.slice(0, len)) && KOREAN_TAIL.test(t.n.slice(len)) && /^(?:씨|님)/.test(t.n.slice(len) || next)) {
      out.push({ from: t.from, to: t.from + len, parts: [t.n.slice(0, len)] });
      return;
    }
  });
  return out;
}

// ---------------------------------------------------------------- all of them

const HAS = { cyrillic: /\p{Script=Cyrillic}{2}/u, hindi: /[\u0900-\u097F]{2}/, bengali: /[\u0980-\u09FF]{2}/, han: /\p{Script=Han}/u, kana: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, hangul: /\p{Script=Hangul}{2}/u };

/** Every name in the scripts this file reads, in reading order. */
export function findScriptNames(text: string): ScriptName[] {
  const out: ScriptName[] = [];
  if (HAS.cyrillic.test(text)) out.push(...cyrillic(text));
  if (HAS.hindi.test(text)) out.push(...caseless(text, HINDI));
  if (HAS.bengali.test(text)) out.push(...caseless(text, BENGALI));
  if (HAS.hangul.test(text)) out.push(...korean(text));
  // Line by line: a Japanese line has kana in it, a Chinese one does not, and Urdu has letters Arabic lacks.
  let at = 0;
  for (const line of text.split('\n')) {
    const found = HAS.kana.test(line) ? japanese(line) : HAS.han.test(line) ? chinese(line) : isUrdu(line) ? caseless(line, URDU) : [];
    for (const f of found) out.push({ ...f, from: f.from + at, to: f.to + at });
    at += line.length + 1;
  }
  return out.sort((a, b) => a.from - b.from);
}

/** Letters whose names are found here and not by the reader of Arabic and Latin. */
export const OWN_SCRIPT = /[\p{Script=Cyrillic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** One word as its script compares it, or null when it could not stand for a person on its own. */
function lonePart(raw: string): string | null {
  if (/^\p{Script=Cyrillic}/u.test(raw)) {
    const n = raw.toLowerCase().replace(/\u0301/g, '').normalize('NFC');
    return !/^\p{Lu}/u.test(raw) || n.length < 3 || CYRILLIC_WEAK.has(n) || CYRILLIC_NOT.has(n) ? null : (cyrillicForms().get(n) ?? familyStem(n));
  }
  const c = /^[\u0900-\u097F]/.test(raw) ? HINDI : /^[\u0980-\u09FF]/.test(raw) ? BENGALI : /^[\u0600-\u06FF]/.test(raw) ? URDU : null;
  if (!c) return null;
  const n = c.norm(raw);
  return n.length < 3 || c.weak.has(n) || c.weakFamily.has(n) || c.common.has(n) || c.before.has(n) || c.after.has(n) || c.place.has(n) ? null : n;
}

export interface Located {
  from: number;
  to: number;
  key: string;
  surface: string;
}

/**
 * Every name in these texts, and every later mention of one: Орлову in one
 * passage is the Роман Орлов of another, and 王小明 is found where nothing
 * around it says it is a person.
 */
export function locateScriptNames(texts: string[], known: string[] = []): Located[][] {
  // Listed names in scripts with no spaces are found as they stand, whatever they touch.
  const listed = known.map((k) => k.trim()).filter((k) => k.length >= 2 && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}·]+$/u.test(k));
  const found = texts.map((t) => (OWN_SCRIPT.test(t) || isUrdu(t) ? findScriptNames(t) : []));
  if (!listed.length && !found.some((f) => f.length)) return texts.map(() => []);
  const surface = new Map<string, string>();
  const owner = new Map<string, string | null>();
  const runs = new Set<string>(listed);
  const longest = (a: string, b: string): number => b.length - a.length;
  texts.forEach((t, i) => {
    for (const f of found[i]!) {
      const key = f.parts.join(' ');
      if (!surface.has(key)) surface.set(key, t.slice(f.from, f.to));
      if (/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(key)) runs.add(t.slice(f.from, f.to));
      else if (f.parts.length > 1) for (const p of f.parts) owner.set(p, owner.has(p) && owner.get(p) !== key ? null : key);
    }
  });
  const singles = new Set([...surface.keys()].filter((k) => !k.includes(' ')));
  const keyFor = (k: string): string => (k.includes(' ') ? k : (owner.get(k) ?? k));
  return texts.map((t, i) => {
    const out: Located[] = found[i]!.map((f) => {
      const key = keyFor(f.parts.join(' '));
      return { from: f.from, to: f.to, key, surface: surface.get(key) ?? t.slice(f.from, f.to) };
    });
    const free = (from: number, to: number): boolean => out.every((o) => to <= o.from || from >= o.to);
    for (const r of [...runs].sort(longest)) for (let at = t.indexOf(r); at >= 0; at = t.indexOf(r, at + r.length)) if (free(at, at + r.length)) out.push({ from: at, to: at + r.length, key: r, surface: r });
    if (owner.size || singles.size) {
      for (const m of t.matchAll(/[\p{L}\p{M}]+/gu)) {
        const p = lonePart(m[0]);
        if (!p || (!owner.has(p) && !singles.has(p)) || !free(m.index, m.index + m[0].length)) continue;
        // An Arabic word in a line that is not Urdu belongs to the other reader.
        if (/^[\u0600-\u06FF]/.test(m[0]) && !isUrdu(t)) continue;
        const key = keyFor(p);
        out.push({ from: m.index, to: m.index + m[0].length, key, surface: surface.get(key) ?? m[0] });
      }
    }
    return out.sort((a, b) => a.from - b.from);
  });
}

/** The text with everything this file reads made blank, same length, for the reader of Arabic and Latin. */
export function withoutOwnScripts(text: string): string {
  if (!OWN_SCRIPT.test(text) && !isUrdu(text)) return text;
  return text
    .split('\n')
    .map((line) => (isUrdu(line) ? line.replace(/[\u0600-\u06FF]/g, '\u0000') : line).replace(new RegExp(OWN_SCRIPT.source, 'gu'), (c) => '\u0000'.repeat(c.length)))
    .join('\n');
}
