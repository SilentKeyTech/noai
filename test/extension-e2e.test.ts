/**
 * The extension in a real browser: the built extension is loaded into a
 * headless Chromium persistent context and pointed at the local test page,
 * which takes files the way a chat site does (file input, drop, paste) and
 * shows what it received. Fixtures with planted details are attached; what
 * the page received must be the .redacted.txt copies with none of them in it.
 *
 * Skipped, with the reason, when Playwright or Chromium is not installed or
 * the extension has not been built, so a CI job without a browser passes.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyLedger } from '../src/ledger.ts';
import type { LedgerEntry, SignedDisclosure } from '../src/types.ts';
import { serve } from '../scripts/extension-test-page.ts';
import { NOTE_JSON, SECRET_WORDS } from './upload-fixtures.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const ext = join(root, 'extension');
const fixture = (name: string): string => join(root, 'test', 'fixtures', name);

// The test files are checked with Node's types only. The functions below run inside the page, where these exist.
declare const document: any;
declare const chrome: any;
declare const DataTransfer: any;
declare const File: any;
declare const ClipboardEvent: any;

// Loose types for the parts of Playwright used here, so the test file type checks without Playwright installed.
interface Handle {
  getAttribute(name: string): Promise<string | null>;
}
interface Page {
  goto(url: string): Promise<unknown>;
  evaluate<T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T>;
  evaluateHandle<A = undefined>(fn: (arg: A) => unknown, arg?: A): Promise<Handle>;
  setInputFiles(selector: string, files: string | string[]): Promise<void>;
  waitForSelector(selector: string, opts: { state: 'attached' | 'detached'; timeout: number }): Promise<Handle | null>;
  waitForFunction<A = undefined>(fn: (arg: A) => unknown, arg?: A, opts?: { timeout: number }): Promise<unknown>;
  dispatchEvent(selector: string, type: string, init: Record<string, unknown>): Promise<void>;
  click(selector: string): Promise<void>;
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> };
  close(): Promise<void>;
  on(event: 'console', fn: (msg: { type(): string; text(): string }) => void): void;
}
interface Worker {
  evaluate<T>(fn: () => Promise<T> | T): Promise<T>;
}
interface Context {
  newPage(): Promise<Page>;
  serviceWorkers(): Worker[];
  waitForEvent(event: 'serviceworker', opts?: { timeout: number }): Promise<Worker>;
  close(): Promise<void>;
}

interface Received {
  name: string;
  type: string;
  size: number;
  how: string;
  text: string;
}

let skip = '';
let ctx: Context | null = null;
let base = '';
let close: (() => Promise<void>) | null = null;
let profile = '';

before(async () => {
  if (!existsSync(join(ext, 'lib', 'extension', 'src', 'content.js')) || !existsSync(join(ext, 'vendor', 'pdfjs', 'pdf.min.mjs'))) {
    skip = 'the extension is not built (npm run build:extension)';
    return;
  }
  let playwright: { chromium: { launchPersistentContext(dir: string, opts: Record<string, unknown>): Promise<Context> } };
  try {
    playwright = createRequire(import.meta.url)('playwright') as typeof playwright;
  } catch {
    skip = 'Playwright is not installed';
    return;
  }
  const server = await serve(0);
  const address = server.address();
  base = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}/noai-extension-test/`;
  profile = mkdtempSync(join(tmpdir(), 'noai-e2e-'));
  try {
    ctx = await playwright.chromium.launchPersistentContext(profile, {
      headless: true,
      channel: 'chromium',
      args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    });
  } catch (e) {
    skip = `Chromium could not start: ${e instanceof Error ? e.message.split('\n')[0] ?? '' : String(e)}`;
  }
  close = async () => {
    await ctx?.close();
    server.close();
    rmSync(profile, { recursive: true, force: true });
  };
});

after(async () => {
  await close?.();
});

async function worker(): Promise<Worker> {
  const c = ctx!;
  return c.serviceWorkers()[0] ?? (await c.waitForEvent('serviceworker', { timeout: 15000 }));
}

/** A fresh tab on the test page, open once the extension says ON for it. */
async function open(): Promise<Page> {
  const page = await ctx!.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('page console:', m.text());
  });
  await page.goto(base);
  const sw = await worker();
  const started = Date.now();
  for (;;) {
    const on = await sw.evaluate(async () => {
      const tabs: { id?: number }[] = await chrome.tabs.query({ active: true });
      for (const tab of tabs) if (tab.id !== undefined && (await chrome.action.getBadgeText({ tabId: tab.id })) === 'ON') return true;
      return false;
    });
    if (on) return page;
    if (Date.now() - started > 20000) throw new Error('the extension never became ready on the test page');
    await new Promise((r) => setTimeout(r, 100));
  }
}

