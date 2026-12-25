/**
 * What the on-device name finder knows. Pure data, no model, no network, so it
 * runs identically in Node and in the browser build.
 *
 * Every list is stored normalised (see normToken). A given name that is also a
 * common word is left out on purpose (English: Will, Mark, Bill, May, Grace;
 * Arabic: نور light, سعيد happy, حسن good, أمل hope). Those are still caught
 * after a cue such as "my wife" or "زوجتي", which is where a name like that
 * actually appears in notes. The large lists from many countries are in
 * names-world.ts.
 */
import { ARABIC_WORDS_RAW, ENGLISH, PLACES_AND_BRANDS, WORLD_FAMILY, WORLD_GIVEN, WORLD_GIVEN_ARABIC_RAW, WORLD_MAYBE, WORLD_MAYBE_ARABIC_RAW } from './names-world.ts';
import { MORE_FAMILY, MORE_FAMILY_AFTER, MORE_GIVEN, MORE_GIVEN_FOREIGN, MORE_GIVEN_LATIN, MORE_MAYBE, MORE_MAYBE_LATIN } from './names-more.ts';
import { ARAB_FAMILY, ARAB_GIVEN } from './names-arab.ts';
import { ArabicLexicon } from './name-engine.ts';

/**
 * Characters that take no space on screen: the zero width space, joiner and
 * non-joiner, the word joiner and its invisible operators, the byte order
 * mark, the soft hyphen, the combining grapheme joiner, the variation
 * selectors, the Mongolian vowel separator, and the bidi marks, embeddings,
 * overrides and isolates that Arabic text copied from a chat carries. Typed
 * or pasted into a name or a number they split it into pieces no pattern
 * matches, so text is compared without them.
 */
export const INVISIBLE = /[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFE00-\uFE0F\uFEFF]/g;

/** Arabic letters are compared without diacritics or tatweel, with every alef form as ا and ة as ه. */
function normBase(raw: string): string {
  const s = raw.normalize('NFKC').replace(INVISIBLE, '');
  if (/[\u0600-\u06FF]/.test(s)) {
    return s
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ھ/g, 'ه')
      .replace(/ی/g, 'ي')
      .replace(/ک/g, 'ك');
  }
  return s.toLowerCase().replace(/’/g, "'");
}

/**
 * Spellings of one name, in Latin and Arabic script, counted as one name:
 * Mohd, Mhmd, Mohammed and محمد are the same person to the redactor, and every
 * spelling here is a given name. The first word of each line is the one used
 * as the key. A spelling that is also an everyday word (Said, Rim) is left out.
 */
const SPELLINGS = `
muhammad mohammed mohamed mohammad mohamad muhammed mohamd mohammd muhamad muhamed mohd mhd mhmd mohmd muhd mhmmd محمد
ahmad ahmed ahmet ehmed احمد
mahmoud mahmood mahmud mahmut محمود
mustafa moustafa mostafa mostapha mustapha مصطفى مصطفي
abdullah abdallah abdulla abdellah abdalla abdullahi عبدالله
abdulrahman abdelrahman abdurrahman abdalrahman abdul-rahman abdel-rahman عبدالرحمن
abdulaziz abdelaziz abdalaziz abdul-aziz abdel-aziz عبدالعزيز
khalid khaled خالد
youssef yousef yusuf yousif yusef youcef yousuf يوسف
hussein husain hussain hossein husein houssein حسين
hassan hasan hassen
omar umar omer عمر
othman uthman osman usman عثمان
ibrahim ebrahim ibraheem ابراهيم
ismail ismael ismaeel اسماعيل
faisal faysal feisal فيصل
fahad fahd فهد
nasser naser nasir nassir ناصر
tariq tarek tareq tarik طارق
walid waleed وليد
majed majid maged ماجد
ziad ziyad zyad زياد
zaid zayd zeid زيد
salman selman سلمان
sultan soltan سلطان
hamza hamzah hamzeh حمزه
bilal belal بلال
yahya yehia yahia يحيى يحيي
yasser yaser yasir yassir ياسر
osama usama ousama اسامه
fatima fatma fatimah fatema فاطمه
aisha aicha ayesha aishah aysha عائشه
khadija khadijah khadeeja خديجه
maryam mariam meriem myriam مريم
zainab zeinab zaynab zaineb زينب
noura nora norah nourah نوره
layla laila leila leyla ليلى ليلي
sara sarah ساره
reem reema ريم
huda hoda هدى
yasmin yasmine yasmeen ياسمين
hessa hissa حصه
`;

const SPELLING = new Map<string, string>();
for (const line of SPELLINGS.trim().split('\n')) {
  const forms = line.trim().split(/\s+/).map(normBase);
  for (const f of forms) SPELLING.set(f, forms[0]!);
}

/** One spelling family's key, or the word itself. */
export const canonName = (n: string): string => SPELLING.get(n) ?? n;

/** A word as the redactor compares it: normalised, and folded to its spelling family. */
export function normToken(raw: string): string {
  return canonName(normBase(raw));
}

/** Every spelling NOAI knows in the family a word belongs to. */
export function spellingsOf(raw: string): string[] {
  const key = normToken(raw);
  return [...SPELLING].filter(([, k]) => k === key).map(([f]) => f);
}

const words = (s: string): Set<string> => new Set(s.trim().split(/\s+/).map(normToken));

