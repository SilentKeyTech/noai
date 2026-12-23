/**
 * Attached files in the browser extension, without a browser: the zip and
 * Word readers, the PDF text layer, JSON hidden value by value with its
 * shape kept, the kinds and sizes that are refused, the file hook's
 * decisions, and the site modules being well formed. The end to end run in a
 * real browser is test/extension-e2e.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { docxText, paragraphsOf } from '../extension/src/docx.ts';
import { FileGuard, kindOf, MAX_FILE_BYTES, MAX_TEXT_CHARS, redactedName, redactFile, redactJson, type FileLike, type FileSent, type Outcome, type Protect } from '../extension/src/files.ts';
import { SendGuard, type About, type Choices, type Page, type Ui } from '../extension/src/guard.ts';
import { pdfText, type PdfLib } from '../extension/src/pdf.ts';
import { coveredSites, DEFAULT_POLICY, readPolicy } from '../extension/src/policy.ts';
import { mergeTable, protect, type Entry, type Hidden } from '../extension/src/protect.ts';
import { SITES, siteFor } from '../extension/src/sites.ts';
import { readZipEntry, zipEntries } from '../extension/src/zip.ts';
import { documentXml, makeDocx, makePdf, makeZip, NOTE_JSON, NOTE_LINES, SECRET_WORDS } from './upload-fixtures.ts';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const NONE = { alwaysHide: [], people: [] };
const NOTE = '(Note: placeholders.)';

/** protect() over a shared table, as the content script does, with the note only where asked */
function hider(): { hide: Protect; table: () => Entry[] } {
  let table: Entry[] = [];
  const hide: Protect = (text, note) => {
    const p = protect(text, table, { ...NONE, ...(note ? { note: NOTE } : {}) });
    table = mergeTable(table, p.touched, 30);
    return p;
  };
  return { hide, table: () => table };
}

const none = (text: string, words = SECRET_WORDS): void => {
  for (const w of words) assert.ok(!text.includes(w), `"${w}" is still in: ${text}`);
};

const file = (name: string, data: Uint8Array | string, type = ''): FileLike => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return { name, size: bytes.length, type, bytes: () => Promise.resolve(bytes) };
};

