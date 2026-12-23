/**
 * Build the browser extension into extension/lib, ready to load unpacked.
 *
 * Like build-web.ts, the redaction modules in src/ are transpiled, not
 * rewritten, so the extension hides exactly what the gateway and the tests
 * hide. extension/lib mirrors the repo layout (lib/src, lib/extension/src) so
 * relative imports work unchanged once .ts becomes .js.
 *
 *   npm run build:extension
 *   then chrome://extensions → Developer mode → Load unpacked → the extension folder
 */
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import ts from 'typescript';

const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ext = join(root, 'extension');
const lib = join(ext, 'lib');
const vendor = join(ext, 'vendor');
/** the shared modules the extension needs from src/: what redact.ts imports, the PDF line layout, and nothing that touches Node */
const SHARED = ['names', 'redact', 'ingest'];

async function transpile(from: string, to: string): Promise<void> {
  const src = await readFile(from, 'utf8');
  if (/from\s+['"]node:/.test(src)) throw new Error(`${relative(root, from)} imports a Node built-in and cannot run in the browser.`);
  const out = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: false },
    fileName: from,
  }).outputText.replace(/(from\s+['"]\.{1,2}\/[\w./-]+)\.ts(['"])/g, '$1.js$2');
  await mkdir(dirname(to), { recursive: true });
  await writeFile(to, `// Generated from ${relative(root, from).replaceAll('\\', '/')} by scripts/build-extension.ts. Do not edit.\n${out}`);
}

await rm(lib, { recursive: true, force: true });
for (const name of SHARED) await transpile(join(root, 'src', `${name}.ts`), join(lib, 'src', `${name}.js`));
let count = SHARED.length;
for (const f of await readdir(join(ext, 'src'), { recursive: true })) {
  if (!f.endsWith('.ts')) continue;
  await transpile(join(ext, 'src', f), join(lib, 'extension', 'src', f.replace(/\.ts$/, '.js')));
  count++;
}
console.log(`extension  ${String(count)} modules`);

// pdf.js reads attached PDFs in the tab. Only the reader and its worker module, with the licence; no viewer, fonts or canvas.
await rm(vendor, { recursive: true, force: true });
await mkdir(join(vendor, 'pdfjs'), { recursive: true });
for (const f of ['build/pdf.min.mjs', 'build/pdf.worker.min.mjs', 'LICENSE']) {
  await cp(join(root, 'node_modules', 'pdfjs-dist', f), join(vendor, 'pdfjs', basename(f)));
}
console.log('vendor     pdfjs');
console.log(`Built ${ext}`);
