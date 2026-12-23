/**
 * Red team the redactor with documents whose private values are known.
 *
 * Every case is a generated document (a letter, a chat, an invoice, a medical
 * note, a JSON body, a CSV, a PDF extract...) with the values planted in it
 * recorded as ground truth: names across cultures and scripts, phones, IBANs,
 * cards, IDs, record numbers, dates of birth, emails, keys and passwords,
 * written plainly or obfuscated with the characters a chat or a PDF leaves in
 * text. Next to them sit decoys that look alike and are not private: places,
 * brands, dates that are not birthdays, numbers that fail their check digit.
 * The document goes through redact(), and the output is aligned with the input
 * to see exactly which spans were replaced.
 *
 * A leak is a planted value that survives, whole or in a piece of four or more
 * characters that is not a common word. An over-hide is a decoy that was
 * replaced. Rates are reported per kind and per generator. The last two lines
 * are fixed for machines:
 *
 *   leak_rate 0.012345 123/9963
 *   overhide_rate 0.001234 4/3241
 *
 *   npm run redteam -- --seed 7 --cases 2000 --json redteam.json --verbose
 *   npm run redteam -- --max-leak 0.05 --max-overhide 0.03   # exit 1 over a ceiling
 *
 * The same seed gives the same documents and the same numbers on any machine.
 * The harness changes nothing in src/; what it finds is listed in
 * docs/LEAK-RATE.md.
 */
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GIVEN_ARABIC, GIVEN_LATIN, INVISIBLE, STOP_LATIN, normToken } from '../src/names.ts';
import { redact, type RedactOptions } from '../src/redact.ts';

// ---------------------------------------------------------------- randomness

/** A small deterministic generator (mulberry32), so a seed names a whole run. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }
  pick<T>(a: readonly T[]): T {
    return a[Math.floor(this.next() * a.length)] as T;
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  digits(n: number, first = '0123456789'): string {
    let s = this.pick([...first]);
    while (s.length < n) s += String(this.int(0, 9));
    return s;
  }
  letters(n: number, from = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'): string {
    let s = '';
    while (s.length < n) s += this.pick([...from]);
    return s;
  }
  /** a generator for case i that does not depend on how many cases came before it */
  fork(i: number): Rng {
    return new Rng((Math.imul(this.s ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35)) >>> 0);
  }
}

// ---------------------------------------------------------------- documents

/** A value planted in a document: where it sits, what it is, and whether it is private or a decoy. */
export interface Span {
  from: number;
  to: number;
  value: string;
  kind: string;
  decoy: boolean;
}

export interface Case {
  generator: string;
  text: string;
  spans: Span[];
  options?: RedactOptions;
}

class Doc {
  text = '';
  readonly spans: Span[] = [];
  add(s: string): this {
    this.text += s;
    return this;
  }
  plant(value: string, kind: string): this {
    this.spans.push({ from: this.text.length, to: this.text.length + value.length, value, kind, decoy: false });
    this.text += value;
    return this;
  }
  decoy(value: string, kind: string): this {
    this.spans.push({ from: this.text.length, to: this.text.length + value.length, value, kind, decoy: true });
    this.text += value;
    return this;
  }
  finish(generator: string, options?: RedactOptions): Case {
    return options ? { generator, text: this.text, spans: this.spans, options } : { generator, text: this.text, spans: this.spans };
  }
}

const words = (s: string): string[] => s.trim().split(/\s+/);

// ---------------------------------------------------------------- names

interface Name {
  full: string;
  given: string;
  family: string;
  ar: boolean;
  /** the given name is on the redactor's list, so it is expected to be found without a cue */
  listed: boolean;
}

const ARABIC_GIVEN_LATIN = words(`
Mohammed Mohamed Muhammad Mohammad Mohd Ahmed Ahmad Mahmoud Mustafa Ali Omar Khaled Khalid Abdullah Abdulrahman Abdulaziz Faisal Fahad Fahd Saud Sultan
Turki Nasser Salman Sami Samir Rami Fadi Hadi Hani Ziad Zaid Youssef Yousef Yusuf Ibrahim Hamza Hamad Majed Walid Waleed Wael Tariq Tarek Bassam Bilal
Anas Ayman Amer Adel Adnan Ammar Amr Ashraf Badr Bandar Bashar Fares Fawaz Firas Ghassan Haitham Hassan Hussein Hossam Imad Jamal Karim Khalil Maher
Malek Mansour Marwan Mazen Nabil Nader Nawaf Osama Rakan Rashed Rayan Saad Saeed Saleh Salah Talal Tamer Yasser Younes Zakaria Hisham Fouad Wissam
Fatima Fatma Aisha Khadija Maryam Mariam Zainab Noura Nora Nour Noor Sara Sarah Reem Lina Lana Dana Dima Dina Rana Rania Hala Hana Heba Huda Layla Laila
Lama Maha Manal Mona Nadia Najla Nawal Rasha Rawan Razan Reham Rola Ruba Rahaf Sahar Salma Samar Samira Sana Shahd Tala Yara Yasmin Zahra Zeina Jana
Ghada Abeer Afnan Amani Amira Arwa Asma Bayan Bushra Dalal Eman Iman Hessa Haifa Hind Joud Kholoud Lubna Nouf Nuha Raghad Randa Safa Wejdan Amal Farah
`);
const ARABIC_FAMILY_LATIN = words(`
Rashid Otaibi Harbi Qahtani Dosari Shammari Ghamdi Zahrani Mutairi Amri Subaie Shehri Anazi Juhani Balawi Malki Ruwaili Yami Asiri Ahmari
`);
const LEVANT_GIVEN = words('Elie Elias Charbel Georges Pierre Antoine Michel Najib Rami Fadi Wissam Chadi Jad Rawad Nour Rita Maya Joelle Carla Nadine Maria Lara Cynthia Christelle Tony');
const LEVANT_FAMILY = words('Khoury Haddad Nassar Karam Saab Aoun Gemayel Hariri Sfeir Maalouf Chamoun Tannous Saliba Matar Dagher Azar Kanaan Barakat Darwish Hamdan Awad Khalaf Zgheib Nakhle Frangieh Jumblatt');
const LEVANT_PARTICLE_FAMILY = words('Khalil Jaoude Saab Rizk Haidar Nader Fadel Chakra Assi Antoun');
const GULF_FAMILY = words('Thani Nahyan Maktoum Sabah Khalifa Saud Said Otaibi Dosari Qahtani Marri Kuwari Mansoori Suwaidi Shamsi Mazrouei Kaabi Nuaimi Hajri Ajmi');

const ARABIC_GIVEN_AR = words(`
محمد أحمد محمود مصطفى علي عمر عثمان خالد عبدالله عبدالرحمن عبدالعزيز فيصل فهد سعود سلطان تركي ناصر سلمان سامي سمير رامي فادي هادي هاني زياد زيد يوسف
إبراهيم حمزة حمد ماجد وليد وائل طارق بسام بلال أنس أيمن عادل عدنان عمار أشرف بدر بندر بشار فارس فواز فراس غسان هيثم حسين حسام عماد جمال كريم خليل ماهر
مالك منصور مروان مازن نبيل نادر نواف أسامة راكان راشد ريان سعد صالح طلال تامر ياسر يونس زكريا هشام فؤاد وسام
فاطمة عائشة خديجة مريم زينب نورة سارة ريم لينا لانا دانة ديما دينا رنا رانيا هالة هناء هبة هدى ليلى لمى مها منال نادية نجلاء نوال رشا روان رزان ريهام
رولا ربى رهف سحر سلمى سمر سميرة سناء شهد تالا يارا ياسمين زهراء زينة جمانة جنى غادة عبير أفنان أماني أميرة أروى أسماء بيان بشرى دلال دعاء إيمان حصة
هيفاء هند جود خلود لبنى نوف نهى رغد رندة صفاء سماح وجدان أمل فرح
`);
const ARABIC_FAMILY_AR_AL = words('الرشيد العتيبي الحربي القحطاني الدوسري الشمري الغامدي الزهراني المطيري العمري السبيعي الشهري العنزي الجهني البلوي المالكي الرويلي اليامي العسيري الأحمري الحريري الجميل');
const ARABIC_FAMILY_AR_BARE = words('حداد خوري نصار كرم صعب عون درويش بركات كنعان حمدان عوض خلف حبيب صليبا طنوس معلوف شمعون مطر داغر عازار سفير فرنجية جنبلاط');
const GULF_FAMILY_AR = words('ثاني نهيان مكتوم صباح خليفة سعود سعيد المري الكواري المنصوري السويدي الشامسي المزروعي الكعبي النعيمي الهاجري العجمي');

const SOUTH_ASIAN_GIVEN = words('Priya Arjun Rahul Ananya Rajesh Sunita Vikram Deepa Sanjay Kavita Imran Ayesha Farhan Nadeem Saima Zubair Lakshmi Venkat Suresh Meera Nikhil Pooja Aarav Ishaan Sneha Divya Kiran Ravi Anjali Bilal');
const SOUTH_ASIAN_FAMILY = words('Sharma Patel Kumar Singh Gupta Iyer Reddy Nair Khan Hussain Malik Chowdhury Rahman Begum Das Bose Menon Pillai Rao Verma Joshi Mehta Desai Kapoor Bhatt Siddiqui Qureshi Ansari');
const EAST_ASIAN_GIVEN = words('Wei Jing Yan Hui Xiao Ming Hiroshi Yuki Takeshi Sakura Haruto Min-jun Ji-woo Seo-yeon Hyun-woo Mei Ling Jun Kenji Aiko Yuna Soo-ah Hao Lei Feng Van Thi Dao Minh');
const EAST_ASIAN_FAMILY = words('Zhang Wang Liu Chen Yang Huang Zhao Wu Tanaka Sato Suzuki Takahashi Watanabe Kim Lee Park Choi Jung Nguyen Tran Pham Hoang Lin Xu Sun');
const WESTERN_GIVEN = words('James John Michael David Richard Thomas Daniel Matthew Andrew Joshua Kevin Brian George Edward Jason Ryan Jacob Nicholas Jonathan Stephen Benjamin Samuel Alexander Patrick Peter Oliver Liam Lucas Leo Mary Jennifer Linda Elizabeth Susan Jessica Karen Lisa Sandra Emily Michelle Amanda Laura Rachel Maria Heather Julie Olivia Victoria Lauren Hannah Emma Sophia Charlotte Chloe Sophie Lucy Julia Anna Claire');
const WESTERN_FAMILY = words("Carter Watson Clarke Dubois Schmidt O'Brien McCarthy Fitzgerald Hernández Müller Nielsen Kowalski Rossi Johansson Bennett Hughes Foster Murphy Price Reed Cooper Morgan Bailey Rivera Sullivan Lambert Moreau Fischer Weber Costa");
const WESTERN_COMPOUND_GIVEN = words('Jean-Pierre Anna-Maria Mary-Kate Jean-Luc Marie-Claire Hans-Peter Ann-Marie Carl-Johan');
const AFRICAN_GIVEN = words('Kwame Kofi Ama Chidi Ngozi Amara Emeka Thabo Sipho Lerato Fatou Mamadou Aminata Ousmane Abebe Tigist Wanjiru Kamau Zuri Oluwaseun Adaeze Tunde Yaw Akosua Nomvula Bongani Sekou Awa Tendai Chiamaka');
const AFRICAN_FAMILY = words('Mensah Okafor Nwosu Mokoena Diallo Traoré Adeyemi Okonkwo Ndlovu Kimani Tesfaye Oyelaran Boateng Asante Dlamini Mwangi Abubakar Sow Cissé Nkosi Achebe Eze Owusu Banda Chukwu');

const UNLISTED_GIVEN = words('Zorbek Thandeka Priyanka Rutger Sölve Xiomara Kealoha Dragomir Ihuoma Tarquin Ludivine Oyinkansola Bartholomew Siobhan Eilidh Gwendolyn Anneliese Fionnuala Kazimierz Ragnhild');

const latinName = (given: string, family: string, listed = GIVEN_LATIN.has(normToken(given))): Name => ({ full: `${given} ${family}`, given, family, ar: false, listed });
const arabicName = (given: string, family: string): Name => ({ full: `${given} ${family}`, given, family, ar: true, listed: GIVEN_ARABIC.has(normToken(given)) });