let pdfjs: Promise<PdfLib> | null = null;
/** the Node build of pdf.js, warnings about the optional canvas package dropped */
function nodePdf(): Promise<PdfLib> {
  pdfjs ??= (async () => {
    const warn = console.warn;
    const log = console.log;
    const quiet = (fn: (...a: unknown[]) => void) => (...a: unknown[]): void => {
      if (typeof a[0] === 'string' && /^Warning: Cannot (?:load "@napi-rs\/canvas"|polyfill)/.test(a[0])) return;
      fn(...a);
    };
    console.warn = quiet(warn);
    console.log = quiet(log);
    try {
      return (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfLib;
    } finally {
      console.warn = warn;
      console.log = log;
    }
  })();
  return pdfjs;
}

describe('zip and Word', () => {
  it('lists the entries of a zip made with deflateRaw and reads one back, stored or deflated', async () => {
    const zip = new Uint8Array(makeZip([{ name: 'a.txt', data: 'stored as is', store: true }, { name: 'dir/b.txt', data: 'x'.repeat(5000) }]));
    assert.deepEqual(zipEntries(zip).map((e) => [e.name, e.method, e.size]), [['a.txt', 0, 12], ['dir/b.txt', 8, 5000]]);
    assert.equal(new TextDecoder().decode((await readZipEntry(zip, 'a.txt'))!), 'stored as is');
    assert.equal(new TextDecoder().decode((await readZipEntry(zip, 'dir/b.txt'))!), 'x'.repeat(5000));
    assert.equal(await readZipEntry(zip, 'missing'), null);
  });

  it('refuses what is not a zip, or a zip whose entry lies about its size', async () => {
    assert.throws(() => zipEntries(new TextEncoder().encode('PK is not enough')), /not a zip/);
    const zip = new Uint8Array(makeZip([{ name: 'a.txt', data: 'hello' }]));
    const cut = zip.subarray(0, zip.length - 1);
    assert.throws(() => zipEntries(cut), /not a zip/);
  });

  it('reads a Word document paragraph by paragraph, table cells in order, without the document styling', async () => {
    const docx = new Uint8Array(makeDocx(['Title', ['Customer', 'Sami Haddad'], 'Phone: 0551234567']));
    assert.equal(await docxText(docx), 'Title\nCustomer\nSami Haddad\nPhone: 0551234567');
    assert.equal(await docxText(fixture('upload-note.docx')), 'Renewal brief, 3 December 2026\nCustomer\nSami Haddad\nPhone\n0551234567\nEmail: sami.haddad@example.com\nFile under ID 1012345678 and send the contract this week.');
  });

  it('keeps tabs and line breaks inside a paragraph, decodes entities, and ignores tab stops and deleted text', () => {
    const xml =
      '<w:body><w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>' +
      '<w:r><w:t>Name</w:t></w:r><w:r><w:tab/><w:t xml:space="preserve">Sami &amp; Co &lt;ltd&gt; &#x27;q&#39;</w:t></w:r>' +
      '<w:r><w:br/><w:t>second line</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>' +
      '<w:p/><w:p><w:r><w:t>after an empty paragraph</w:t></w:r></w:p></w:body>';
    assert.equal(paragraphsOf(xml), "Name\tSami & Co <ltd> 'q'\nsecond line\n\nafter an empty paragraph");
    assert.ok(documentXml(['x']).includes('<w:t xml:space="preserve">x</w:t>'));
  });

  it('refuses a zip that is not a Word document', async () => {
    const zip = new Uint8Array(makeZip([{ name: 'xl/workbook.xml', data: '<workbook/>' }]));
    await assert.rejects(docxText(zip), /no word\/document.xml/);
  });
});

describe('PDF text layer', () => {
  it('reads the lines of a small generated PDF, in order', async () => {
    const text = await pdfText(new Uint8Array(makePdf(['First line', 'Customer: Sami Haddad', 'Phone: 0551234567'])), await nodePdf());
    assert.equal(text, 'First line\nCustomer: Sami Haddad\nPhone: 0551234567');
    assert.equal(await pdfText(fixture('upload-note.pdf'), await nodePdf()), NOTE_LINES.join('\n'));
  });

  it('comes back empty for a scanned PDF with no text layer', async () => {
    assert.equal(await pdfText(fixture('scan.pdf'), await nodePdf()), '');
  });
});

describe('JSON', () => {
  it('hides string values and keeps keys, numbers, booleans and nesting', () => {
    const { hide } = hider();
    const r = redactJson(JSON.stringify(NOTE_JSON), hide)!;
    none(r.text);
    const back = JSON.parse(r.text) as typeof NOTE_JSON;
    assert.deepEqual(Object.keys(back), Object.keys(NOTE_JSON));
    assert.equal(back.total, 4200.5);
    assert.equal(back.paid, false);
    assert.equal(back.items[0]!.qty, 2);
    assert.equal(back.items[0]!.sku, 'RNW-24');
    assert.equal(back.customer.name, '[PERSON_1]');
    assert.equal(back.items[0]!.note, 'Renewal for [PERSON_1]', 'the same name in two fields is one placeholder');
    assert.equal(back.customer.phone, '[PHONE_1]');
    assert.equal(back.customer.email, '[EMAIL_1]');
    assert.equal(r.counts['PERSON'], 1, 'counted once per value, as the receipts count typed text');
    assert.ok(!r.text.includes(NOTE), 'no note inside JSON');
  });

  it('is null for text that is not JSON, and copes with a value that holds the separator', () => {
    const { hide } = hider();
    assert.equal(redactJson('{not json', hide), null);
    const r = redactJson(JSON.stringify({ a: 'Sami Haddad', b: 'x\n\u001E\ny', c: 'call 0551234567' }), hide)!;
    const back = JSON.parse(r.text) as Record<string, string>;
    assert.equal(back['a'], '[PERSON_1]');
    assert.equal(back['b'], 'x\n\u001E\ny');
    assert.equal(back['c'], 'call [PHONE_1]');
  });
});

describe('kinds, sizes and names', () => {
  it('reads PDF, Word, text, Markdown, CSV and JSON by extension and refuses everything else', () => {
    assert.equal(kindOf('report.PDF'), 'pdf');
    assert.equal(kindOf('notes.md'), 'text');
    assert.equal(kindOf('data.csv'), 'text');
    assert.equal(kindOf('data.json'), 'json');
    assert.equal(kindOf('brief.docx'), 'docx');
    assert.equal(kindOf('photo.png', 'image/png'), null);
    assert.equal(kindOf('sheet.xlsx', 'text/plain'), null, 'the extension wins over a text MIME type');
    assert.equal(kindOf('old.doc'), null);
    assert.equal(kindOf('archive.zip'), null);
    assert.equal(kindOf('README', 'text/plain'), 'text', 'no extension: the MIME type decides');
    assert.equal(kindOf('blob', 'application/octet-stream'), null);
  });

  it('names the copy after the original and keeps the extension visible', () => {
    assert.equal(redactedName('report.pdf'), 'report.pdf.redacted.txt');
    assert.equal(redactedName('notes'), 'notes.redacted.txt');
    assert.equal(redactedName(' '), 'file.redacted.txt');
  });

  it('refuses a file over the size cap without reading it, and text over the character cap', async () => {
    const { hide } = hider();
    const readers = { pdf: () => Promise.reject(new Error('not called')), docx: () => Promise.reject(new Error('not called')) };
    const big: FileLike = { name: 'big.txt', size: MAX_FILE_BYTES + 1, type: 'text/plain', bytes: () => Promise.reject(new Error('must not be read')) };
    const r = await redactFile(big, hide, readers);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.why, 'size');
    assert.match(!r.ok ? r.message : '', /10 MB/);
    const long = await redactFile(file('long.txt', 'a'.repeat(MAX_TEXT_CHARS + 1)), hide, readers);
    assert.equal(!long.ok && long.why, 'long');
    const ok = await redactFile(file('fine.txt', 'a'.repeat(1000)), hide, readers);
    assert.equal(ok.ok, true);
  });

  it('refuses a kind it cannot read, a scanned PDF, an empty Word file and a file that will not parse', async () => {
    const { hide } = hider();
    const readers = { pdf: () => Promise.resolve('   \n'), docx: () => Promise.resolve('') };
    const why = async (f: FileLike, r = readers): Promise<string> => {
      const o = await redactFile(f, hide, r);
      return o.ok ? 'ok' : o.why;
    };
    assert.equal(await why(file('photo.png', 'x', 'image/png')), 'type');
    assert.equal(await why(file('scan.pdf', 'x')), 'scanned');
    assert.equal(await why(file('blank.docx', 'x')), 'empty');
    assert.equal(await why(file('broken.docx', 'x'), { ...readers, docx: () => Promise.reject(new Error('zip central directory is damaged')) }), 'unreadable');
    const o = await redactFile(file('broken.docx', 'x'), hide, { ...readers, docx: () => Promise.reject(new Error('zip central directory is damaged')) });
    assert.match(!o.ok ? o.message : '', /was not attached.*damaged/);
  });

  it('hands over a text copy with the placeholders and the note, and JSON with its shape', async () => {
    const { hide } = hider();
    const readers = { pdf: () => Promise.resolve(NOTE_LINES.join('\n')), docx: () => Promise.resolve(NOTE_LINES.join('\n')) };
    for (const f of [file('note.txt', `${NOTE_LINES.join('\n')}\n`), file('note.pdf', 'pdf bytes'), file('note.docx', 'docx bytes')]) {
      const r = await redactFile(f, hide, readers);
      assert.ok(r.ok, f.name);
      if (!r.ok) continue;
      none(r.text);
      assert.equal(r.copy, `${f.name}.redacted.txt`);
      assert.ok(r.text.endsWith(NOTE), r.text);
      assert.equal(r.text.includes('\n\n\n'), false, 'no stray blank lines before the note');
      assert.equal(r.counts['PERSON'], 1);
      assert.ok(r.hidden.some((h) => h.ph === '[PERSON_1]'));
    }
    const j = await redactFile(file('note.json', JSON.stringify(NOTE_JSON)), hide, readers);
    assert.ok(j.ok && j.kind === 'json');
    if (j.ok) {
      none(j.text);
      assert.equal((JSON.parse(j.text) as typeof NOTE_JSON).customer.name, '[PERSON_1]', 'same table as the other files: Sami is still PERSON_1');
    }
    assert.equal(hider().hide('x', true).hidden.length, 0);
  });
});

