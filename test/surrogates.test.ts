/**
 * Realistic stand-ins in place of bracket placeholders (src/surrogates.ts).
 * Each test is one claim: a stand-in is drawn from the vault's key and from
 * nothing else, has the shape and script of the value it replaces, never
 * equals anything real, and the real value comes back however the model
 * wrote the stand-in. No network.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { disclose, forwardChat, type GateConfig, type GatewayConfig, type Transport } from '../src/gate.ts';
import { revealOnly } from '../src/mcp.ts';
import { GIVEN_ARABIC_GROUPS, GIVEN_LATIN_GROUPS, normToken } from '../src/names.ts';
import { SYSTEM, SYSTEM_SURROGATES } from '../src/prompt.ts';
import { redact, redactAll, rehydrate, StreamRehydrator } from '../src/redact.ts';
import { KeyedSurrogates, surrogateKey, surrogatesFor, withSurrogates } from '../src/surrogates.ts';
import { createVault, type OpenVault } from '../src/vault.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
async function vault(): Promise<OpenVault> {
  const root = await mkdtemp(join(tmpdir(), 'noai-surrogates-'));
  dirs.push(root);
  return createVault(root, 'a passphrase used only by this test');
}

const KEY = Buffer.alloc(32, 7);
const maker = (): KeyedSurrogates => new KeyedSurrogates(KEY);
const ARABIC = /[\u0600-\u06FF]/;
const BRACKET = /\[[A-Z]+_\d+\]/;

/** Redact one text with stand-ins and give back the text and the one stand-in of a kind. */
function one(text: string, kind: string, s = maker()) {
  const r = redact(text, { surrogates: s });
  const stands = [...r.labels].filter(([, l]) => l.startsWith(`[${kind}_`)).map(([k]) => k);
  assert.ok(stands.length >= 1, `no ${kind} stand-in in ${r.text}`);
  return { r, full: [...r.labels].find(([, l]) => l === `[${kind}_1]`)![0] };
}

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return sum % 10 === 0;
}

describe('stand-ins are drawn from a key', () => {
  const TEXT = 'My brother Sami Haddad, sami@haddad.example, +966 55 123 4567, IBAN SA03 8000 0000 6080 1016 7519, born 12/03/1985.';

  it('the same key gives the same stand-ins every time, and another key gives others', () => {
    const a = redact(TEXT, { surrogates: new KeyedSurrogates(KEY) });
    const b = redact(TEXT, { surrogates: new KeyedSurrogates(Buffer.from(KEY)) });
    const c = redact(TEXT, { surrogates: new KeyedSurrogates(Buffer.alloc(32, 9)) });
    assert.equal(a.text, b.text);
    assert.notEqual(a.text, c.text);
    assert.ok(!BRACKET.test(a.text), `brackets left in ${a.text}`);
    assert.equal(rehydrate(a.text, a.map), TEXT);
    assert.equal(rehydrate(c.text, c.map), TEXT);
  });

  it('without a key, one made for this process is used, so a standalone call is consistent within a run', () => {
    const a = redact(TEXT, { surrogates: new KeyedSurrogates() });
    const b = redact(TEXT, { surrogates: new KeyedSurrogates() });
    assert.equal(a.text, b.text);
    assert.ok(!BRACKET.test(a.text));
  });

  it('a vault keys its stand-ins from its master key, and the vault file does not change for it', async () => {
    const v = await vault();
    const before = await readFile(join(v.path), 'utf8');
    const k = surrogateKey(v.masterKey);
    assert.equal(k.length, 32);
    assert.notDeepEqual(k, v.masterKey);
    assert.equal(surrogateKey(v.masterKey).equals(k), true, 'derived the same way every time');
    const s = surrogatesFor(v);
    assert.ok(s);
    assert.equal(surrogatesFor(v), s, 'one maker per open vault');
    assert.equal(redact(TEXT, { surrogates: s }).text, redact(TEXT, { surrogates: new KeyedSurrogates(k) }).text);
    assert.equal(await readFile(join(v.path), 'utf8'), before);
    assert.ok(!JSON.stringify(v.data).includes(k.toString('base64url')));
    const other = await vault();
    assert.notEqual(redact(TEXT, { surrogates: surrogatesFor(other)! }).text, redact(TEXT, { surrogates: s }).text);
  });
});

