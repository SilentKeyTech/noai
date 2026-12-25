/** Names in Cyrillic, Hindi, Bengali, Urdu, Chinese, Japanese and Korean, and ordinary sentences that must stay readable. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { redact, redactAll, rehydrate } from '../src/redact.ts';

/** The name is in braces. */
const NAMES = [
  'Позвоните {Марии} завтра.', 'Договор подписала {Елена Николаевна Соколова}.', 'Заявка {Роману Орлову} одобрена.', 'Напиши {Дмитрию Белову} сегодня.', 'Телефон {Оксаны Шевченко} не отвечает.',
  '{रोहन शर्मा} का कार्ड ब्लॉक है।', 'यह फाइल {स्नेहा गुप्ता} को भेज दो।', '{पूजा} ने फोन किया।', 'श्री {विजय} आज आएंगे।',
  '{রহিম উদ্দিনের} আবেদন অনুমোদন করুন।',
  '{عثمان خان} کا کارڈ بلاک ہو گیا ہے۔', 'یہ فائل {شگفتہ پروین} کو بھیج دیں۔', '{زینب} نے ای میل بھیجی ہے۔',
  '{陈伟}的贷款申请已经提交。', '请把文件发给{王小明}。', '麻烦帮我查一下{林雅婷}上个月的账单。', '請核對{吳世傑}的資料。', '{欧阳娜娜}今天来过。', '{伊丽莎白·史密斯}的签证到期了。',
  '{田中太郎}さんから電話がありました。', '{山田花子}の口座を確認してください。', '{김민준} 고객님의 신청을 확인해 주세요.', '{박지훈}에게 이메일을 보내세요.',
];
const PLAIN = [
  'Банк России повысил ключевую ставку.', 'Вера в успех проекта велика.', 'Филиал в Казани закрыт на ремонт.', 'Московский офис переезжает.', 'Нужно перенести задачу в Jira до мая.',
  'ब्याज दर की सीमा बढ़ा दी गई है।', 'आशा है कि आप ठीक हैं।', 'गांधी नगर शाखा का पता बताओ।', 'सोना और चांदी के दाम बढ़े।',
  'নতুন সুদের হার কত?', 'ঢাকা শাখা আগামীকাল বন্ধ থাকবে।',
  'امید ہے آپ خیریت سے ہوں گے۔', 'قرض کی منظوری کل تک ہو جائے گی۔', 'نئی برانچ فیصل آباد میں کھلے گی۔',
  '请提高本月的贷款利率。', '高级经理会议改到下周一。', '周五之前提交季度报告。', '许多客户没有收到短信。', '谢谢您的耐心等待。', '黄金价格今天上涨。', '金额已经更新，请查收。', '万一卡丢失，请立即挂失。',
  '東京支店の会議は明日です。', '新しい金利を確認してください。', '이번 주 대출 이자율을 확인해 주세요.', '정기 예금 상품을 안내해 주세요.',
];

describe('names in other scripts', () => {
  it('hides a name and nothing beside it, and puts it back as written', () => {
    for (const s of NAMES) {
      const text = s.replace(/[{}]/g, '');
      const r = redact(text);
      assert.equal(r.text, s.replace(/\{.*\}/, '[PERSON_1]'));
      assert.equal(rehydrate(r.text, r.map), text);
    }
  });

  it('leaves ordinary sentences as they are', () => {
    for (const s of PLAIN) assert.equal(redact(s).text, s);
  });

  it('knows a person again in another text, bent, shortened or with nothing around the name', () => {
    assert.deepEqual(redactAll(['Роман Орлов звонил.', 'Перезвоните Орлову.']).texts, ['[PERSON_1] звонил.', 'Перезвоните [PERSON_1].']);
    assert.deepEqual(redactAll(['请把文件发给王小明。', '备注：王小明'].map((s) => s)).texts, ['请把文件发给[PERSON_1]。', '备注：[PERSON_1]']);
  });

  it('reads Arabic beside another script', () => {
    const t = redact('اتصل محمد العتيبي أمس.\nعثمان خان کا کارڈ بلاک ہو گیا ہے۔\nПозвоните Марии.').text;
    assert.ok(!/العتيبي|عثمان|Марии/.test(t), t);
    assert.ok(/اتصل/.test(t) && /کارڈ بلاک/.test(t), t);
  });

  it('hides a listed Chinese name inside a sentence', () => {
    assert.ok(!redact('昨天龙傲天来过', { people: ['龙傲天'] }).text.includes('龙傲天'));
  });
});