/** The panel, as plain objects. */
function fakeUi() {
  const log = { reviews: [] as { hidden: Hidden[]; choices: Choices; about: About | undefined }[], notices: [] as { hidden: Hidden[]; about: About | undefined }[], warnings: [] as string[], closed: 0 };
  const ui: Ui = {
    review: (hidden, choices, about) => log.reviews.push({ hidden, choices, about }),
    notice: (hidden, about) => log.notices.push({ hidden, about }),
    warn: (m) => log.warnings.push(m),
    close: () => log.closed++,
  };
  return { ui, log };
}

function fileGuard(opts = { confirmBeforeSend: true, allowSendAsWritten: true }) {
  const { hide } = hider();
  const fu = fakeUi();
  const sent: FileSent[] = [];
  const readers = { pdf: () => Promise.resolve(NOTE_LINES.join('\n')), docx: () => Promise.resolve('') };
  const guard = new FileGuard(fu.ui, (f): Promise<Outcome> => redactFile(f, hide, readers), (s) => sent.push(s), opts);
  return { ...fu, sent, guard };
}

describe('the file hook', () => {
  const note = () => file('note.txt', NOTE_LINES.join('\n'));
  const plain = () => file('plain.txt', 'Nothing private here.');

  it('shows what it hid and hands over the copies when the person attaches protected', async () => {
    const g = fileGuard();
    const pending = g.guard.handle([note(), file('brief.pdf', 'pdf')]);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(g.log.reviews.length, 1);
    const review = g.log.reviews[0]!;
    assert.deepEqual(review.about?.files.map((f) => f.copy), ['note.txt.redacted.txt', 'brief.pdf.redacted.txt']);
    assert.ok(review.hidden.some((h) => h.kind === 'PERSON') && review.hidden.some((h) => h.kind === 'PHONE'));
    assert.equal(review.hidden.filter((h) => h.kind === 'PERSON').length, 1, 'one line per placeholder across both files');
    assert.equal(g.sent.length, 0, 'nothing recorded before the choice');
    review.choices.send();
    const out = await pending;
    assert.deepEqual(out.map((d) => d.name), ['note.txt.redacted.txt', 'brief.pdf.redacted.txt']);
    for (const d of out) {
      assert.equal(d.original, null);
      none(d.text);
    }
    assert.equal(g.sent.length, 2);
    assert.equal(g.sent[0]!.asWritten, false);
    assert.equal(g.sent[0]!.counts['PERSON'], 1);
    assert.equal(g.log.closed, 1);
  });

  it('hands over the originals, and says so in the record, when the person chooses as written', async () => {
    const g = fileGuard();
    const f = note();
    const pending = g.guard.handle([f]);
    await new Promise((r) => setTimeout(r, 0));
    g.log.reviews[0]!.choices.asWritten!();
    const out = await pending;
    assert.equal(out.length, 1);
    assert.equal(out[0]!.original, f);
    assert.equal(out[0]!.name, 'note.txt');
    assert.equal(g.sent[0]!.asWritten, true);
    assert.equal(g.sent[0]!.original, f);
  });

  it('offers no as written when the company forbids it, and hands over nothing on cancel', async () => {
    const g = fileGuard({ confirmBeforeSend: true, allowSendAsWritten: false });
    const pending = g.guard.handle([note()]);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(g.log.reviews[0]!.choices.asWritten, undefined);
    g.log.reviews[0]!.choices.cancel();
    assert.deepEqual(await pending, []);
    assert.equal(g.sent.length, 0);
  });

  it('hands over the copies at once, with a notice, when the company does not ask, or when nothing needed hiding', async () => {
    const quiet = fileGuard({ confirmBeforeSend: false, allowSendAsWritten: true });
    const out = await quiet.guard.handle([note()]);
    assert.equal(out.length, 1);
    assert.equal(quiet.log.reviews.length, 0);
    assert.equal(quiet.log.notices.length, 1);
    assert.ok(quiet.log.notices[0]!.hidden.length > 0);
    const g = fileGuard();
    const plainOut = await g.guard.handle([plain()]);
    assert.equal(plainOut.length, 1);
    assert.equal(plainOut[0]!.text, 'Nothing private here.');
    assert.equal(g.log.reviews.length, 0);
    assert.deepEqual(g.log.notices[0]!.hidden, []);
    assert.equal(g.sent.length, 1);
  });

  it('refuses what it cannot read with a warning, and lists refusals under the files it could', async () => {
    const g = fileGuard();
    assert.deepEqual(await g.guard.handle([file('photo.png', 'x', 'image/png'), file('scan.docx', 'x')]), []);
    assert.equal(g.log.warnings.length, 1);
    assert.match(g.log.warnings[0]!, /photo\.png was not attached/);
    assert.match(g.log.warnings[0]!, /scan\.docx was not attached/);
    assert.equal(g.sent.length, 0);
    const mixed = fileGuard();
    const pending = mixed.guard.handle([note(), file('photo.png', 'x', 'image/png')]);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(mixed.log.reviews[0]!.about?.refused.length, 1);
    mixed.log.reviews[0]!.choices.send();
    assert.equal((await pending).length, 1);
  });

  it('treats a reader that throws as a refusal, never as a file to pass through', async () => {
    const fu = fakeUi();
    const guard = new FileGuard(fu.ui, () => Promise.reject(new Error('boom')), () => undefined, { confirmBeforeSend: true, allowSendAsWritten: true });
    assert.deepEqual(await guard.handle([note()]), []);
    assert.match(fu.log.warnings[0]!, /boom/);
  });
});

