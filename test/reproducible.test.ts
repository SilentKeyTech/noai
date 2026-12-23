/**
 * The builds are the same bytes every time. Two builds of this checkout, into
 * two folders, must give one manifest, with every output file at the fixed
 * time, so an outsider can build the commit and compare it with what is
 * published, file by file.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { buildExtension } from '../scripts/build-extension.ts';
import { buildWeb } from '../scripts/build-web.ts';
import { compareManifests, FIXED_TIME, manifestOf, manifestText, parseManifest, sortedFiles } from '../scripts/reproducible.ts';
import { buildInto, main as verifyDeploy, readManifest, siteManifest } from '../scripts/verify-deploy.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});
async function tmp(): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), 'noai-build-'));
  dirs.push(d);
  return d;
}
const quiet = (): void => undefined;
const SLOW = { timeout: 180_000 };

describe('the builds are reproducible', () => {
  it('two web builds are the same bytes, and every output file carries the fixed time', SLOW, async () => {
    const [a, b] = [await tmp(), await tmp()];
    await buildWeb(a, quiet);
    await buildWeb(b, quiet);
    const [ma, mb] = [await manifestOf(a), await manifestOf(b)];
    assert.ok(ma.size > 50, 'the vendored libraries are there');
    assert.ok(ma.has('lib/core/redact.js') && ma.has('demo-notes.json') && ma.has('vendor/ort/ort-wasm-simd-threaded.wasm'));
    assert.deepEqual(compareManifests(ma, mb), []);
    assert.equal(manifestText(ma), manifestText(mb));
    for (const f of await sortedFiles(a)) assert.equal((await stat(join(a, f))).mtime.getTime(), FIXED_TIME.getTime(), f);
    assert.equal((await stat(join(a, 'vendor'))).mtime.getTime(), FIXED_TIME.getTime());
    for (const f of await sortedFiles(a)) {
      if (!f.endsWith('.js')) continue;
      const text = await readFile(join(a, f), 'utf8');
      assert.ok(!text.includes(a) && !text.includes(tmpdir()), `${f} names the folder it was built in`);
    }
  });

  it('two extension builds are the same bytes, name no absolute path, and carry the fixed time', SLOW, async () => {
    const [a, b] = [await tmp(), await tmp()];
    await buildExtension(join(a, 'lib'), quiet);
    await buildExtension(join(b, 'lib'), quiet);
    const [ma, mb] = [await manifestOf(a), await manifestOf(b)];
    assert.ok(ma.has('lib/src/redact.js') && ma.has('lib/extension/src/content.js'));
    assert.deepEqual(compareManifests(ma, mb), []);
    for (const f of await sortedFiles(a)) {
      assert.equal((await stat(join(a, f))).mtime.getTime(), FIXED_TIME.getTime(), f);
      const text = await readFile(join(a, f), 'utf8');
      assert.ok(!text.includes(a) && !text.includes(tmpdir()), `${f} names the folder it was built in`);
      assert.match(text, /^\/\/ Generated from (src|extension\/src)\/[\w./-]+\.ts by scripts\/build-extension\.ts\. Do not edit\.\n/);
    }
  });

  it('verify-deploy builds the whole site and extension twice to one manifest, and compares', SLOW, async () => {
    const [a, b] = [await tmp(), await tmp()];
    const [ma, mb] = [await buildInto(a), await buildInto(b)];
    assert.deepEqual(compareManifests(ma, mb), []);
    assert.ok(ma.has('web/app/index.html') && ma.has('web/app/lib/gate.js') && ma.has('web/app/lib/core/prompt.js') && ma.has('extension/manifest.json') && ma.has('extension/lib/src/redact.js'));
    assert.ok(![...ma.keys()].some((p) => p.startsWith('web/app/') && p.endsWith('.ts')), 'the site serves no TypeScript source');

    const file = join(a, 'manifest.txt');
    await writeFile(file, manifestText(ma));
    assert.deepEqual(await readManifest(file), ma);
    assert.deepEqual(parseManifest(`${manifestText(ma)}\nnot a line\n`), ma);

    const lines: string[] = [];
    const code = await verifyDeploy(['--against', file, '--keep', b], undefined, (s) => lines.push(s));
    assert.equal(code, 0, lines.join('\n'));
    assert.match(lines.at(-1)!, /^Same as .*: \d+ files, every hash equal\.$/);

    const theirs = new Map(ma);
    theirs.set('web/app/index.html', '0'.repeat(64));
    theirs.delete('web/app/lib/gate.js');
    theirs.set('web/app/extra.js', '1'.repeat(64));
    await writeFile(file, manifestText(theirs));
    const diff = compareManifests(ma, theirs);
    assert.deepEqual(diff, [
      { path: 'web/app/extra.js', kind: 'missing' },
      { path: 'web/app/index.html', kind: 'changed' },
      { path: 'web/app/lib/gate.js', kind: 'extra' },
    ]);
    const again: string[] = [];
    assert.equal(await verifyDeploy(['--against', file, '--keep', b], undefined, (s) => again.push(s)), 1);
    assert.match(again.at(-1)!, /3 differences against .*\nmissing here  web\/app\/extra\.js\ndiffers  web\/app\/index\.html\nnot there  web\/app\/lib\/gate\.js/);
  });

  it('compares with a site by fetching each file of the build, through whatever fetch it is given', SLOW, async () => {
    const a = await tmp();
    const ma = await buildInto(a);
    const served = new Map<string, Uint8Array>();
    for (const p of ma.keys()) if (p.startsWith('web/app/')) served.set(`https://site.example/${p.slice(8)}`, await readFile(join(a, p)));
    const asked: string[] = [];
    const get = async (url: string) => {
      asked.push(url);
      const body = served.get(url);
      return { ok: !!body, status: body ? 200 : 404, bytes: async () => body ?? new Uint8Array() };
    };
    const same = await siteManifest('https://site.example/', ma, get);
    assert.deepEqual(compareManifests(new Map([...ma].filter(([p]) => p.startsWith('web/app/'))), same), []);
    assert.ok(asked.includes('https://site.example/index.html') && asked.includes('https://site.example/lib/core/redact.js'));
    assert.ok(!asked.some((u) => u.includes('extension/')), 'the extension is not on the site');

    served.set('https://site.example/lib/gate.js', new Uint8Array([1, 2, 3]));
    served.delete('https://site.example/app.js');
    const lines: string[] = [];
    const code = await verifyDeploy(['--site', 'https://site.example', '--keep', a], get, (s) => lines.push(s));
    assert.equal(code, 1);
    assert.match(lines.at(-1)!, /2 differences against https:\/\/site\.example:\nnot there  web\/app\/app\.js\ndiffers  web\/app\/lib\/gate\.js/);
    const manifestUrl = 'https://site.example/manifest.txt';
    served.set(manifestUrl, new TextEncoder().encode(manifestText(ma)));
    assert.deepEqual(await readManifest(manifestUrl, get), ma);
  });
});
