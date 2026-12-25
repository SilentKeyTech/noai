/**
 * Redaction happens on device, before the gate hashes and sends anything.
 * Each value becomes a placeholder like [EMAIL_1]. The map from placeholder to
 * real value never leaves this process, so the answer is rehydrated locally:
 * the model can say "call [PHONE_1]" and the owner reads the real number.
 *
 * Two kinds of value are found here:
 *  - structured identifiers (API keys and tokens, private keys, emails, IBANs,
 *    cards, Saudi ID and Iqama numbers, passport numbers, phones, IPs), matched
 *    by pattern on a copy of the text where Arabic-Indic and full width digits
 *    read as 0-9 and every dash as a hyphen, so ٠٥٥١٢٣٤٥٦٧ and 055–123–4567
 *    are phone numbers too;
 *  - names of people, in Latin or Arabic script, found by a name list, by cue
 *    words ("my brother", "Dr.", "أخي", "السيد") and by name chains (bin, Al-,
 *    أبو, عبد). A name found anywhere in a disclosure is hidden everywhere in
 *    it, so the question and the passages agree on [PERSON_1]. The caller can
 *    add the people the vault already knows (src/people.ts), so a name pointed
 *    at in one note is hidden in another where nothing points at it.
 *
 * Matching runs on the text with invisible characters (zero width space, bidi
 * marks and the like) taken out, so "Sa\u200Bmi" is still Sami, and again with
 * each of them read as a space, so "Sami\u200BHaddad" is still two words. What
 * either reading finds is hidden. The output keeps every character the owner
 * typed outside a hidden value; a placeholder maps back to a structured value
 * as it was written, and to a name without the invisible characters.
 *
 * A placeholder the owner typed, say a literal [PHONE_1] in a note, is never
 * mapped to anything, and no generated placeholder takes its name.
 */
import {
  ALLAH_ALONE,
  ALLAH_ARABIC,
  GIVEN_FOREIGN_ARABIC,
  GREETINGS,
  CITY_AFTER,
  CITY_BEFORE,
  CITY_OR_GIVEN,
  COMPOUND_FIRST,
  CONSTRUCT_FIRST,
  CONSTRUCT_SECOND,
  PERSON_VERB_AFTER_ARABIC,
  PERSON_VERB_AFTER_LATIN,
  PERSON_VERB_ARABIC,
  PERSON_VERB_BEFORE_LATIN,
  PRODUCT_ARABIC,
  PRODUCT_LATIN,
  RAHMAN_FIRST,
  isForeignShaped,
  isGluedFamily,
  isPlainWithArticle,
  readsLikeName,
  soundsForeign,
  soundsGiven,
  FAMILY_AMBIGUOUS,
  FAMILY_ARABIC,
  FAMILY_LATIN,
  NOT_FAMILY_ARABIC,
  NOT_GIVEN_ARABIC,
  NOT_GIVEN_LATIN,
  ARABIC_PREFIXES,
  canonName,
  CUE_ARABIC,
  CUE_LATIN_RELATION,
  CUE_LATIN_TITLE,
  FILLER_LATIN,
  GIVEN_ARABIC,
  GIVEN_LATIN,
  WORLD_MAYBE_ARABIC,
  FAMILY_AFTER_ARABIC,
  WEAK_ALONE_ARABIC,
  isLowerAlFamily,
  isLowerName,
  isLowerUnknown,
  isSpelledFamily,
  isSpelledGiven,
  CUSTOMER_ARABIC,
  isArabicWord,
  isBorrowed,
  isEverydayArabic,
  isEnglish,
  isPlaceOrBrand,
  isWorldFamily,
  isWorldGiven,
  isWorldMaybe,
  INVISIBLE,
  JOIN_ARABIC,
  JOIN_LATIN,
  LEAD_ARABIC,
  LEAD_LATIN,
  PLACE_AFTER_LATIN,
  PLACE_AL,
  PLACE_BEFORE_ARABIC,
  PLACE_BEFORE_LATIN,
  POSSESSIVE_LATIN,
  STOP_ARABIC,
  STOP_LATIN,
  normToken,
} from './names.ts';
import { locateScriptNames, withoutOwnScripts } from './script-names.ts';

interface Rule {
  kind: string;
  pattern: RegExp;
  accept?: (m: string) => boolean;
  /** when accept says no: a shorter start of the match that is a value, or null. An IBAN typed in lower case can take the word after it. */
  shrink?: (m: string) => string | null;
  /** what makes two matches the same value, when not the text itself: a phone is its digits */
  key?: (m: string) => string;
  /** a match to leave readable and keep later rules out of: a certificate, which is public but looks like a key */
  keep?: boolean;
}

