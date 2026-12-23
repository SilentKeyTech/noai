/**
 * Build the browser extension into extension/lib, ready to load unpacked.
 *
 * Like build-web.ts, the redaction modules in src/ are transpiled, not
 * rewritten, so the extension hides exactly what the gateway and the tests
 * hide. extension/lib mirrors the repo layout (lib/src, lib/extension/src) so
 * relative imports work unchanged once .ts becomes .js.
 *
 * Reproducible in the same way as the web build: sources are read in one
 * order, nothing from the clock or the machine goes into a file, and every
 * output gets the same fixed modification time.
 *
 *   npm run build:extension
 *   then chrome://extensions → Developer mode → Load unpacked → the extension folder
 */
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { fixTimes, sortedFiles } from './reproducible.ts';

const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
export const EXTENSION = join(root, 'extension');
export const EXTENSION_LIB = join(EXTENSION, 'lib');
/** the shared modules the extension needs from src/: what redact.ts imports, and nothing that touches Node */
const SHARED = ['names', 'redact'];

async function transpile(from: string, to: string): Promise<void> {
  const src = await readFile(from, 'utf8');
  if (/from\s+['"]node:/.test(src)) throw new Error(`${relative(root, from)} imports a Node built-in and cannot run in the browser.`);
  const out = ts.transpileModule(src, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: false },
    fileName: relative(root, from).replaceAll('\\', '/'),
  }).outputText.replace(/(from\s+['"]\.{1,2}\/[\w./-]+)\.ts(['"])/g, '$1.js$2');
  await mkdir(dirname(to), { recursive: true });
  await writeFile(to, `// Generated from ${relative(root, from).replaceAll('\\', '/')} by scripts/build-extension.ts. Do not edit.\n${out}`);
}

/** Build into `lib` (extension/lib by default) from the sources in the repository. */
export async function buildExtension(lib = EXTENSION_LIB, log: (line: string) => void = console.log): Promise<void> {
  await rm(lib, { recursive: true, force: true });
  for (const name of SHARED) await transpile(join(root, 'src', `${name}.ts`), join(lib, 'src', `${name}.js`));
  let count = SHARED.length;
  for (const f of await sortedFiles(join(EXTENSION, 'src'))) {
    if (!f.endsWith('.ts')) continue;
    await transpile(join(EXTENSION, 'src', f), join(lib, 'extension', 'src', f.replace(/\.ts$/, '.js')));
    count++;
  }
  await fixTimes(lib);
  log(`extension  ${String(count)} modules`);
  log(`Built ${dirname(lib)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildExtension();