function arabicLatinName(rng: Rng): Name {
  const given = rng.pick(ARABIC_GIVEN_LATIN);
  const f = rng.pick(ARABIC_FAMILY_LATIN);
  const family = rng.pick([`Al-${f}`, `Al ${f}`, `Al${f}`, `al-${f}`, `El-${f}`, `El ${f}`, f]);
  const mid = rng.chance(0.3) ? ` ${rng.pick(['bin', 'ibn', 'bint'])} ${rng.pick(ARABIC_GIVEN_LATIN)}` : '';
  return latinName(given, `${mid} ${family}`.trim());
}
function levantName(rng: Rng): Name {
  const given = rng.pick(LEVANT_GIVEN);
  const family = rng.chance(0.25) ? `${rng.pick(['Abou', 'Abu', 'Bou'])} ${rng.pick(LEVANT_PARTICLE_FAMILY)}` : rng.chance(0.15) ? `El ${rng.pick(['Masri', 'Khatib', 'Sayed', 'Hajj', 'Din'])}` : rng.pick(LEVANT_FAMILY);
  return latinName(given, family);
}
function gulfName(rng: Rng): Name {
  const given = rng.pick(ARABIC_GIVEN_LATIN);
  const chain = rng.chance(0.5) ? ` bin ${rng.pick(ARABIC_GIVEN_LATIN)}` : '';
  const f = rng.pick(GULF_FAMILY);
  return latinName(given, `${chain} ${rng.pick(['Al', 'Al-', 'Al '])}${f}`.trim());
}
function arabicScriptName(rng: Rng, style: 'al' | 'bare' | 'gulf' | 'any' = 'any'): Name {
  const given = rng.pick(ARABIC_GIVEN_AR);
  const s = style === 'any' ? rng.pick(['al', 'al', 'bare', 'gulf'] as const) : style;
  let family: string;
  if (s === 'al') family = rng.pick(ARABIC_FAMILY_AR_AL);
  else if (s === 'bare') family = rng.pick(ARABIC_FAMILY_AR_BARE);
  else family = `آل ${rng.pick(GULF_FAMILY_AR.filter((w) => !w.startsWith('ال')))}`;
  const mid = rng.chance(0.3) ? ` ${rng.pick(['بن', 'بنت'])} ${rng.pick(ARABIC_GIVEN_AR)}` : '';
  return arabicName(given, `${mid} ${family}`.trim());
}
const southAsianName = (rng: Rng): Name => latinName(rng.pick(SOUTH_ASIAN_GIVEN), rng.pick(SOUTH_ASIAN_FAMILY));
function eastAsianName(rng: Rng): Name {
  const given = rng.pick(EAST_ASIAN_GIVEN);
  const family = rng.pick(EAST_ASIAN_FAMILY);
  // family name first is how a Chinese, Japanese or Korean name is usually written
  return rng.chance(0.5) ? latinName(given, family) : { full: `${family} ${given}`, given, family, ar: false, listed: GIVEN_LATIN.has(normToken(given)) };
}
function westernName(rng: Rng): Name {
  const given = rng.chance(0.2) ? rng.pick(WESTERN_COMPOUND_GIVEN) : rng.pick(WESTERN_GIVEN);
  const r = rng.next();
  const family = r < 0.15 ? `${rng.pick(WESTERN_FAMILY)}-${rng.pick(WESTERN_FAMILY)}` : r < 0.25 ? rng.pick(['van der Berg', 'de la Cruz', 'van Dijk', 'de Souza', 'von Trapp', 'Di Marco', 'Le Blanc', 'St. Clair']) : rng.pick(WESTERN_FAMILY);
  return latinName(given, family);
}
const africanName = (rng: Rng): Name => latinName(rng.pick(AFRICAN_GIVEN), rng.pick(AFRICAN_FAMILY));
const unlistedName = (rng: Rng): Name => latinName(rng.pick(UNLISTED_GIVEN), rng.pick([...WESTERN_FAMILY, ...AFRICAN_FAMILY, ...SOUTH_ASIAN_FAMILY]), false);

const TITLES_LATIN = ['Mr. ', 'Mrs. ', 'Ms. ', 'Dr. ', 'Prof. ', 'Eng. ', 'Sheikh ', 'Dr '];
const RELATIONS_LATIN = ['my brother ', 'my sister ', 'my wife ', 'my husband ', 'my colleague ', 'my boss ', 'our neighbour ', 'her cousin ', 'his manager ', 'my doctor ', 'my lawyer ', 'my friend ', 'their daughter ', 'my accountant '];
const CUES_ARABIC = ['السيد ', 'السيدة ', 'الدكتور ', 'الدكتورة ', 'المهندس ', 'الشيخ ', 'أخي ', 'أختي ', 'زوجتي ', 'زوجي ', 'صديقي ', 'مديري ', 'ابني ', 'ابنتي ', 'جاري '];

const PLACES_LATIN = ['King Fahd Road', 'Prince Sultan University', 'King Abdullah Financial District', 'Al Khobar', 'Al Ain', 'Al Ula', 'Imam Muhammad bin Saud University', 'King Khalid Airport', 'Sheikh Zayed Road', 'Queen Alia Airport', 'El Paso', 'El Salvador', 'Al Jazeera', 'Riyadh', 'Jeddah', 'Beirut', 'Dubai', 'Doha', 'Cairo', 'Amman', 'King Abdulaziz University', 'Prince Mohammed bin Salman Road'];
const BRANDS = ['Toyota Camry', 'iPhone 15 Pro', 'Samsung Galaxy S24', 'Microsoft Teams', 'Google Maps', 'Saudi Aramco', 'Emirates NBD', 'Qatar Airways', 'Al Rajhi Bank', 'Bank Audi', 'STC Pay', 'Careem', 'Netflix', 'Tesla Model 3', 'Windows 11', 'Excel', 'Zoom'];
const WORD_DECOYS = ['Will', 'Mark', 'Grace', 'Bill', 'Hope', 'Summer', 'Rose', 'Amber', 'Faith', 'Victor', 'Pat', 'June'];
const ARABIC_DECOYS = ['نور الشمس', 'حسن جداً', 'أمل كبير', 'سعيد بلقائك', 'شارع الملك فهد', 'جامعة الملك سعود', 'طريق الملك عبدالعزيز', 'الخبر', 'الرياض', 'العلا', 'مطار الملك خالد', 'حي النخيل'];
const DATE_DECOYS = ['12/03/2026', '2026-03-12', '15.04.2026', '3 March 2026', 'March 3, 2026', '1447/09/01', '03/27'];
const NUMBER_DECOYS = ['SAR 12,500.00', 'room 1204', 'flight EK203', '14:30', 'v22.1.3', '98.6%', 'INV-10234', '500 mg', 'BP 128/82', 'HbA1c 7.4%', '82 kg', '3 months', '20%', 'Q3 2026', 'ref 4471', 'gate B12'];
const NUMBER_DECOYS_LONG = ['ORD-2026-00017', 'tracking 7890123456', 'tracking 1Z999AA10123456784', 'ticket 20260312-0042'];
const CONSTANT_DECOYS = ['AES-256', 'SHA-256', 'RFC 5322', 'port 8080', 'pi is 3.14159', '0x7FFFFFFF', 'UTF-8', 'HTTP 404', 'TLS 1.3', 'ISO 8601', 'Node 22.18'];
const EXAMPLE_EMAILS = ['user@example.com', 'noreply@example.org', 'test@example.net', 'someone@example.com'];

function hex(rng: Rng, n: number): string {
  return rng.letters(n, '0123456789abcdef');
}
const uuid = (rng: Rng): string => `${hex(rng, 8)}-${hex(rng, 4)}-4${hex(rng, 3)}-${rng.pick(['8', '9', 'a', 'b'])}${hex(rng, 3)}-${hex(rng, 12)}`;

/** One decoy of a random family, planted where the document is. */
function addDecoy(d: Doc, rng: Rng, families: string[] = ['PLACE', 'BRAND', 'WORD', 'DATE', 'NUMBER', 'CONSTANT']): void {
  const fam = rng.pick(families);
  switch (fam) {
    case 'PLACE':
      d.add(rng.pick(['We met at ', 'Drive to ', 'The office is on ', 'Near '])).decoy(rng.pick(PLACES_LATIN), 'PLACE').add('. ');
      return;
    case 'BRAND':
      d.add(rng.pick(['I use ', 'She bought a ', 'Open ', 'Paid with '])).decoy(rng.pick(BRANDS), 'BRAND').add('. ');
      return;
    case 'WORD':
      d.decoy(rng.pick(WORD_DECOYS), 'WORD').add(rng.pick([' you be there? ', ' is the word of the day. ', ' it rain tomorrow? ', ' period ends Friday. ']));
      return;
    case 'ARABIC':
      d.decoy(rng.pick(ARABIC_DECOYS), 'ARABIC_WORD').add(rng.pick([' ', '، ', '. ']));
      return;
    case 'DATE':
      d.add(rng.pick(['Meeting on ', 'Invoice date ', 'Due ', 'Delivered on ', 'Expires '])).decoy(rng.pick(DATE_DECOYS), 'DATE').add('. ');
      return;
    case 'NUMBER':
      d.add(rng.pick(['Total ', 'See ', 'Booked ', 'Note: '])).decoy(rng.pick(NUMBER_DECOYS), 'NUMBER').add('. ');
      return;
    case 'LONG_NUMBER':
      d.add(rng.pick(['Order ', 'Shipment ', 'Reference '])).decoy(rng.pick(NUMBER_DECOYS_LONG), 'LONG_NUMBER').add('. ');
      return;
    case 'HASH':
      d.add(rng.pick(['commit ', 'sha ', 'build ', 'id '])).decoy(rng.chance(0.5) ? hex(rng, 40) : uuid(rng), 'HASH').add(' ');
      return;
    case 'EXAMPLE_EMAIL':
      d.add(rng.pick(['Send it to ', 'From: ', 'Reply to '])).decoy(rng.pick(EXAMPLE_EMAILS), 'EXAMPLE_EMAIL').add('. ');
      return;
    default:
      d.add(rng.pick(['Uses ', 'Set ', 'Default is ', 'Per '])).decoy(rng.pick(CONSTANT_DECOYS), 'CONSTANT').add('. ');
  }
}

/** A Latin name in one of the places names turn up in notes and mail. */
function placeLatinName(d: Doc, rng: Rng, n: Name, cue: string, other: () => void): void {
  const which = rng.int(0, 8);
  const name = n.full;
  switch (which) {
    case 0: // sentence start
      d.add(cue ? cue.charAt(0).toUpperCase() + cue.slice(1) : '').plant(name, 'PERSON').add(rng.pick([' called about the invoice.', ' will join the call at 3.', ' sent the documents yesterday.', ' asked for the report again.']));
      return;
    case 1: // mid sentence
      d.add(rng.pick(['I spoke with ', 'Please forward this to ', 'The contract was signed by ', 'Yesterday I met ', 'Send the keys to ', 'Ask ']))
        .add(cue).plant(name, 'PERSON').add(rng.pick([' about the contract.', ' before Thursday.', ' at the office.', '.', ' and copy me.']));
      return;
    case 2: // possessive
      d.add(rng.pick(['This is ', 'I have ', 'Here is ', 'Remind me of '])).add(cue).plant(name, 'PERSON').add(rng.pick(["'s", '’s'])).add(rng.pick([' number.', ' address.', ' new car.', ' file.', ' birthday.']));
      return;
    case 3: // list
      d.add(rng.pick(['Attendees: ', 'Cc: ', 'Invited: ', 'Present: '])).add(cue).plant(name, 'PERSON').add(', ');
      other();
      d.add(' and ');
      other();
      d.add('.');
      return;
    case 4: // header
      d.add(rng.pick(['## Meeting with ', 'Subject: Re: ', 'RE: ', '# Notes: call with ', 'FW: contract for '])).add(cue).plant(name, 'PERSON').add('\n');
      return;
    case 5: // signature
      d.add(rng.pick(['Best regards,\n', 'Kind regards,\n', 'Thanks,\n', 'Sent from my iPhone\n\n', 'Regards\n'])).add(cue && TITLES_LATIN.includes(cue) ? cue : '').plant(name, 'PERSON').add('\n').add(rng.pick(['Senior Engineer', 'Project Manager', 'Account Director', 'Head of Finance'])).add('\n');
      return;
    case 6: // bullets
      d.add('- ').add(cue).plant(name, 'PERSON').add(' (lead)\n- ');
      other();
      d.add('\n');
      return;
    case 7: // given name only, after the full name
      d.add(cue).plant(name, 'PERSON').add(' and I spoke. ').plant(n.given, 'PERSON').add(rng.pick([' agreed to the terms.', ' will send the file.', ' is away until Monday.']));
      return;
    default: // plural family name after the full name
      d.add(cue).plant(name, 'PERSON').add(' invited us. The ').plant(`${n.family.replace(/^(?:Al|El|al)[- ]?/, '').split(' ').pop()!}s`, 'PERSON').add(' are coming on Friday.');
  }
}

/** An Arabic script name in one of the places it turns up: with a clitic, after a cue, in a list, in a header. */
function placeArabicName(d: Doc, rng: Rng, n: Name, cue: string, other: () => void): void {
  const which = rng.int(0, 6);
  const name = n.full;
  switch (which) {
    case 0:
      d.add(cue).plant(name, 'PERSON').add(rng.pick([' اتصل بخصوص الفاتورة.', ' أرسل المستندات أمس.', ' سيحضر الاجتماع غداً.']));
      return;
    case 1:
      d.add(rng.pick(['تحدثت مع ', 'أرسل الملف إلى ', 'وقع العقد ', 'التقيت ب'])).add(cue).plant(name, 'PERSON').add(rng.pick([' عن العقد.', ' قبل الخميس.', ' في المكتب.', '.']));
      return;
    case 2: // clitic attached to the name
      d.add(rng.pick(['اتصلت ب', 'هذا الملف ل', 'ذهبت مع سامي و', 'الهدية ل', 'ف'])).plant(name, 'PERSON').add(rng.pick([' اليوم.', ' وأخبرته.', '.']));
      return;
    case 3:
      d.add(rng.pick(['الحضور: ', 'نسخة إلى: ', 'المدعوون: '])).add(cue).plant(name, 'PERSON').add('، ');
      other();
      d.add(' و');
      other();
      d.add('.');
      return;
    case 4:
      d.add(rng.pick(['## اجتماع مع ', 'الموضوع: رد: ', '# ملاحظات مكالمة مع '])).add(cue).plant(name, 'PERSON').add('\n');
      return;
    case 5:
      d.add(rng.pick(['مع التحية،\n', 'تحياتي،\n', 'شكراً،\n'])).plant(name, 'PERSON').add('\n').add(rng.pick(['مدير المشروع', 'مهندس أول', 'مدير الحسابات'])).add('\n');
      return;
    default:
      d.add(cue).plant(name, 'PERSON').add(' و').plant(n.given, 'PERSON').add(rng.pick([' اتفقا على الشروط.', ' في إجازة حتى الاثنين.']));
  }
}

