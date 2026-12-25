/**
 * Writes src/names-scripts.ts, the name lists for Cyrillic, Hindi, Bengali,
 * Urdu, Chinese, Japanese and Korean, from open sources only:
 *
 *  - Wikidata (CC0): labels of items that are a given name (Q12308941,
 *    Q11879590, Q3409032, Q202444) or a family name (Q101352), one row a label,
 *    "label"@language, as query.wikidata.org returns them in TSV;
 *  - Faker for Python (MIT): its person lists, as JSON { locale: { given, family } };
 *  - jieba (MIT): its dictionary, for the everyday words of Chinese and for how
 *    often a character is used in first names;
 *  - scripts/names-own.ts: compiled by hand for NOAI.
 *
 * Lists taken from leaked records are never used, whatever their licence.
 *
 * Everyday words are taken out of the lists here with word frequency files
 * (one word a line, most used first), which are read and not copied.
 *
 *   node scripts/build-names.ts <folder>
 *     faker.json, jieba.txt, wikidata/*.tsv, common/{ru,hi,bn,ko,ja}.txt
 */
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OWN } from './names-own.ts';

const dir = process.argv[2];
if (!dir) throw new Error('Which folder are the sources in?');
const read = (f: string): Promise<string> => readFile(join(dir, f), 'utf8');
const split = (s: string): string[] => s.trim().split(/\s+/);

