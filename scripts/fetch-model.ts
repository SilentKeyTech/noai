/**
 * One-time install step: download the on-device models into models/.
 *
 * This is the only moment NOAI's retrieval and name finding touch the network,
 * it happens before any note exists, and it downloads rather than uploads.
 * Nothing about the owner is in the request. Each file is checked against the
 * SHA-256 pinned in src/ (embed.ts for the embedding model, ner.ts for the
 * NER model) and discarded if it does not match.
 *
 *   npm run model            fetch what is missing, check what is present
 *   npm run model -- --pin   print the SHA-256 of every model file on disk,
 *                            ready to paste into src/embed.ts or src/ner.ts
 *
 * The NER model's hashes are null until pinned: no NER model has been fetched
 * and checked by hand yet. A file whose pinned hash is null is downloaded and
 * saved as is, with a warning, and src/ner.ts refuses to run it until its
 * hash is pasted in. So: npm run model, npm run model -- --pin, paste, commit.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from '../src/crypto.ts';
import { MODEL, modelDir } from '../src/embed.ts';
import { NER_MODEL, nerDir } from '../src/ner.ts';

interface ModelFile {
  url: string;
  /** where it is saved */
  path: string;
  /** what to paste into: "src/embed.ts MODEL.onnxSha256" */
  pin: string;
  hash: string | null;
  /** a model NOAI works without: a failed download is reported, not fatal */
  optional: boolean;
}

const EMBED_BASE = 'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main';
const NER_BASE = 'https://huggingface.co/Xenova/distilbert-base-multilingual-cased-ner-hrl/resolve/main';

const FILES: ModelFile[] = [
  { url: `${EMBED_BASE}/onnx/model_quantized.onnx`, path: join(modelDir(), MODEL.onnx), pin: 'src/embed.ts MODEL.onnxSha256', hash: MODEL.onnxSha256, optional: false },
  { url: `${EMBED_BASE}/vocab.txt`, path: join(modelDir(), MODEL.vocab), pin: 'src/embed.ts MODEL.vocabSha256', hash: MODEL.vocabSha256, optional: false },
  { url: `${NER_BASE}/onnx/model_quantized.onnx`, path: join(nerDir(), NER_MODEL.onnx), pin: 'src/ner.ts NER_MODEL.onnxSha256', hash: NER_MODEL.onnxSha256, optional: true },
  { url: `${NER_BASE}/vocab.txt`, path: join(nerDir(), NER_MODEL.vocab), pin: 'src/ner.ts NER_MODEL.vocabSha256', hash: NER_MODEL.vocabSha256, optional: true },
  { url: `${NER_BASE}/config.json`, path: join(nerDir(), NER_MODEL.config), pin: 'src/ner.ts NER_MODEL.configSha256', hash: NER_MODEL.configSha256, optional: true },
];

if (process.argv.includes('--pin')) {
  let missing = 0;
  for (const f of FILES) {
    if (!existsSync(f.path)) {
      console.log(`absent   ${f.path}`);
      missing += 1;
      continue;
    }
    const got = sha256(await readFile(f.path));
    const state = f.hash === null ? 'unpinned' : f.hash === got ? 'pinned  ' : 'DIFFERS ';
    console.log(`${state} ${f.pin}: '${got}',`);
  }
  if (missing) console.log(`${String(missing)} file(s) absent. Run npm run model first.`);
  process.exit(0);
}

let unpinned = 0;
for (const f of FILES) {
  await mkdir(join(f.path, '..'), { recursive: true });
  const name = f.path.slice(modelDir().length).replace(/^[\\/]/, '');
  if (existsSync(f.path)) {
    if (f.hash === null) {
      console.log(`present  ${name} (unpinned: run npm run model -- --pin)`);
      unpinned += 1;
      continue;
    }
    if (sha256(await readFile(f.path)) === f.hash) {
      console.log(`ok       ${name} (already present, hash matches)`);
      continue;
    }
  }
  let bytes: Buffer;
  try {
    const res = await fetch(f.url);
    if (!res.ok) throw new Error(`${f.url} returned ${String(res.status)}`);
    bytes = Buffer.from(await res.arrayBuffer());
  } catch (e) {
    if (!f.optional) throw e;
    console.log(`skipped  ${name}: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  const got = sha256(bytes);
  if (f.hash !== null && got !== f.hash) throw new Error(`${name}: expected ${f.hash}, got ${got}. Not saved.`);
  await writeFile(`${f.path}.tmp`, bytes);
  await rename(`${f.path}.tmp`, f.path);
  if (f.hash === null) {
    console.log(`fetched  ${name}  ${(bytes.length / 1e6).toFixed(1)} MB  sha256 ${got.slice(0, 16)}  UNPINNED: not run until its hash is pasted into ${f.pin}`);
    unpinned += 1;
  } else {
    console.log(`fetched  ${name}  ${(bytes.length / 1e6).toFixed(1)} MB  sha256 ${got.slice(0, 16)}`);
  }
}
console.log(`Models in ${modelDir()}`);
if (unpinned) console.log(`${String(unpinned)} file(s) unpinned. Run npm run model -- --pin, paste the hashes into src/, and commit. Until then the NER reading stays off.`);
