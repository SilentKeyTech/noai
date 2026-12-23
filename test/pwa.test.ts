/**
 * The installable app and its share target: the manifest is valid and points
 * at files that exist, the service worker parses and never reaches another
 * origin, and share.html is wired to the app. The shell list the build writes
 * is checked against the files on disk. npm test builds web/app first.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';
import { readSource } from './source.ts';

const app = new URL('../web/app/', import.meta.url);
const read = (f: string): string => readFileSync(new URL(f, app), 'utf8');

interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  icons: { src: string; sizes: string; type: string }[];
  share_target: { action: string; method: string; enctype: string; params: { title: string; text: string; url: string; files: { name: string; accept: string[] }[] } };
}

describe('W1 the manifest', () => {
  const m = JSON.parse(read('manifest.webmanifest')) as Manifest;

  it('W1.1 has what an installable app needs, and every icon is a file in web/app/brand', () => {
    assert.equal(m.name, 'NOAI+');
    assert.equal(m.short_name, 'NOAI');
    assert.equal(m.display, 'standalone');
    assert.equal(m.start_url, './');
    assert.equal(m.scope, './');
    assert.ok(m.icons.length >= 1);
    for (const i of m.icons) {
      assert.match(i.src, /^\.\/brand\//);
      assert.ok(existsSync(new URL(i.src, app)), `${i.src} is missing`);
      assert.equal(i.type, 'image/svg+xml');
    }
  });

  it('W1.2 the share target is a multipart POST to share.html taking text, a link, and text, markdown or PDF files', () => {
    const s = m.share_target;
    assert.equal(s.action, './share.html');
    assert.equal(s.method, 'POST');
    assert.equal(s.enctype, 'multipart/form-data');
    assert.deepEqual([s.params.title, s.params.text, s.params.url], ['title', 'text', 'url']);
    assert.equal(s.params.files.length, 1);
    assert.equal(s.params.files[0]!.name, 'files');
    for (const t of ['text/plain', 'text/markdown', 'application/pdf']) assert.ok(s.params.files[0]!.accept.includes(t), t);
    assert.ok(existsSync(new URL(s.action, app)));
  });

  it('W1.3 index.html links the manifest and registers the worker from its own origin', () => {
    const html = read('index.html');
    assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
    assert.match(html, /<script type="module" src="\.\/pwa\.js"><\/script>/);
    assert.match(read('pwa.js'), /serviceWorker\.register\('\.\/sw\.js'\)/);
  });
});

describe('W2 the service worker', () => {
  const code = read('sw.js');

  it('W2.1 parses as a classic script, and loads only the generated shell list', () => {
    assert.doesNotThrow(() => new Script(code, { filename: 'sw.js' }));
    assert.deepEqual([...code.matchAll(/importScripts\(([^)]*)\)/g)].map((x) => x[1]), ["'./lib/shell.js'"]);
  });

  it('W2.2 names no other origin anywhere, and steps aside for any request that is not on its own', () => {
    const s = readSource(new URL('sw.js', app));
    for (const str of s.strings) assert.ok(!/^[a-z]+:\/\//i.test(str), `an absolute URL in sw.js: ${str}`);
    assert.ok(!/https?:\/\//.test(code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'a URL in the code');
    assert.match(code, /if \(url\.origin !== self\.location\.origin\) return;/);
    assert.deepEqual([...code.matchAll(/fetch\(([^)]*)\)/g)].map((x) => x[1]), ['event.request'], 'the only request it makes is the browser\'s own, passed on');
    assert.ok(!/XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts\(\s*[^'"]/.test(code));
    // The share POST is answered with a redirect to its own share page, and only that path is intercepted for POST.
    assert.match(code, /Response\.redirect\(new URL\('\.\/share\.html', base\)\.href, 303\)/);
    assert.match(code, /event\.request\.method === 'POST' && url\.pathname === SHARE_PATH/);
    assert.match(code, /if \(event\.request\.method !== 'GET'\) return;/);
  });

  it('W2.3 the shell list the build wrote names files that exist, sorted, unique, with one version for the set', () => {
    const shell = read('lib/shell.js');
    const list = JSON.parse(/NOAI_SHELL = (\[.*?\]);/s.exec(shell)![1]!) as string[];
    const version = /NOAI_SHELL_VERSION = "([0-9a-f]+)"/.exec(shell)![1]!;
    assert.equal(version.length, 16);
    assert.deepEqual(list, [...new Set(list)].sort(), 'not sorted or not unique');
    for (const f of list) {
      assert.match(f, /^\.\//);
      const p = fileURLToPath(new URL(f, app));
      assert.ok(existsSync(p) && statSync(p).isFile(), `${f} is in the shell but not on disk`);
    }
    for (const must of ['./index.html', './share.html', './app.js', './sw.js', './manifest.webmanifest', './lib/gate.js', './lib/core/deny.js']) {
      if (must === './sw.js') assert.ok(!list.includes(must), 'the worker must not cache itself');
      else assert.ok(list.includes(must), `${must} is not in the shell`);
    }
    assert.ok(!list.some((f) => f.startsWith('./vendor/ort') || f.startsWith('./models/') || f.startsWith('./api/')), 'the heavy or live files are not shell');
    assert.ok(!list.includes('./lib/shell.js'));
  });
});

describe('W3 the share page', () => {
  it('W3.1 is present, loads only its own module, and has the two choices and a way out', () => {
    const html = read('share.html');
    assert.ok(!/(src|href)=["']https?:/.test(html), 'share.html loads something from elsewhere');
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>\s*\S/.test(html), 'inline script would need the CSP loosened');
    assert.match(html, /<script type="module" src="\.\/share\.js"><\/script>/);
    assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
    for (const id of ['ask', 'note', 'discard', 'what', 'empty', 'got']) assert.match(html, new RegExp(`id="${id}"`), id);
    assert.match(html, /iOS does not offer this yet/);
  });

  it('W3.2 share.js reads the stash from the share cache, hands it to the app store as share.pending, and clears it', () => {
    const js = read('share.js');
    assert.match(js, /caches\.open\(SHARE_CACHE\)/);
    assert.match(js, /idbStore\(\)\.put\('share\.pending'/);
    assert.match(js, /caches\.delete\(SHARE_CACHE\)/);
    assert.match(js, /location\.replace\('\.\/'\)/);
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(js));
    // app.js takes share.pending exactly once and only with the vault open.
    const appJs = read('app.js');
    assert.match(appJs, /store\.get\('share\.pending'\)/);
    assert.match(appJs, /store\.del\('share\.pending'\)/);
    assert.ok(appJs.indexOf("if (!vault) {\n    $('sharewait')") < appJs.indexOf("store.del('share.pending')"), 'the item is taken before the vault is checked');
  });

  it('W3.3 the preview in the page: markup, toggles and the deny panel are present', () => {
    const html = read('index.html');
    for (const id of ['preview', 'pvlist', 'pvq', 'pvsend', 'pvcancel', 'pvtotals', 'denylist', 'denykey', 'denyadd', 'sharewait']) assert.match(html, new RegExp(`id="${id}"`), id);
    const appJs = read('app.js');
    assert.match(appJs, /respond\(vault, cfg, q, \{ embedder, preview: showPreview \}\)/, 'every question goes through the preview');
    assert.match(appJs, /class="pvkeep"/);
    assert.match(appJs, /class="pvnever"/);
    assert.match(appJs, /denyPassages\(store, never\)/);
  });
});