describe('sites and policy', () => {
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8')) as { content_scripts: { matches: string[] }[]; web_accessible_resources: { matches: string[] }[] };
  const balanced = (s: string): boolean => {
    let depth = 0;
    let quote = '';
    for (const c of s) {
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '[' || c === '(') depth++;
      else if (c === ']' || c === ')') depth--;
      if (depth < 0) return false;
    }
    return depth === 0 && quote === '';
  };

  it('every site module is well formed: unique id, bare lowercase hosts, non-empty balanced selectors', () => {
    assert.equal(new Set(SITES.map((s) => s.id)).size, SITES.length);
    for (const site of SITES) {
      assert.ok(site.hosts.length > 0, site.id);
      for (const h of site.hosts) assert.match(h, /^[a-z0-9.-]+$/, `${site.id}: host "${h}" must be bare and lowercase`);
      for (const list of [site.composer, site.send, site.answers]) {
        assert.ok(list.length > 0, `${site.id} has an empty selector list`);
        for (const sel of list) {
          assert.ok(sel.trim().length > 0 && balanced(sel), `${site.id}: selector "${sel}"`);
          assert.ok(!/^[>+~,]/.test(sel.trim()) && !/,\s*,|,\s*$/.test(sel), `${site.id}: selector "${sel}"`);
        }
      }
      if (site.sendKey) assert.ok(['enter', 'mod-enter'].includes(site.sendKey));
    }
  });

  it('the manifest runs on every host of every site, and the policy covers the chat sites by default', () => {
    for (const site of SITES) {
      if (site.id === 'local-test') continue;
      for (const h of site.hosts) {
        assert.ok(manifest.content_scripts[0]!.matches.includes(`https://${h}/*`), `manifest content_scripts misses ${h}`);
        assert.ok(manifest.web_accessible_resources[0]!.matches.includes(`https://${h}/*`), `manifest web_accessible_resources misses ${h}`);
      }
    }
    for (const id of ['chatgpt', 'copilot', 'gemini', 'claude', 'teams']) assert.ok(DEFAULT_POLICY.sites.includes(id), id);
    for (const id of ['gmail', 'outlook']) {
      assert.ok(!DEFAULT_POLICY.sites.includes(id), `${id} must be off by default`);
      assert.ok(DEFAULT_POLICY.optionalSites.includes(id), `${id} must be offered in the popup`);
    }
    assert.equal(siteFor('claude.ai', '/new', DEFAULT_POLICY.sites)?.id, 'claude');
    assert.equal(siteFor('teams.microsoft.com', '/v2/', DEFAULT_POLICY.sites)?.id, 'teams');
    assert.equal(siteFor('mail.google.com', '/mail/u/0/', DEFAULT_POLICY.sites), null, 'Gmail stays out until turned on');
    assert.equal(siteFor('mail.google.com', '/mail/u/0/', coveredSites(DEFAULT_POLICY, ['gmail']))?.id, 'gmail');
    assert.equal(siteFor('outlook.live.com', '/mail/', coveredSites(DEFAULT_POLICY, ['outlook', 'gmail']))?.id, 'outlook');
    assert.equal(SITES.find((s) => s.id === 'gmail')?.sendKey, 'mod-enter');
    assert.equal(SITES.find((s) => s.id === 'outlook')?.sendKey, 'mod-enter');
  });

  it('a person can turn on only what the company left optional, and the company can force or forbid a site', () => {
    assert.deepEqual(coveredSites(DEFAULT_POLICY, ['gmail', 'chatgpt', 'nonsense']), [...DEFAULT_POLICY.sites, 'gmail']);
    assert.deepEqual(coveredSites(DEFAULT_POLICY, 'gmail'), DEFAULT_POLICY.sites, 'a value of the wrong type turns nothing on');
    const forced = readPolicy({ sites: ['chatgpt', 'gmail'], optionalSites: [] });
    assert.deepEqual(coveredSites(forced, ['outlook']), ['chatgpt', 'gmail'], 'outlook is forbidden, gmail is forced');
    assert.deepEqual(readPolicy({ optionalSites: 'gmail' }).optionalSites, ['gmail', 'outlook'], 'a mistyped field keeps the default');
  });

  it('in a mail compose window Enter makes a new line and Ctrl+Enter or Cmd+Enter sends', () => {
    const state = { text: 'Call Sami Haddad on 0551234567', sent: [] as string[] };
    const page: Page = {
      composer: () => ({ read: () => state.text, write: (t) => ((state.text = t), true) }),
      inComposer: (t) => t === 'box',
      isEditable: (t) => t === 'box',
      isSendButton: () => false,
      looksLikeSend: () => false,
      clickSend: () => (state.sent.push(state.text), true),
    };
    const fu = fakeUi();
    const guard = new SendGuard(page, fu.ui, (t) => protect(t, [], NONE), () => undefined, { confirmBeforeSend: true, allowSendAsWritten: true, sendKey: 'mod-enter' });
    assert.equal(guard.onKey({ key: 'Enter', shiftKey: false, isComposing: false, target: 'box' }), 'pass', 'plain Enter is a new line');
    assert.equal(state.text, 'Call Sami Haddad on 0551234567');
    assert.equal(guard.onKey({ key: 'Enter', shiftKey: false, ctrlKey: true, isComposing: false, target: 'box' }), 'stop');
    assert.ok(!state.text.includes('Sami'), state.text);
    assert.equal(fu.log.reviews.length, 1);
    assert.equal(guard.onKey({ key: 'Enter', shiftKey: false, metaKey: true, isComposing: false, target: 'box' }), 'pass', 'the second press, with the protected text in the box, goes through');
    const chat = new SendGuard(page, fu.ui, (t) => protect(t, [], NONE), () => undefined, { confirmBeforeSend: true, allowSendAsWritten: true });
    assert.equal(chat.onKey({ key: 'Enter', shiftKey: true, isComposing: false, target: 'box' }), 'pass', 'Shift+Enter is a new line on a chat site');
  });
});