const faker = JSON.parse(await read('faker.json')) as Record<string, { given: string[]; family: string[] }>;
/** How many Wikidata items carry a label: a name many items share is a name in many places. */
const wiki = { given: new Map<string, Map<string, number>>(), family: new Map<string, Map<string, number>>() };
for (const f of await readdir(join(dir, 'wikidata'))) {
  const kind = f.startsWith('given') ? wiki.given : wiki.family;
  for (const line of (await read(join('wikidata', f))).split('\n')) {
    const m = /^"(.*)"@([\w-]+)$/.exec(line.trim());
    if (!m) continue;
    const at = kind.get(m[2]!) ?? new Map<string, number>();
    kind.set(m[2]!, at);
    const label = m[1]!.normalize('NFC').replace(/\s*[（(].*$/, '');
    at.set(label, (at.get(label) ?? 0) + 1);
  }
}
const labels = (kind: 'given' | 'family', langs: string[], shape: RegExp): string[] => langs.flatMap((l) => [...(wiki[kind].get(l)?.keys() ?? [])]).filter((w) => shape.test(w));
const common = async (lang: string, top = 1e9): Promise<Set<string>> => new Set((await read(`common/${lang}.txt`)).split('\n').slice(0, top).map((w) => w.trim().normalize('NFC')));

const out: string[] = [];
const emit = (name: string, about: string, words: Iterable<string>, glue = ' '): void => {
  const list = [...new Set(words)].filter(Boolean).sort((a, b) => (a < b ? -1 : 1));
  const lines: string[] = [];
  let line = '';
  for (const w of list) {
    if (line.length + w.length > 180) {
      lines.push(line);
      line = '';
    }
    line += (line ? glue : '') + w;
  }
  if (line) lines.push(line);
  out.push(`/** ${about} */\nexport const ${name} = \`\n${lines.join('\n')}\n\`;\n`);
  console.log(name.padEnd(24), String(list.length));
};
const minus = (words: string[], ...without: Set<string>[]): string[] => words.filter((w) => !without.some((s) => s.has(w)));

// ---- Cyrillic
const ruWords = await common('ru');
const ukWords = await common('uk');
const cyr = /^\p{Lu}[\p{Script=Cyrillic}’'ʼ]{2,}$/u;
const lower = (w: string): string => w.toLowerCase();
const sureRu = [...split(OWN.cyrillicGiven), ...faker.ru_RU!.given, ...faker.uk_UA!.given].map(lower);
emit('CYRILLIC_GIVEN', 'First names of Russia, Ukraine and the Caucasus and Central Asia, in small letters', [...sureRu, ...minus(labels('given', ['ru', 'uk'], cyr).filter((w) => w.length >= 4).map(lower), ruWords, ukWords)]);
emit('CYRILLIC_FAMILY', 'Common family names', minus([...faker.ru_RU!.family, ...faker.uk_UA!.family].map(lower), ruWords));

// ---- Hindi, Bengali, Urdu
const hiWords = await common('hi');
const deva = /^[\u0900-\u0963\u0971-\u097F]{3,}$/;
emit('HINDI_GIVEN', 'First names of India and Nepal in Devanagari', [...split(OWN.hindiGiven), ...minus([...faker.hi_IN!.given, ...faker.mr_IN!.given, ...faker.ne_NP!.given, ...labels('given', ['hi'], deva)].filter((w) => deva.test(w)), hiWords)]);
emit('HINDI_FAMILY', 'Family names of India and Nepal in Devanagari', [...split(OWN.hindiFamily), ...minus([...faker.hi_IN!.family, ...faker.mr_IN!.family, ...faker.ne_NP!.family, ...labels('family', ['hi'], deva)].filter((w) => deva.test(w)), hiWords)]);
const bnWords = await common('bn');
const beng = /^[\u0980-\u09E3]{3,}$/;
emit('BENGALI_GIVEN', 'First names of Bangladesh and West Bengal', [...split(OWN.bengaliGiven), ...minus([...faker.bn_BD!.given, ...labels('given', ['bn'], beng)].filter((w) => beng.test(w)), bnWords)]);
emit('BENGALI_FAMILY', 'Family names of Bangladesh and West Bengal', [...split(OWN.bengaliFamily), ...minus([...faker.bn_BD!.family, ...labels('family', ['bn'], beng)].filter((w) => beng.test(w)), bnWords)]);
const urdu = /^[\u0621-\u06D3]{3,}$/;
emit('URDU_GIVEN', 'First names of Pakistan in Urdu', [...split(OWN.urduGiven), ...labels('given', ['ur'], urdu)]);
emit('URDU_FAMILY', 'Family names of Pakistan in Urdu', [...split(OWN.urduFamily), ...labels('family', ['ur'], urdu)]);

// ---- Chinese
const surnameChars = new Set([...faker.zh_CN!.family, ...faker.zh_TW!.family].filter((w) => [...w].length === 1));
/** Surnames so rare as one, and so common as a word, that they cost more than they find. */
for (const c of '一东丛和后国从来能由过在有于仰候别况利前勾印双口向哈员啜回堵多大夙奈字官定宦宰家容寸尉左已市库应开弓归心忻恽戈所才抗折支敖斐时明是普晁暴曾望木朝未本权束来松果桓步母比毋水求沃法泥海淳清湛滑火烛然牧理生用由甲申益盍直相眭督矫砀示种称空竺笪管籍糜红经罕羿老能自臧舍良计訾论诗诸谈赏车载辛辟迟通逄途造遇邰郁部都酆里鉴钮铎门问阙阴阚陶随隆难雍靖鞠须顺颛飞首香驷高鬼鱼麴默鼓齐龙') if (!'东于左曾时明陶高齐龙管辛车靖'.includes(c)) surnameChars.delete(c);
for (const c of '但位原古干平强应應成战戰智植漆满玉皮盖盘粘索練练豆边那连連信敬储儲辜何席帅師师班修常公但衣米石白查') if (!'何常石白'.includes(c)) surnameChars.delete(c);
const compound = new Set([...faker.zh_CN!.family, ...faker.zh_TW!.family, ...split('欧阳 司马 上官 诸葛 东方 皇甫 尉迟 公孙 慕容 令狐 司徒 夏侯 端木 轩辕 南宫 歐陽 諸葛 司馬 東方 尉遲 公孫 軒轅 南宮')].filter((w) => [...w].length === 2 && /^\p{Script=Han}+$/u.test(w)));
const used = new Map<string, number>();
const zhWords: string[] = [];
/** People the dictionary knows by name. Everything else it tags as a name and uses often is a word too: 谢谢, 张贴, 高峰. */
const PEOPLE = new Set(split('姚明 王平 王明 张宁 李俊 李娜 李强 李铁 李鹏 李珊 李渊 李白 孙权 孙策 杨锐 杨维 黄忠 陈云 陈毅 赵云 马超 林彪 彭真 康生 郑和 刘翔 刘备 刘邦 刘裕 刘基 周瑜 周庄 张飞 张衡 张骞 朱德 朱熹 朱温 杜甫 吴仪 曹操 曹禺 雷锋 韩信 韩愈 鲁迅 萧萧 江青 苏轼 苏秦 董卓 吕布 袁绍 魏巍'));
for (const line of (await read('jieba.txt')).split('\n')) {
  const [w, n, tag] = line.split(' ');
  if (!w || !/^\p{Script=Han}{2,4}$/u.test(w)) continue;
  if (tag === 'nr' && w.length === 2 && Number(n) >= 40 && surnameChars.has(w[0]!) && !PEOPLE.has(w)) zhWords.push(w);
  else if (tag === 'nr') {
    if (surnameChars.has(w[0]!) && w.length <= 3) for (const c of w.slice(1)) used.set(c, (used.get(c) ?? 0) + 1);
  } else if (Number(n) >= (w.length === 2 ? 5 : 30) && !tag?.startsWith('nr') && [...w].some((c) => surnameChars.has(c))) zhWords.push(w);
}
for (const w of [...faker.zh_CN!.given, ...faker.zh_TW!.given]) for (const c of w) used.set(c, (used.get(c) ?? 0) + 60);
const tw = labels('given', ['zh-hant', 'zh'], /^\p{Script=Han}{2}$/u);
for (const w of tw) for (const c of w) used.set(c, (used.get(c) ?? 0) + 2);
emit('CHINESE_SURNAMES', 'One-character family names, simplified and traditional', [[...surnameChars].sort().join('')]);
emit('CHINESE_COMPOUND', 'Two-character family names', compound);
for (const c of '之于的了是在您你我他她它们們这這那不吗嗎呢啊吧就都也很被把将將从從到请請可以时時前后後口度未始开開提查发發办辦收过過前需要该該会會有没沒无無为為与與及或等更已还還再又最每各本只') used.delete(c);
const tiers = [150, 90, 60, 40, 25, 15, 9, 5, 3];
const chars = tiers.map((n, i) => [...used].filter(([, k]) => k >= n && (i === 0 || k < tiers[i - 1]!)).map(([c]) => c).sort().join(''));
out.push(`/** Characters used in first names, in nine groups, the most used first */\nexport const CHINESE_GIVEN_CHARS =\n  '${chars.join(' ')}';\n`);
console.log('CHINESE_GIVEN_CHARS'.padEnd(24), chars.map((c) => c.length).join(' '));
const sound = new Map<string, number>();
for (const w of labels('given', ['zh', 'zh-hans', 'zh-hant'], /^\p{Script=Han}{3,8}$/u)) for (const c of w) sound.set(c, (sound.get(c) ?? 0) + 1);
out.push(`/** Characters that spell out foreign names by their sound */\nexport const CHINESE_TRANSLITERATED =\n  '${[...sound].filter(([, n]) => n >= 8).map(([c]) => c).sort().join('')}';\n`);
out.push(`/** Everyday words with a family name's character in them, so 高 in 提高 is not read as Mr Gao */\nexport const CHINESE_WORDS =\n  '${zhWords.sort().join(' ')}';\n`);
console.log('CHINESE_WORDS'.padEnd(24), String(zhWords.length));

// ---- Japanese and Korean
const jaWords = await common('ja');
const kanji = /^(?:\p{Script=Han}|々|ヶ|ノ)+$/u;
emit('JAPANESE_FAMILY', 'Family names in kanji', [...new Set([...faker.ja_JP!.family.filter((w) => kanji.test(w) && w.length >= 2), ...minus(labels('family', ['ja'], /^[\p{Script=Han}々ヶノ]{2,4}$/u).filter((w) => kanji.test(w)), jaWords)])]);
emit('JAPANESE_GIVEN', 'First names in kanji and hiragana', minus([...faker.ja_JP!.given, ...labels('given', ['ja'], /^(?:[\p{Script=Han}々]{1,3}|\p{Script=Hiragana}{2,4}|[\p{Script=Han}]{1,2}\p{Script=Hiragana}{1,2})$/u)].filter((w) => !/^\p{Script=Katakana}+$/u.test(w)), jaWords));
const koWords = await common('ko');
emit('KOREAN_GIVEN', 'First names of two syllables', [...faker.ko_KR!.given, ...minus(labels('given', ['ko'], /^\p{Script=Hangul}{2}$/u), koWords)]);

await writeFile(
  new URL('../src/names-scripts.ts', import.meta.url),
  `/**\n * Names in Cyrillic, Devanagari, Bengali, Urdu, Chinese, Japanese and Korean,\n * for script-names.ts. Written by scripts/build-names.ts from Wikidata (CC0),\n * Faker (MIT), jieba (MIT) and scripts/names-own.ts. Do not edit; see NOTICE.\n */\n${out.join('')}`,
);