export const GIVEN_LATIN = words(`
mohammed mohamed muhammad mohammad mohamad muhammed ahmed ahmad mahmoud mahmood mustafa moustafa mostafa ali omar umar othman uthman osman
khaled khalid abdullah abdallah abdulla abdulrahman abdelrahman abdurrahman abdulaziz abdelaziz abdulkarim abdelkarim abdulrahim abdulmajeed abdulmajid
abdulelah abdulhadi abdulmohsen abdullatif abdulmalik faisal fahad fahd saud sultan turki nasser naser nasir salman sami samir sameer rami ramzi ramez
fadi hadi hani hany ziad ziyad zaid zayd zain zayn youssef yousef yusuf ibrahim ismail ismael ishaq yaqoub yacoub yaacoub musa moussa issa haroun harun
suleiman sulaiman hamza hamad hamdan hamid hameed majed majid maged walid waleed wael wail tariq tarek tareq bassam basim bilal anas anwar ayman amer
amir ameer adel adil adnan ammar amr ashraf ayoub ayub badr bader bandar bashar bashir fares faris fawaz firas ghassan habib haitham haytham hassan
hasan hussein husain hussain hossam husam imad emad iyad eyad jamal jameel jawad kamal karim kareem khalil louay loay maher malek malik mansour
marwan mazen mohanad muhannad mounir munir mourad murad nabil nabeel nadim nader nadir naji nawaf nizar osama usama qasim kassem qassem rabih rabie
raed rafik rafiq rakan rashed rashid rayan riad riyad rida reda saad saeed saleh salah salim saleem sameh shadi sharif shareef talal tamer tamim
tawfiq tawfik wassim wasim yahya yasser yaser yasir younes younis yunus zakaria zakariya zuhair zouheir mishal meshal mutaib nayef thamer hisham
hesham ghazi fouad fuad wissam chadi jad charbel elie elias georges michel pierre antoine najib rawad
fatima fatma aisha aicha ayesha khadija khadijah maryam mariam zainab zeinab zaynab noura nora norah nour noor sara sarah reem rima reema lina leena
lana dana dania dima dina rana rania ranya hala hana hanaa heba hiba huda hoda layla laila leila lama lamia lamya mona muna maha manal nadia nadya
najla nawal nisreen nesreen rasha rawan razan reham rola roula ruba rahaf sahar salma samar samira sana sanaa shahd shaima siham suha soha sumaya
sumayah suad souad tala tamara widad yara yasmin yasmine jasmine zahra zahraa zeina joumana jumana jana lulwa lujain loujain ghada ghadeer abeer
dhaar moaid ayed ayedh aidh musfer mutlaq mubarak marzouq manahi hazza battal traad shafi dhari obaid odah ghanem faleh falah kassab mohsen majbal
musaed mishari mashari muath moath muneef nahar thunayan jaber jamaan hizam humoud hamoud khalaf rajeh zayed saqr shujaa abdulsalam abdulrazzaq abdulqader
abdulhamid abdulwahab abdulghani dhaifallah daifallah dakhilallah ataallah seeta wadha moudi shikha sheikhah muneera munira badriah badriya ebtisam ibtisam
tahani awatef khozna reuf ruyouf atheer ghalia ghaliah mezna turfa haila fawziah fawzia naimah latifa latifah mashael mashail ohoud uhud haya lulwah lolwa
afnan alia aliya amani amira ameera arwa asma asmaa bayan bushra dalal doaa duaa eman iman hessa haifa hind jamila jawaher joud kholoud lubna
maysoon mayada nahla nouf nuha raghad randa safa safaa samah sawsan shatha shaden wejdan yousra yusra amal farah hayat rahma anoud alanoud mashael
james john robert michael david richard joseph thomas charles christopher daniel matthew anthony steven paul andrew joshua kenneth kevin brian
george edward ronald timothy jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott brandon benjamin samuel gregory
alexander patrick dennis jerry tyler aaron jose adam nathan henry douglas zachary peter kyle walter ethan jeremy harold keith christian roger noah
gerald carl terry sean austin arthur lawrence jesse dylan bryan joe billy bruce albert gabriel logan alan juan wayne roy ralph randy
eugene vincent russell elijah louis bobby philip johnny oliver liam lucas leo sam ben dan tony marc nicolas julien karl
mary patricia jennifer linda elizabeth barbara susan jessica karen nancy lisa betty margaret sandra ashley kimberly emily donna michelle amanda
dorothy melissa deborah stephanie rebecca sharon laura cynthia kathleen amy angela shirley anna brenda pamela emma nicole helen samantha katherine
christine debra rachel carolyn janet catherine maria heather diane ruth julie olivia joyce virginia victoria kelly lauren christina joan evelyn
judith megan andrea cheryl hannah jacqueline martha gloria teresa ann madison frances kathryn janice abigail alice judy sophia denise marie
danielle natalie beverly diana brittany theresa kayla alexis lori isabella charlotte mia chloe zoe claire sophie lucy ella nina julia
`);

export const GIVEN_ARABIC = words(`
محمد احمد محمود مصطفى مصطفي علي عمر عثمان خالد عبدالله عبدالرحمن عبدالعزيز عبدالكريم عبدالرحيم عبدالمجيد عبدالاله عبدالهادي عبدالمحسن عبداللطيف
عبدالملك فيصل فهد سعود سلطان تركي ناصر سلمان سامي سمير رامي رمزي رامز فادي هادي هاني زياد زيد زين يوسف ابراهيم اسماعيل اسحاق يعقوب موسى
عيسى هارون سليمان حمزه حمد حمدان حامد ماجد وليد وائل طارق بسام باسم بلال انس انور ايمن عامر امير عدنان عمار عمرو اشرف ايوب بدر بندر بشار
بشير فارس فواز فراس غسان حبيب هيثم حسين حسام عماد اياد جمال جواد كمال خليل لؤي ماهر مالك منصور مروان مازن مهند منير مراد نبيل نادر ناجي
نواف نزار اسامه قاسم ربيع رائد رفيق راكان راشد ريان رياض رضا سعد صلاح سليم سامح شادي طلال تامر تميم توفيق وسيم يحيى يحيي ياسر يونس زكريا
زهير متعب مشعل مشاري نايف ثامر سطام هشام غازي فؤاد وسام جاد شربل ايلي الياس جورج ميشال طوني انطوان بيار نجيب
فاطمه عائشه خديجه مريم زينب نوره ساره ريم لينا لانا دانه دانا ديما دينا رنا رانيا هاله هناء هبه ليلى ليلي لمى لمياء مها منال ناديه نجلاء
نوال نسرين رشا روان رزان ريهام رولا ربى رهف سحر سلمى سمر سميره سناء شهد شيماء سهام سهى سميه سعاد تالا تمارا وداد يارا ياسمين زهراء زينه
ذعار معيض عايض عايد عائض مسفر مطلق مبارك مرزوق مناحي هزاع هذال بتال بداح طراد طلق شافي شليويح ضاري ضيدان عبيد عقاب عقيل عوده غانم فالح فلاح فيحان
قاسي كساب محسن مجبل مساعد مشاري معاذ ملفي منيف مهنا ناهض نهار هادف هليل ثنيان جابر جبر جديع جمعان حزام حمود خلف دغيم راجح رداد زبن زايد ساير سطام
عبدالسلام عبدالرزاق عبدالعزيز عبدالقادر عبدالحميد عبدالوهاب عبدالفتاح عبدالغني عبدالمنعم عبدالستار عبدالجبار عبدالواحد عبدالرؤوف عبدالباسط عبدالخالق
صيته وضحى موضي شيخه منيره بدريه ابتسام تهاني عواطف قماشه خزنه نوير نوره ريوف اثير غاليه مزنه طرفه هيله حصه فوزيه نعيمه لطيفه مشاعل عهود نجلا هيا البندري
جمانه جنى جنا لولوه لجين غاده غدير عبير افنان عاليه اماني اميره اروى اسماء بيان بشرى دلال دعاء ايمان حصه هيفاء هند جميله جواهر جود خلود
لبنى ميسون مياده نهله نوف نهى رغد رنده صفاء سماح سوسن شذى شادن وجدان وئام يسرى رحاب نجود العنود عنود مشاعل الجوهره ريما
`);

/** Title or relation words after which the next word is a name. */
export const CUE_LATIN_TITLE = words('mr mrs ms miss dr doctor prof professor eng sheikh sheikha sheik madam sir uncle aunt auntie');
export const CUE_LATIN_RELATION = words(`
brother sister wife husband son daughter mother father mom mum dad friend boss manager colleague lawyer doctor dentist uncle aunt cousin partner
landlord accountant neighbour neighbor nephew niece grandmother grandfather grandma grandpa fiance fiancee assistant driver nanny teacher tutor coach
`);
export const POSSESSIVE_LATIN = words('my his her our their your');
export const FILLER_LATIN = words('is named called');

export const CUE_ARABIC = words(`
السيد السيده الاستاذ الاستاذه الدكتور الدكتوره د المهندس المهندسه الشيخ الشيخه الحاج الحاجه الامير الاميره اخي اختي اخوي زوجي زوجتي ابني
ابنتي بنتي امي ابي والدي والدتي عمي عمتي خالي خالتي صديقي صديقتي جدي جدتي مديري مديرتي زميلي زميلتي اسمه اسمها طبيبي طبيبتي محامي محاميتي
جاري جارتي
`);