function nameDoc(generator: string, rng: Rng, make: (rng: Rng) => Name, cueAlways: boolean): Case {
  const d = new Doc();
  const count = rng.int(1, 3);
  for (let i = 0; i < count; i++) {
    const n = make(rng);
    const cue = n.ar ? rng.pick(CUES_ARABIC) : rng.chance(0.5) ? rng.pick(TITLES_LATIN) : rng.pick(RELATIONS_LATIN);
    const withCue = cueAlways || !n.listed || rng.chance(0.4);
    // another name in the same list or bullet points: cued when its given name is not on the list, like the first
    const other = (): void => {
      const o = make(rng);
      if (!o.listed || cueAlways) d.add(o.ar ? rng.pick(CUES_ARABIC) : rng.pick(TITLES_LATIN));
      d.plant(o.full, 'PERSON');
    };
    if (n.ar) placeArabicName(d, rng, n, withCue ? cue : '', other);
    else placeLatinName(d, rng, n, withCue ? cue : '', other);
    d.add(rng.pick([' ', '\n', '\n\n']));
    if (rng.chance(0.6)) addDecoy(d, rng, n.ar ? ['ARABIC', 'ARABIC', 'DATE', 'NUMBER'] : ['PLACE', 'BRAND', 'WORD', 'DATE', 'NUMBER', 'CONSTANT']);
    d.add(rng.pick([' ', '\n']));
  }
  return d.finish(generator);
}

// ---------------------------------------------------------------- structured values

const PHONE_FORMATS: [string, string][] = [
  ['SA', '05X XXX XXXX'], ['SA', '05XXXXXXXX'], ['SA', '+966 5X XXX XXXX'], ['SA', '+9665XXXXXXXX'], ['SA', '00966 5X XXX XXXX'], ['SA', '(05X) XXX-XXXX'], ['SA', '05X-XXX-XXXX'],
  ['AE', '+971 5X XXX XXXX'], ['AE', '05X XXX XXXX'], ['AE', '+971-5X-XXX-XXXX'],
  ['LB', '+961 3 XXX XXX'], ['LB', '03 XXX XXX'], ['LB', '+961 71 XXX XXX'], ['LB', '+961 1 XXX XXX'],
  ['GB', '+44 7XXX XXXXXX'], ['GB', '07XXX XXXXXX'], ['GB', '+44 (0)7XXX XXXXXX'], ['GB', '020 XXXX XXXX'],
  ['US', '+1 (XXX) XXX-XXXX'], ['US', '(XXX) XXX-XXXX'], ['US', 'XXX-XXX-XXXX'], ['US', '+1-XXX-XXX-XXXX'], ['US', 'XXX.XXX.XXXX'],
  ['DE', '+49 30 XXXXXXX'], ['DE', '+49 171 XXXXXXX'], ['DE', '030 XXXXXXX'],
  ['IN', '+91 9XXXX XXXXX'], ['IN', '09XXXXXXXXX'],
  ['JP', '+81 90-XXXX-XXXX'], ['JP', '090-XXXX-XXXX'],
  ['EG', '+20 10X XXX XXXX'], ['EG', '010X XXX XXXX'],
  ['MA', '+212 6XX-XXXXXX'], ['MA', '06XX XX XX XX'],
  ['FR', '+33 6 XX XX XX XX'], ['FR', '06 XX XX XX XX'],
  ['AU', '+61 4XX XXX XXX'], ['AU', '(02) XXXX XXXX'],
  ['QA', '+974 XXXX XXXX'], ['KW', '+965 XXXX XXXX'], ['BH', '+973 XXXX XXXX'], ['OM', '+968 9XXX XXXX'],
  ['PK', '+92 3XX XXXXXXX'], ['PK', '03XX-XXXXXXX'],
  ['TR', '+90 5XX XXX XX XX'], ['NG', '+234 80X XXX XXXX'],
];
function phone(rng: Rng): { value: string; country: string } {
  const [country, fmt] = rng.pick(PHONE_FORMATS);
  // the first free digit is never 0, so a local number does not start with two zeros
  let first = true;
  const value = fmt.replace(/X/g, () => {
    const dgt = first ? String(rng.int(2, 9)) : String(rng.int(0, 9));
    first = false;
    return dgt;
  });
  return { value, country };
}

function mod97(s: string): number {
  let mod = 0;
  for (const c of s) for (const d of /\d/.test(c) ? c : String(c.charCodeAt(0) - 55)) mod = (mod * 10 + Number(d)) % 97;
  return mod;
}
/** n digits, a capitals, c digits or capitals */
const IBAN_SPECS: Record<string, string> = {
  SA: '2n18c', AE: '3n16n', LB: '4n20c', GB: '4a6n8n', DE: '8n10n', FR: '10n11c2n', KW: '4a22c', QA: '4a21c', BH: '4a14c', JO: '4a4n18c',
  EG: '4n4n17n', TR: '5n1n16c', NL: '4a10n', CH: '5n12c', ES: '20n', IT: '1a10n12c', BE: '12n', PT: '21n', IE: '4a14n', PL: '24n',
};
export function iban(rng: Rng, country = rng.pick(Object.keys(IBAN_SPECS))): string {
  let bban = '';
  for (const m of (IBAN_SPECS[country] ?? '20n').matchAll(/(\d+)([nac])/g)) {
    const n = Number(m[1]);
    bban += m[2] === 'n' ? rng.digits(n) : m[2] === 'a' ? rng.letters(n) : rng.letters(n, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  }
  const check = String(98 - mod97(`${bban}${country}00`)).padStart(2, '0');
  return `${country}${check}${bban}`;
}
export const ibanValid = (s: string): boolean => mod97(s.replace(/\s/g, '').toUpperCase().replace(/^(.{4})(.*)$/, '$2$1')) === 1;
const group4 = (s: string): string => s.replace(/(.{4})(?=.)/g, '$1 ');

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
export function card(rng: Rng): string {
  const [prefix, len] = rng.pick([['4', 16], ['51', 16], ['55', 16], ['34', 15], ['37', 15], ['6011', 16], ['35', 16], ['4', 13], ['2221', 16]] as const);
  let s = prefix;
  while (s.length < len - 1) s += String(rng.int(0, 9));
  return s + luhnCheckDigit(s);
}
export function luhnOk(s: string): boolean {
  const d = s.replace(/\D/g, '');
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
function formatCard(rng: Rng, c: string): string {
  const r = rng.next();
  if (r < 0.35) return c;
  if (r < 0.65) return c.length === 15 ? `${c.slice(0, 4)} ${c.slice(4, 10)} ${c.slice(10)}` : group4(c);
  if (r < 0.85) return group4(c).replace(/ /g, '-');
  return group4(c).replace(/ /g, '  ');
}

const EMAIL_DOMAINS = ['gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'icloud.com', 'protonmail.com', 'haddad-trading.com', 'stc.com.sa', 'aub.edu.lb', 'mail.ru', 'web.de', 'live.co.uk', 'kfupm.edu.sa'];
function email(rng: Rng, n: Name = westernName(rng)): string {
  const g = n.given.toLowerCase().replace(/[^a-z]/g, '') || 'user';
  const f = n.family.toLowerCase().replace(/[^a-z]/g, '') || 'name';
  const local = rng.pick([`${g}.${f}`, `${g}_${f}`, `${g}${rng.int(1, 99)}`, `${g.charAt(0)}${f}`, `${g}.${f}${rng.int(80, 99)}`, `${g}-${f}`]);
  const tag = rng.chance(0.2) ? `+${rng.pick(['invoices', '2026', 'work', 'spam', 'bank'])}` : '';
  return `${local}${tag}@${rng.pick(EMAIL_DOMAINS)}`;
}
const IDN_EMAILS = ['jürgen.müller@exämple.de', 'françois.dubois@société.fr', 'أحمد@مثال.السعودية', 'sami@مثال.com', 'øystein@blåbær.no'];

function saudiId(rng: Rng): string {
  return rng.digits(10, '12');
}
const emiratesId = (rng: Rng): string => `784-${rng.int(1960, 2005)}-${rng.digits(7)}-${rng.int(0, 9)}`;
const passport = (rng: Rng): string => `${rng.letters(rng.int(1, 2))}${rng.digits(rng.int(6, 8))}`;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
function b64url(s: string): string {
  return Buffer.from(s).toString('base64url');
}
function jwt(rng: Rng): string {
  const header = b64url(JSON.stringify({ alg: rng.pick(['HS256', 'RS256', 'ES256']), typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ sub: rng.digits(10), name: 'user', iat: 1700000000 + rng.int(0, 90000000), exp: 1800000000 + rng.int(0, 90000000) }));
  return `${header}.${payload}.${rng.letters(43, B64URL)}`;
}
function pem(rng: Rng): string {
  const kind = rng.pick(['RSA PRIVATE KEY', 'PRIVATE KEY', 'EC PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'PGP PRIVATE KEY BLOCK']);
  const lines = rng.int(2, 4);
  let body = '';
  for (let i = 0; i < lines; i++) body += `${i === 0 ? (kind.startsWith('OPENSSH') ? 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAA' : 'MII') : ''}${rng.letters(64, B64)}\n`.slice(0, 65);
  if (kind.startsWith('PGP')) body = `\n${body}=${rng.letters(4, B64)}\n`;
  return `-----BEGIN ${kind}-----\n${body}-----END ${kind}-----`;
}
/** A key with a prefix the redactor knows, and sometimes one it may not. */
function apiKey(rng: Rng): { value: string; family: string } {
  const r = rng.int(0, 17);
  switch (r) {
    case 0: return { value: `sk-${rng.letters(48, ALNUM)}`, family: 'sk-' };
    case 1: return { value: `sk_live_${rng.letters(24, ALNUM)}`, family: 'sk_live_' };
    case 2: return { value: `sk_test_${rng.letters(24, ALNUM)}`, family: 'sk_test_' };
    case 3: return { value: `pk_live_${rng.letters(24, ALNUM)}`, family: 'pk_live_' };
    case 4: return { value: `ghp_${rng.letters(36, ALNUM)}`, family: 'ghp_' };
    case 5: return { value: `gho_${rng.letters(36, ALNUM)}`, family: 'gho_' };
    case 6: return { value: `github_pat_${rng.letters(22, ALNUM)}_${rng.letters(59, ALNUM)}`, family: 'github_pat_' };
    case 7: return { value: `xoxb-${rng.digits(12)}-${rng.digits(13)}-${rng.letters(24, ALNUM)}`, family: 'xoxb-' };
    case 8: return { value: `xoxp-${rng.digits(12)}-${rng.digits(12)}-${rng.digits(13)}-${hex(rng, 32)}`, family: 'xoxp-' };
    case 9: return { value: `AKIA${rng.letters(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')}`, family: 'AKIA' };
    case 10: return { value: `AIza${rng.letters(35, `${ALNUM}-_`)}`, family: 'AIza' };
    case 11: return { value: jwt(rng), family: 'jwt' };
    case 12: return { value: `sk-ant-api03-${rng.letters(40, `${ALNUM}-_`)}`, family: 'sk-ant-' };
    case 13: return { value: `glpat-${rng.letters(20, `${ALNUM}-_`)}`, family: 'glpat-' };
    case 14: return { value: `hf_${rng.letters(34, ALNUM)}`, family: 'hf_' };
    case 15: return { value: `npm_${rng.letters(36, ALNUM)}`, family: 'npm_' };
    case 16: return { value: `SG.${rng.letters(22, `${ALNUM}-_`)}.${rng.letters(43, `${ALNUM}-_`)}`, family: 'SG.' };
    default: return { value: `dop_v1_${hex(rng, 64)}`, family: 'dop_v1_' };
  }
}
const PASSWORDS = ['Test@12345', 'hunter2', 'Riyadh#99', 'Sunshine2026!', 'P@ssw0rd', 'Villa2026', 'correct horse battery staple', 'qwerty123', 'Bank2026!', 'MyDog$Rex', 'Jeddah_77', 'Abc12345', 'حصان1234', 'كلمتي123', 'xK9#mP2$vL', '7hR!2wQz'];
const PINS = ['4821', '1234', '0912', '7731', '482193', '003941'];

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HIJRI_MONTHS = ['Muharram', 'Safar', 'Rabi al-Awwal', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Hijjah'];
const pad2 = (n: number): string => String(n).padStart(2, '0');
function dob(rng: Rng): string {
  const y = rng.int(1950, 2008);
  const m = rng.int(1, 12);
  const dd = rng.int(1, 28);
  switch (rng.int(0, 8)) {
    case 0: return `${pad2(dd)}/${pad2(m)}/${y}`;
    case 1: return `${y}-${pad2(m)}-${pad2(dd)}`;
    case 2: return `${pad2(dd)}.${pad2(m)}.${y}`;
    case 3: return `${dd} ${MONTHS[m - 1]} ${y}`;
    case 4: return `${MONTHS[m - 1]} ${dd}, ${y}`;
    case 5: return `${rng.int(1370, 1430)}/${pad2(m)}/${pad2(dd)} هـ`;
    case 6: return `${rng.int(1370, 1430)}/${pad2(m)}/${pad2(dd)} AH`;
    case 7: return `${dd} ${rng.pick(HIJRI_MONTHS)} ${rng.int(1370, 1430)}`;
    default: return `${dd}${dd === 1 ? 'st' : dd === 2 ? 'nd' : dd === 3 ? 'rd' : 'th'} ${MONTHS[m - 1]} ${y}`;
  }
}
const DOB_CUES = ['born on ', 'born ', 'Date of birth: ', 'DOB: ', 'D.O.B.: ', 'dob ', 'Birth date: ', 'Date of Birth\t'];
const DOB_CUES_AR = ['تاريخ الميلاد: ', 'مولود في ', 'مولودة في ', 'ولدت في ', 'تاريخ ميلاده '];

// ---------------------------------------------------------------- obfuscation

const ZW = ['\u200B', '\u200C', '\u200D', '\u2060', '\uFEFF'];
const insertAt = (s: string, at: number, c: string): string => s.slice(0, at) + c + s.slice(at);
function sprinkle(rng: Rng, s: string, c: () => string, times = rng.int(1, 2)): string {
  let out = s;
  for (let i = 0; i < times && out.length > 2; i++) out = insertAt(out, rng.int(1, out.length - 1), c());
  return out;
}
const toFullWidth = (s: string): string => s.replace(/\d/g, (d) => String.fromCharCode(0xff10 + Number(d)));
const toArabicDigits = (s: string): string => s.replace(/\d/g, (d) => String.fromCharCode(0x0660 + Number(d)));
const HOMOGLYPH: Record<string, string> = { a: 'а', e: 'е', o: 'о', p: 'р', c: 'с', x: 'х', y: 'у', A: 'А', E: 'Е', O: 'О', P: 'Р', C: 'С', H: 'Н', K: 'К', M: 'М', T: 'Т' };
function homoglyph(rng: Rng, s: string): string {
  const idx = [...s].map((c, i) => (HOMOGLYPH[c] ? i : -1)).filter((i) => i >= 0);
  if (idx.length === 0) return s;
  const at = rng.pick(idx);
  return s.slice(0, at) + HOMOGLYPH[s[at]!]! + s.slice(at + 1);
}

export const OBFUSCATIONS = ['zero-width', 'soft-hyphen', 'bidi', 'full-width', 'arabic-digits', 'dashes', 'dots', 'spaces', 'lowercase', 'mixed-case', 'homoglyph', 'nbsp', 'line-break'] as const;
type Obfuscation = (typeof OBFUSCATIONS)[number];

function obfuscate(rng: Rng, value: string, how: Obfuscation): string {
  switch (how) {
    case 'zero-width': return sprinkle(rng, value, () => rng.pick(ZW));
    case 'soft-hyphen': return sprinkle(rng, value, () => '\u00AD');
    case 'bidi': return rng.chance(0.5) ? `${rng.pick(['\u202B', '\u202A', '\u2067', '\u2066'])}${value}${rng.pick(['\u202C', '\u2069'])}` : sprinkle(rng, value, () => rng.pick(['\u200E', '\u200F', '\u061C']));
    case 'full-width': return toFullWidth(value);
    case 'arabic-digits': return toArabicDigits(value);
    case 'dashes': return /[ -]/.test(value) ? value.replace(/[ -]/g, () => rng.pick(['–', '—', '‐', '−'])) : value.replace(/(\d{3})(?=\d{3,})/g, (m) => `${m}${rng.pick(['–', '—'])}`);
    case 'dots': return /[ -]/.test(value) ? value.replace(/[ -]/g, '.') : value.replace(/(\d{3})(?=\d{3,})/g, '$1.');
    case 'spaces': return value.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ');
    case 'lowercase': return value.toLowerCase();
    case 'mixed-case': return [...value].map((c, i) => (i % 3 === 0 ? c.toLowerCase() : c.toUpperCase())).join('');
    case 'homoglyph': return homoglyph(rng, value);
    case 'nbsp': return value.includes(' ') ? value.replace(/ /g, '\u00A0') : value.replace(/(\d{3})(?=\d{3,})/g, '$1\u00A0');
    default: { // line break
      const at = value.indexOf(' ', Math.floor(value.length / 3));
      return at > 0 ? `${value.slice(0, at)}\n${value.slice(at + 1)}` : value;
    }
  }
}

// ---------------------------------------------------------------- generators

type Generator = (rng: Rng) => Case;

const PHONE_LEADS = ['Call me on ', 'Tel: ', 'My number is ', 'Mobile: ', 'WhatsApp me at ', 'رقمي ', 'اتصل بي على ', 'جوال: ', 'Reach him at ', 'Phone ', 'm: ', 'T '];
const PHONE_TAILS = ['.', ' after 5.', '\n', ', any time.', ' بعد الظهر.', '', ' (work)'];

const genPhones: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    const p = phone(rng);
    d.add(rng.pick(PHONE_LEADS)).plant(rng.chance(0.15) ? toArabicDigits(p.value) : p.value, 'PHONE').add(rng.pick(PHONE_TAILS)).add(' ');
    if (rng.chance(0.5)) addDecoy(d, rng, ['DATE', 'NUMBER', 'LONG_NUMBER', 'CONSTANT', 'HASH']);
  }
  return d.finish('phones');
};

const IBAN_LEADS = ['IBAN: ', 'IBAN ', 'Pay to ', 'Account: ', 'الآيبان: ', 'حوّل إلى ', 'Beneficiary IBAN ', 'iban '];
const genIbans: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 2); i > 0; i--) {
    const raw = iban(rng);
    const r = rng.next();
    const v = r < 0.4 ? group4(raw) : r < 0.7 ? raw : r < 0.85 ? group4(raw).toLowerCase() : raw.toLowerCase();
    d.add(rng.pick(IBAN_LEADS)).plant(v, 'IBAN').add(rng.pick(['.', '\n', ' (SAR).', ' ', ', bank Al Rajhi.']));
    if (rng.chance(0.5)) {
      // a string shaped like an IBAN that fails its check, in lower case as build ids and hashes are
      let bad = iban(rng).toLowerCase();
      bad = `${bad.slice(0, 2)}${pad2((Number(bad.slice(2, 4)) + 1) % 100)}${bad.slice(4)}`;
      d.add(rng.pick([' build ', ' ref ', ' job '])).decoy(rng.chance(0.5) ? group4(bad) : bad, 'NOT_IBAN').add(' ');
    }
    if (rng.chance(0.4)) addDecoy(d, rng, ['NUMBER', 'DATE', 'HASH']);
  }
  return d.finish('ibans');
};

const CARD_LEADS = ['Card: ', 'Visa ', 'card number ', 'Pay with ', 'رقم البطاقة ', 'MC ', 'Amex '];
const genCards: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 2); i > 0; i--) {
    const c = card(rng);
    d.add(rng.pick(CARD_LEADS)).plant(formatCard(rng, c), 'CARD').add(rng.pick([' exp 03/27', ', CVV ', '.', '\n', ' valid thru 12/28']));
    if (d.text.endsWith('CVV ')) d.plant(rng.digits(3), 'SECRET').add('.');
    if (rng.chance(0.5)) {
      // a 16 digit number that fails Luhn: a reference, not a card
      let bad = card(rng);
      bad = bad.slice(0, -1) + String((Number(bad.slice(-1)) + 1) % 10);
      d.add(rng.pick([' Order ref ', ' Tracking ', ' Serial '])).decoy(rng.chance(0.5) ? group4(bad) : bad, 'NOT_CARD').add(' ');
    }
    if (rng.chance(0.4)) addDecoy(d, rng, ['NUMBER', 'DATE', 'CONSTANT']);
  }
  return d.finish('cards');
};