const received = (page: Page): Promise<Received[]> =>
  page.evaluate(() =>
    [...document.querySelectorAll('pre.file')].map((p: any): Received => ({
      name: p.dataset.name ?? '',
      type: p.dataset.type ?? '',
      size: Number(p.dataset.size),
      how: p.dataset.how ?? '',
      text: p.textContent ?? '',
    })),
  );

/** Wait for the panel; its words are in a closed shadow root, so only its kind can be read. */
const panel = async (page: Page, kind: 'panel' | 'warn'): Promise<void> => {
  const el = await page.waitForSelector(`noai-panel[data-noai="${kind}"]`, { state: 'attached', timeout: 20000 });
  assert.ok(el, `no ${kind} panel appeared`);
};

const waitForFiles = (page: Page, n: number): Promise<unknown> => page.waitForFunction((n: number) => document.querySelectorAll('pre.file').length >= n, n, { timeout: 20000 });

const clean = (text: string): void => {
  for (const w of SECRET_WORDS) assert.ok(!text.includes(w), `"${w}" reached the website: ${text}`);
};

const ready = (t: TestContext): boolean => {
  if (skip) t.skip(skip);
  return !skip;
};

describe('extension in a browser', () => {
  it('hides typed details before the page gets them', async (t) => {
    if (!ready(t)) return;
    const page = await open();
    await page.click('#prompt-textarea');
    await page.keyboard.type('Call Sami Haddad on 0551234567 about the renewal.');
    await page.keyboard.press('Enter');
    await panel(page, 'panel');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('#received > pre:not(.file)').length > 0, undefined, { timeout: 10000 });
    const got = await page.evaluate((): string => document.querySelector('#received > pre:not(.file)')?.textContent ?? '');
    clean(got);
    assert.match(got, /Call \[PERSON_\d+\] on \[PHONE_\d+\] about the renewal\./);
    await page.close();
  });

  it('attaching a PDF, a text file, a Word file and JSON hands the page .redacted.txt copies with nothing planted inside', async (t) => {
    if (!ready(t)) return;
    const page = await open();
    const names = ['upload-note.pdf', 'upload-note.txt', 'upload-note.docx', 'upload-note.json'];
    await page.setInputFiles('#file-input', names.map(fixture));
    await panel(page, 'panel');
    assert.deepEqual(await received(page), [], 'nothing reaches the page before the person chooses');
    // the panel's Attach protected button has the keyboard
    await page.keyboard.press('Enter');
    await waitForFiles(page, 4);
    const got = await received(page);
    assert.equal(got.length, 4);
    assert.deepEqual(got.map((g) => g.name).sort(), names.map((n) => `${n}.redacted.txt`).sort());
    for (const g of got) {
      assert.equal(g.type, 'text/plain');
      assert.equal(g.how, 'input');
      clean(g.text);
      assert.match(g.text, /\[PERSON_\d+\]/, `${g.name} should carry a placeholder`);
    }
    const json = got.find((g) => g.name.startsWith('upload-note.json'))!;
    const back = JSON.parse(json.text) as typeof NOTE_JSON;
    assert.deepEqual(Object.keys(back), Object.keys(NOTE_JSON), 'JSON keeps its shape');
    assert.equal(back.total, NOTE_JSON.total);
    assert.equal(back.items[0]!.sku, 'RNW-24');
    const pdf = got.find((g) => g.name.startsWith('upload-note.pdf'))!;
    assert.match(pdf.text, /^Renewal brief, 3 December 2026\nCustomer: \[PERSON_\d+\]\nPhone: \[PHONE_\d+\]/);
    const person = /\[PERSON_\d+\]/.exec(pdf.text)![0];
    for (const g of got) assert.ok(g.text.includes(person), `${g.name}: the same name is the same placeholder in every file`);
    // the input the page could read now holds the copies, not the originals
    assert.deepEqual(await page.evaluate((): string[] => [...document.querySelector('#file-input').files].map((f: any) => f.name).sort()), names.map((n) => `${n}.redacted.txt`).sort());
    await page.close();
  });

  it('a file dropped on the box and a file pasted into it go the same way', async (t) => {
    if (!ready(t)) return;
    const page = await open();
    const dt = await page.evaluateHandle((text: string) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'dropped.txt', { type: 'text/plain' }));
      return dt;
    }, 'Dropped note: call Sami Haddad on 0551234567.');
    await page.dispatchEvent('#composer', 'drop', { dataTransfer: dt });
    await panel(page, 'panel');
    await page.keyboard.press('Enter');
    await waitForFiles(page, 1);
    const [drop] = await received(page);
    assert.equal(drop!.name, 'dropped.txt.redacted.txt');
    assert.equal(drop!.how, 'drop');
    clean(drop!.text);
    // Playwright's dispatchEvent knows no ClipboardEvent, so the paste is made in the page, as the site's own tests would
    await page.evaluate((text: string) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'pasted.csv', { type: 'text/csv' }));
      document.querySelector('#prompt-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, 'name,phone\nSami Haddad,0551234567\n');
    await panel(page, 'panel');
    await page.keyboard.press('Enter');
    await waitForFiles(page, 2);
    const paste = (await received(page)).find((g) => g.how === 'paste')!;
    assert.equal(paste.name, 'pasted.csv.redacted.txt');
    clean(paste.text);
    assert.match(paste.text, /^name,phone\n\[PERSON_\d+\],\[PHONE_\d+\]/);
    await page.close();
  });

  it('refuses a scanned PDF and a kind it cannot read; the page gets nothing', async (t) => {
    if (!ready(t)) return;
    const page = await open();
    await page.setInputFiles('#file-input', fixture('scan.pdf'));
    await panel(page, 'warn');
    assert.deepEqual(await received(page), []);
    assert.equal(await page.evaluate((): number => document.querySelector('#file-input').files.length), 0, 'the original left the input');
    const png = join(profile, 'photo.png');
    writeFileSync(png, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
    await page.evaluate((): void => document.querySelector('noai-panel')?.remove());
    await page.setInputFiles('#file-input', png);
    await panel(page, 'warn');
    await new Promise((r) => setTimeout(r, 500));
    assert.deepEqual(await received(page), []);
    await page.close();
  });

  it('as written hands over the original, and every send has a receipt that verifies', async (t) => {
    if (!ready(t)) return;
    const page = await open();
    await page.setInputFiles('#file-input', fixture('upload-note.txt'));
    await panel(page, 'panel');
    // Tab moves from Attach protected to Undo, attach as written
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await waitForFiles(page, 1);
    const [orig] = await received(page);
    assert.equal(orig!.name, 'upload-note.txt');
    assert.ok(orig!.text.includes('Sami Haddad'), 'as written means the original');
    await page.close();
    // receipts: one per message and per file handed over in this run, chained, verifiable with the gateway's own check
    const sw = await worker();
    const { receipts, ledger } = await sw.evaluate((): Promise<{ receipts: SignedDisclosure[]; ledger: LedgerEntry[] }> => chrome.storage.local.get(['receipts', 'ledger']));
    // 1 message + 4 copies + 1 drop + 1 paste + 1 as written
    assert.equal(receipts.length, 8, `receipts: ${JSON.stringify(receipts.map((r) => r.receipt.statement.slice(0, 40)))}`);
    assert.equal(ledger.length, 8);
    const written = receipts.filter((r) => /NOT hidden/.test(r.receipt.statement));
    assert.equal(written.length, 1);
    assert.equal(written[0]!.receipt.payloadBytes, 160, 'the as written receipt hashes the original file, all 160 bytes of it');
    assert.equal(written[0]!.receipt.redactions['PERSON'], 1);
    for (const r of receipts) assert.equal(r.receipt.model, 'web:local-test');
    const check = verifyLedger(ledger, receipts);
    assert.equal(check.valid, true, JSON.stringify(check));
  });
});