function luhn(digits: string): boolean {
  const d = digits.replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

/**
 * The IBAN check (ISO 7064 mod 97-10). An IBAN in capitals is hidden on sight,
 * as before: a mistyped one should not leak. One typed in lower case has to
 * check out, so that a build id or a hash does not read as a bank account.
 */
function ibanChecks(s: string): boolean {
  const t = s.replace(/\s/g, '').toUpperCase();
  let mod = 0;
  for (const c of t.slice(4) + t.slice(0, 4)) {
    for (const d of /\d/.test(c) ? c : String(c.charCodeAt(0) - 55)) mod = (mod * 10 + Number(d)) % 97;
  }
  return mod === 1;
}

/**
 * A date written with digits (2026-10-12, 12/10/2026, 12.10.2026) has eight
 * digits like a phone number, but it is not one, and a reminder needs it.
 * Found in a live test on 26 Sep 2026: the model was asked for a date it had
 * been given, because the date had been replaced with [PHONE_1].
 */
function isDate(m: string): boolean {
  const s = m.trim();
  return /^\d{4}[./-]\d{1,2}[./-]\d{1,2}$/.test(s) || /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$/.test(s);
}

const noPlaceholder = (m: string): boolean => !/\[[A-Z]+_\d+\]/.test(m);

/**
 * A Hijri date is written year first with slashes (1388/06/15) and often ends
 * in هـ or AH. Found in a test on 9 Oct 2026: a Saudi patient's Hijri date of
 * birth was sent as written.
 */
const HIJRI_MARK = String.raw`(?:\s?(?:هـ|ه(?![؀-ۿ])|A\.?H\.?(?![A-Za-z])|H(?![A-Za-z])))?`;
const NUMERIC_DATE = String.raw`(?:(?:\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}[./-]\d{1,2}[./-]\d{1,2})${HIJRI_MARK})`;
const WRITTEN_DATE = String.raw`(?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})`;
const DOB = new RegExp(String.raw`(?<=\b(?:born(?:\s+on)?|date\s+of\s+birth|d\.?o\.?b\.?|birth\s*date)\s*[:\-]?\s*|(?:تاريخ الميلاد|مولود|مولودة|ولدت|تاريخ ميلاد[ةه]?)(?:\s+في)?\s*[:\-]?\s*)(?:${NUMERIC_DATE}|${WRITTEN_DATE})`, 'gi');

const ADDRESS_CODE = /\b[A-Z]{4}\d{4}\b/g;
const ADDRESS_STREET = /\b\d{1,5}\s+(?:[A-Z][\w'-]*\s+){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way)\b\.?(?:,?\s+(?:[A-Z][\w'-]*\s*){1,3})?/g;
const ADDRESS_CUED = /(?<=\b(?<!e-?mail |ip |web |mac )(?:(?:my|our|his|her|their|home|work|office|delivery|shipping|billing|mailing|street|postal|postal code|zip code|po box)\s+address\s*(?:is|:)?|lives?\s+at|living\s+at|resides?\s+at|located\s+at|p\.?o\.?\s*box|postal\s+code|zip\s+code)\s*[:\-]?\s*)[^\n.;!?]{4,80}/gi;
const ADDRESS_CUED_ARABIC = /(?<=(?:العنوان|عنواني|(?<![\u0600-\u06FF])ص\.?\s?ب(?![\u0600-\u06FF])\.?|الرمز البريدي|رقم المبنى|يسكن في|تسكن في|اسكن في|أسكن في)\s*[:\-]?\s*)[^\n.؛!؟]{3,60}/g;
/** A plot, building, villa or flat number: "Plot 77", "Villa No. 3", "قطعة رقم 77". Found sent as written in a site address on 9 Oct 2026. */
const ADDRESS_UNIT = /\b(?:Plot|Building|Bldg\.?|Villa|Apartment|Apt\.?|Flat)\s+(?:No\.?\s*|#\s*)?\d{1,5}[A-Za-z]?\b/g;
const ADDRESS_UNIT_ARABIC = /(?<![؀-ۿ])(?:قطعة|القطعة|مبنى|فيلا|شقة)\s+(?:رقم\s+)?\d{1,5}/g;
/** A Saudi postal code after the city it belongs to: "Riyadh 13521". */
const SAUDI_CITY = 'Riyadh|Jeddah|Jiddah|Makkah|Mecca|Madinah|Medina|Dammam|Khobar|Al Khobar|Dhahran|Taif|Tabuk|Abha|Buraidah|Buraydah|Hail|Jazan|Jizan|Najran|Jubail|Yanbu|Qatif|Hofuf|Al Ahsa|Khamis Mushait';
const ADDRESS_POSTAL = new RegExp(String.raw`(?<=\b(?:${SAUDI_CITY}),?\s+)\d{5}(?:-\d{4})?\b`, 'g');

/**
 * A number that a label says is a record of someone: a medical record or file
 * number, an insurance policy, a commercial registration, a VAT number. Before
 * 9 Oct 2026 these were hidden only when they looked like a phone, and then the
 * model was told they were phones. Five digits at least, so "VAT 2026" stays.
 */
const RECORD_CUE_LATIN = String.raw`MRN|medical\s+record(?:\s+(?:number|no\.?))?|(?:patient|file|case|chart)\s+(?:number|no\.?|id)|insurance(?:\s+policy)?\s+(?:number|no\.?|id)|policy(?:\s+(?:number|no\.?))?|member(?:ship)?\s+(?:number|no\.?|id)|CR(?:\s+(?:number|no\.?))?|commercial\s+registration(?:\s+(?:number|no\.?))?|VAT(?:\s+registration)?(?:\s+(?:number|no\.?))?|tax\s+(?:id|number|no\.?)|TIN|account\s+(?:number|no\.?)`;
const RECORD_CUE_ARABIC = String.raw`رقم الملف الطبي|رقم الملف|رقم المريض|رقم السجل الطبي|السجل التجاري|سجل تجاري|الرقم الضريبي|رقم البوليصة|رقم الوثيقة|رقم التأمين|رقم العضوية|رقم الحساب`;
const RECORD = new RegExp(String.raw`(?:(?<=\b(?:${RECORD_CUE_LATIN})\s*[:#]?\s*)|(?<=(?:${RECORD_CUE_ARABIC})\s*[:#]?\s*))[A-Za-z]{0,3}\d[\dA-Za-z/-]{3,24}(?![\dA-Za-z])`, 'gi');
const recordOk = (m: string): boolean => m.replace(/\D/g, '').length >= 5 && noPlaceholder(m);

/**
 * A hospital or clinic says where someone is treated. "King Fahad Medical City"
 * was sent as written on 9 Oct 2026. Found by the word that ends the name in
 * English, and by مستشفى, مستوصف, عيادة and the like in Arabic.
 */
const FACILITY_LATIN = /\b(?:(?!(?:The|A|An|Our|My|His|Her|Their|This|At|In|To|From)\s)[A-Z][\w'’-]*\s+){1,5}(?:Medical\s+City|Medical\s+(?:Center|Centre|Complex)|(?:Specialist\s+|General\s+|Children'?s\s+|Maternity\s+)?Hospital|Polyclinic|Clinics?|Health\s+(?:Center|Centre))\b/g;
const FACILITY_ARABIC = /(?<![؀-ۿ])[وبلف]?(?:مستشفى|مستوصف|عيادة|عيادات|مجمع عيادات|مدينة الملك|مدينة الأمير|مدينة الامير)(?:\s+(?:ال|لل)[؀-ۿ]+|\s+(?<=(?:الملك|الأمير|الامير|الملكة|مدينة الملك|مدينة الأمير|مدينة الامير)\s+)[؀-ۿ]+){1,4}/g;

const MEDICAL_TERMS = [
  // conditions; longer forms first, so "type 2 diabetes mellitus" is one value
  String.raw`(?:type\s*[12]\s+)?diabetes(?:\s+mellitus)?`, 'diabetic', 'hypertension', 'high blood pressure', 'high cholesterol', 'hyperlipid(?:a)?emia',
  'cancer', 'chemotherapy', 'radiotherapy', 'leuk(?:a)?emia', 'lymphoma', 'melanoma', 'carcinoma', 'metasta(?:sis|tic)', 'tumou?rs?', 'biopsy', 'mastectomy',
  'HIV', 'hepatitis(?:\s+[ABC])?', 'cirrhosis', 'tuberculosis', 'syphilis', 'gonorrh(?:o)?ea', 'herpes', 'HPV', 'sexually transmitted',
  'asthma', 'COPD', 'pneumonia', 'epilepsy', 'dementia', "Alzheimer'?s", "Parkinson'?s", 'multiple sclerosis', 'lupus',
  'depression', 'anxiety disorder', 'bipolar', 'schizophrenia', 'OCD', 'ADHD', 'autism', 'PTSD', 'anorexia', 'bulimia', 'eating disorder',
  'addiction', 'alcoholism', 'overdose', 'suicidal', 'self-harm',
  'pregnant', 'pregnancy', 'miscarriage', 'abortion', 'infertility', 'IVF',
  'dialysis', 'kidney failure', 'renal failure', 'chronic kidney disease', 'CKD', '(?:diabetic\\s+)?(?:nephropathy|neuropathy|retinopathy)', 'transplant',
  'heart failure', 'heart disease', 'heart attack', 'coronary artery disease', 'atrial fibrillation', 'angina',
  'hypothyroidism', 'hyperthyroidism', 'an(?:a)?emia', 'sickle cell(?:\\s+disease)?', 'thalass(?:a)?emia', 'obesity', 'osteoporosis',
  "Crohn'?s(?:\\s+disease)?", 'ulcerative colitis', 'celiac disease', 'coeliac disease', 'psoriasis', 'migraine', 'arthritis', 'gout',
  'glaucoma', 'cataracts?', 'macular degeneration', 'keratoconus', 'pre-?eclampsia', 'gestational diabetes', 'endometriosis', 'PCOS', 'polycystic ovary syndrome',
  // medicines whose name tells what someone has
  'insulin', 'metformin', 'empagliflozin', 'dapagliflozin', 'sitagliptin', 'gliclazide', 'glimepiride', 'semaglutide', 'liraglutide', 'tirzepatide',
  'Ozempic', 'Mounjaro', 'Jardiance', 'Januvia',
  'atorvastatin', 'rosuvastatin', 'simvastatin', 'amlodipine', 'lisinopril', 'losartan', 'valsartan', 'bisoprolol', 'metoprolol', 'furosemide',
  'warfarin', 'apixaban', 'rivaroxaban', 'clopidogrel', 'levothyroxine', 'salbutamol', 'Ventolin', 'prednisolone', 'methotrexate', 'adalimumab', 'Humira',
  'tamoxifen', 'letrozole', 'clomiphene', 'sertraline', 'fluoxetine', 'escitalopram', 'citalopram', 'paroxetine', 'venlafaxine', 'duloxetine',
  'bupropion', 'mirtazapine', 'quetiapine', 'olanzapine', 'risperidone', 'aripiprazole', 'lithium', 'valproate', 'lamotrigine', 'levetiracetam',
  'carbamazepine', 'methylphenidate', 'Ritalin', 'Concerta', 'diazepam', 'alprazolam', 'Xanax', 'lorazepam', 'clonazepam', 'tramadol',
  'morphine', 'oxycodone', 'methadone', 'buprenorphine', 'naltrexone', 'sildenafil', 'Viagra', 'tadalafil', 'antiretrovirals?',
  // heart and blood pressure, including the ones used in pregnancy
  'labetalol', 'methyldopa', 'propranolol', 'atenolol', 'carvedilol', 'nebivolol', 'ramipril', 'enalapril', 'perindopril', 'candesartan', 'irbesartan',
  'telmisartan', 'nifedipine', 'diltiazem', 'verapamil', 'hydrochlorothiazide', 'indapamide', 'spironolactone', 'digoxin', 'amiodarone', 'dabigatran', 'edoxaban',
  // eye drops for glaucoma
  'latanoprost', 'bimatoprost', 'travoprost', 'timolol', 'brimonidine', 'dorzolamide', 'brinzolamide', 'acetazolamide',
  // nerves, memory, joints
  'gabapentin', 'pregabalin', 'topiramate', 'phenytoin', 'donepezil', 'memantine', 'levodopa', 'hydroxychloroquine', 'allopurinol', 'colchicine',
  'antidepressants?', 'antipsychotics?',
].join('|');
const MEDICAL_ARABIC = [
  'سكري', 'سرطان', 'أورام', 'ورم', 'ربو', 'صرع', 'اكتئاب', 'فصام', 'ثنائي القطب', 'الوسواس القهري', 'إيدز', 'ايدز', 'نقص المناعة',
  'الفشل الكلوي', 'غسيل الكلى', 'زراعة الكلى', 'اعتلال الكلى', 'اعتلال الأعصاب', 'اعتلال الشبكية', 'التهاب الكبد', 'تليف الكبد',
  'حامل', 'إجهاض', 'اجهاض', 'عقم', 'جلطة', 'سكتة دماغية', 'ذبحة صدرية', 'قصور القلب', 'ارتفاع ضغط الدم', 'ارتفاع الضغط', 'ضغط الدم',
  'الزهايمر', 'زهايمر', 'باركنسون', 'خرف', 'التصلب المتعدد', 'الذئبة', 'فقر الدم', 'أنيميا', 'انيميا', 'الأنيميا المنجلية', 'ثلاسيميا',
  'قصور الغدة الدرقية', 'فرط نشاط الغدة الدرقية', 'سمنة', 'هشاشة العظام', 'صدفية', 'إدمان', 'ادمان', 'انتحار',
  'أنسولين', 'انسولين', 'إنسولين', 'ميتفورمين',
  'جلوكوما', 'غلوكوما', 'المياه الزرقاء', 'الماء الأزرق', 'المياه البيضاء', 'الساد', 'تسمم الحمل', 'سكري الحمل',
].join('|');
const MEDICAL = new RegExp(String.raw`(?<![\p{L}])(?:${MEDICAL_TERMS})(?![\p{L}])|(?<![\p{L}])(?:[والفب]?(?:ال)?)(?:${MEDICAL_ARABIC})(?![\p{L}])`, 'giu');

/**
 * Order matters: the most specific patterns run first.
 *
 * ID is a Saudi national ID (starts with 1) or Iqama (starts with 2): ten
 * digits. It runs before PHONE, which would otherwise take it. No checksum is
 * required on purpose: a check digit we got wrong would let a real ID through,
 * and hiding a ten digit number that was not an ID costs almost nothing.
 */
const IBAN = /\b[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){3,7}(?: ?[A-Za-z0-9]{1,4})?\b/g;
/** An IBAN in capitals is hidden on sight. One with a lower case letter in it must check out, and may have taken the word after it. */
const ibanOk = (m: string): boolean => !/[a-z]/.test(m) || ibanChecks(m);
function ibanShrink(m: string): string | null {
  const parts = m.split(' ');
  while (parts.length > 1) {
    parts.pop();
    const s = parts.join(' ');
    if (new RegExp(`^${IBAN.source.slice(2, -2)}$`).test(s) && ibanOk(s)) return s;
  }
  return null;
}

/**
 * A password, PIN or key that a label points at. Found in a live rehearsal on
 * 23 Dec 2026: "Here is our admin password Test@12345" was sent as written,
 * because only keys with a known prefix were hidden. A password has no shape of
 * its own, so what follows the label decides:
 *  - after ":" or "=", or in quotes, it is hidden unless it is an ordinary word;
 *  - after "is", "to", "as" or nothing, it is hidden when it has a digit, a
 *    symbol or capitals inside it, so "the password is about to expire" stays;
 *  - a plain word is still hidden when the sentence ends on it ("my password is
 *    sunshine.").
 * A passphrase of several words is hidden whole only inside quotes.
 */
const SECRET_CUE = String.raw`(?:(?<![\p{L}\p{N}_])(?:pass\s?words?|passwd|pwd|pass\s?code|pass\s?phrase|log-?in\s+code|(?:api|secret|access|private|encryption|licen[cs]e)[ _-]?key|(?:access|auth|api|bearer|refresh)[ _-]?token|client[ _-]?secret|credentials?)|كلم[ةه]\s+(?:ال)?(?:مرور|سر)(?:ي|ك|ها|ه|هم|نا)?|(?:ال)?(?:رقم|رمز)(?:ي|ك)?\s+(?:ال)?سري|رمز\s+الدخول|(?:ال)?باسوورد|(?:ال)?باسورد)(?![\p{L}\p{N}_])`;
const SECRET_ABOUT = String.raw`(?:\s+(?:الجديد[ةه]?|الحالي[ةه]?|المؤقت[ةه]?))?(?:\s*\([^()\n]{1,40}\))?(?:\s+(?:for|of|on|in|to)\s+[^\n:=]{1,60}?|\s+(?:ل|في|على)[^\n:=]{1,60}?)?`;
/** the whole word after the label, without the punctuation that ends the sentence */
const SECRET_VALUE = String.raw`(?!\{\{|\[)\S*[^\s.,;:?()\[\]"'“”‘’«»،؛؟]`;
const secretAfter = (link: string, value: string): RegExp => new RegExp(String.raw`(?<=${SECRET_CUE}${SECRET_ABOUT}${link})${value}`, 'giu');
const SECRET_LABELLED = secretAfter(String.raw`\s*[:=]\s*["'“‘«]?`, String.raw`${SECRET_VALUE}(?:\s?\/\s?${SECRET_VALUE})?`);
const SECRET_QUOTED = secretAfter(String.raw`\s*(?:[:=]|is|was|to|as|هي|هو)?\s*["“«]`, String.raw`[^"”»\n]{3,100}(?=["”»])`);
const SECRET_SAID = secretAfter(String.raw`\s+(?:(?:is|was|to|as|هي|هو)\s+(?:now\s+)?)?`, SECRET_VALUE);
const SECRET_LAST_WORD = secretAfter(String.raw`\s+(?:is|was|هي|هو)\s+(?:now\s+)?`, String.raw`${SECRET_VALUE}(?=[.!،]?\s*$|[.!]\s)`);
/** A PIN, one time code or card security code: digits only, so "pin the note" stays. */
const SECRET_PIN = /(?<=(?:\b(?:PIN|OTP|CVV2?|CVC2?|one[ -]time (?:password|code)|verification code|security code)(?:\s+(?:code|number|no\.?))?|رمز\s+التحقق|رمز\s+التأكيد|(?:ال)?رقم(?:ي|ك)?\s+(?:ال)?سري|(?:ال)?رمز(?:ي|ك)?\s+(?:ال)?سري)\s*(?:[:=]|is|هو|هي)?\s*)\d{3,8}(?!\d)/gi;
const NOT_A_SECRET = new Set(
  ('required optional expired expiring invalid valid incorrect correct wrong weak strong missing empty blank unknown lost forgotten changed reset updated safe secure ' +
    'secret hidden private encrypted hashed stored shared sent needed necessary important mandatory not never always none null true false yes no the this that these ' +
    'a an my your our his her their it same below above here there attached following ready working active disabled enabled locked compromised protected case-sensitive ' +
    'مطلوبة مطلوب خاطئة صحيحة غير منتهية ضعيفة قوية سرية آمنة هنا أدناه أعلاه مهمة').split(' '),
);
const secretWord = (m: string): boolean => m.length >= 4 && noPlaceholder(m) && !NOT_A_SECRET.has(m.toLowerCase());
/** a digit, a symbol or a capital inside the word: nobody writes an ordinary word like that */
const secretShape = (m: string): boolean => secretWord(m) && (/\d/.test(m) || /[^\p{L}\p{N}'’/.-]/u.test(m) || /\p{Ll}\p{Lu}/u.test(m));

const RULES: Rule[] = [
  // A private key in PEM or PGP armour, BEGIN to END, however many lines. With the END line missing, the lines of base64 and headers that follow BEGIN.
  // It runs before the certificate rule below: a certificate body cannot hold a BEGIN line, so a key inside or after one is a key.
  { kind: 'SECRET', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|[ \t]*(?:\r?\n(?:[A-Za-z0-9+/=]{16,}|[A-Za-z-]+: ?[^\r\n]*|=[A-Za-z0-9+/]{4}|(?=\r?\n))[ \t]*)*)/g },
  // A certificate or a public key in armour is public. It stays, and the key body rule below does not read into it. It ends on its own END line and never crosses a BEGIN line.
  { kind: 'KEEP', pattern: /-----BEGIN ((?:[A-Z]+ )*(?:CERTIFICATE|PUBLIC KEY)(?: BLOCK)?)-----(?:(?!-----BEGIN )[\s\S])*?-----END \1-----/g, keep: true },
  // A key body with no armour: DER in base64 starts MII, an OpenSSH key starts with "openssh-key-v1" in base64. Lines of base64 that follow belong to it.
  { kind: 'SECRET', pattern: /\b(?:MII[A-Za-z0-9+/=]{60,}|b3BlbnNzaC1rZXktdjE[A-Za-z0-9+/=]{20,})(?:\r?\n[A-Za-z0-9+/=]{16,})*/g },
  // API keys and tokens by their prefix: GitHub classic and fine grained, Google, Slack, AWS, Stripe-style, and a JWT or JWE (a base64url JSON header, then two to four more parts, or one more and an empty signature).
  { kind: 'SECRET', pattern: /\b(?:github_pat_[A-Za-z0-9_]{30,}|AIza[\w-]{35}(?![\w-])|eyJ[\w-]{8,}\.[\w-]{8,}(?:(?:\.[\w-]+){1,3}|\.)(?![\w-])|(?:sk|pk|rk|ghp|gho|xox[bap]|AKIA)[-_A-Za-z0-9]{16,}\b)/g },
  // A password, PIN or key by its label. Before EMAIL, PHONE and ID, which could take part of one.
  { kind: 'SECRET', pattern: SECRET_QUOTED, accept: secretWord },
  { kind: 'SECRET', pattern: SECRET_LABELLED, accept: secretWord },
  { kind: 'SECRET', pattern: SECRET_SAID, accept: secretShape },
  { kind: 'SECRET', pattern: SECRET_LAST_WORD, accept: secretWord },
  { kind: 'SECRET', pattern: SECRET_PIN },
  { kind: 'EMAIL', pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { kind: 'IBAN', pattern: IBAN, accept: ibanOk, shrink: ibanShrink },
  { kind: 'CARD', pattern: /\b(?:\d[ -]?){13,19}\b/g, accept: luhn },
  // A labelled record number (MRN, policy, CR, VAT) before ID and PHONE, so the model is told what it is.
  { kind: 'RECORD', pattern: RECORD, accept: recordOk },
  { kind: 'ID', pattern: /(?<![\d+])[12]\d{9}(?!\d)/g },
  // A date of birth: only a full date with a year, and only after a cue. A birthday
  // with no year ("turns 30 on 22 November") stays readable, a reminder needs it.
  { kind: 'DOB', pattern: DOB, accept: noPlaceholder },
  // Where someone lives: a Saudi National Address code (four letters, four digits),
  // a numbered street, or whatever follows "my address is", "lives at", العنوان.
  { kind: 'ADDRESS', pattern: ADDRESS_CODE },
  { kind: 'ADDRESS', pattern: ADDRESS_STREET, accept: noPlaceholder },
  { kind: 'ADDRESS', pattern: ADDRESS_CUED, accept: noPlaceholder },
  { kind: 'ADDRESS', pattern: ADDRESS_CUED_ARABIC, accept: noPlaceholder },
  { kind: 'ADDRESS', pattern: ADDRESS_UNIT },
  { kind: 'ADDRESS', pattern: ADDRESS_UNIT_ARABIC },
  { kind: 'ADDRESS', pattern: ADDRESS_POSTAL },
  // Where someone is treated: a hospital or clinic by name.
  { kind: 'FACILITY', pattern: FACILITY_LATIN, accept: noPlaceholder },
  { kind: 'FACILITY', pattern: FACILITY_ARABIC, accept: noPlaceholder },
  { kind: 'MEDICAL', pattern: MEDICAL },
  { kind: 'PASSPORT', pattern: /\b[A-Z]{1,2}\d{6,8}\b/g },
  { kind: 'PHONE', pattern: /(?<![\w])\+?\d[\d\s().-]{6,}\d(?![\w])/g, accept: (m) => m.replace(/\D/g, '').length >= 8 && !isDate(m), key: (m) => m.replace(/[^\d+]/g, '') },
  { kind: 'IP', pattern: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g },
];

const PLACEHOLDER = /^\[[A-Z]+_\d+\]$/;
const ANY_PLACEHOLDER = /\[[A-Z]+_\d+\]/g;

/**
 * A copy of the text where every digit reads as 0-9 and every dash as a
 * hyphen: Arabic-Indic (٠-٩), Extended Arabic-Indic (۰-۹) and full width
 * (０-９) digits, the full width plus, and the en dash, em dash, figure dash
 * and minus sign a phone is sometimes typed with. One UTF-16 unit each way,
 * so offsets line up with the text the owner wrote.
 */
function fold(s: string): string {
  return s
    .replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, (c) => String((c.charCodeAt(0) & 0xf) % 10))
    .replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-')
    .replace(/\uFF0B/g, '+');
}

const HAS_INVISIBLE = new RegExp(INVISIBLE.source);

/** One text as the finders read it, and as the owner wrote it. */
interface Prepared {
  /** what every pattern runs on: the original without its invisible characters, or with each of them as a space */
  text: string;
  original: string;
  /** at[i] is where character i of text sits in original; null when text and original line up one to one */
  at: number[] | null;
}

/** The text with invisible characters taken out, so Sa\u200Bmi is Sami. */
function stripped(original: string): Prepared {
  if (!HAS_INVISIBLE.test(original)) return { text: original, original, at: null };
  const at: number[] = [];
  let text = '';
  for (let i = 0; i < original.length; i++) {
    const c = original[i]!;
    if (HAS_INVISIBLE.test(c)) continue;
    at.push(i);
    text += c;
  }
  return { text, original, at };
}

/** The text with each invisible character as a space, so Sami\u200BHaddad is two words. Same length, so offsets are the original's. */
const spaced = (original: string): Prepared => ({ text: original.replace(INVISIBLE, ' '), original, at: null });

/** Where characters from `from` to `to` of a prepared text sit in the original. The last character's own place ends the span, so an invisible character right after a value is not part of it. */
function placed(p: Prepared, from: number, to: number): [number, number] {
  if (!p.at) return [from, to];
  const start = p.at[from] ?? p.original.length;
  return [start, to > from ? (p.at[to - 1] ?? p.original.length - 1) + 1 : start];
}

/** A value to hide: where it sits, what kind it is, what makes it the same as another, and what the placeholder stands for. */
interface Found {
  from: number;
  to: number;
  kind: string;
  key: string;
  /** null until placed in the original, when it becomes the text as written */
  value: string | null;
  /** the structured rule that found it, for a second look at a value an invisible character runs through */
  rule?: Rule;
}

/**
 * A pass that has found its values blanks them, same length, before the next
 * pass runs, so nothing matches into a value already taken and every offset
 * still points into the same text. NUL is in no pattern and is not a letter.
 */
const BLANK = '\u0000';
function blank(text: string, found: { from: number; to: number }[]): string {
  let out = text;
  for (const f of found) out = out.slice(0, f.from) + BLANK.repeat(f.to - f.from) + out.slice(f.to);
  return out;
}

export interface Redaction {
  text: string;
  counts: Record<string, number>;
  /** placeholder -> original, stays on device */
  map: Map<string, string>;
}

export interface RedactOptions {
  /** Names the owner has listed as people to always hide, in any script. */
  people?: string[];
  /**
   * Other names for a person, as [other, name] pairs: a nickname or a spelling
   * the owner taught ("Hamoudi is short for Mohammed Haddad"). Both are hidden,
   * under one placeholder. Spellings of common names (Mohd, Mhmd, محمد) are
   * already one name, see SPELLINGS in names.ts.
   */
  same?: [string, string][];
}

class Placeholders {
  readonly byValue = new Map<string, string>();
  readonly map = new Map<string, string>();
  readonly counts: Record<string, number> = {};
  private readonly last: Record<string, number> = {};
  /** placeholders already written in the input, which no generated one may be confused with */
  private readonly taken: Set<string>;

  constructor(texts: string[]) {
    this.taken = new Set(texts.flatMap((t) => t.match(ANY_PLACEHOLDER) ?? []));
  }

  get(kind: string, key: string, original: string): string {
    const k = `${kind}:${key}`;
    let ph = this.byValue.get(k);
    if (!ph) {
      this.counts[kind] = (this.counts[kind] ?? 0) + 1;
      let n = this.last[kind] ?? 0;
      do {
        n += 1;
        ph = `[${kind}_${String(n)}]`;
      } while (this.taken.has(ph));
      this.last[kind] = n;
      this.byValue.set(k, ph);
      this.map.set(ph, original);
    }
    return ph;
  }
}

/** Every structured value in one prepared text, and the text with those values blanked for the passes that follow. */
function redactStructured(text: string): { found: Found[]; blanked: string } {
  const found: Found[] = [];
  let blanked = text;
  for (const rule of RULES) {
    const norm = fold(blanked);
    const mine: Found[] = [];
    for (const m of norm.matchAll(rule.pattern)) {
      let seen = m[0];
      if (seen.includes(BLANK) || PLACEHOLDER.test(seen)) continue;
      if (rule.accept && !rule.accept(seen)) {
        const shorter = rule.shrink?.(seen);
        if (!shorter) continue;
        seen = shorter;
      }
      mine.push({ from: m.index, to: m.index + seen.length, kind: rule.kind, key: rule.key ? rule.key(seen) : seen, value: null, rule });
    }
    if (mine.length === 0) continue;
    if (!rule.keep) found.push(...mine);
    blanked = blank(blanked, mine);
  }
  return { found, blanked };
}

// ---------------------------------------------------------------- companies

/**
 * A company is found by its legal form: Sandpiper Fitout Co., Harbourline
 * Contracting LLC, شركة الرمال للمقاولات. Once found, the name without the form
 * ("Sandpiper Fitout") and its first word when that word is distinctive
 * ("Sandpiper") are hidden everywhere under the same placeholder, because a
 * contract names a party in full once and then by a short name.
 *
 * "The Company", "the Group" and "the Contractor" stay readable: they are the
 * defined terms a contract question is about, and they name no one.
 */
const LEGAL_FORM = String.raw`(?:Co\.|Company|Corp\.?|Corporation|Inc\.?|Incorporated|L\.?L\.?C\.?|Ltd\.?|Limited|PLC|LLP|GmbH|FZE|FZ-LLC|FZCO|Est\.|Establishment|Holdings?|Group)`;
const COMPANY_LATIN = new RegExp(String.raw`\b[A-Z][\w'’-]*(?:\s+(?:[A-Z][\w'’-]*|&|and)){0,5}?\s+${LEGAL_FORM}(?:\s+${LEGAL_FORM})?(?![\w])`, 'g');
const COMPANY_ARABIC_LEAD = /(?<![\p{L}])(?:شركة|مؤسسة|مجموعة)\s+/gu;

/** Words that open a name without being part of it, and words too common to stand for one company. */
const COMPANY_LEAD = new Set(['the', 'this', 'that', 'such', 'said', 'any', 'each', 'a', 'an', 'our', 'your', 'their', 'his', 'her', 'my', 'its', 'every', 'other']);
const COMPANY_GENERIC = new Set([
  'saudi', 'arabia', 'arabian', 'national', 'international', 'gulf', 'global', 'united', 'general', 'middle', 'east', 'west', 'north', 'south',
  'al', 'first', 'new', 'royal', 'advanced', 'modern', 'trading', 'contracting', 'services', 'service', 'group', 'holding', 'holdings',
  'company', 'contractor', 'subcontractor', 'client', 'employer', 'supplier', 'buyer', 'seller', 'party', 'parties', 'owner', 'consultant',
  'riyadh', 'jeddah', 'dammam', 'kingdom', 'arab', 'emirates', 'dubai', 'technology', 'technologies', 'solutions', 'industrial', 'industries',
]);

const COMPANY_GENERIC_ARABIC = new Set(['السعودية', 'العربية', 'الوطنية', 'الدولية', 'المتحدة', 'الخليج', 'الخليجية', 'العامة', 'المتقدمة', 'الحديثة', 'الأولى', 'الاولى', 'للتجارة', 'للمقاولات', 'للخدمات']);

interface Company {
  surface: string;
  /** shorter ways the same company is written later */
  short: string[];
}

function findCompanies(text: string): Company[] {
  const out: Company[] = [];
  for (const m of text.matchAll(COMPANY_LATIN)) {
    let words = m[0].split(/\s+/);
    while (words.length > 1 && COMPANY_LEAD.has(words[0]!.toLowerCase())) words = words.slice(1);
    const core = words.slice(0, -1).filter((w) => w !== '&' && w !== 'and');
    // "The Company", "the Group": a defined term, not a name.
    if (!core.some((w) => !COMPANY_GENERIC.has(w.toLowerCase()) && !STOP_LATIN.has(normToken(w)))) continue;
    const surface = words.join(' ');
    const short: string[] = [];
    const name = words.slice(0, -1).join(' ');
    if (name.includes(' ')) short.push(name);
    const first = core[0]!;
    if (first.length >= 4 && !COMPANY_GENERIC.has(first.toLowerCase()) && !STOP_LATIN.has(normToken(first)) && !GIVEN_LATIN.has(normToken(first))) short.push(first);
    out.push({ surface, short });
  }
  for (const m of text.matchAll(COMPANY_ARABIC_LEAD)) {
    // The first word after شركة is the name; later words join only when they read
    // as part of it: الرمال, للمقاولات, السعودية. A verb or a function word ends it.
    const rest = text.slice(m.index + m[0].length);
    const words: string[] = [];
    for (const w of rest.matchAll(/[؀-ۿـ]+|[^؀-ۿـ]+/g)) {
      const t = w[0];
      if (!/^[؀-ۿـ]+$/.test(t)) {
        if (/^[ \t ]+$/.test(t) && words.length < 4) continue;
        break;
      }
      const n = normToken(t);
      if (STOP_ARABIC.has(n)) break;
      if (words.length > 0 && !n.startsWith('ال') && !n.startsWith('لل')) break;
      words.push(t);
      if (words.length === 4) break;
    }
    if (words.length === 0) continue;
    const name = words.join(' ');
    const short = [name];
    const first = normToken(words[0]!);
    if (words.length > 1 && first.length >= 5 && !COMPANY_GENERIC_ARABIC.has(first)) short.push(words[0]!);
    out.push({ surface: `${m[0]}${name}`, short });
  }
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function redactCompanies(texts: string[]): Found[][] {
  // The full name found anywhere numbers the company; its short forms point at it.
  const owner = new Map<string, string | null>();
  const full: string[] = [];
  for (const t of texts) {
    for (const c of findCompanies(t)) {
      if (!owner.has(c.surface)) full.push(c.surface);
      owner.set(c.surface, c.surface);
      for (const s of c.short) owner.set(s, owner.has(s) && owner.get(s) !== c.surface ? null : c.surface);
    }
  }
  if (full.length === 0) return texts.map(() => []);
  // Longest first, so "Sandpiper Fitout Co." is taken before "Sandpiper". A short
  // form shared by two companies stays readable rather than point at the wrong one.
  const forms = [...owner.entries()].filter((e): e is [string, string] => e[1] !== null).sort((a, b) => b[0].length - a[0].length);
  const re = new RegExp(forms.map(([f]) => `(?<![\\p{L}\\p{N}])${escapeRe(f)}(?![\\p{L}\\p{N}])`).join('|'), 'gu');
  return texts.map((text) =>
    [...text.matchAll(re)].map((m) => {
      const company = owner.get(m[0])!;
      // Keyed without spaces or case, so the two readings of Sandpiper\u200BFitout Co. are one company.
      return { from: m.index, to: m.index + m[0].length, kind: 'COMPANY', key: company.replace(/\s+/g, '').toLowerCase(), value: company };
    }),
  );
}

// ---------------------------------------------------------------- names

interface Token {
  /** start of the core, after any attached Arabic prefix */
  cs: number;
  /** end of the core, before any possessive 's */
  e: number;
  n: string;
  cap: boolean;
  /** written all in capitals */
  upper: boolean;
  ar: boolean;
}

const WORD = /[\p{L}\p{M}\u0640]+(?:['’-][\p{L}\p{M}\u0640]+)*/gu;
const ARABIC = /[\u0600-\u06FF]/;

function tokenize(text: string, known: Set<string>): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(WORD)) {
    let cs = m.index;
    let raw = m[0];
    const ar = ARABIC.test(raw);
    if (!ar && /['’]s$/i.test(raw) && raw.length > 3) raw = raw.slice(0, -2);
    let n = normToken(raw);
    if (ar && n.length >= 4 && ARABIC_PREFIXES.includes(n[0] ?? '')) {
      const rest = canonName(n.slice(1));
      // كريم is generous and وجود is presence, not ك and ريم, و and جود.
      if (known.has(rest) || ((GIVEN_ARABIC.has(rest) || (rest.length >= 4 && WORLD_MAYBE_ARABIC.has(rest))) && !GIVEN_ARABIC.has(n) && !WORLD_MAYBE_ARABIC.has(n) && !isEverydayArabic(n))) {
        n = rest;
        cs += 1;
        while (/[\u064B-\u065F\u0670\u0640]/.test(text[cs] ?? '')) cs += 1;
      }
    }
    // لـكريستينا, بـحساب: a prefix drawn out with a tatweel says itself that it is one.
    const drawn = ar && cs === m.index ? /^[وبلفك]\u0640+(?=[\u0621-\u064A]{2})/.exec(raw) : null;
    if (drawn) {
      cs += drawn[0].length;
      n = normToken(raw.slice(drawn[0].length));
    }
    out.push({ cs, e: m.index + raw.length, n, cap: !ar && /^\p{Lu}/u.test(raw), upper: !ar && raw.length > 1 && raw === raw.toUpperCase(), ar });
  }
  return out;
}

const isGiven = (t: Token): boolean =>
  t.ar ? GIVEN_ARABIC.has(t.n) : GIVEN_LATIN.has(t.n) || GIVEN_LATIN.has(t.n.replace(/['-]/g, '')) || ((t.cap || (t.n.length >= 5 && isLowerUnknown(t.n))) && !isStop(t) && !PLACE_AL.has(t.n) && isWorldGiven(t.n)) || (t.cap && !isStop(t) && isSpelledGiven(t.n));
/**
 * A capitalised word that is no everyday English word, place or brand. One of
 * these may be anything (Tadawul, Kubernetes); two in a row (Karthik Subramanian)
 * are read as a person, whatever country the name is from.
 */
const unknownWord = (t: Token): boolean =>
  !t.ar && t.cap && t.n.length >= (t.upper ? 4 : 3) && !/\d/.test(t.n) && !isStop(t) && !NOT_GIVEN_LATIN.has(t.n) && !PLACE_AFTER_LATIN.has(t.n) && !CUE_LATIN_TITLE.has(t.n) &&
  !t.n.split("'")[0]!.split('-').some((w) => isEnglish(w) || isPlaceOrBrand(w)) && !PLACE_AL.has(t.n.replace(/^(?:al|el)-/, '')) && !LEAD_LATIN.has(t.n);
/** A name that is also an everyday word (Rose, Frank, احلام), which counts only beside another name. */
const maybeName = (t: Token): boolean => (t.ar ? WORLD_MAYBE_ARABIC.has(t.n) : t.cap && !isStop(t) && isWorldMaybe(t.n));
/** The Arabic article written in Latin script: Al Rashid, El Masri open a family name, and Al-Rashid is one on its own. Al Khobar and Al-Jazeera are not people. */
const ARTICLE_LATIN = new Set(['al', 'el']);
const articled = (t: Token): boolean => {
  const m = /^(?:al|el)-(\p{L}{3,})$/u.exec(t.n);
  return !t.ar && t.cap && !!m && !PLACE_AL.has(m[1]!);
};
const isStop = (t: Token): boolean => (t.ar ? STOP_ARABIC.has(t.n) : STOP_LATIN.has(t.n));

/** A word that can stand as a name after a cue: a capitalised Latin word, or an Arabic word that is not a function word. */
const nameable = (t: Token): boolean => !isStop(t) && (t.ar ? t.n.length >= 2 : t.cap);

/** A family name on the list, in either script. */
const isFamily = (t: Token): boolean => (t.ar ? FAMILY_ARABIC.has(t.n) : t.cap && !isStop(t) && (FAMILY_LATIN.has(t.n) || isWorldFamily(t.n) || isSpelledFamily(t.n)));
/** A family name, or an Arabic word in the shape of one: ال...ي (المورقي) that is not an everyday adjective. */
const familyShape = (t: Token): boolean => isFamily(t) || articled(t) || (t.ar && t.n.length >= 6 && t.n.startsWith('ال') && t.n.endsWith('ي') && !NOT_FAMILY_ARABIC.has(t.n));

/** A word that can be the given name in front of a family name, though it is on no list. */
function couldBeGiven(t: Token): boolean {
  if (!nameable(t)) return false;
  if (!t.ar) return t.n.length >= 3 && !NOT_GIVEN_LATIN.has(t.n) && !isEnglish(t.n) && !isPlaceOrBrand(t.n) && !PLACE_AFTER_LATIN.has(t.n) && !PLACE_BEFORE_LATIN.has(t.n);
  if (t.n.length < 3 || /^(?:[وفبك]?ال|لل)/.test(t.n) || NOT_GIVEN_ARABIC.has(t.n) || PLACE_BEFORE_ARABIC.has(t.n)) return false;
  // زارنا, قابلت, حضروا, يشكر: a verb, not a name.
  return !/(?:نا|وا|ت)$/.test(t.n) && !/^ي/.test(t.n);
}

/**
 * A name whose given name is on no list, found by what follows it: a family
 * name (ذعار المطيري, Traad Al-Anazi, Battal Al Hajri), a compound with الله
 * (غرم الله الزهراني) or بن (مناحي بن سعد). Returns the last token it is sure of, or -1.
 */
function unlistedName(text: string, tok: Token[], i: number): number {
  const t = tok[i]!;
  const b = tok[i + 1];
  if (!b || b.ar !== t.ar || !adjacent(text, t, b) || PRODUCT_LATIN.has(b.n) || PRODUCT_ARABIC.has(b.n)) return -1;
  const c = tok[i + 2];
  const third = c && c.ar === t.ar && adjacent(text, b, c) ? c : undefined;
  if (t.ar && b.n === 'الله' && ALLAH_ARABIC.has(t.n) && third && familyShape(third)) return i + 2;
  if (maybeName(t) && (maybeName(b) || isGiven(b) || familyShape(b) || unknownWord(b))) return i + 1;
  if (unknownWord(t)) {
    if (unknownWord(b) || maybeName(b) || isGiven(b) || isFamily(b)) return i + 1;
    // Foss van Dongen, Bram van der Berg.
    let k = i + 1;
    while (k < i + 3 && tok[k + 1] && JOIN_LATIN.has(tok[k]!.n) && adjacent(text, tok[k]!, tok[k + 1]!)) k += 1;
    if (k > i + 1 && unknownWord(tok[k]!)) return k;
  }
  // nimal perera, mosaed albishi, zainab al saffar: typed in small letters.
  if (!t.ar && !t.cap && !b.cap) {
    if (isLowerName(t.n) && (isLowerName(b.n) || isLowerUnknown(b.n))) return i + 1;
    if (isWorldMaybe(t.n) && isLowerUnknown(t.n) && isLowerName(b.n)) return i + 1;
    if (isLowerAlFamily(b.n) && !isStop(t) && t.n.length >= 4 && !isEnglish(t.n) && !NOT_GIVEN_LATIN.has(t.n)) return i + 1;
  }
  // ضيف الله, عطا الله: a whole first name.
  if (t.ar && b.n === 'الله' && ALLAH_ALONE.has(t.n)) return i + 1;
  if (t.ar && b.n === 'الرحمن' && RAHMAN_FIRST.has(t.n)) return i + 1;
  if (t.ar && maybeName(t) && (b.n === 'بن' || b.n === 'ولد') && third && nameable(third)) return i + 2;
  // شاهد أفريدي, كوثر بوشارب: a first name that is also a word, then a family name that is nothing else.
  if (t.ar && maybeName(t) && ((FAMILY_AFTER_ARABIC.has(b.n) && !isEverydayArabic(b.n)) || isGluedFamily(b.n) || soundsForeign(b.n) || isForeignShaped(b.n))) return i + 1;
  // مانوج نوفاك: two words on no list that both sound like names from elsewhere.
  if (t.ar && soundsGiven(t.n) && !isStop(b) && (soundsForeign(b.n) || isForeignShaped(b.n) || isGiven(b) || (FAMILY_AFTER_ARABIC.has(b.n) && !isEverydayArabic(b.n)))) return i + 1;
  // كومارا سانغاكارا: neither word was built in Arabic, or one was not and the other is a name.
  if (t.ar && isForeignShaped(t.n) && (isForeignShaped(b.n) || isGiven(b) || maybeName(b) || (FAMILY_AFTER_ARABIC.has(b.n) && !isEverydayArabic(b.n)) || soundsForeign(b.n))) return i + 1;
  if (t.ar && t.n.length >= 4 && !t.n.startsWith('ال') && !isStop(t) && !isArabicWord(t.n) && !isBorrowed(t.n) && isForeignShaped(b.n)) return i + 1;
  if (!couldBeGiven(t)) return -1;
  if (familyShape(b)) return i + 1;
  if ((t.ar ? b.n === 'بن' : b.n === 'bin' || b.n === 'bint') && third && nameable(third)) return i + 2;
  if (!t.ar && b.cap && ARTICLE_LATIN.has(b.n) && third && nameable(third) && !PLACE_AL.has(third.n)) return i + 2;
  return -1;
}

/** A word that continues a name already started: Haddad, Al-Otaibi, الزهراني, a second given name. */
function continues(t: Token): boolean {
  if (isStop(t) || PRODUCT_LATIN.has(t.n) || PRODUCT_ARABIC.has(t.n)) return false;
  if (isGiven(t) || isFamily(t) || maybeName(t)) return true;
  if (t.ar) return (t.n.startsWith('ال') && t.n.length >= 4 && !isPlainWithArticle(t.n)) || FAMILY_AFTER_ARABIC.has(t.n);
  return t.cap || isLowerName(t.n) || isLowerAlFamily(t.n);
}

function adjacent(text: string, a: Token, b: Token, allowDot = false): boolean {
  const gap = text.slice(a.e, b.cs);
  return allowDot ? /^[.,:]?[ \t\u00A0]+$/.test(gap) : /^[ \t\u00A0]+$/.test(gap);
}

interface Span {
  from: number;
  to: number;
  key: string;
}

/** King Fahd Road, مستشفى الملك فيصل: a name used as part of a place. */
function isPlace(text: string, tok: Token[], start: number, end: number): boolean {
  const before = tok[start - 1];
  const after = tok[end + 1];
  const first = tok[start]!;
  const last = tok[end]!;
  if (before && before.ar === first.ar && adjacent(text, before, first) && (first.ar ? PLACE_BEFORE_ARABIC : PLACE_BEFORE_LATIN).has(before.n)) return true;
  return !!after && !after.ar && !last.ar && adjacent(text, last, after) && PLACE_AFTER_LATIN.has(after.n);
}

/** Find where a name starts after a cue at token i, or -1. */
function afterCue(text: string, tok: Token[], i: number): number {
  const t = tok[i]!;
  if (t.ar) {
    const next = tok[i + 1];
    if (!next?.ar || !adjacent(text, t, next, true) || !nameable(next)) return -1;
    // جاري is my neighbour, and also "in progress": جاري التحميل, جاري معالجة الطلب.
    if (t.n === 'جاري' && (next.n.startsWith('ال') || (isArabicWord(next.n) && !isGiven(next)))) return -1;
    if (CUE_ARABIC.has(t.n)) return i + 1;
    // العميل كشوش أحمد: an unknown word between a word for a customer and a name is part of the name.
    const second = tok[i + 2];
    const named = !!second?.ar && adjacent(text, next, second) && (isGiven(second) || familyShape(second) || maybeName(second));
    return named && CUSTOMER_ARABIC.has(t.n) && next.n.length >= 3 && !next.n.startsWith('ال') && !isArabicWord(next.n) ? i + 1 : -1;
  }
  let k = -1;
  if (CUE_LATIN_TITLE.has(t.n)) k = i + 1;
  else if (POSSESSIVE_LATIN.has(t.n) && tok[i + 1] && CUE_LATIN_RELATION.has(tok[i + 1]!.n) && adjacent(text, t, tok[i + 1]!)) k = i + 2;
  if (k < 0 || !tok[k]) return -1;
  if (FILLER_LATIN.has(tok[k]!.n) && tok[k + 1] && adjacent(text, tok[k]!, tok[k + 1]!)) k += 1;
  const prev = tok[k - 1]!;
  const cand = tok[k]!;
  return !cand.ar && adjacent(text, prev, cand, true) && nameable(cand) ? k : -1;
}

/** اتصلت وفاء, call Grace back, Mark asked: a first name that is also a word, beside what only a person does. */
function besideVerb(text: string, tok: Token[], i: number): boolean {
  const t = tok[i]!;
  if ((!maybeName(t) && !(t.ar && soundsGiven(t.n))) || t.n.length < 3) return false;
  const a = tok[i - 1];
  const b = tok[i + 1];
  const before = !!a && a.ar === t.ar && adjacent(text, a, t) && (t.ar ? PERSON_VERB_ARABIC : PERSON_VERB_BEFORE_LATIN).has(a.n);
  const after = !!b && b.ar === t.ar && adjacent(text, t, b);
  if (before) return !after || !PRODUCT_LATIN.has(b!.n);
  return after && (t.ar ? PERSON_VERB_AFTER_ARABIC : PERSON_VERB_AFTER_LATIN).has(b!.n);
}

/** Our offices in Austin and Charlotte, the Victoria branch, the Pearl Savings Account, باقة ربيع الادخارية: a lone first name that is something else here. */
function notHere(text: string, tok: Token[], i: number): boolean {
  const t = tok[i]!;
  const near = (a?: Token, b?: Token): boolean => !!a && !!b && a.ar === b.ar && adjacent(text, a, b);
  const next = near(t, tok[i + 1]) ? tok[i + 1]!.n : '';
  if (t.ar) return PRODUCT_ARABIC.has(next);
  if (PRODUCT_LATIN.has(next)) return isEnglish(t.n);
  if (!CITY_OR_GIVEN.has(t.n)) return false;
  if (CITY_AFTER.has(next)) return true;
  let k = i;
  while (k > 1 && (tok[k - 1]!.n === 'and' || tok[k - 1]!.n === 'or') && tok[k - 2]!.cap && near(tok[k - 2], tok[k - 1])) k -= 2;
  return near(tok[k - 1], tok[k]) && CITY_BEFORE.has(tok[k - 1]!.n);
}

/** Pass one: find every name in one prepared text, as a normalised key, its surface form and where it sits. */
function findNames(text: string): { key: string; surface: string; from: number; to: number }[] {
  const tok = tokenize(text, new Set());
  const found: { key: string; surface: string; from: number; to: number }[] = [];
  let i = 0;
  while (i < tok.length) {
    const t = tok[i]!;
    let start = -1;
    let j = -1;
    const next = tok[i + 1];
    const leads = t.ar ? LEAD_ARABIC.has(t.n) : LEAD_LATIN.has(t.n) || (t.cap && ARTICLE_LATIN.has(t.n) && !!next && !PLACE_AL.has(next.n));
    if (leads && next && next.ar === t.ar && adjacent(text, t, next) && nameable(next)) {
      start = i;
      j = i + 1;
    } else if (isGiven(t) || articled(t)) {
      start = i;
      j = i;
    } else {
      const k = afterCue(text, tok, i);
      const sure = k >= 0 ? -1 : unlistedName(text, tok, i);
      if (k >= 0) {
        // Sheikha is a title and a first name: Sheikha Al-Muhairi.
        start = t.n === 'sheikha' && t.cap ? i : k;
        j = k;
      } else if (sure >= 0) {
        start = i;
        j = sure;
      } else if ((isFamily(t) && !FAMILY_AMBIGUOUS.has(t.n)) || besideVerb(text, tok, i)) {
        start = i;
        j = i;
      }
    }
    if (start < 0) {
      i += 1;
      continue;
    }
    while (j - start < 5) {
      const a = tok[j]!;
      const b = tok[j + 1];
      if (!b || b.ar !== a.ar || !adjacent(text, a, b)) break;
      const joins = b.ar ? JOIN_ARABIC.has(b.n) : JOIN_LATIN.has(b.n);
      const c = tok[j + 2];
      const d = tok[j + 3];
      if (joins && c && c.ar === b.ar && adjacent(text, b, c) && (continues(c) || nameable(c) || (!c.ar && !c.cap && !isStop(c) && ARTICLE_LATIN.has(b.n) && !isEnglish(c.n) && !PLACE_AL.has(c.n)))) j += 2;
      else if (joins && c && d && !b.ar && JOIN_LATIN.has(c.n) && adjacent(text, b, c) && adjacent(text, c, d) && nameable(d)) j += 3;
      else if (continues(b)) j += 1;
      // محمد كشوش القحطاني: a word on no list, between a name and a family name, is the father's name.
      else if (b.ar && c?.ar && adjacent(text, b, c) && couldBeGiven(b) && !isArabicWord(b.n) && familyShape(c)) j += 2;
      // gareth pritchard: the second word in small letters, on no list.
      else if (!b.ar && !b.cap && j === start && !a.cap && isLowerUnknown(b.n)) j += 1;
      // جيفري ويتكومب: an unknown word after a first name that does not read like Arabic is the family name.
      else if (b.ar && (readsLikeName(b.n) || soundsForeign(b.n) || isForeignShaped(b.n) || isGluedFamily(b.n) || (j === start && GIVEN_FOREIGN_ARABIC.has(a.n) && b.n.length >= 3 && !b.n.startsWith('ال') && !isArabicWord(b.n)))) j += 1;
      // معتصم التجاني دفع الله: two words that make one name.
      else if (b.ar && c?.ar && adjacent(text, b, c) && ((COMPOUND_FIRST.has(b.n) && (c.n === 'الله' || c.n === 'الكريم')) || (b.n === 'سوار' && c.n === 'الذهب'))) j += 2;
      else break;
    }
    const parts = tok.slice(start, j + 1);
    if (GREETINGS.has(parts.map((p) => p.n).join(' '))) {
      i = j + 1;
      continue;
    }
    const after = tok[start + 1];
    if (start === i && CONSTRUCT_FIRST.has(tok[start]!.n) && after?.ar && adjacent(text, tok[start]!, after) && (isPlainWithArticle(after.n) || CONSTRUCT_SECOND.has(after.n))) {
      i += 1;
      continue;
    }
    if (j === start && start === i && notHere(text, tok, i)) {
      i += 1;
      continue;
    }
    if (j === start && start === i && WEAK_ALONE_ARABIC.has(tok[i]!.n)) {
      i += 1;
      continue;
    }
    if (isPlace(text, tok, start, j)) {
      i = j + 1;
      continue;
    }
    const from = parts[0]!.cs;
    const to = parts[parts.length - 1]!.e;
    found.push({ key: parts.map((p) => p.n).join(' '), surface: text.slice(from, to), from, to });
    i = j + 1;
  }
  return found;
}

/** Every name the finder sees in one text, without invisible characters, under either reading of them. Used to learn names from the whole vault. */
export function findPeople(text: string): string[] {
  const first = stripped(text);
  const asFound = (p: Prepared): Found[] =>
    [...findNames(withoutOwnScripts(p.text)), ...locateScriptNames([p.text])[0]!].map((f) => {
      const [from, to] = placed(p, f.from, f.to);
      return { from, to, kind: 'PERSON', key: f.key, value: p.text.slice(f.from, f.to) };
    });
  const names = first.at ? union(text, asFound(first), asFound(spaced(text))) : asFound(first);
  return [...new Set(names.map((f) => f.value!))];
}

/** Pass two: every occurrence of a known name, full or by one of its parts, in one text. */
function locateNames(text: string, keys: string[][], alias: Map<string, string>): Span[] {
  const known = new Set(alias.keys());
  for (const k of keys) for (const p of k) known.add(p);
  const tok = tokenize(text, known);
  const spans: Span[] = [];
  let i = 0;
  outer: while (i < tok.length) {
    // King Fahd Road stays a road even when Fahd is a known person.
    for (const key of keys) {
      if (key.length < 2 || tok[i]!.n !== key[0]) continue;
      let ok = true;
      for (let x = 1; x < key.length; x++) {
        const a = tok[i + x - 1];
        const b = tok[i + x];
        if (!a || !b || b.n !== key[x] || !adjacent(text, a, b)) {
          ok = false;
          break;
        }
      }
      if (ok && !isPlace(text, tok, i, i + key.length - 1)) {
        spans.push({ from: tok[i]!.cs, to: tok[i + key.length - 1]!.e, key: key.join(' ') });
        i += key.length;
        continue outer;
      }
    }
    // A known name that is also a function word (a contact called Will or May)
    // is hidden as part of the full name, never as the word on its own.
    const single = isStop(tok[i]!) ? undefined : alias.get(tok[i]!.n);
    if (single && !isPlace(text, tok, i, i)) spans.push({ from: tok[i]!.cs, to: tok[i]!.e, key: single });
    i += 1;
  }
  return spans;
}

const keyOf = (name: string): string => name.trim().split(/\s+/).filter(Boolean).map(normToken).join(' ');

function redactNames(texts: string[], people: string[], same: [string, string][]): Found[][] {
  const surface = new Map<string, string>();
  for (const p of people) {
    const key = keyOf(p);
    if (key && !surface.has(key)) surface.set(key, p.trim());
  }
  // A taught other name is found like any name, and numbered as the person it stands for.
  const stands = new Map<string, string>();
  for (const [other, name] of same) {
    const o = keyOf(other);
    const n = keyOf(name);
    if (!o || !n || o === n) continue;
    if (!surface.has(n)) surface.set(n, name.trim());
    if (!surface.has(o)) surface.set(o, other.trim());
    stands.set(o, n);
  }
  for (const t of texts) for (const f of findNames(withoutOwnScripts(t))) if (!surface.has(f.key)) surface.set(f.key, f.surface);
  if (surface.size === 0) return texts.map(() => []);

  // A shorter name that sits inside exactly one longer one (Al Saud in Mohammed
  // bin Salman Al Saud) is that name written short, and is numbered as it.
  const keys = [...surface.keys()].map((k) => k.split(' ')).sort((a, b) => b.length - a.length);
  const within = new Map<string, string | null>();
  for (const k of keys) {
    if (k.length < 2) continue;
    for (const other of keys) {
      if (other.length <= k.length || !other.some((_, at) => k.every((w, x) => other[at + x] === w))) continue;
      const full = other.join(' ');
      const short = k.join(' ');
      within.set(short, within.has(short) && within.get(short) !== full ? null : full);
    }
  }
  for (const [short, full] of within) if (full && !stands.has(short)) stands.set(short, full);

  // A part of a longer name, alone (Sami for Sami Haddad), stands for that name
  // when only one known name contains it. A part shared by two names, such as
  // a family surname, gets a placeholder of its own.
  const owner = new Map<string, string | null>();
  for (const k of keys) {
    if (k.length < 2 || stands.has(k.join(' '))) continue;
    for (const part of k) {
      if (part.length < 3 || JOIN_LATIN.has(part) || JOIN_ARABIC.has(part) || LEAD_LATIN.has(part) || LEAD_ARABIC.has(part)) continue;
      const full = k.join(' ');
      owner.set(part, owner.has(part) && owner.get(part) !== full ? null : full);
    }
  }
  const alias = new Map<string, string>();
  for (const k of keys) if (k.length === 1) alias.set(k[0]!, owner.get(k[0]!) ?? k[0]!);
  for (const [part, full] of owner) if (!alias.has(part)) alias.set(part, full ?? part);

  // The placeholder stands for the name as first seen, without invisible characters.
  return texts.map((text) =>
    locateNames(text, keys, alias).map((s) => {
      const key = stands.get(s.key) ?? s.key;
      return { from: s.from, to: s.to, kind: 'PERSON', key, value: surface.get(key) ?? text.slice(s.from, s.to) };
    }),
  );
}

/**
 * A structured value an invisible character runs through is two values when
 * each visible piece is a whole match of the same rule on its own: two phone
 * numbers with only a zero width space between them, which both readings
 * take as one number because a space may sit inside a phone number.
 */
function splitAtInvisible(original: string, f: Found): Found[] {
  const rule = f.rule;
  const slice = original.slice(f.from, f.to);
  if (!rule || !HAS_INVISIBLE.test(slice)) return [f];
  const pieces: Found[] = [];
  let at = f.from;
  for (const piece of slice.split(INVISIBLE)) {
    const from = at;
    at += piece.length + 1;
    if (!piece) continue;
    const m = [...fold(piece).matchAll(rule.pattern)];
    if (m.length !== 1 || m[0]![0] !== fold(piece) || (rule.accept && !rule.accept(m[0]![0]))) return [f];
    pieces.push({ ...f, from, to: from + piece.length, key: rule.key ? rule.key(fold(piece)) : fold(piece), value: piece });
  }
  return pieces.length > 1 ? pieces : [f];
}

/** Everything to hide in each prepared text, placed in the original, in reading order. */
function findAll(prepped: Prepared[], opts: RedactOptions): Found[][] {
  const structured = prepped.map((p) => redactStructured(p.text));
  const companies = redactCompanies(structured.map((s) => s.blanked));
  const left = structured.map((s, i) => blank(s.blanked, companies[i]!));
  // Names the owner listed or taught first, then the ones found in Cyrillic, Hindi, Chinese and the rest in what is left.
  const names = redactNames(left, opts.people ?? [], opts.same ?? []);
  const scripts = locateScriptNames(left.map((t, i) => blank(t, names[i]!)), opts.people ?? []).map((at) => at.map((f): Found => ({ from: f.from, to: f.to, kind: 'PERSON', key: f.key, value: f.surface })));
  return prepped.map((p, i) =>
    [...structured[i]!.found, ...companies[i]!, ...names[i]!, ...scripts[i]!]
      .map((f) => {
        const [from, to] = placed(p, f.from, f.to);
        return { ...f, from, to, value: f.value ?? p.original.slice(from, to) };
      })
      .sort((a, b) => a.from - b.from),
  );
}

/**
 * What two readings of one text found, as one list. Where they overlap, the
 * reading that covers more visible characters wins: a@b.com\u200Bc@d.com is
 * two addresses in the second reading and one odd one in the first. On a tie,
 * more values win (two phones over one that spans both), then a name with
 * more words (Al Rashid over AlRashid), then the first reading, with the
 * invisible characters gone, is the one meant.
 */
function union(original: string, first: Found[], second: Found[]): Found[] {
  const all = [...first.map((f) => ({ f, second: false })), ...second.map((f) => ({ f, second: true }))].sort((a, b) => a.f.from - b.f.from || b.f.to - a.f.to);
  const visible = (f: Found): number => original.slice(f.from, f.to).replace(INVISIBLE, '').length;
  const words = (f: Found): number => (f.kind === 'PERSON' || f.kind === 'COMPANY' ? (f.value ?? '').split(/\s+/).length : 0);
  const out: Found[] = [];
  let i = 0;
  while (i < all.length) {
    let j = i;
    let end = all[i]!.f.to;
    while (j + 1 < all.length && all[j + 1]!.f.from < end) {
      j += 1;
      end = Math.max(end, all[j]!.f.to);
    }
    const group = all.slice(i, j + 1);
    const score = (second: boolean): number[] => {
      const mine = group.filter((g) => g.second === second).map((g) => g.f);
      return [mine.reduce((n, f) => n + visible(f), 0), mine.length, mine.reduce((n, f) => n + words(f), 0)];
    };
    const [a, b] = [score(false), score(true)];
    let pick = false;
    for (let k = 0; k < a.length; k++) {
      if (a[k] === b[k]) continue;
      pick = b[k]! > a[k]!;
      break;
    }
    out.push(...group.filter((g) => g.second === pick).map((g) => g.f));
    i = j + 1;
  }
  return out;
}

/**
 * Redact one or more texts with a shared placeholder space, so the same value
 * gets the same placeholder in the question and in every passage.
 */
export function redactAll(texts: string[], opts: RedactOptions = {}): { texts: string[]; counts: Record<string, number>; map: Map<string, string> } {
  const ph = new Placeholders(texts);
  const first = texts.map(stripped);
  let found = findAll(first, opts);
  // When any text has invisible characters, every text is read again with each of them as a space, and what
  // either reading finds is hidden: a name learned from Sami\u200BHaddad in one text hides Haddad in the others.
  if (first.some((p) => p.at)) {
    const second = findAll(texts.map(spaced), opts);
    found = found.map((f, i) => union(texts[i]!, f, second[i]!).flatMap((x) => splitAtInvisible(texts[i]!, x)));
  }
  // Placeholders are numbered in reading order and put into the text as the owner wrote it.
  const out = texts.map((text, i) => {
    let result = '';
    let last = 0;
    for (const f of found[i]!) {
      result += text.slice(last, f.from) + ph.get(f.kind, f.key, f.value ?? text.slice(f.from, f.to));
      last = f.to;
    }
    return result + text.slice(last);
  });
  return { texts: out, counts: ph.counts, map: ph.map };
}

export function redact(text: string, opts: RedactOptions = {}): Redaction {
  const r = redactAll([text], opts);
  return { text: r.texts[0] ?? '', counts: r.counts, map: r.map };
}

export function rehydrate(text: string, map: Map<string, string>): string {
  return text.replace(/\[[A-Z]+_\d+\]/g, (ph) => map.get(ph) ?? ph);
}

/**
 * Rehydrate a reply that arrives in pieces. A placeholder can be cut across two
 * pieces ("[EMAI" then "L_1]"), so anything after the last "[" that could still
 * become a placeholder is held back until the next piece or the end.
 */
export class StreamRehydrator {
  private held = '';
  private readonly map: Map<string, string>;
  constructor(map: Map<string, string>) {
    this.map = map;
  }

  push(piece: string): string {
    const text = this.held + piece;
    const open = text.lastIndexOf('[');
    const cut = open >= 0 && text.length - open <= 24 && /^\[[A-Z]*(?:_\d*)?$/.test(text.slice(open)) ? open : text.length;
    this.held = text.slice(cut);
    return rehydrate(text.slice(0, cut), this.map);
  }

  /** The end of the reply: whatever was held is plain text after all. */
  flush(): string {
    const rest = this.held;
    this.held = '';
    return rehydrate(rest, this.map);
  }
}