/** Words that open a name and belong to it: Abu Omar, أبو محمد, Abdul Rahman, عبد الله. */
export const LEAD_LATIN = words('abu abou umm abd abdul abdel');
export const LEAD_ARABIC = words('ابو عبد');
/** The first half of a given name whose second half is الله: ضيف الله, دخيل الله. */
export const ALLAH_ARABIC = words('ضيف دخيل عطا جار غرم خلف عوض عطيه حسب سعد عبيد');
/** Words that join two parts of one name: bin, bint, ibn, Al, El, بن, بنت. */
export const JOIN_LATIN = words('bin bint ibn al el bou de van von der den da das dos di del della la le ter ten');
export const JOIN_ARABIC = words('بن بنت ابن ال با ولد ديلا دي دا فان ود ايت');

/** Capitalised words that end a name rather than extend it. */
export const STOP_LATIN = words(`
the a an and or but if then on in at to from for with by of is was are were be been will would can could should my his her our their your
this that these those it he she they we you i today tomorrow yesterday monday tuesday wednesday thursday friday saturday sunday january february
march april may june july august september october november december street road avenue st rd hospital clinic bank school university company office
hotel mall center centre dear hi hello thanks regards best please note notes phone email call birthday mom mum dad
`);

/** Arabic words that often follow a cue word and are not names: said, in, from, has, his number... */
export const STOP_ARABIC = words(`
مدير مديره المدير المديره رئيس الرئيس
قال قالت يقول تقول في من على الى عن مع هو هي هم كان كانت يكون عنده عندها عندي لديه لديها اسمه اسمها و او ان لا لم لن ما هذا هذه ذلك تلك
سوف سيكون يريد تريد يحب تحب رقم رقمه رقمها عيد ميلاد عمره عمرها يعمل تعمل جاء جاءت ذهب ذهبت اتصل اتصلت يسكن تسكن الان اليوم غدا امس كل
بعد قبل عند حتى ايضا جدا لكن ثم قد
`);

/**
 * Places named after people: King Fahd Road, Prince Sultan University,
 * مستشفى الملك فيصل, شارع الأمير محمد. A name right after one of the "before"
 * words, or right before one of the "after" words, is a place and stays.
 */
export const PLACE_BEFORE_LATIN = words('king prince princess queen imam saint st ramadan');
export const PLACE_AFTER_LATIN = words(`
road rd street st avenue ave highway district tower towers center centre mall hospital clinic university college school academy airport park
mosque church hotel bank stadium bridge square city complex building station restaurant cafe
`);
export const PLACE_BEFORE_ARABIC = words('الملك الامير الاميره الامام شارع طريق حي مستشفى مسجد جامع جامعه مدرسه مطار برج مركز مجمع ميدان دوار كليه مصرف بنك اوقاف وقف');

/**
 * Al and El open a family name (Al Rashid, El Masri) but also a place or an
 * organisation that must stay readable: Al Khobar, El Paso, Al Jazeera. The
 * words after a bare Al or El that name one of those and not a person. After
 * a given name they are part of the name, in either script: Ahmad Al Khobar.
 */
export const PLACE_AL = words(`
khobar ain ula hasa ahsa jubail qassim baha jouf kharj taif hofuf madinah madina medina riyadh dammam jeddah makkah mecca
paso salvador nino niño camino jazeera arabiya qaeda alamein
`);

/** One-letter Arabic prefixes that attach to a name: و and, ب with, ل for, ف so, ك like. */
export const ARABIC_PREFIXES = 'وبلفك';

/**
 * Saudi and Gulf family names. A family name is the surest sign of a person
 * whose given name is on no list (ذعار المطيري, Traad Al-Anazi): the word before
 * it is then hidden with it. No list of families is complete, so a word shaped
 * like one (ال...ي) also counts after another word; see `familyShape`.
 */
export const FAMILY_ARABIC = words(`
المطيري العتيبي القحطاني الدوسري الغامدي الزهراني العنزي السبيعي البقمي القرني البلوي الجهني الرشيدي الرويلي الشراري الحازمي العسيري اليامي العجمي الهاجري
الشمري الظفيري الثبيتي الثقفي الخالدي الشهراني الاحمري الصاعدي السهلي الهذلي العصيمي الجعيد الشلوي المقاطي السديري الصبحي المورقي التميمي الراجحي الاحمدي
الفوزان الخضير العقيل الخميس الفهد السعد العثمان العمر الصالح الحمد الناصر السليمان العبدالله الشايع الحربي المالكي السلمي الشهري المري الجابر الدخيل السيف
باوزير باجابر باعشن بقشان بادغيش باخشب باسلامه بامحمد باحارث بالحارث بازرعه باعظيم باناجه بادحدح باسودان باقيس بابصيل باجنيد بافقيه باطرفي
خوجه بخاري فلمبان كردي قطان بخش جمجوم نصيف قباني صبان سندي تركستاني مرزا مالكي عسيري زهراني غامدي قحطاني عتيبي مطيري شمري
`);
/** Family names that are also everyday words (الشهري monthly, الحربي military), so they count only right after a given name or an unknown word. */
export const FAMILY_AMBIGUOUS = words('الشهري الحربي السلمي المالكي مالكي الجابر السيف العمر الصالح السعد الحمد الفهد الناصر الخميس قطان مرزا الدخيل العقيل');
export const FAMILY_LATIN = words(`
khoja khojah bukhari felemban filimban kurdi qattan bakhsh jamjoom nassif kabbani sindi turkistani bawazir bajaber baashen bugshan badghaish bakhashab basalamah
bamuhammad baharith balharith bazaraa banaja badahdah basudan bagais babsail bajunaid bafakih bafaqih batarfi
rajhi mutairi otaibi qahtani dosari dossary ghamdi zahrani anazi enezi subaie harbi shehri shammari juhani balawi yami ajmi
`);
/** Words in the shape of a family name (ال...ي) that are not one. */
export const NOT_FAMILY_ARABIC = words(`
النادي الوادي الباقي الماضي التالي الثاني الحالي الاصلي القاضي المحامي الاهالي الاراضي السعودي المالي البنكي المصرفي الحكومي الشخصي التجاري العقاري الفني
الرئيسي النهائي التنفيذي الرسمي الوطني الدولي الالكتروني الاصطناعي الاجتماعي الاداري القانوني النظامي الداخلي الخارجي المحلي العالمي العربي الاسلامي الطبي الصحي
التعليمي الجامعي الدراسي اليومي الاسبوعي السنوي الهجري الميلادي الكلي الجزئي الفعلي الحقيقي الاساسي الاحتياطي الاستثماري التأميني الزكوي الخيري الوقفي الجاري
الاضافي الاجمالي الاولي الفرعي الرقمي التقني الهاتفي البريدي الكتابي الشفهي الودي القضائي الجنائي المدني العسكري السياسي الاقتصادي الصناعي الزراعي الثقافي
الرياضي الذاتي الذي التي اللي الدوري الثانوي الابتدائي الموالي الاعلامي الصحفي الامني التدريبي الوظيفي المهني البديل الكافي العالي الغالي الاتي
`);
/** Words that stand before a family name without being part of the person's name: verbs, and the nouns of ordinary business letters. */
export const NOT_GIVEN_ARABIC = words(`
زار قابل راجع كلم سلم شكر وقع قدم سدد دفع طلب ارسل استلم حضر غادر وصل توفي عين رشح ابلغ اخبر افاد ذكر وافق رفض اكد وعد حول سحب اودع
حساب ملف عقد خطاب رساله طلبات بيانات هويه جوال هاتف بريد عنوان راتب رصيد شيك قرض بطاقه فاتوره دفعه مبلغ اسم توقيع موعد زياره مكتب منزل بيت سياره
عائله اسره قبيله ال بني ابناء اولاد ورثه مجموعه شركه مؤسسه فرع قسم اداره فريق لجنه مجلس وزير وزاره رئيس مدير نائب مساعده موظف عميل مستفيد مواطن
مع بين حسب ضد نحو لدى تجاه خلال دون غير بخصوص بشان حول منذ مثل كما اذا هل اين متى كيف لماذا نعم شكرا مرحبا اهلا عزيزي عزيزتي سعاده معالي فضيله حضره
الاستاذ التقرير خادم حفل يوم شهر سنه عام اول ثاني نظام قطاع مشروع برنامج نموذج منتج خدمه مزايا دعم حق اختصار لقب كنيه رمز علامه استعاده
`);
/** Capitalised words that open a sentence or a label before a family or place name, and are no one's given name. */
export const NOT_GIVEN_LATIN = words(`
contact call email send write ask tell visit meet pay transfer refund remind invite thank inform notify help check review confirm approve reject call client customer
beneficiary borrower applicant employee tenant patient student member account letter dear name mister family tribe house sons bank fund group company near via per about
re subject attention attn cc when where why who how what which while because since after before until unless although however also only just yes no not all some any
north south east west old new great greater central saudi arabia riyadh jeddah our visiting travel fly ramadan
`);