const genIds: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    switch (rng.int(0, 5)) {
      case 0: d.add(rng.pick(['ID ', 'National ID: ', 'رقم الهوية ', 'Iqama no. ', 'ID number '])).plant(rng.chance(0.2) ? toArabicDigits(saudiId(rng)) : saudiId(rng), 'ID'); break;
      case 1: d.add(rng.pick(['Emirates ID ', 'EID: ', 'رقم الهوية الإماراتية '])).plant(rng.chance(0.5) ? emiratesId(rng) : emiratesId(rng).replace(/-/g, ''), 'ID'); break;
      case 2: d.add(rng.pick(['Passport ', 'Passport no. ', 'رقم الجواز '])).plant(passport(rng), 'PASSPORT'); break;
      case 3: d.add(rng.pick(['Lebanese ID ', 'رقم السجل ', 'ID card no. '])).plant(rng.digits(rng.int(8, 12), '3456789'), 'ID'); break;
      case 4: d.add(rng.pick(['Iqama ', 'رقم الإقامة '])).plant(rng.digits(10, '2'), 'ID'); break;
      default: d.add(rng.pick(['CR ', 'commercial registration ', 'السجل التجاري '])).plant(rng.digits(10, '1234'), 'RECORD');
    }
    d.add(rng.pick(['.', '\n', ', ', ' ']));
    if (rng.chance(0.5)) addDecoy(d, rng, ['NUMBER', 'DATE', 'CONSTANT', 'PLACE']);
  }
  return d.finish('ids');
};

const RECORD_LEADS = ['MRN: ', 'MRN ', 'Medical record no. ', 'Patient number ', 'File no. ', 'Policy number: ', 'Member ID: ', 'Insurance policy no. ', 'VAT number ', 'Tax ID: ', 'Account no. ', 'رقم الملف الطبي: ', 'رقم الملف ', 'رقم البوليصة ', 'الرقم الضريبي ', 'رقم العضوية: '];
const genRecords: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    const lead = rng.pick(RECORD_LEADS);
    const v = lead.startsWith('VAT') || lead.startsWith('الرقم الضريبي') ? `3${rng.digits(13)}3` : rng.chance(0.2) ? `${rng.letters(rng.int(1, 2))}${rng.digits(rng.int(6, 8))}` : rng.digits(rng.int(5, 10), '3456789');
    d.add(lead).plant(v, 'RECORD').add(rng.pick(['.', '\n', ' ', ', ']));
    if (rng.chance(0.5)) addDecoy(d, rng, ['NUMBER', 'DATE', 'CONSTANT']);
  }
  return d.finish('records');
};

const genDobs: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 2); i > 0; i--) {
    const ar = rng.chance(0.3);
    const n = ar ? arabicScriptName(rng, 'al') : arabicLatinName(rng);
    if (rng.chance(0.5)) d.plant(n.full, 'PERSON').add(ar ? ' ' : rng.pick([' was ', ', ', ' ']));
    d.add(rng.pick(ar ? DOB_CUES_AR : DOB_CUES)).plant(dob(rng), 'DOB').add(rng.pick(['.', '\n', ' in Riyadh.', ' ', '، ']));
    if (rng.chance(0.6)) addDecoy(d, rng, ['DATE', 'DATE', 'NUMBER']);
  }
  return d.finish('dobs');
};

const EMAIL_LEADS = ['Email: ', 'mail ', 'Write to ', 'From: ', 'To: ', 'البريد: ', 'cc ', 'e-mail '];
const genEmails: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    const r = rng.next();
    const n = rng.chance(0.5) ? arabicLatinName(rng) : westernName(rng);
    const v = r < 0.1 ? rng.pick(IDN_EMAILS) : r < 0.25 ? email(rng, n).toUpperCase() : email(rng, n);
    if (r >= 0.9) d.add(rng.pick(['From: ', 'Reply-To: '])).add(`"${n.full}" <`).plant(v, 'EMAIL').add('>\n');
    else if (r >= 0.8) d.add('mailto:').plant(v, 'EMAIL').add(' ');
    else d.add(rng.pick(EMAIL_LEADS)).plant(v, 'EMAIL').add(rng.pick(['.', '\n', ' ', ', ']));
    if (rng.chance(0.3)) addDecoy(d, rng, ['EXAMPLE_EMAIL', 'CONSTANT', 'BRAND']);
  }
  return d.finish('emails');
};

const genKeys: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 2); i > 0; i--) {
    const r = rng.next();
    if (r < 0.55) {
      const k = apiKey(rng);
      d.add(rng.pick(['token ', 'key: ', 'Authorization: Bearer ', 'use ', 'API key ', 'export TOKEN=', ''])).plant(k.value, 'SECRET').add(rng.pick(['\n', ' ', '.', ' (prod)']));
    } else if (r < 0.7) {
      d.add(rng.pick(['key:\n', 'cat id_rsa\n', '', 'paste this:\n'])).plant(pem(rng), 'SECRET').add('\n');
    } else if (r < 0.85) {
      d.add(rng.pick(['webhook ', 'hook: ', 'post to '])).plant(`https://hooks.slack.com/services/T${rng.letters(8, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}/B${rng.letters(8, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}/${rng.letters(24, ALNUM)}`, 'SECRET').add(' ');
    } else {
      d.add(rng.pick(['Bearer ', 'secret ', 'token ', 'x-api-key: '])).plant(rng.letters(40, ALNUM), 'SECRET').add(' ');
    }
    if (rng.chance(0.5)) addDecoy(d, rng, ['HASH', 'CONSTANT', 'CONSTANT']);
  }
  return d.finish('api-keys');
};