describe('a stand-in has the shape and script of the value', () => {
  it('a Latin name of Arab origin becomes one of the same gender cue, in Latin script', () => {
    const his = one('My brother Sami Haddad called.', 'PERSON');
    assert.match(his.full, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.ok(GIVEN_LATIN_GROUPS.arabMen.has(normToken(his.full.split(' ')[0]!)), his.full);
    assert.ok(!his.r.text.includes('Sami') && !his.r.text.includes('Haddad'));
    assert.equal(rehydrate(his.r.text, his.r.map), 'My brother Sami Haddad called.');
    const her = one('Her sister Noura Al-Otaibi called.', 'PERSON');
    assert.ok(GIVEN_LATIN_GROUPS.arabWomen.has(normToken(her.full.split(' ')[0]!)), her.full);
    assert.match(her.full, /^[A-Z][a-z]+ Al-[A-Z][a-z]+$/, 'the article before the family name is kept');
  });

  it('an English name becomes an English name of the same gender cue', () => {
    const her = one('Call Jennifer Whitlock tomorrow.', 'PERSON');
    assert.ok(GIVEN_LATIN_GROUPS.women.has(normToken(her.full.split(' ')[0]!)), her.full);
    const him = one('Call Michael Whitlock tomorrow.', 'PERSON');
    assert.ok(GIVEN_LATIN_GROUPS.men.has(normToken(him.full.split(' ')[0]!)), him.full);
  });

  it('an Arabic name becomes an Arabic name, and Arabic digits stay Arabic digits', () => {
    const text = 'أخي سامي الزهراني رقمه ٠٥٥١٢٣٤٥٦٧';
    const r = redact(text, { surrogates: maker() });
    assert.ok(!BRACKET.test(r.text), r.text);
    const name = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const [given = '', family = ''] = name.split(' ');
    assert.ok(GIVEN_ARABIC_GROUPS.men.has(normToken(given)), name);
    assert.ok(ARABIC.test(family) && family.startsWith('ال'), name);
    assert.match(r.text, /رقمه [\u0660-\u0669]{10}$/, 'the phone is ten Arabic-Indic digits');
    assert.ok(!r.text.includes('٠٥٥١٢٣٤٥٦٧'));
    assert.equal(rehydrate(r.text, r.map), text);
  });

  it('an email keeps its shape at a reserved domain, a phone its format and country prefix', () => {
    const e = one('Mail sami.haddad@haddad.example today.', 'EMAIL');
    assert.match(e.full, /^[a-z]+\.[a-z]+@example\.(?:com|net|org)$/);
    const sa = one('Call +966 55 123 4567 now.', 'PHONE');
    assert.match(sa.full, /^\+966 5\d \d{3} \d{4}$/);
    assert.notEqual(sa.full, '+966 55 123 4567');
    const us = one('Call +1 (415) 867-5309 now.', 'PHONE');
    assert.match(us.full, /^\+1 \(415\) 555-01\d\d$/, 'North America gets the range reserved for fiction');
    const local = one('Call 0551234567 now.', 'PHONE');
    assert.match(local.full, /^05\d{8}$/);
  });

  it('an IBAN is a valid IBAN of the same country and bank, a card passes Luhn', () => {
    const i = one('IBAN SA03 8000 0000 6080 1016 7519 please.', 'IBAN');
    assert.match(i.full, /^SA\d\d 8000 \d{4} \d{4} \d{4} \d{4}$/);
    assert.notEqual(i.full, 'SA03 8000 0000 6080 1016 7519');
    // A lower case IBAN is only hidden when its check digits are right, so this proves the checksum.
    assert.equal(redact(`iban ${i.full.toLowerCase()} please`).counts.IBAN, 1, `${i.full} does not check out`);
    const c = one('Card 4111 1111 1111 1111 expires soon.', 'CARD');
    assert.match(c.full, /^4\d{3} \d{4} \d{4} \d{4}$/);
    assert.notEqual(c.full, '4111 1111 1111 1111');
    assert.ok(luhn(c.full.replace(/\D/g, '')), c.full);
  });

  it('a date of birth keeps its format and era, an ID its leading digit', () => {
    const n = one('Sami was born on 12/03/1985 in Beirut.', 'DOB');
    assert.match(n.full, /^\d\d\/\d\d\/19(?:8[2-8])$/);
    assert.notEqual(n.full, '12/03/1985');
    const w = one('DOB March 12, 1985', 'DOB');
    assert.match(w.full, /^[A-Z][a-z]+ \d{1,2}, 198\d$/);
    const h = one('تاريخ الميلاد 1388/06/15 هـ', 'DOB');
    assert.match(h.full, /^13(?:8[5-9]|9[01])\/\d\d\/\d\d هـ$/, 'a Hijri date keeps its mark and its era');
    const id = one('ID 1012345678.', 'ID');
    assert.match(id.full, /^1\d{9}$/);
    assert.notEqual(id.full, '1012345678');
  });

  it('a hospital, a company and an address become invented ones of the same kind', () => {
    const f = one('Admitted to King Fahad Medical City on Sunday.', 'FACILITY');
    assert.match(f.full, /^[A-Z][a-z]+ Medical City$/);
    assert.ok(!f.full.includes('Fahad'));
    const c = redact('Works at Sandpiper Fitout Co. and Sandpiper pays well.', { surrogates: maker() });
    const full = [...c.labels].find(([, l]) => l === '[COMPANY_1]')![0];
    assert.match(full, /^[A-Z][a-z]+ [A-Z][a-z]+ Co\.$/);
    assert.equal(c.text, `Works at ${full} and ${full.split(' ')[0]!} pays well.`, 'the short form is the stand-in written short');
    assert.equal(rehydrate(c.text, c.map), 'Works at Sandpiper Fitout Co. and Sandpiper pays well.');
    const a = one('Meet at 221 Olaya Main Street, Riyadh tomorrow.', 'ADDRESS');
    assert.match(a.full, /^\d+ [A-Z][a-z]+ (?:Street|Road|Avenue|Lane|Drive)$/);
    const ar = one('العنوان: حي النخيل، شارع الأمير سلطان', 'ADDRESS');
    assert.ok(ARABIC.test(ar.full) && !ar.full.includes('النخيل'), ar.full);
    assert.equal(rehydrate(ar.r.text, ar.r.map), 'العنوان: حي النخيل، شارع الأمير سلطان');
  });

  it('a secret and a medical term keep their brackets: nothing is ever invented for them', () => {
    const r = redact('Admin password: Hunter2!, and she has asthma. Call Sami Haddad.', { surrogates: maker() });
    assert.ok(r.text.includes('[SECRET_1]') && r.text.includes('[MEDICAL_1]'), r.text);
    assert.ok(!r.text.includes('Hunter2!') && !r.text.includes('asthma'));
    assert.ok(!r.text.includes('[PERSON_1]'), 'the name got a stand-in');
    assert.equal(rehydrate(r.text, r.map), 'Admin password: Hunter2!, and she has asthma. Call Sami Haddad.');
  });

  it('a name written short, in capitals or with a possessive is rendered that way', () => {
    const r = redactAll(["My brother Sami Haddad's car. Sami's too.", 'When is Sami birthday? SAMI HADDAD is my brother.'], { surrogates: maker() });
    const full = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const [given = ''] = full.split(' ');
    assert.match(full, /^[A-Z][a-z]+ [A-Z][a-z]+$/);
    assert.equal(r.texts[0], `My brother ${full}'s car. ${given}'s too.`);
    assert.equal(r.texts[1], `When is ${given} birthday? ${full.toUpperCase()} is my brother.`);
    assert.deepEqual(r.counts, { PERSON: 1 });
    assert.equal(rehydrate(r.texts[0]!, r.map), "My brother Sami Haddad's car. Sami's too.");
    assert.equal(rehydrate(r.texts[1]!, r.map), 'When is Sami birthday? SAMI HADDAD is my brother.');
  });
});

describe('no stand-in equals anything real', () => {
  it('a stand-in that would read as a real value in the text is drawn again', () => {
    const s = maker();
    const first = s.standFor('PERSON', 'Sami Haddad', new Set())!;
    const text = `Sami Haddad met ${first.full} at noon.`;
    const r = redact(text, { surrogates: s });
    const stands = [...r.labels].filter(([, l]) => l.startsWith('[PERSON_')).map(([k]) => k);
    assert.equal(r.counts.PERSON, 2);
    const words = new Set(text.toLowerCase().match(/[a-z]+/g));
    for (const st of stands) for (const w of st.toLowerCase().split(' ')) assert.ok(!words.has(w), `${st} reads as something in the text`);
    const a = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const b = [...r.labels].find(([, l]) => l === '[PERSON_2]')![0];
    assert.notEqual(a, b);
    assert.notEqual(a.split(' ')[0], b.split(' ')[0]);
    assert.equal(rehydrate(r.text, r.map), text);
  });

  it('nor a person the vault knows, nor a value that was already given out', () => {
    const s = maker();
    const first = s.standFor('PERSON', 'Sami Haddad', new Set())!;
    const r = redact('Sami Haddad called.', { surrogates: s, people: [first.full] });
    const stand = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    assert.notEqual(stand, first.full);
    assert.notEqual(stand.split(' ')[0], first.full.split(' ')[0]);
    const again = s.standFor('PERSON', 'Sami Haddad', new Set(first.forms))!;
    assert.notEqual(again.full, first.full);
    assert.ok(!again.forms.some((f) => first.forms.includes(f)));
    const e1 = s.standFor('EMAIL', 'sami@haddad.example', new Set())!;
    const e2 = s.standFor('EMAIL', 'sami@haddad.example', new Set(e1.forms))!;
    assert.notEqual(e1.full, e2.full);
  });

  it('gives up and keeps the bracket when every stand-in would read as something real', () => {
    const s = maker();
    const all = new Set<string>();
    for (const block of ['192.0.2', '198.51.100', '203.0.113']) for (let n = 1; n < 255; n++) all.add(`${block}.${String(n)}`); // no documentation address is free
    assert.equal(s.standFor('IP', '10.1.2.3', all), null);
    assert.match(redact('host 10.1.2.3', { surrogates: s }).text, /^host (?:192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/, 'with nothing to avoid, a documentation address');
  });
});

describe('the real values come back however the model wrote the stand-in', () => {
  it('with an Arabic prefix attached, keeping the prefix', () => {
    const r = redact('اتصل بمحمد غدا', { surrogates: maker() });
    const stand = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    assert.ok(ARABIC.test(stand) && stand !== 'محمد');
    assert.equal(r.text, `اتصل ب${stand} غدا`);
    for (const p of ['و', 'ب', 'ل', 'ف', 'ك']) assert.equal(rehydrate(`قال ${p}${stand} نعم`, r.map), `قال ${p}محمد نعم`);
    assert.equal(rehydrate(`${stand}، و${stand}`, r.map), 'محمد، ومحمد');
  });

  it("with an English 's or a plural s, in capitals, or as one word of the name", () => {
    const r = redact('My brother Sami Haddad called.', { surrogates: maker() });
    const full = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const [given = '', family = ''] = full.split(' ');
    assert.equal(rehydrate(`${full}'s car, the ${family}s, ${given.toUpperCase()} and ${given}'s`, r.map), "Sami Haddad's car, the Haddads, SAMI and Sami's");
    assert.equal(rehydrate(`${full.toUpperCase()} called`, r.map), 'SAMI HADDAD called');
  });

  it('with a number spaced differently, or in other digits', () => {
    const r = redact('Call +966 55 123 4567 or 0551234567.', { surrogates: maker() });
    const [intl, local] = [...r.labels].filter(([, l]) => l.startsWith('[PHONE_')).map(([k]) => k);
    assert.equal(rehydrate(`Dial ${intl!.replace(/\s/g, '')} or ${intl!.replace(/\s/g, '-')}.`, r.map), 'Dial +966 55 123 4567 or +966 55 123 4567.');
    assert.equal(rehydrate(`Dial ${local!.replace(/(\d{3})(?=\d)/g, '$1 ')}.`, r.map), 'Dial 0551234567.');
    const arabic = local!.replace(/\d/g, (d) => String.fromCharCode(0x660 + Number(d)));
    assert.equal(rehydrate(`اتصل ${arabic}`, r.map), 'اتصل 0551234567');
  });

  it('a stand-in the model did not use is not touched, and a bracket the model made up is left alone', () => {
    const r = redact('Mail sami@haddad.example.', { surrogates: maker() });
    assert.equal(rehydrate('Nothing to see, [PERSON_9] and daniel@example.com.', r.map), 'Nothing to see, [PERSON_9] and daniel@example.com.');
  });

  it('streamed in pieces, the reply comes back the same however it is cut', () => {
    const r = redact('My brother Sami Haddad, sami@haddad.example, +966 55 123 4567, password: Hunter2!.', { surrogates: maker() });
    const full = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const reply = `Sure: ${r.text} Tell ${full}'s wife, و${full}. Not [PERSON_9].`;
    const whole = rehydrate(reply, r.map);
    assert.ok(whole.includes("Sami Haddad's wife") && whole.includes('وSami Haddad') && whole.includes('Hunter2!'));
    for (let i = 0; i <= reply.length; i++) {
      for (const j of [i, Math.min(reply.length, i + 3)]) {
        const h = new StreamRehydrator(r.map);
        const out = h.push(reply.slice(0, i)) + h.push(reply.slice(i, j)) + h.push(reply.slice(j)) + h.flush();
        assert.equal(out, whole, `cut at ${String(i)},${String(j)}`);
      }
    }
  });

  it('never lets part of a stand-in out, and releases a look-alike at the end', () => {
    const r = redact('Call Sami Haddad.', { surrogates: maker() });
    const full = [...r.labels].find(([, l]) => l === '[PERSON_1]')![0];
    const h = new StreamRehydrator(r.map);
    assert.equal(h.push(`Call ${full.slice(0, 3)}`), 'Call ');
    assert.equal(h.push(full.slice(3, -2)), '');
    assert.equal(h.push(`${full.slice(-2)} now`), 'Sami Haddad now');
    const h2 = new StreamRehydrator(r.map);
    assert.equal(h2.push(`see ${full.slice(0, 4)}`), 'see ');
    assert.equal(h2.flush(), full.slice(0, 4));
  });
});

describe('the gate sends stand-ins and puts the real values back', () => {
  const echo = (sent: string[]): Transport => async (_url, init) => {
    sent.push(init.body);
    const last = (JSON.parse(init.body) as { messages: { content: string }[] }).messages.at(-1)!.content;
    return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: `You wrote: ${last}` }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  };
  const gateCfg = (root: string): GateConfig => ({ root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'm', maxPayloadBytes: 200_000, maxTokens: 400 });
  const gatewayCfg = (root: string): GatewayConfig => ({ root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'm', maxPayloadBytes: 200_000, timeoutMs: 5000 });
  const question = 'Draft a reply to Sami Haddad at sami@haddad.example about his password: Hunter2!';

  it('a disclosure carries stand-ins, tells the model so, and the answer has the real values', async () => {
    const v = await vault();
    const sent: string[] = [];
    const r = await disclose(v, gateCfg(v.path.replace(/[\\/]vault\.json$/, '')), question, [{ noteId: 'n1', title: 'Family', index: 0, text: 'Sami Haddad is my brother.' }], echo(sent), { people: ['Sami Haddad'] });
    const body = JSON.parse(sent[0]!) as { messages: { role: string; content: string }[] };
    assert.equal(body.messages[0]!.content, SYSTEM_SURROGATES);
    assert.ok(!sent[0]!.includes('Sami') && !sent[0]!.includes('haddad.example') && !sent[0]!.includes('Hunter2!'));
    assert.ok(!/\[(?:PERSON|EMAIL)_\d\]/.test(sent[0]!), `brackets sent: ${sent[0]!}`);
    assert.ok(sent[0]!.includes('[SECRET_1]'));
    assert.ok(r.answer.includes('Sami Haddad at sami@haddad.example') && r.answer.includes('Hunter2!'), r.answer);
    assert.deepEqual([...new Set(r.labels.values())].sort(), ['[EMAIL_1]', '[PERSON_1]', '[SECRET_1]']);
    assert.equal(revealOnly(r.rawAnswer, r.restore, ['EMAIL'], r.labels).includes('[PERSON_1] at sami@haddad.example about his password: [SECRET_1]'), true, 'a kind not allowed comes back as its bracket, never as the stand-in');
  });

  it('the gateway does the same, names only the brackets that remain, and keeps brackets for someone not allowed the real values', async () => {
    const v = await vault();
    const root = v.path.replace(/[\\/]vault\.json$/, '');
    const sent: string[] = [];
    const req = { messages: [{ role: 'user', content: question }] };
    const r = await forwardChat(v, gatewayCfg(root), req, 'amal', echo(sent), {});
    const note = (JSON.parse(sent[0]!) as { messages: { content: string }[] }).messages[0]!.content;
    assert.match(note, /^The names and personal details in this conversation .* are stand-ins/);
    assert.deepEqual(note.match(/\[[A-Z]+_\d+\]/g), ['[SECRET_1]']);
    assert.ok(!sent[0]!.includes('Sami') && !sent[0]!.includes('haddad.example') && !/\[(?:PERSON|EMAIL)_\d\]/.test(sent[0]!));
    const answer = (r.response as { choices: { message: { content: string } }[] }).choices[0]!.message.content;
    assert.equal(answer, `You wrote: ${question.replace('Hunter2!', '[SECRET_1]')}`.replace('[SECRET_1]', 'Hunter2!'));
    const hidden = await forwardChat(v, gatewayCfg(root), req, 'omar', echo(sent), {}, { showReal: false });
    const shown = (hidden.response as { choices: { message: { content: string } }[] }).choices[0]!.message.content;
    assert.equal(shown, 'You wrote: Draft a reply to [PERSON_1] at [EMAIL_1] about his password: [SECRET_1]');
    const plain = await forwardChat(v, gatewayCfg(root), { messages: [{ role: 'user', content: 'What is a late fee?' }] }, 'amal', echo(sent), {});
    assert.match((JSON.parse(sent[2]!) as { messages: { content: string }[] }).messages[0]!.content, /^If the answer needs a detail nobody gave you/);
    assert.equal(plain.fellBack, false);
  });

  it('NOAI_SURROGATES=0 brings the brackets back everywhere', async () => {
    const v = await vault();
    const root = v.path.replace(/[\\/]vault\.json$/, '');
    const was = process.env.NOAI_SURROGATES;
    process.env.NOAI_SURROGATES = '0';
    try {
      assert.equal(surrogatesFor(v), undefined);
      assert.deepEqual(withSurrogates(v, { people: ['x'], surrogates: maker() }), { people: ['x'] });
      const sent: string[] = [];
      await disclose(v, gateCfg(root), question, [], echo(sent), {});
      const body = JSON.parse(sent[0]!) as { messages: { content: string }[] };
      assert.equal(body.messages[0]!.content, SYSTEM);
      assert.ok(body.messages[1]!.content.includes('[PERSON_1] at [EMAIL_1]'));
      await forwardChat(v, gatewayCfg(root), { messages: [{ role: 'user', content: question }] }, 'amal', echo(sent), {});
      const note = (JSON.parse(sent[1]!) as { messages: { content: string }[] }).messages[0]!.content;
      assert.match(note, /These are the only placeholders: \[PERSON_1\], \[EMAIL_1\], \[SECRET_1\]\./);
      assert.ok(sent[1]!.includes('[PERSON_1] at [EMAIL_1]'));
    } finally {
      if (was === undefined) delete process.env.NOAI_SURROGATES;
      else process.env.NOAI_SURROGATES = was;
    }
    assert.ok(surrogatesFor(v), 'back on once the variable is gone');
  });
});