/** A Latin or Cyrillic word as names-world.ts keeps it: lower case, no accents, ł as l, ß as ss. */
export function worldKey(n: string): string {
  if (/^[a-z]+$/.test(n)) return n;
  // Accents come off Latin letters only: й is a letter of its own, not an и with a mark.
  if (/\p{Script=Cyrillic}/u.test(n)) return n.normalize('NFC');
  return n
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[ıłøđßæœəðþ]/g, (c) => PLAIN[c]!);
}
const PLAIN: Record<string, string> = { ı: 'i', ł: 'l', ø: 'o', đ: 'd', ß: 'ss', æ: 'ae', œ: 'oe', ə: 'e', ð: 'd', þ: 'th' };

/** A given name from the world list, or a double one: Jean-Baptiste, Anna-Lena. */
export const isWorldGiven = (n: string): boolean => WORLD_GIVEN.has(worldKey(n)) || (n.includes('-') && WORLD_GIVEN.has(worldKey(n.split('-')[0]!)));
/** A family name from the world list, or a double one: Garcia-Lopez. */
export const isWorldFamily = (n: string): boolean => n.split('-').some((w) => WORLD_FAMILY.has(worldKey(w)));
/** A name that is also an everyday word, a place or a brand, so it needs a second name beside it. */
export const isWorldMaybe = (n: string): boolean => WORLD_MAYBE.has(worldKey(n));
export const WORLD_MAYBE_ARABIC = new Set([...words(WORLD_MAYBE_ARABIC_RAW)].filter((n) => n.length >= 3 && ![STOP_ARABIC, CUE_ARABIC, NOT_GIVEN_ARABIC, PLACE_BEFORE_ARABIC].some((s) => s.has(n))));
for (const n of words(WORLD_GIVEN_ARABIC_RAW)) GIVEN_ARABIC.add(n);

const ENDINGS: [RegExp, string][] = [
  [/ies$/, 'y'], [/es$/, ''], [/s$/, ''], [/ied$/, 'y'], [/ed$/, ''], [/ed$/, 'e'], [/ing$/, ''], [/ing$/, 'e'], [/ly$/, ''],
  [/er$/, ''], [/er$/, 'e'], [/ers$/, ''], [/ers$/, 'e'], [/ness$/, ''], [/(.)\1ing$/, '$1'], [/(.)\1ed$/, '$1'],
];
/** An everyday English word, in any of its usual endings. */
export const isEnglish = (n: string): boolean => ENGLISH.has(n) || ENDINGS.some(([end, base]) => end.test(n) && ENGLISH.has(n.replace(end, base)));
/** A country, a large city or a brand. */
export const isPlaceOrBrand = (n: string): boolean => PLACES_AND_BRANDS.has(worldKey(n));

const ARABIC_WORDS = words(ARABIC_WORDS_RAW);
/** An everyday Arabic word, alone or with the letters that attach to one: و, ب, ل, ه, ها, نا, ات. */
export function isArabicWord(n: string): boolean {
  const has = (w: string): boolean => (w === n || w.length >= 3) && (ARABIC_WORDS.has(w) || STOP_ARABIC.has(w) || NOT_GIVEN_ARABIC.has(w));
  const ends = (w: string): boolean => has(w) || /(?:ها|هم|نا|وا|ون|ين|ان|ات|كم|ه|ي|ت)$/.test(w) && has(w.replace(/(?:ها|هم|نا|وا|ون|ين|ان|ات|كم|ه|ي|ت)$/, ''));
  // Verbs of the present tense: يطلب, تريد, سيدفع, نرجو.
  return /^س?[يتن]..+/.test(n) || ends(n) || ends(n.slice(1)) && /^[وفبلكا]/.test(n);
}
/** An everyday Arabic word exactly as written, nothing taken off it. */
export const isEverydayArabic = (n: string): boolean => ARABIC_WORDS.has(n) || STOP_ARABIC.has(n) || NOT_GIVEN_ARABIC.has(n);
/** Words for a customer in Arabic letters. The unknown word after one is the customer's name: العميل ذعار. */
export const CUSTOMER_ARABIC = words(`
العميل العميله المستفيد المستفيده الموظف الموظفه المواطن المواطنه المقيم المقيمه المقترض المقترضه المريض المريضه الطالب الطالبه المتقدم المتقدمه
الضامن الضامنه الكفيل الوكيل الوكيله المودع المدعو المدعوه للعميل للعميله للمستفيد للمستفيده للموظف للموظفه للمواطن للسيد للسيده للاستاذ للدكتور
`);

const LATIN_ALSO_MAYBE = words(MORE_MAYBE_LATIN);
for (const n of words(MORE_GIVEN)) if (!isArabicWord(n) || !STOP_ARABIC.has(n)) GIVEN_ARABIC.add(n);
/** First names no Arab family uses: كينجي, راجيش, غاريث. */
export const GIVEN_FOREIGN_ARABIC = words(MORE_GIVEN_FOREIGN);
for (const n of GIVEN_FOREIGN_ARABIC) {
  GIVEN_ARABIC.add(n);
  ARABIC_WORDS.delete(n);
}
for (const n of words(MORE_GIVEN_LATIN)) WORLD_GIVEN.add(n);
for (const n of LATIN_ALSO_MAYBE) {
  WORLD_MAYBE.add(n);
  PLACES_AND_BRANDS.delete(n);
}
for (const n of words(MORE_MAYBE)) if (!GIVEN_ARABIC.has(n)) WORLD_MAYBE_ARABIC.add(n);
for (const n of words(MORE_FAMILY)) FAMILY_ARABIC.add(n);
/** These end no sentence of their own, but on their own they are words or another kind of name: الناصر, الراشد, السعود. */
for (const n of words(MORE_FAMILY)) FAMILY_AMBIGUOUS.add(n);
/** Family names that count only right after a name: كومار, فقيه, عسيري. */
export const FAMILY_AFTER_ARABIC = words(MORE_FAMILY_AFTER);
/** Listed names that are far more often a word when they stand alone: blessed, dear, generous, sound. */
export const WEAK_ALONE_ARABIC = words('مؤمن مبارك غاليه سليم بيان عيد الفاتح الصادق الطيب التوم المهدي امين كمال وداد جميله ماري صفوت الهام');
/**
 * A Latin name that is safe to read as one in lower case, beside another:
 * the lists leave out every word of a large English dictionary.
 */