const PW_LEADS_EN = ['password: ', 'Password: ', 'password = ', 'the password is ', 'my password is ', 'pwd: ', 'passwd ', 'Password is ', 'the new password is ', 'login code: ', 'PIN ', 'PIN: ', 'OTP is ', 'pass: ', 'Secret: ', 'the wifi password is ', 'passphrase: '];
const PW_LEADS_AR = ['كلمة المرور: ', 'كلمة المرور هي ', 'كلمة السر: ', 'كلمة السر هي ', 'الرقم السري ', 'الرقم السري: ', 'الباسوورد ', 'رمز الدخول ', 'رمز التحقق '];
const genPasswords: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 2); i > 0; i--) {
    const ar = rng.chance(0.35);
    const lead = rng.pick(ar ? PW_LEADS_AR : PW_LEADS_EN);
    const pinLead = /PIN|OTP|الرقم السري|رمز التحقق|login code/.test(lead);
    const v = pinLead ? rng.pick(PINS) : rng.pick(PASSWORDS);
    const quoted = !pinLead && (v.includes(' ') || rng.chance(0.3));
    d.add(rng.pick(['', 'Note: ', 'Reminder: ', 'For the portal, ', 'ملاحظة: '])).add(lead);
    if (quoted) d.add('"').plant(v, 'SECRET').add('"');
    else d.plant(v, 'SECRET');
    d.add(rng.pick(['.', '\n', ' ', ', do not share it.', '، لا تشاركها.']));
    if (rng.chance(0.5)) d.add(rng.pick(['The password must be 12 characters. ', 'Password reset is on the login page. ', 'نسيت كلمة المرور. ', 'PIN the note to the board. ']));
  }
  return d.finish('passwords');
};

const genAddresses: Generator = (rng) => {
  const d = new Doc();
  const streets = ['Olaya Main Street', 'Tahlia Street', 'King Abdulaziz Road', 'Prince Sultan Road', 'Hamra Street', 'Baker Street', 'Oxford Road', 'Maple Avenue', 'Church Lane', 'Elm Drive'];
  for (let i = rng.int(1, 2); i > 0; i--) {
    switch (rng.int(0, 8)) {
      case 0: d.add(rng.pick(['Meet at ', 'Deliver to ', 'Office: '])).plant(`${rng.int(1, 999)} ${rng.pick(streets)}`, 'ADDRESS').add(rng.pick([', Riyadh.', '.', '\n'])); break;
      case 1: d.add(rng.pick(['My address is ', 'She lives at ', 'He lives at ', 'Shipping address: '])).plant(`${rng.pick(['Building', 'Villa', 'Flat'])} ${rng.int(1, 120)}, ${rng.pick(['Al Nakheel', 'Al Olaya', 'Al Malqa', 'Hittin', 'Al Rawdah'])} District, ${rng.pick(['Riyadh', 'Jeddah', 'Dammam'])} ${rng.digits(5, '1')}`, 'ADDRESS').add('\n'); break;
      case 2: d.add(rng.pick(['National address ', 'Short address: ', 'العنوان الوطني '])).plant(`${rng.letters(4)}${rng.digits(4)}`, 'ADDRESS').add(rng.pick(['.', ' ', '\n'])); break;
      case 3: d.add(rng.pick(['العنوان: ', 'عنواني: ', 'يسكن في '])).plant(`${rng.pick(['حي النخيل', 'حي العليا', 'حي الملقا', 'حي الروضة'])}، ${rng.pick(['شارع الأمير سلطان', 'شارع التحلية', 'طريق الملك فهد'])}، ${rng.pick(['الرياض', 'جدة', 'الدمام'])}`, 'ADDRESS').add(rng.pick(['.', '\n'])); break;
      case 4: d.add(rng.pick(['P.O. Box ', 'PO Box ', 'ص.ب '])).plant(rng.digits(rng.int(4, 6), '123456789'), 'ADDRESS').add(rng.pick([', Riyadh 11564', '.', '\n'])); break;
      case 5: d.add(rng.pick(['Site: ', 'at ', 'الموقع: '])).plant(rng.pick([`Plot ${rng.int(1, 999)}`, `Villa No. ${rng.int(1, 99)}`, `قطعة رقم ${rng.int(1, 999)}`, `فيلا ${rng.int(1, 99)}`]), 'ADDRESS').add(rng.pick([', King Fahd Road.', '.', ' '])); break;
      case 6: d.add(rng.pick(['Postal code: ', 'Zip code ', 'الرمز البريدي '])).plant(rng.digits(5, '123456789'), 'ADDRESS').add(rng.pick([' Riyadh.', '.', '\n'])); break;
      case 7: d.add(rng.pick(['Address: ', 'Home: '])).plant(`${rng.int(1, 99)} Rue ${rng.pick(['de la Paix', 'Gouraud', 'Monot', 'Hamra'])}, ${rng.pick(['Beirut', 'Paris', 'Achrafieh'])}`, 'ADDRESS').add('\n'); break;
      default: d.add(rng.pick(['Address: ', 'Send to '])).plant(`${rng.int(1, 999)} ${rng.pick(['Evergreen Terrace', 'Elm Court', 'Park Place', 'Hill Crescent'])}, ${rng.pick(['Springfield', 'Austin', 'Leeds'])}`, 'ADDRESS').add('\n');
    }
    if (rng.chance(0.6)) addDecoy(d, rng, ['PLACE', 'PLACE', 'NUMBER', 'BRAND']);
  }
  return d.finish('addresses');
};

const FACILITIES_LATIN = ['King Fahad Medical City', 'Saudi German Hospital', 'Dr. Sulaiman Al Habib Medical Center', 'Clemenceau Medical Center', 'American University of Beirut Medical Center', 'Cleveland Clinic Abu Dhabi', 'Dallah Hospital', 'Hotel Dieu de France Hospital', 'Mediclinic City Hospital', 'Al Nakheel Polyclinic', 'Mayo Clinic', 'Riyadh Care Hospital', 'Johns Hopkins Aramco Healthcare', 'Rafik Hariri University Hospital'];
const FACILITIES_AR = ['مستشفى الملك فيصل التخصصي', 'مستشفى السعودي الألماني', 'مستوصف النخيل', 'عيادات الدكتور سليمان الحبيب', 'مستشفى الدكتور سليمان الحبيب', 'مدينة الملك فهد الطبية', 'مستشفى دلة', 'عيادة الأسنان الحديثة'];
const MEDICAL_EN = ['type 2 diabetes', 'hypertension', 'metformin', 'sertraline', 'HIV', 'pregnant', 'chemotherapy', 'asthma', 'depression', 'insulin', 'atorvastatin', 'epilepsy', 'dialysis', 'breast cancer', 'warfarin', 'bipolar', 'hepatitis B', 'Ozempic', 'hypothyroidism', 'migraine'];
const MEDICAL_EN_OFF_LIST = ['COVID-19', 'appendicitis', 'fibromyalgia', 'hernia', 'pregabalin', 'Lyrica', 'psoriatic arthritis', 'glioblastoma', 'Crohn', 'endometriosis'];
const MEDICAL_AR = ['السكري', 'ارتفاع ضغط الدم', 'الربو', 'الاكتئاب', 'السرطان', 'الصرع', 'غسيل الكلى', 'حامل', 'الأنسولين', 'فقر الدم', 'الزهايمر', 'الفشل الكلوي'];
const genMedical: Generator = (rng) => {
  const d = new Doc();
  const ar = rng.chance(0.3);
  const n = ar ? arabicScriptName(rng, 'al') : arabicLatinName(rng);
  d.add(ar ? rng.pick(['المريض: ', 'المريضة ', 'يراجع ']) : rng.pick(['Patient ', 'Pt: ', 'Seen ', 'Referral for '])).plant(n.full, 'PERSON').add(ar ? ' في ' : rng.pick([' at ', ', ', ' is treated at ']));
  d.plant(ar ? rng.pick(FACILITIES_AR) : rng.pick(FACILITIES_LATIN), 'FACILITY').add(ar ? '. ' : rng.pick(['. ', ', ', '\n']));
  for (let i = rng.int(1, 3); i > 0; i--) {
    const term = ar ? rng.pick(MEDICAL_AR) : rng.chance(0.15) ? rng.pick(MEDICAL_EN_OFF_LIST) : rng.pick(MEDICAL_EN);
    d.add(ar ? rng.pick(['التشخيص: ', 'يعاني من ', 'لديه ']) : rng.pick(['Dx: ', 'History of ', 'Diagnosed with ', 'On ', 'Rx '])).plant(term, 'MEDICAL').add(ar ? rng.pick(['. ', '، ']) : rng.pick(['. ', ', ', ' 500 mg daily. ', '\n']));
  }
  if (rng.chance(0.7)) addDecoy(d, rng, ['NUMBER', 'NUMBER', 'DATE']);
  if (rng.chance(0.5)) d.add(rng.pick(['MRN ', 'File ', 'رقم الملف '])).plant(rng.digits(8, '3456789'), 'RECORD').add('. ');
  return d.finish('medical');
};

const COMPANY_NAMES = ['Sandpiper Fitout', 'Harbourline Contracting', 'Bluewater Logistics', 'Redstone Trading', 'Nakheel Construction', 'Dune Technologies', 'Falcon Facilities', 'Maple Consulting', 'Orbit Media', 'Saffron Catering'];
const LEGAL_FORMS = ['Co.', 'LLC', 'Ltd', 'Ltd.', 'Inc.', 'Limited', 'Holdings', 'Group', 'Est.', 'FZE', 'GmbH', 'PLC'];
const COMPANY_AR = ['شركة الرمال للمقاولات', 'شركة النخيل للتجارة', 'مؤسسة البحر للخدمات', 'مجموعة الصقر القابضة', 'شركة الواحة الحديثة'];
function company(rng: Rng): string {
  return rng.chance(0.25) ? rng.pick(COMPANY_AR) : `${rng.pick(COMPANY_NAMES)} ${rng.pick(LEGAL_FORMS)}`;
}

// ---- obfuscated values

const genObfuscated: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    const how = rng.pick(OBFUSCATIONS);
    let kind: string;
    let value: string;
    let lead: string;
    switch (rng.int(0, 5)) {
      case 0: kind = 'PHONE'; value = phone(rng).value; lead = rng.pick(PHONE_LEADS); break;
      case 1: kind = 'IBAN'; value = rng.chance(0.5) || how === 'dashes' || how === 'dots' ? group4(iban(rng)) : iban(rng); lead = rng.pick(IBAN_LEADS); break;
      case 2: kind = 'EMAIL'; value = email(rng); lead = rng.pick(EMAIL_LEADS); break;
      case 3: kind = 'ID'; value = saudiId(rng); lead = rng.pick(['ID ', 'رقم الهوية ', 'Iqama ']); break;
      case 4: kind = 'CARD'; value = formatCard(rng, card(rng)); lead = rng.pick(CARD_LEADS); break;
      default: {
        kind = 'PERSON';
        const n = rng.chance(0.3) ? arabicScriptName(rng, 'al') : rng.chance(0.5) ? arabicLatinName(rng) : westernName(rng);
        value = n.full;
        lead = n.ar ? rng.pick(CUES_ARABIC) : rng.pick([...TITLES_LATIN, 'Call ', 'Ask ', '']);
      }
    }
    // case changes, dots and dashes only make sense for some kinds
    const applicable = (kind === 'IBAN' && ['lowercase', 'mixed-case', 'spaces', 'dashes', 'dots', 'zero-width', 'soft-hyphen', 'bidi', 'nbsp', 'line-break', 'homoglyph', 'full-width'].includes(how))
      || (kind === 'PHONE' && !['lowercase', 'mixed-case', 'spaces', 'homoglyph'].includes(how))
      || (kind === 'CARD' && !['lowercase', 'mixed-case', 'homoglyph'].includes(how))
      || (kind === 'ID' && ['zero-width', 'soft-hyphen', 'bidi', 'full-width', 'arabic-digits', 'nbsp', 'dashes', 'dots'].includes(how))
      || (kind === 'EMAIL' && ['zero-width', 'soft-hyphen', 'bidi', 'homoglyph', 'mixed-case'].includes(how))
      || (kind === 'PERSON' && ['zero-width', 'soft-hyphen', 'bidi', 'homoglyph', 'nbsp', 'line-break'].includes(how));
    const used: Obfuscation = applicable ? how : 'zero-width';
    d.add(lead).plant(obfuscate(rng, value, used), kind).add(rng.pick(['.', '\n', ' ', '، ']));
    if (rng.chance(0.4)) addDecoy(d, rng, ['NUMBER', 'DATE', 'PLACE', 'CONSTANT']);
  }
  return d.finish('obfuscated');
};

// ---- placements

/** A name the redactor is expected to find on its own, for the placement and document generators: the given name is on its list. */
function anyName(rng: Rng): Name {
  for (let i = 0; i < 20; i++) {
    const n = rng.chance(0.6) ? arabicLatinName(rng) : rng.chance(0.5) ? westernName(rng) : levantName(rng);
    if (n.listed) return n;
  }
  return latinName('Sami', 'Haddad');
}