export const isLowerName = (n: string): boolean =>
  n.length >= 3 && !isEnglish(n) && !STOP_LATIN.has(n) && (WORLD_GIVEN.has(n) || WORLD_FAMILY.has(n) || GIVEN_LATIN.has(n) || FAMILY_LATIN.has(n) || isSpelledGiven(n) || isSpelledFamily(n));
/** A family name with the article written on, in lower case: al-ruwaili, albishi. */
export const isLowerAlFamily = (n: string): boolean =>
  /^al-\p{L}{3,}$/u.test(n) ? !PLACE_AL.has(n.slice(3)) : /^al[a-z]{4,}[iy]$/.test(n) && !isEnglish(n) && !/(?:ly|ity|ogy|omy|ary)$/.test(n) && !PLACES_AND_BRANDS.has(n);
WORLD_GIVEN.delete('ramadan');
WORLD_FAMILY.delete('ramadan');
WORLD_MAYBE.delete('ramadan');
// The software, not the Czech Jiří.
WORLD_GIVEN.delete('jira');
WORLD_FAMILY.delete('jira');

// ---------------------------------------------------------------- Arab names in Latin letters

for (const n of words(ARAB_GIVEN)) if (!isEverydayArabic(n) && !isArabicWord(n) && !WORLD_MAYBE_ARABIC.has(n)) GIVEN_ARABIC.add(n);
  else if (!GIVEN_ARABIC.has(n)) WORLD_MAYBE_ARABIC.add(n);