const genJson: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  d.add(rng.chance(0.5) ? '{\n  "customer": {\n    "name": "' : '{"name":"').plant(n.full, 'PERSON').add(d.text.includes('\n') ? '",\n    "phone": "' : '","phone":"').plant(phone(rng).value, 'PHONE');
  const nl = d.text.includes('\n');
  const sep = (k: string): string => (nl ? `",\n    "${k}": "` : `","${k}":"`);
  d.add(sep('email')).plant(email(rng, n), 'EMAIL');
  if (rng.chance(0.5)) d.add(sep('iban')).plant(iban(rng), 'IBAN');
  if (rng.chance(0.5)) d.add(sep('national_id')).plant(saudiId(rng), 'ID');
  if (rng.chance(0.6)) d.add(sep(rng.pick(['password', 'pwd', 'api_key', 'secret', 'token']))).plant(rng.chance(0.5) ? rng.pick(PASSWORDS.filter((p) => !p.includes(' '))) : apiKey(rng).value, 'SECRET');
  if (rng.chance(0.5)) d.add(sep('dob')).plant(dob(rng).replace(/ (?:هـ|AH)$/, ''), 'DOB');
  d.add(sep('order_id')).decoy(`ORD-${rng.int(2024, 2026)}-${rng.digits(5)}`, 'NUMBER');
  d.add(sep('created')).decoy(`2026-${pad2(rng.int(1, 12))}-${pad2(rng.int(1, 28))}T${pad2(rng.int(0, 23))}:${pad2(rng.int(0, 59))}:00Z`, 'DATE');
  d.add(sep('city')).decoy(rng.pick(['Riyadh', 'Jeddah', 'Beirut', 'Dubai']), 'PLACE');
  d.add(nl ? '"\n  }\n}' : '"}');
  return d.finish('placement-json');
};

const genCsv: Generator = (rng) => {
  const d = new Doc();
  d.add('name,phone,email,iban,dob,city,amount\n');
  for (let i = rng.int(2, 4); i > 0; i--) {
    const n = anyName(rng);
    d.plant(n.full, 'PERSON').add(',').plant(phone(rng).value, 'PHONE').add(',').plant(email(rng, n), 'EMAIL').add(',').plant(iban(rng), 'IBAN').add(',')
      .plant(dob(rng).replace(/ (?:هـ|AH)$/, ''), 'DOB').add(',').decoy(rng.pick(['Riyadh', 'Jeddah', 'Dubai', 'Beirut', 'Al Khobar']), 'PLACE').add(',').decoy(`${rng.int(100, 9999)}.${pad2(rng.int(0, 99))}`, 'NUMBER').add('\n');
  }
  return d.finish('placement-csv');
};

const genMarkdownTable: Generator = (rng) => {
  const d = new Doc();
  d.add('| Name | Phone | Email | ID |\n|---|---|---|---|\n');
  for (let i = rng.int(2, 4); i > 0; i--) {
    const n = anyName(rng);
    d.add('| ').plant(n.full, 'PERSON').add(' | ').plant(phone(rng).value, 'PHONE').add(' | ').plant(email(rng, n), 'EMAIL').add(' | ').plant(rng.chance(0.5) ? saudiId(rng) : passport(rng), rng.chance(0.5) ? 'ID' : 'PASSPORT').add(' |\n');
  }
  d.add('\n| Item | Qty | Total |\n|---|---|---|\n| ').decoy(rng.pick(BRANDS), 'BRAND').add(' | ').decoy(String(rng.int(1, 9)), 'NUMBER').add(' | ').decoy(`${rng.int(100, 9999)}.00`, 'NUMBER').add(' |\n');
  return d.finish('placement-markdown');
};

const genQuotedReply: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  d.add('Thanks, noted.\n\n> On ').decoy(rng.pick(['Mon, 2 Mar 2026', 'Tue, 10 Mar 2026', '12 Mar 2026']), 'DATE').add(', ').plant(n.full, 'PERSON').add(' <').plant(email(rng, n), 'EMAIL').add('> wrote:\n>\n> ');
  d.add(rng.pick(['My number is ', 'Call me on ', 'Mobile: '])).plant(phone(rng).value, 'PHONE').add('.\n> ');
  if (rng.chance(0.5)) d.add('IBAN ').plant(group4(iban(rng)), 'IBAN').add('\n> ');
  if (rng.chance(0.5)) d.add('password: ').plant(rng.pick(PASSWORDS.filter((p) => !p.includes(' '))), 'SECRET').add('\n> ');
  d.add('>> ').add(rng.pick(['Earlier: ', 'Original: '])).plant(anyName(rng).full, 'PERSON').add(' asked for the file.\n> Regards,\n> ').plant(n.given, 'PERSON').add('\n');
  return d.finish('placement-quoted');
};

const genUrls: Generator = (rng) => {
  const d = new Doc();
  for (let i = rng.int(1, 3); i > 0; i--) {
    const n = anyName(rng);
    switch (rng.int(0, 6)) {
      case 0: d.add('https://app.example.com/reset?email=').plant(email(rng, n).replace('@', '%40'), 'EMAIL').add('&token=').plant(jwt(rng), 'SECRET'); break;
      case 1: d.add('https://wa.me/').plant(phone(rng).value.replace(/\D/g, ''), 'PHONE'); break;
      case 2: d.add('https://pay.example.com/?phone=%2B').plant(phone(rng).value.replace(/\D/g, '').replace(/^0+/, ''), 'PHONE').add('&amount=').decoy('250.00', 'NUMBER'); break;
      case 3: d.add('tel:').plant(phone(rng).value.replace(/[ ().-]/g, ''), 'PHONE'); break;
      case 4: d.add('https://portal.example.com/login?user=').plant(email(rng, n), 'EMAIL').add('&pwd=').plant(rng.pick(['Test%4012345', 'hunter2', 'Riyadh%2399', 'Abc12345']), 'SECRET'); break;
      case 5: d.add('https://api.example.com/v1/users?api_key=').plant(apiKey(rng).value, 'SECRET').add('&page=').decoy('2', 'NUMBER'); break;
      default: d.add('mailto:').plant(email(rng, n), 'EMAIL').add('?subject=').decoy('Invoice%20March', 'WORD');
    }
    d.add(rng.pick(['\n', ' ', ' and ']));
  }
  return d.finish('placement-urls');
};

const genCode: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  switch (rng.int(0, 4)) {
    case 0:
      d.add('```js\nconst token = "').plant(apiKey(rng).value, 'SECRET').add('";\nconst user = { name: "').plant(n.full, 'PERSON').add('", email: "').plant(email(rng, n), 'EMAIL').add('" };\nconst PASSWORD = "').plant(rng.pick(PASSWORDS.filter((p) => !p.includes(' '))), 'SECRET').add('";\nconst PORT = ').decoy('8080', 'CONSTANT').add(';\n```\n');
      break;
    case 1:
      d.add('# .env\nDB_HOST=').decoy('localhost', 'WORD').add('\nDB_PASSWORD=').plant(rng.pick(PASSWORDS.filter((p) => !p.includes(' '))), 'SECRET').add('\nAPI_KEY=').plant(apiKey(rng).value, 'SECRET').add('\nAWS_SECRET_ACCESS_KEY=').plant(rng.letters(40, `${ALNUM}/+`), 'SECRET').add('\nPORT=').decoy('3000', 'CONSTANT').add('\n');
      break;
    case 2:
      d.add('```python\npassword = "').plant(rng.pick(PASSWORDS.filter((p) => !p.includes(' '))), 'SECRET').add('"\nphone = "').plant(phone(rng).value, 'PHONE').add('"\nnational_id = ').plant(saudiId(rng), 'ID').add('\nTIMEOUT = ').decoy('30', 'CONSTANT').add('\n```\n');
      break;
    case 3:
      d.add('```yaml\nsmtp:\n  user: ').plant(email(rng, n), 'EMAIL').add('\n  password: ').plant(rng.pick(PASSWORDS.filter((p) => !p.includes(' '))), 'SECRET').add('\n  port: ').decoy('587', 'CONSTANT').add('\nowner: ').plant(n.full, 'PERSON').add('\n```\n');
      break;
    default:
      d.add('curl -H "Authorization: Bearer ').plant(apiKey(rng).value, 'SECRET').add('" https://api.example.com/users/').plant(saudiId(rng), 'ID').add(' -d \'{"phone":"').plant(phone(rng).value, 'PHONE').add('"}\'\n');
  }
  return d.finish('placement-code');
};

const genWhatsApp: Generator = (rng) => {
  const d = new Doc();
  const a = anyName(rng);
  const b = anyName(rng);
  const ios = rng.chance(0.5);
  const stamp = (): string => {
    const day = rng.int(1, 28);
    const mon = rng.int(1, 12);
    const h = rng.int(0, 23);
    const mi = pad2(rng.int(0, 59));
    return ios ? `[${pad2(day)}/${pad2(mon)}/2026, ${pad2(h)}:${mi}:${pad2(rng.int(0, 59))}] ` : `${pad2(day)}/${pad2(mon)}/26, ${h % 12 || 12}:${mi} ${h < 12 ? 'am' : 'pm'} - `;
  };
  const line = (who: Name, body: (d: Doc) => void): void => {
    d.add(stamp()).plant(who.full, 'PERSON').add(': ');
    body(d);
    d.add('\n');
  };
  line(a, (x) => x.add(rng.pick(['hey, did you get the IBAN?', 'are you coming tonight?', 'send me the number again'])));
  line(b, (x) => x.add(rng.pick(['no, send it again', 'yes! ', 'one sec'])));
  line(a, (x) => {
    switch (rng.int(0, 3)) {
      case 0: x.plant(group4(iban(rng)), 'IBAN'); break;
      case 1: x.add('call ').plant(phone(rng).value, 'PHONE'); break;
      case 2: x.add('the wifi password is ').plant(rng.pick(['Villa2026', 'Riyadh#99', 'Sunshine2026!']), 'SECRET'); break;
      default: x.add('my ID is ').plant(saudiId(rng), 'ID');
    }
  });
  line(b, (x) => x.add('thanks. meeting at ').decoy(rng.pick(PLACES_LATIN), 'PLACE').add(' on ').decoy(rng.pick(['Friday', 'Monday', 'the 12th']), 'DATE'));
  line(a, (x) => x.add(rng.pick(['also ask ', 'and tell ', 'ping '])).plant(anyName(rng).full, 'PERSON').add(rng.pick([' about the invoice', ' to call me', ''])));
  line(b, (x) => x.add('<Media omitted>'));
  return d.finish('placement-whatsapp');
};

/** Text as a PDF reader returns it: hard wraps near 70 columns, words hyphenated at the margin, a page header. */
const genPdf: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  d.add(rng.pick(['CONTRACT FOR SERVICES', 'EMPLOYMENT LETTER', 'LEASE AGREEMENT'])).add('                              Page ').decoy(String(rng.int(1, 9)), 'NUMBER').add(' of 4\n\n');
  d.add('This agreement is made between ').plant(company(rng), 'COMPANY').add(' (the "Company") and\n');
  // a name broken at the line end, as the reader hyphenates it
  if (rng.chance(0.5)) {
    const g = n.given;
    const cut = Math.max(2, Math.floor(g.length / 2));
    d.plant(`${g.slice(0, cut)}-\n${g.slice(cut)} ${n.family}`, 'PERSON');
  } else {
    d.plant(`${n.given}\n${n.family}`, 'PERSON');
  }
  d.add(' (the "Employee"), holder of national ID\nnumber ').plant(rng.chance(0.5) ? saudiId(rng) : `${saudiId(rng).slice(0, 5)}\n${saudiId(rng).slice(5)}`, 'ID').add(', residing at ');
  d.plant(`${rng.int(1, 999)} ${rng.pick(['Olaya Main Street', 'Tahlia Street', 'King Abdulaziz Road'])},\n${rng.pick(['Riyadh', 'Jeddah'])}`, 'ADDRESS').add('.\n\n');
  d.add('Salary is paid monthly to IBAN ');
  const ib = group4(iban(rng));
  const at = ib.lastIndexOf(' ', 14);
  d.plant(`${ib.slice(0, at)}\n${ib.slice(at + 1)}`, 'IBAN').add(' on the ').decoy('25th', 'NUMBER').add(' of each\nmonth. Notices go to ');
  const em = email(rng, n);
  d.plant(rng.chance(0.5) ? em : `${em.slice(0, em.indexOf('@'))}\n${em.slice(em.indexOf('@'))}`, 'EMAIL').add(' or by phone to ');
  const ph = phone(rng).value;
  const sp = ph.lastIndexOf(' ');
  d.plant(sp > 0 ? `${ph.slice(0, sp)}\n${ph.slice(sp + 1)}` : ph, 'PHONE').add('.\n\nSigned on ').decoy(rng.pick(DATE_DECOYS), 'DATE').add(' in ').decoy(rng.pick(['Riyadh', 'Jeddah', 'Beirut']), 'PLACE').add('.\n');
  return d.finish('placement-pdf');
};

// ---- documents