for (const n of words(ARAB_FAMILY)) if (n.length >= 3 && !JOIN_ARABIC.has(n) && !FAMILY_ARABIC.has(n) && !STOP_ARABIC.has(n)) FAMILY_AFTER_ARABIC.add(n);
/** Arabic only: a name with its own spelling family is kept under a Latin key, so its Arabic forms are added back. */
const arabicOnly = (...lists: Iterable<string>[]): string[] => [...lists.flatMap((l) => [...l]), ...SPELLING.keys()].filter((n) => /^[\u0621-\u064A]/.test(n));
let spelledGiven: ArabicLexicon | undefined;
let spelledFamily: ArabicLexicon | undefined;
/** Latin words that spell an Arabic name and are something else: months, prayers, payment systems, government services, food. */
const NOT_SPELLED = words(`
safar rajab shaaban shaban shawwal muharram rabi rabie jumada jumadah dhul hijjah qadah ramadhan ramadan eid adha fitr hijri salah salat salam fajr dhuhr asr maghrib isha jumuah friday mosque masjid sunnah hadith quran koran
mada sadad saddad nafath nafaz absher sanad tawakkalna najiz qiwa musaned balady ejar sakani tadawul tamara tabby fatoora fatoorah etimad maroof mudad gosi zakat sharia shariah murabaha mudaraba musharaka ijara tawarruq sukuk takaful wakala
salam saudi sama samba bahri nahdi jarir jahez hunger careem mrsool noon panda danube lulu tamimi othaim almarai nadec sabic maaden acwa neom qiddiya diriyah alula amaala roshn mukaab najd hijaz hejaz asir jazan najran hail tabuk
kabsa mandi shawarma hummus falafel tahini labneh dates oud bukhoor majlis abaya thobe shemagh souq souk bazaar mall corniche
`);
/** A capitalised Latin word that is not known to be anything but a name, long enough to judge. */
const couldBeSpelled = (n: string): boolean => {
  const bare = n.replace(/^(?:al|el)-?/, '');
  return bare.length >= 5 && !/[^a-z'-]/.test(n) && ![n, bare].some((w) => isEnglish(w) || NOT_SPELLED.has(w) || PLACE_AL.has(w) || isPlaceOrBrand(w) || CHAT_WORDS.has(w) || NOT_GIVEN_LATIN.has(w)) && !STOP_LATIN.has(n);
};
/** A Latin spelling of a listed Arabic first name, whatever the spelling: Ramzy, Abderrahmane, Mesfir. One that is also a word in Arabic (وفاء, loyalty) is only a name once it is in Latin letters: Wafa, Ouafa. */
export const isSpelledGiven = (n: string): boolean => couldBeSpelled(n) && (spelledGiven ??= new ArabicLexicon(arabicOnly(GIVEN_ARABIC, WORLD_MAYBE_ARABIC, words(ARAB_GIVEN)))).has(n);
/** The same for a family name: Alharbi, Khoury, Bensalem, Moutaouakil. */
export const isSpelledFamily = (n: string): boolean => couldBeSpelled(n) && (spelledFamily ??= new ArabicLexicon(arabicOnly(FAMILY_ARABIC, FAMILY_AFTER_ARABIC, words(ARAB_FAMILY)))).has(n);
export const ALLAH_ALONE = words('ضيف عطا غرم دخيل');
/** Greetings made of two words that are also names. */
export const GREETINGS = new Set(['رمضان كريم', 'رمضان مبارك', 'عيد مبارك', 'عيد سعيد', 'eid mubarak', 'eid saeed', 'eid al adha', 'eid al-adha', 'eid al fitr', 'eid al-fitr', 'بشرى سارة', 'تحية طيبة'].map((g) => g.split(' ').map(normToken).join(' ')));
/**
 * An unknown Arabic word that does not look built the Arabic way: no
 * participle, verb or plural. Said only of a word right after a first name.
 */
export const readsLikeName = (n: string): boolean =>
  n.length >= 4 && !isArabicWord(n) && !/^[اأيتنسمولبكف]/.test(n) && !/(?:[تهيءا]|[يو]ن|ات)$/.test(n) || /(?:تش$|وفيتش|يتش|وف$|ينغ$|كومب|سون$|غبر|كوفا)/.test(n) && n.length >= 5 && !isArabicWord(n);
/** What people type in small letters that no dictionary of everyday words has. */
const CHAT_WORDS = words(`
asap pls plz thx tnx fyi btw lol omg whatsapp email iban otp pin kyc aml atm pos sms app apps api sdk url http https www html pdf csv json xml faq qr vat sar aed usd inshallah wallah yalla
mashallah alhamdulillah habibi bro sir maam riyal riyals halala mudaraba murabaha tawarruq sukuk zakat iqama absher nafath sadad mada ramadan umrah hajj sharia recieve recieved adress
wants asked didnt doesnt cant wont isnt wasnt online offline signup login logout username admin config params async func todo readme
`);
/** A word in small letters that no list or everyday word explains, right after a first name: gareth pritchard. */
export const isLowerUnknown = (n: string): boolean => /^[a-z]{3,}$/.test(n) && !isEnglish(n) && !STOP_LATIN.has(n) && !CHAT_WORDS.has(n) && !PLACES_AND_BRANDS.has(n) && !NOT_GIVEN_LATIN.has(n) && !PLACE_AFTER_LATIN.has(n);

/** Consonants only, with letters that Arabic and Latin spelling mix up made one: اندرسون and Anderson are both ndrsn. */
const LATIN_SOUNDS: [RegExp, string][] = [
  [/tsch|tch|sch|sh|ch/g, 'S'], [/ph|v/g, 'f'], [/kh|q|ck|x/g, 'k'], [/gh|j/g, 'g'], [/th/g, 't'], [/dh/g, 'd'], [/c(?=[eiy])/g, 's'], [/c/g, 'k'], [/p/g, 'b'], [/z/g, 's'], [/[aeiouywh]/g, ''],
];
const ARABIC_SOUNDS: [RegExp, string][] = [
  [/تش|ش/g, 'S'], [/ف/g, 'f'], [/كس|[كقخ]/g, 'k'], [/[جغ]/g, 'g'], [/[تطث]/g, 't'], [/[دضذ]/g, 'd'], [/[سصزظ]/g, 's'], [/ب/g, 'b'], [/ر/g, 'r'], [/ل/g, 'l'], [/م/g, 'm'], [/ن/g, 'n'], [/[^a-zS]/g, ''],
];
const sounds = (n: string, rules: [RegExp, string][]): string => rules.reduce((w, [from, to]) => w.replace(from, to), n).replace(/(.)\1+/g, '$1');
/** The vowels before, between and after the consonants of a word: مانوج is ا, و and nothing. */
const gaps = (n: string, rules: [RegExp, string][]): string[] => {
  const marked = rules.reduce((w, [from, to]) => (to || !from.source.includes('aeiou') ? w.replace(from, to) : w), n);
  return marked.replace(/([^aeiouywhاويهءعى])\1+/g, '$1').split(/[^aeiouywhاويهءعى]/);
};
const VOWEL: Record<string, RegExp> = { ا: /[aeoiu]/, ى: /[aeoiu]/, و: /[ouw]/, ي: /[eiyaj]/ };
const fits = (arabic: string[], latin: string[]): boolean =>
  arabic.length === latin.length &&
  arabic.every((gap, i) => {
    const l = latin[i]!;
    const letters = i === 0 && gap.length > 1 ? gap.replace(/^ا/, '') : gap;
    if (!letters) return !/[uw].*[ao]|[io]a|w/.test(l) && (i > 0 || l === '' || gap !== '');
    return [...letters].every((c) => !VOWEL[c] || VOWEL[c].test(l));
  });
/** Sounds of the Latin lists, each with the vowels of the names that have them. */
const latinIndex = (lists: Set<string>[]): Map<string, string[][]> => {
  const index = new Map<string, string[][]>();
  for (const list of lists) {
    for (const w of list) {
      if (!/^[a-z]{4,}$/.test(w)) continue;
      const key = sounds(w, LATIN_SOUNDS);
      const at = index.get(key);
      if (at) at.push(gaps(w, LATIN_SOUNDS));
      else index.set(key, [gaps(w, LATIN_SOUNDS)]);
    }
  }
  return index;
};
let latinGiven: Map<string, string[][]> | undefined;
let latinFamily: Map<string, string[][]> | undefined;
const soundsIn = (n: string, index: Map<string, string[][]>): boolean => {
  // ع, ح, ص and the like are Arabic sounds that a name from elsewhere is not spelled with.
  if (n.length < 4 || /[عحصضطظقذثء]/.test(n) || /^(?:[وفبلك]?ال|لل)/.test(n) || /[هى]$|(?:ات|يا|ها|هم|نا|وا|تين|ائي|ابي)$/.test(n) || isEverydayArabic(n) || isEverydayArabic(n.slice(1)) || isEverydayArabic(n.replace(/(?:ا|ي|ين|ون|ان)$/, '')) || isBorrowed(n)) return false;
  const key = sounds(n, ARABIC_SOUNDS);
  if (key.length < 2) return false;
  const mine = gaps(n, ARABIC_SOUNDS.slice(0, -1));
  // One written vowel is what most Arabic words have. A name from elsewhere is spelled out with two or more.
  if (mine.filter((g) => g).length < 2) return false;
  return !!index.get(key)?.some((l) => fits(mine, l));
};
/** An Arabic word on no list that sounds like a first name on the Latin ones: مانوج, سيباستيان, أوليفر. */
export const soundsGiven = (n: string): boolean => soundsIn(n, (latinGiven ??= latinIndex([WORLD_GIVEN, WORLD_MAYBE, GIVEN_LATIN])));
/** The same against every Latin name: ميتشل, باوتيستا, نوفاك. */
export const soundsForeign = (n: string): boolean => soundsIn(n, (latinFamily ??= latinIndex([WORLD_FAMILY, WORLD_GIVEN, WORLD_MAYBE, GIVEN_LATIN, FAMILY_LATIN])));
/** A family name with its first part written on: أبوقرون, بوعزيزي, بنكيران, بلحاج, أوعمو. */
export const isGluedFamily = (n: string): boolean => /^(?:ابو|بو|بن|بل|او|ايت)[\u0621-\u064A]{3,}$/.test(n) && !isArabicWord(n);
/** Words that make a name with الله or الكريم after them: دفع الله, فضل الله, عوض الكريم. */
export const COMPOUND_FIRST = words('دفع فضل جاد حمدنا خلف سعد رزق نصر فتح عوض حسب جاب عبد مال خير جار نعمه هبه امه');

/** First names that الرحمن completes: مجيب الرحمن, شفيق الرحمن. */
export const RAHMAN_FIRST = words('مجيب شفيق حبيب عزيز سيف ضياء فضل مطيع لطف خليل عطاء انيس مستفيض مفيض حفيظ خليق سعيد');

/**
 * Arabic builds its words by pouring three root letters (R) into a small set
 * of moulds: مستفعل, تفعيل, مفعول. These are the moulds with more letters than
 * the root; whatever is left of a word without its attached letters and fits
 * none of them was not built in Arabic: ياماموتو, أنشيلوتي, سانغاكارا.
 */
const MOULDS = new RegExp(
  `^(?:${[
    'R{2,3}', 'RاRR?', 'RRاR?', 'RRيR?', 'RRوR?', 'RRR[اي]', 'اRRR?', 'مRRR?', 'تRRR?', 'RRRR', 'RواRR?', 'RRاRR', 'RRاRيR', 'RRRاR', 'RRRيR', 'RRRوR', 'RRايR', 'RاRيR', 'RاRوR', 'RيRاR', 'RوRاR', 'RRيRR?',
    'اRRاR?', 'اRRR[اه]', 'اRRيR', 'اRاRR', 'اRاRيR', 'مRRوR', 'مRاRR?', 'مRاRيR', 'مRRاR?', 'مRRيR?', 'مRايR', 'تRRيR?', 'تRاRR?', 'تRاRيR', 'مواRيR?', 'مواRR',
    'انRRR?', 'انRRاR?', 'انRياR', 'اRتRR?', 'اRتRاR?', 'اRتياR', 'اRطRاR?', 'اRدRاR?', 'اتRاR?', 'اتRR', 'استRRR?', 'استRRاR?', 'استRاR', 'استRيR', 'استيRاR?',
    'متRRR?', 'متRاRR?', 'متواRR?', 'منRRR?', 'مRتRR?', 'مRطRR', 'مستRRR?', 'مستRيR?', 'مستRاR?', 'مستRRاR', 'مستوRR', 'مستRاRR?', 'متRاRيR', 'مRتRيR', 'مRدRR?', 'مRRRR', 'مRاRيRه?',
    '[يتنا]ستRRR?', '[يتنا]ستR[يا]R', '[يتنا]RتRR?', '[يتنا]Rت[يا]R', '[يتنا]تRRR', '[يتنا]تRاRR?', '[يتنا]نRRR', '[يتنا]RدRR?', 'ا?RRRه?ان',
  ].join('|').replaceAll('R', '[\\u0621-\\u064A]')})$`,
);
const BEFORE = /^(?:[وف]?(?:[بلك]?ال|لل|[بلك])|[وف]|[وف]?س?[يتنا])/;
const AFTER = /(?:ت(?:ي|ك|ه|ها|هم|هما|نا|كم|ين|ان|ني|يها)|ات(?:ي|ك|هم|هما)|تموها?|هما|وني|ونه|ونها|ونهم|ني|وه|و|ي?(?:ات|ون|ين|ان|ه|ها|هم|هن|نا|كم|ي|ا|وا|ت|تم|تها|ته|ك|اتها|اته|اتهم|اتنا|اتكم|يا|يات)|يه|يتها|يته|تهم|تنا|تكم|ونه|ونها|وه|اء|اءات|ائيه|ائي|اءه)$/;
/** Fits the way Arabic builds words, with nothing, a beginning, an ending or both taken off. */
export function isArabicShaped(n: string): boolean {
  const root = (w: string): boolean => !/[پچڤگ]/.test(w) && !/(.)\1\1/.test(w) && w.length >= 2 && MOULDS.test(w);
  const forms = [n, n.replace(BEFORE, ''), n.replace(/^[وفبلك]/, ''), n.replace(/^(?:[وف]س?|س|[ول]?[لم]ا|ل)(?=[يتنا])/, ''), n.replace(/^(?:با|كا|ما|لا|حا)/, '')];
  return forms.some((w) => w.length >= 2 && (root(w) || root(w.replace(AFTER, ''))));
}
/** Borrowed words, countries, cities and brands in Arabic letters. Not built the Arabic way, and not names of people either. */
const BORROWED = words(`
برنامج موسيقى تكنولوجيا تكنولوجي ديمقراطيه ديموقراطيه ديمقراطي ديموقراطي دبلوماسيه دبلوماسي الكترونيه الكتروني الكترونيات كمبيوتر كومبيوتر استراتيجيه استراتيجي استراتيجيات سيناريو كابتن كاثوليكيه كاثوليكي
ليبراليه ليبرالي ماجستير دكتوراه بكالوريوس دبلوم فيديو فيديوهات بروفيسور بروتوكول بروتوكولات راسماليه راسمالي رومانسيه رومانسي امبراطور امبراطوريه موبايل موبايلات لاسلكي لاسلكيه كيلومتر كيلومترات
سنتيمتر مليمتر ميليمتر كيلوغرام كيلوجرام ميغابايت ميجابايت غيغابايت جيجابايت كيلوواط ميغاواط شطرنج كاريكاتير بلاستيك بلاستيكيه بلاستيكي كالسيوم صوديوم بوتاسيوم يورانيوم المنيوم معلوماتيه مهرجان مهرجانات اولمبي
اولمبيه اولمبياد مجوهرات برتقال برتقالي بنفسجي بنفسجيه مونتاج سيناتور سكرتير سكرتيره كريستال ميكانيكي ميكانيكيه بيولوجي بيولوجيه فوتوغرافي فوتوشوب مونديال ارثوذكسيه مغناطيسي مغناطيسيه تلفزيون تلفزيوني
تلفزيونيه تليفون تليفونات تلفون انترنت اونلاين اوفلاين ايميل ايميلات باسوورد باسورد سيرفر سيرفرات سوفتوير هاردوير ويندوز ماكنتوش اندرويد ايفون ايفونات لابتوب لابتوبات راوتر مودم واتساب واتسب فيسبوك فيس بوك يوتيوب تويتر
انستغرام انستقرام انستجرام تيليجرام تلغرام تليجرام سناب سنابشات تيكتوك لينكدان لينكد جوجل غوغل مايكروسوفت اوفيس اكسل باوربوينت وورد اوتلوك سامسونج سامسونغ هواوي شاومي امازون نتفليكس اوبر كريم مرسيدس تويوتا
هيونداي نيسان شيفروليه فولكسفاغن بلوتوث سكانر برنتر كاميرا كاميرات كيبورد ماوس ملتيميديا ميكروفون ميكرويف اوتوماتيك اوتوماتيكي اوتوماتيكيا اتوماتيكي هيدروليك كهرومغناطيسي سيراميك ديكور ديكورات اكسسوار اكسسوارات
سوبرماركت هايبرماركت ماركت كافتيريا كافيتيريا مطعم ساندويتش بيتزا همبرغر شاورما شوكولاته ايسكريم كابتشينو اسبريسو بنزين ديزل كيروسين هيدروجين اوكسجين نيتروجين فيتامين فيتامينات بروتين بروتينات انسولين كوليسترول
كورونا فيروس فيروسات بكتيريا اكاديميه اكاديمي كلاسيكي كلاسيكيه ارستقراطي بيروقراطيه بيروقراطي سيكولوجي سيكولوجيه جغرافيا جغرافي جغرافيه جيولوجيا جيولوجي فيزياء فيزيائي كيمياء كيميائي كيميائيه رياضيات اقتصاديات
بورصه بورصات بنكنوت كمبياله كمبيالات بوليصه بوليسه بوالص ماستركارد ماستر فيزا بلاتينيوم بلاتينيه بلاتيني سيجنتشر انفينيت كاشباك كاش باك ايبان سويفت سوفت كود بيتكوين بلوكشين كريبتو فنتك فينتك استارت ستارتاب
ديناميكي ديناميكيه استاتيكي اوتوستراد بروفايل بروشور بروشورات كتالوج كتالوجات كوبون كوبونات فاتوره اجنده سيمينار ورشه بوديوم ستوديو استوديو اوركسترا سيمفونيه درامي دراميه كوميدي كوميديه تراجيدي سينمائي سينما
هندسه مهندس مهندسه مهندسين مهندسون معسكر مسلسل مسلسلات تسلسل عنكبوت عنكبوتيه فلسفه فيلسوف ترجمه برمجه برمجيات برمجيه مبرمج بيروقراط هرمون هرمونات زلزال منطقتين مجموعتين حينئذ عندئذ يومئذ وقتئذ خمسمائه ستمائه سبعمائه
ثلاثمائه اربعمائه ثمانمائه تسعمائه خمسميه بيومتري بيومتريه لوجستي لوجستيه لوجستيات خوارزميه خوارزميات سيبراني سيبرانيه سيولوجي ارشيف ارشيفي اكواريوم دكتاتوري ايديولوجي ايديولوجيه فيدرالي فيدراليه برلمان برلماني كونغرس
فلسطين فلسطيني فلسطينيه بريطانيا بريطاني بريطانيه انجلترا انجليزي انجليزيه انكليزي انكليزيه فرنسا المانيا ايطاليا اسبانيا برتغال برتغالي برتغاليه هولندا هولندي هولنديه بلجيكا سويسرا النمسا الدنمارك دنمارك دنماركي
نرويج السويد سويد فنلندا ايسلندا ايرلندا اسكتلندا بولندا بولندي اوكرانيا اوكراني روسيا روماني رومانيا بلغاريا كرواتيا سلوفينيا سلوفاكيا كوسوفو البانيا يونان تركيا قبرص ارمينيا جورجيا اذربيجان كازاخستان اوزبكستان
طاجيكستان تركمانستان قيرغيزستان افغانستان افغاني باكستان باكستاني باكستانيه بنغلاديش بنغلادش بنجلاديش بنغالي هندوستان سريلانكا سيريلانكا نيبال ميانمار تايلاند تايلند فيتنام كمبوديا ماليزيا سنغافوره اندونيسيا فلبين فلبيني
تايوان استراليا نيوزيلندا كندا امريكا اميركا مكسيك مكسيكو برازيل ارجنتين ارجنتيني اوروغواي باراغواي كولومبيا فنزويلا اكوادور بوليفيا كوستاريكا غواتيمالا هندوراس سلفادور نيكاراغوا بورتوريكو جامايكا الدومينيكان دومينيكان
اثيوبيا اريتريا كينيا تنزانيا اوغندا رواندا بوروندي نيجيريا غانا سنغال كاميرون انغولا موزمبيق زيمبابوي زامبيا مدغشقر موريتانيا موريتاني موريتانيه جيبوتي صومال دارفور كردفان خرطوم حضرموت اسكندريه بورسعيد اسماعيليه
سليمانيه طرابلس اسطنبول استنبول اسرائيل اسرائيلي اسرائيليه اسرائيليين كردستان خراسان اناضول مانشستر ليفربول لندن باريس برشلونه مدريد ميلانو ميونخ ميونيخ فرانكفورت دورتموند بروكسل امستردام روتردام كوبنهاغن ستوكهولم
هلسنكي موسكو واشنطن نيويورك كاليفورنيا تكساس فلوريدا شيكاغو بوسطن فيلادلفيا هيوستن ديترويت ماساتشوستس بنسلفانيا مينيسوتا لوس انجلوس فرانسيسكو تورونتو مونتريال فانكوفر سيدني ملبورن طوكيو اوساكا شنغهاي هونغ كونغ بكين
مومباي نيودلهي كراتشي اسلاماباد كوالالمبور جاكرتا بانكوك مانيلا سنغافوري جانيرو ساوباولو موناكو مالديف ارامكو سابك موبايلي زين رويترز بلومبرغ ويكيبيديا يونسكو يونيسف اوكسفورد كامبريدج هارفرد هارفارد ماركسيه اوسكار
بروفه كرنفال مليونير مليارات ملايين تريليون ترليون سيمنتي تلسكوب جمبري سندويش بطاريه بطاريات مستشفيات بيولوجيا سوسيولوجيا
`);
/** A borrowed word or place, with و, ب, ل or ك before it or an ending after it. */
export const isBorrowed = (n: string): boolean =>
  [n, n.slice(1), n.replace(/^[وف]?(?:ال|لل|[بك]ال)/, '')].some((w) => BORROWED.has(w) || BORROWED.has(w.replace(/(?:ات|يه|ي|ا|ين|ه)$/, '')));
/**
 * An Arabic-script word that was not built in Arabic and is no borrowed word
 * or place: ياماموتو, سانغاكارا. Beside a name, or beside another like it, it is one.
 */
export function isForeignShaped(n: string): boolean {
  if (n.length < 5 || !/^[\u0621-\u064A]+$/.test(n) || /^[وفبلك]?ال|^لل/.test(n) || isEverydayArabic(n) || isArabicShaped(n)) return false;
  return !isBorrowed(n) && !/(?:ستان|لوجي|لوجيا|قراطي|قراطيه|غرافي|غرافيا|ميتر|بايت|ويب|اونلاين)$/.test(n);
}
/** Cities that are also everyday words, and that people carry as a last name. */
const CITY_NAMES = words('الخبر العلا الطائف الاحساء القطيف الدمام الجبيل الباحه الخرج الليث الوجه الرس الزلفي المجمعه الدرعيه القصيم');
/** المشروع, الفريق, الحساب: an everyday word with its article, which no family is called. */
export const isPlainWithArticle = (n: string): boolean => /^ال.{3,}/.test(n) && !CITY_NAMES.has(n) && (isEverydayArabic(n) || isEverydayArabic(n.slice(2))) && !FAMILY_ARABIC.has(n) && !FAMILY_AMBIGUOUS.has(n) && !GIVEN_ARABIC.has(n) && !WORLD_MAYBE_ARABIC.has(n) && !FAMILY_ARABIC.has(n.slice(2)) && !GIVEN_ARABIC.has(n.slice(2)) && !WORLD_MAYBE_ARABIC.has(n.slice(2));
/** First names that mean something with an everyday word after them: رضا العملاء, عمر الحساب, رياض الأطفال. */
export const CONSTRUCT_FIRST = words('رضا تهاني رياض توفيق كمال سعد عمر هبه امل احلام نور صباح جمال فرح وفاء اماني امان سلام نجاح كرم');
export const CONSTRUCT_SECOND = words('الاوضاع الاجسام الاطفال الموظفين الخير النور الشمس الكهرباء العمليات الاصول المستفيدين المستخدمين المتعاملين الجمهور المراجعين');
/** What a bank sells or issues. It ends a name, and after a word such as Pearl it shows there was none. */
export const PRODUCT_LATIN = words('account accounts savings card cards fund funds deposit deposits loan loans plan plans package bundle certificate certificates rewards');
export const PRODUCT_ARABIC = words('الادخاريه الادخاري الاستثماريه الاستثماري الائتمانيه الائتماني');
/** Cities that are also first names. Read as the city after "in", or before "branch". */
export const CITY_OR_GIVEN = words('victoria austin charlotte sanaa florence sydney paris madison jackson savannah adelaide verona siena chelsea brooklyn houston dallas phoenix santiago carolina georgia');
export const CITY_BEFORE = words('in near across');
export const CITY_AFTER = words('branch branches office offices airport station street road');
/** What only a person does or has done to them. A first name that is also a word counts beside one: اتصلت وفاء, Grace called. */
export const PERSON_VERB_ARABIC = words(`
اتصل اتصلت ابلغ ابلغت ابلغنا اخبر اخبرت اخبرنا حضر حضرت زار زارت زارنا زارتنا راجعت راجعنا راجعتنا وعد وعدت وعدنا وعدتنا سال سالت سالنا سالتنا اشتكي اشتكت شكرت طلبت اشعرنا هاتف هاتفت
`);
export const PERSON_VERB_AFTER_ARABIC = words('اتصل اتصلت ابلغ ابلغت حضر حضرت زار زارت طلبت اشتكي اشتكت يرغب ترغب يريد تريد تطلب سددت وقعت استلمت فقدت يشتكي تشتكي يستفسر تستفسر يقول تقول تسال يسال');
export const PERSON_VERB_BEFORE_LATIN = words('call called tell told ask asked email emailed remind reminded inform informed contact contacted phone phoned met notify notified thank');
export const PERSON_VERB_AFTER_LATIN = words('called asked wants wanted said says needs signed lost paid complained phoned visited replied emailed requested applied forgot moved lives works');