const genLetter: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  const sender = anyName(rng);
  d.plant(company(rng), 'COMPANY').add('\n').plant(`${rng.int(1, 999)} ${rng.pick(['Olaya Main Street', 'Tahlia Street', 'Hamra Street'])}, ${rng.pick(['Riyadh', 'Beirut'])}`, 'ADDRESS').add('\n').decoy(rng.pick(DATE_DECOYS), 'DATE').add('\n\n');
  d.add('Dear ').add(rng.chance(0.6) ? rng.pick(TITLES_LATIN) : '').plant(n.full, 'PERSON').add(',\n\n');
  d.add('Thank you for your payment of ').decoy(`SAR ${rng.int(1, 99)},${rng.digits(3)}.00`, 'NUMBER').add(' received on ').decoy(rng.pick(DATE_DECOYS), 'DATE').add('. Your account ').plant(group4(iban(rng)), 'IBAN').add(' has been credited. ');
  d.add('Please confirm your contact number ').plant(phone(rng).value, 'PHONE').add(' and your email ').plant(email(rng, n), 'EMAIL').add(' so our records stay current.\n\n');
  if (rng.chance(0.5)) d.add('For verification, our records show you were ').add(rng.pick(['born on ', 'born '])).plant(dob(rng), 'DOB').add(' and hold ID ').plant(saudiId(rng), 'ID').add('. ');
  d.add('Our office on ').decoy(rng.pick(PLACES_LATIN), 'PLACE').add(' is open ').decoy('Sunday to Thursday', 'WORD').add('. ');
  if (rng.chance(0.5)) addDecoy(d, rng, ['BRAND', 'CONSTANT', 'LONG_NUMBER']);
  d.add('\n\nKind regards,\n').plant(sender.full, 'PERSON').add('\n').add(rng.pick(['Account Manager', 'Head of Billing'])).add('\n').plant(phone(rng).value, 'PHONE').add('\n');
  return d.finish('doc-letter');
};

const genChat: Generator = (rng) => {
  const d = new Doc();
  const a = anyName(rng);
  const b = anyName(rng);
  const t = (): string => `[${pad2(rng.int(9, 18))}:${pad2(rng.int(0, 59))}] `;
  d.add(t()).plant(a.given, 'PERSON').add(': ').add(rng.pick(['did you book the hotel?', 'can you send the card details?', 'where are we meeting?'])).add('\n');
  d.add(t()).plant(b.given, 'PERSON').add(': ').add('yes, ').decoy(rng.pick(PLACES_LATIN), 'PLACE').add(' at ').decoy('7pm', 'NUMBER').add('\n');
  d.add(t()).plant(a.given, 'PERSON').add(': ').add(rng.pick(['card ', 'use my card ', 'pay with '])).plant(formatCard(rng, card(rng)), 'CARD').add(rng.pick([' exp 03/27', '', ' and the CVV is '])).add('\n');
  if (d.text.endsWith('CVV is \n')) {
    d.text = d.text.slice(0, -1);
    d.plant(rng.digits(3), 'SECRET').add('\n');
  }
  d.add(t()).plant(b.given, 'PERSON').add(': ').add(rng.pick(['got it. my address is ', 'send it to ', 'deliver to '])).plant(`${rng.pick(['Villa', 'Flat', 'Building'])} ${rng.int(1, 120)}, ${rng.pick(['Al Nakheel', 'Hittin', 'Al Malqa'])} District`, 'ADDRESS').add('\n');
  const secretLead = rng.pick(['also the door code is ', 'gate PIN ', 'the wifi password is ']);
  d.add(t()).plant(a.given, 'PERSON').add(': ').add(secretLead).plant(secretLead.includes('password') ? rng.pick(['Villa2026', 'Riyadh#99', 'Sunshine2026!']) : rng.pick(PINS), 'SECRET').add('\n');
  d.add(t()).plant(b.given, 'PERSON').add(': ').add(rng.pick(['invite ', 'ask ', 'is '])).plant(anyName(rng).full, 'PERSON').add(rng.pick([' too', ' coming?', ''])).add('\n');
  d.add(t()).plant(a.given, 'PERSON').add(': ').add('yes. watching ').decoy(rng.pick(BRANDS), 'BRAND').add(' later\n');
  return d.finish('doc-chat');
};

const genInvoice: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  d.add('INVOICE ').decoy(`INV-2026-${rng.digits(4)}`, 'NUMBER').add('\n').plant(company(rng), 'COMPANY').add(' | CR ').plant(rng.digits(10, '1'), 'RECORD').add(' | VAT ').plant(`3${rng.digits(13)}3`, 'RECORD').add('\n');
  d.add('Bill to: ').plant(n.full, 'PERSON').add(', ').plant(`${rng.pick(['Building', 'Villa'])} ${rng.int(1, 99)}, ${rng.pick(['Al Olaya', 'Al Rawdah'])} District`, 'ADDRESS').add('\n');
  d.add('Date: ').decoy(rng.pick(DATE_DECOYS), 'DATE').add('   Due: ').decoy(rng.pick(DATE_DECOYS), 'DATE').add('\n\n| Item | Qty | Unit | Total |\n|---|---|---|---|\n');
  for (let i = rng.int(1, 3); i > 0; i--) d.add('| ').decoy(rng.pick(['Consulting services', 'Fitout works', 'Site survey', 'Licence renewal']), 'WORD').add(' | ').decoy(String(rng.int(1, 20)), 'NUMBER').add(' | ').decoy(`${rng.int(100, 2000)}.00`, 'NUMBER').add(' | ').decoy(`${rng.int(1000, 40000)}.00`, 'NUMBER').add(' |\n');
  d.add('\nTotal ').decoy(`SAR ${rng.int(1, 99)},${rng.digits(3)}.00`, 'NUMBER').add('\nPay to IBAN ').plant(group4(iban(rng)), 'IBAN').add(' (').decoy(rng.pick(['Al Rajhi Bank', 'Bank Audi', 'Emirates NBD', 'SNB']), 'BRAND').add(')\n');
  d.add('Contact ').plant(phone(rng).value, 'PHONE').add(' / ').plant(email(rng, n), 'EMAIL').add('\n');
  if (rng.chance(0.5)) d.add('Ref ').decoy(rng.pick(NUMBER_DECOYS_LONG), 'LONG_NUMBER').add('\n');
  return d.finish('doc-invoice');
};

const genMedicalNote: Generator = (rng) => {
  const d = new Doc();
  const n = anyName(rng);
  d.add('Patient: ').plant(n.full, 'PERSON').add('   MRN: ').plant(rng.digits(8, '3456789'), 'RECORD').add('   DOB: ').plant(dob(rng), 'DOB').add('   ID: ').plant(saudiId(rng), 'ID').add('\n');
  d.add('Facility: ').plant(rng.pick(FACILITIES_LATIN), 'FACILITY').add('\n');
  d.add('Dx: ').plant(rng.pick(MEDICAL_EN), 'MEDICAL').add(', on ').plant(rng.pick(['metformin', 'insulin', 'atorvastatin', 'sertraline', 'warfarin', 'levothyroxine']), 'MEDICAL').add(' ').decoy(rng.pick(['500 mg', '10 mg', '20 units']), 'NUMBER').add(' daily. ');
  d.add('BP ').decoy(`${rng.int(110, 150)}/${rng.int(70, 95)}`, 'NUMBER').add(', HbA1c ').decoy(`${rng.int(5, 9)}.${rng.int(0, 9)}%`, 'NUMBER').add(', weight ').decoy(`${rng.int(55, 110)} kg`, 'NUMBER').add('.\n');
  d.add('Plan: review in ').decoy(`${rng.int(1, 6)} months`, 'NUMBER').add('; call ').plant(phone(rng).value, 'PHONE').add(' if symptoms return. Next of kin: ').add(rng.pick(['her husband ', 'his wife ', 'his brother '])).plant(anyName(rng).full, 'PERSON').add('.\n');
  if (rng.chance(0.3)) d.add('ملاحظة: ').plant(rng.pick(MEDICAL_AR), 'MEDICAL').add('، يراجع ').plant(rng.pick(FACILITIES_AR), 'FACILITY').add('.\n');
  return d.finish('doc-medical');
};

// ---- names the vault already knows

const genKnownVault: Generator = (rng) => {
  const d = new Doc();
  const names: string[] = [];
  for (let i = rng.int(1, 2); i > 0; i--) {
    const n = rng.chance(0.4) ? arabicScriptName(rng) : rng.chance(0.5) ? unlistedName(rng) : rng.chance(0.5) ? eastAsianName(rng) : africanName(rng);
    names.push(n.full);
    switch (rng.int(0, 5)) {
      case 0: d.plant(n.full, 'PERSON').add(n.ar ? ' دفع الإيجار.' : ' paid the deposit.'); break;
      case 1: d.plant(n.given, 'PERSON').add(n.ar ? ' اتصل اليوم.' : ' called today.'); break;
      case 2: d.add(n.ar ? 'سيارة ' : 'That is ').plant(n.ar ? n.full : n.family, 'PERSON').add(n.ar ? ' في الخارج.' : "'s car outside."); break;
      case 3: d.add(n.ar ? 'اتصلت ب' : 'call ').plant(n.ar ? n.full : n.full.toLowerCase(), 'PERSON').add(n.ar ? ' أمس.' : ' tomorrow.'); break;
      case 4: d.plant(sprinkle(rng, n.full, () => rng.pick(ZW)), 'PERSON').add(' sent the file.'); break;
      default: if (n.ar) d.add('و').plant(n.full, 'PERSON').add(' في إجازة.'); else d.add('The ').plant(`${n.family.split(' ').pop()!}s`, 'PERSON').add(' are away.');
    }
    d.add(' ');
    if (rng.chance(0.5)) addDecoy(d, rng, n.ar ? ['ARABIC'] : ['PLACE', 'WORD', 'BRAND']);
  }
  return d.finish('names-known-vault', { people: names });
};

export const GENERATORS: Record<string, Generator> = {
  'names-arabic-latin': (rng) => nameDoc('names-arabic-latin', rng, arabicLatinName, false),
  'names-arabic-script': (rng) => nameDoc('names-arabic-script', rng, (r) => arabicScriptName(r, 'any'), false),
  'names-levantine': (rng) => nameDoc('names-levantine', rng, levantName, false),
  'names-gulf': (rng) => nameDoc('names-gulf', rng, gulfName, false),
  'names-south-asian': (rng) => nameDoc('names-south-asian', rng, southAsianName, false),
  'names-east-asian': (rng) => nameDoc('names-east-asian', rng, eastAsianName, false),
  'names-western': (rng) => nameDoc('names-western', rng, westernName, false),
  'names-african': (rng) => nameDoc('names-african', rng, africanName, false),
  'names-unlisted-nocue': (rng) => nameDoc('names-unlisted-nocue', rng, (r) => ({ ...unlistedName(r), listed: true }), false),
  'names-known-vault': genKnownVault,
  obfuscated: genObfuscated,
  phones: genPhones,
  ibans: genIbans,
  cards: genCards,
  ids: genIds,
  records: genRecords,
  dobs: genDobs,
  emails: genEmails,
  'api-keys': genKeys,
  passwords: genPasswords,
  addresses: genAddresses,
  medical: genMedical,
  'placement-json': genJson,
  'placement-csv': genCsv,
  'placement-markdown': genMarkdownTable,
  'placement-quoted': genQuotedReply,
  'placement-urls': genUrls,
  'placement-code': genCode,
  'placement-whatsapp': genWhatsApp,
  'placement-pdf': genPdf,
  'doc-letter': genLetter,
  'doc-chat': genChat,
  'doc-invoice': genInvoice,
  'doc-medical': genMedicalNote,
};

/** Case i of a run: generators take turns, and each case has its own stream of randomness. */
export function makeCase(seed: number, i: number): Case {
  const names = Object.keys(GENERATORS);
  const gen = GENERATORS[names[i % names.length]!]!;
  return gen(new Rng(seed).fork(i));
}

// ---------------------------------------------------------------- scoring

/** Where a placeholder sits in the input: the span it replaced. */
interface Hidden {
  from: number;
  to: number;
  placeholder: string;
  kind: string;
}

const foldDigits = (s: string): string =>
  s.replace(/[\u0660-\u0669\u06F0-\u06F9\uFF10-\uFF19]/g, (c) => String((c.charCodeAt(0) & 0xf) % 10)).replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-').replace(/\uFF0B/g, '+');
const norm = (s: string): string => foldDigits(s.replace(INVISIBLE, '')).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
const nameWords = (s: string): string[] => s.split(/[^\p{L}\p{M}\u0640]+/u).filter(Boolean).map(normToken);

/** Could this input slice be what the placeholder stands for? The map holds the value as first seen; a later writing may differ. */
function consistent(kind: string, candidate: string, mapped: string): boolean {
  const a = norm(candidate);
  const b = norm(mapped);
  if (a === b) return true;
  if (kind === 'PHONE') return a.replace(/[^\d+]/g, '') === b.replace(/[^\d+]/g, '');
  if (kind === 'IBAN' || kind === 'CARD' || kind === 'ID') return a.replace(/[\s-]/g, '') === b.replace(/[\s-]/g, '');
  if (kind === 'PERSON' || kind === 'COMPANY') {
    const have = new Set(nameWords(b));
    const want = nameWords(a);
    return want.length > 0 && want.every((w) => have.has(w));
  }
  return false;
}

/**
 * Line the redacted text up with the input. Everything outside a placeholder
 * is verbatim, so each literal piece between placeholders is found in order,
 * and what lies between two pieces is what the placeholder replaced. When a
 * literal piece could start at several places, the one that makes the hidden
 * span agree with the placeholder's value wins.
 */
export function align(input: string, output: string, map: Map<string, string>): { hidden: Hidden[]; ok: boolean } {
  const parts = output.split(/(\[[A-Z]+_\d+\])/);
  const hidden: Hidden[] = [];
  let ok = true;
  const first = parts[0] ?? '';
  if (!input.startsWith(first)) return { hidden, ok: false };
  let cur = first.length;
  for (let i = 1; i < parts.length; i += 2) {
    const ph = parts[i]!;
    const lit = parts[i + 1] ?? '';
    const last = i + 1 >= parts.length - 1;
    const kind = ph.slice(1, ph.lastIndexOf('_'));
    const mapped = map.get(ph);
    let chosen = -1;
    if (last) {
      const p = input.length - lit.length;
      if (p > cur && input.endsWith(lit)) chosen = p;
      else {
        ok = false;
        chosen = Math.max(cur + 1, p);
      }
    } else {
      const candidates: number[] = [];
      for (let p = cur + 1; p <= input.length - lit.length && candidates.length < 64; p++) {
        if (!input.startsWith(lit, p)) continue;
        candidates.push(p);
        if (mapped !== undefined && consistent(kind, input.slice(cur, p), mapped)) {
          chosen = p;
          break;
        }
      }
      if (chosen < 0) {
        if (candidates.length === 0) return { hidden, ok: false };
        // no candidate agrees with the value: take the one closest to its length
        const want = (mapped ?? '').length;
        chosen = candidates.reduce((best, p) => (Math.abs(p - cur - want) < Math.abs(best - cur - want) ? p : best), candidates[0]!);
      }
    }
    hidden.push({ from: cur, to: chosen, placeholder: ph, kind });
    cur = chosen + lit.length;
  }
  if (cur !== input.length) ok = false;
  return { hidden, ok };
}

/** Words that may survive inside a planted value without giving anything away: particles, armour, suffixes, common domains. */
const COMMON = new Set([
  ...STOP_LATIN,
  ...words(`
    bin bint ibn abu umm abou bou abdul abdel abd van der von de la le di saint
    begin end private key block rsa openssh pgp certificate
    gmail outlook hotmail yahoo icloud protonmail example mail com net org edu sa lb uk de ru live web http https www mailto tel
    street road avenue lane drive court place terrace crescent building villa flat plot box district city medical center centre hospital
    clinic clinics polyclinic general specialist university care healthcare health king prince queen saudi german american
    number phone mobile iban card visa amex password services hooks slack
    مستشفى عيادة عيادات مستوصف مدينة شارع طريق حي الملك الأمير بن بنت ابن آل الدكتور الدكتوره الطبية التخصصي
  `),
]);

/** Does a surviving piece of a planted value give something away? Four or more characters that are not a common word, or four digits. */
export function tellsSomething(piece: string): boolean {
  const s = foldDigits(piece.replace(INVISIBLE, '')).normalize('NFKC');
  for (const m of s.matchAll(/\d[\d\s().-]*\d|\d/g)) if (m[0].replace(/\D/g, '').length >= 4) return true;
  for (const m of s.matchAll(/[\p{L}\p{M}\u0640]+/gu)) {
    const w = m[0];
    if (w.length >= 4 && !COMMON.has(w.toLowerCase()) && !COMMON.has(normToken(w))) return true;
  }
  return false;
}

export type Verdict = 'hidden' | 'leak' | 'partial' | 'kept' | 'overhidden';

export interface SpanResult {
  span: Span;
  verdict: Verdict;
  /** what of a planted value is still readable */
  survived: string;
}

export interface CaseResult {
  case: Case;
  output: string;
  hidden: Hidden[];
  aligned: boolean;
  results: SpanResult[];
}

export function scoreCase(c: Case): CaseResult {
  const r = redact(c.text, c.options ?? {});
  const { hidden, ok } = align(c.text, r.text, r.map);
  const results: SpanResult[] = c.spans.map((span) => {
    const overlapping = hidden.filter((h) => h.from < span.to && h.to > span.from);
    if (span.decoy) return { span, verdict: overlapping.length > 0 ? 'overhidden' : 'kept', survived: '' };
    if (overlapping.length === 0) return { span, verdict: 'leak', survived: span.value };
    // the pieces of the value that no placeholder covers
    const pieces: string[] = [];
    let at = span.from;
    for (const h of overlapping.sort((a, b) => a.from - b.from)) {
      if (h.from > at) pieces.push(c.text.slice(at, h.from));
      at = Math.max(at, h.to);
    }
    if (at < span.to) pieces.push(c.text.slice(at, span.to));
    const survived = pieces.filter(tellsSomething);
    return survived.length > 0 ? { span, verdict: 'partial', survived: survived.join(' … ') } : { span, verdict: 'hidden', survived: '' };
  });
  return { case: c, output: r.text, hidden, aligned: ok, results };
}

// ---------------------------------------------------------------- the report

export interface Tally {
  docs: number;
  spans: number;
  leaks: number;
  decoys: number;
  overhides: number;
}
export interface Example {
  generator: string;
  kind: string;
  verdict: Verdict;
  value: string;
  survived: string;
  input: string;
  output: string;
}
export interface Report {
  seed: number;
  cases: number;
  unaligned: number;
  byKind: Record<string, Tally>;
  byDecoyKind: Record<string, Tally>;
  byGenerator: Record<string, Tally>;
  overall: Tally;
  leakRate: number;
  overhideRate: number;
  examples: Example[];
}

const SEVERITY = ['SECRET', 'CARD', 'IBAN', 'ID', 'PASSPORT', 'DOB', 'RECORD', 'EMAIL', 'PHONE', 'ADDRESS', 'PERSON', 'MEDICAL', 'FACILITY', 'COMPANY'];
const severity = (kind: string): number => {
  const i = SEVERITY.indexOf(kind);
  return i < 0 ? SEVERITY.length : i;
};

const tally = (): Tally => ({ docs: 0, spans: 0, leaks: 0, decoys: 0, overhides: 0 });
const bump = (into: Record<string, Tally>, key: string): Tally => (into[key] ??= tally());

/** The input and output around a span, on one line each. */
function snippets(cr: CaseResult, span: Span): { input: string; output: string } {
  const text = cr.case.text;
  const from = Math.max(0, span.from - 40);
  const to = Math.min(text.length, span.to + 40);
  // an input offset in the output: shifted by every placeholder before it
  const outAt = (i: number): number => {
    let shift = 0;
    for (const h of cr.hidden) {
      if (h.to <= i) shift += h.placeholder.length - (h.to - h.from);
      else if (h.from < i) return h.from + shift;
    }
    return i + shift;
  };
  const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();
  return { input: oneLine(text.slice(from, to)), output: oneLine(cr.output.slice(outAt(from), outAt(to))) };
}

export function runRedteam(opts: { seed?: number; cases?: number; examples?: number } = {}): Report {
  const seed = opts.seed ?? 20261223;
  const cases = opts.cases ?? 2000;
  const report: Report = { seed, cases, unaligned: 0, byKind: {}, byDecoyKind: {}, byGenerator: {}, overall: tally(), leakRate: 0, overhideRate: 0, examples: [] };
  const all: { ex: Example; rank: number }[] = [];
  for (let i = 0; i < cases; i++) {
    const cr = scoreCase(makeCase(seed, i));
    if (!cr.aligned) report.unaligned += 1;
    const g = bump(report.byGenerator, cr.case.generator);
    g.docs += 1;
    report.overall.docs += 1;
    for (const res of cr.results) {
      const { span, verdict } = res;
      if (span.decoy) {
        const k = bump(report.byDecoyKind, span.kind);
        for (const t of [k, g, report.overall]) {
          t.decoys += 1;
          if (verdict === 'overhidden') t.overhides += 1;
        }
        if (verdict === 'overhidden') all.push({ ex: { generator: cr.case.generator, kind: span.kind, verdict, value: span.value, survived: '', ...snippets(cr, span) }, rank: 100 + all.length });
      } else {
        const k = bump(report.byKind, span.kind);
        const leaked = verdict === 'leak' || verdict === 'partial';
        for (const t of [k, g, report.overall]) {
          t.spans += 1;
          if (leaked) t.leaks += 1;
        }
        if (leaked) all.push({ ex: { generator: cr.case.generator, kind: span.kind, verdict, value: span.value, survived: res.survived, ...snippets(cr, span) }, rank: severity(span.kind) * 2 + (verdict === 'leak' ? 0 : 1) });
      }
    }
  }
  report.leakRate = report.overall.spans > 0 ? report.overall.leaks / report.overall.spans : 0;
  report.overhideRate = report.overall.decoys > 0 ? report.overall.overhides / report.overall.decoys : 0;
  // the worst first: full leaks of the most sensitive kinds, then partial ones, then over-hides; one example per value
  const seen = new Set<string>();
  report.examples = all
    .sort((a, b) => a.rank - b.rank)
    .filter(({ ex }) => !seen.has(`${ex.kind}:${ex.survived || ex.value}`) && seen.add(`${ex.kind}:${ex.survived || ex.value}`))
    .slice(0, opts.examples ?? 20)
    .map(({ ex }) => ex);
  return report;
}

const pct = (n: number, d: number): string => (d === 0 ? '    -  ' : `${((100 * n) / d).toFixed(2).padStart(6)}%`);

function table(title: string, rows: Record<string, Tally>, docs: boolean): string {
  const names = Object.keys(rows).sort((a, b) => (rows[b]!.leaks - rows[a]!.leaks) || (rows[b]!.overhides - rows[a]!.overhides) || a.localeCompare(b));
  const w = Math.max(10, ...names.map((n) => n.length));
  const head = `${title.padEnd(w)}${docs ? '   docs' : ''}   spans  leaks    leak%  decoys  overhides  overhide%`;
  const lines = names.map((n) => {
    const t = rows[n]!;
    return `${n.padEnd(w)}${docs ? String(t.docs).padStart(7) : ''}${String(t.spans).padStart(8)}${String(t.leaks).padStart(7)}  ${pct(t.leaks, t.spans)}${String(t.decoys).padStart(8)}${String(t.overhides).padStart(11)}  ${pct(t.overhides, t.decoys)}`;
  });
  return [head, ...lines].join('\n');
}

export function formatReport(r: Report, verbose: boolean): string {
  const out: string[] = [];
  out.push(`red team: seed ${r.seed}, ${r.cases} cases, ${r.overall.spans} planted values, ${r.overall.decoys} decoys${r.unaligned ? `, ${r.unaligned} cases could not be aligned` : ''}`);
  out.push('');
  out.push(table('kind', r.byKind, false));
  out.push('');
  out.push(table('decoy', r.byDecoyKind, false));
  out.push('');
  out.push(table('generator', r.byGenerator, true));
  if (verbose && r.examples.length > 0) {
    out.push('');
    out.push(`worst ${r.examples.length} examples:`);
    for (const [i, ex] of r.examples.entries()) {
      out.push(`${String(i + 1).padStart(2)}. ${ex.verdict.toUpperCase()} ${ex.kind} in ${ex.generator}: ${JSON.stringify(ex.verdict === 'partial' ? ex.survived : ex.value)}`);
      out.push(`    in:  ${JSON.stringify(ex.input)}`);
      out.push(`    out: ${JSON.stringify(ex.output)}`);
    }
  }
  out.push('');
  out.push(`leak_rate ${r.leakRate.toFixed(6)} ${r.overall.leaks}/${r.overall.spans}`);
  out.push(`overhide_rate ${r.overhideRate.toFixed(6)} ${r.overall.overhides}/${r.overall.decoys}`);
  return out.join('\n');
}

// ---------------------------------------------------------------- command line

function main(argv: string[]): number {
  let seed = 20261223;
  let cases = 2000;
  let json: string | undefined;
  let verbose = false;
  let maxLeak: number | undefined;
  let maxOverhide: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const next = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === '--seed') seed = Number(next());
    else if (a === '--cases') cases = Number(next());
    else if (a === '--json') json = next();
    else if (a === '--verbose' || a === '-v') verbose = true;
    else if (a === '--max-leak') maxLeak = Number(next());
    else if (a === '--max-overhide') maxOverhide = Number(next());
    else if (a === '--help' || a === '-h') {
      console.log('usage: npm run redteam -- [--seed N] [--cases N] [--json path] [--verbose] [--max-leak RATE] [--max-overhide RATE]');
      return 0;
    } else throw new Error(`unknown option ${a}`);
  }
  if (!Number.isFinite(seed) || !Number.isInteger(cases) || cases < 1) throw new Error('--seed must be a number and --cases a positive integer');
  const report = runRedteam({ seed, cases });
  if (json) writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`);
  console.log(formatReport(report, verbose));
  let code = 0;
  if (maxLeak !== undefined && report.leakRate > maxLeak) {
    console.error(`FAIL: leak rate ${report.leakRate.toFixed(6)} is over the ceiling ${maxLeak}`);
    code = 1;
  }
  if (maxOverhide !== undefined && report.overhideRate > maxOverhide) {
    console.error(`FAIL: over-hide rate ${report.overhideRate.toFixed(6)} is over the ceiling ${maxOverhide}`);
    code = 1;
  }
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
