/**
 * Check that what is published is what the source builds.
 *
 *   npm run verify-deploy                          build into a temporary folder and print the manifest
 *   npm run verify-deploy -- --out manifest.txt    also write it, in the format `sha256sum -c` reads
 *   npm run verify-deploy -- --against <file|url>  compare with a manifest kept elsewhere, or published
 *   npm run verify-deploy -- --site <url>          fetch every built file from a running site and compare
 *
 * The build scripts are reproducible (scripts/reproducible.ts), so the manifest
 * of a commit is one fixed thing. An outsider can build the commit, run this,
 * and compare with the manifest the owner published or with the live site
 * itself, file by file. The relay is a function, not a file the site serves,
 * so this covers the page and the libraries it loads, not the relay's code:
 * see docs/TRUST.md for what that leaves open.
 *
 * The embedding model is part of the published site when the owner has run
 * `npm run model` before building. Without it the manifest has no models/
 * entries, and a comparison with a site that has them reports them as missing.
 *
 * Exit code 0 when nothing differs (or nothing was compared), 1 otherwise.
 */
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildExtension, EXTENSION } from './build-extension.ts';
import { buildWeb, GENERATED, WEB_APP } from './build-web.ts';
import { compareManifests, type Difference, manifestOf, manifestText, parseManifest } from './reproducible.ts';

const quiet = (): void => undefined;

/**
 * Build the site and the extension into `dir`, from the sources in the
 * repository, exactly as a deploy does: the checked-in files of web/app and
 * extension/ copied in, then the generated parts built next to them.
 */
export async function buildInto(dir: string): Promise<Map<string, string>> {
  const web = join(dir, 'web', 'app');
  const generated = GENERATED.map((g) => join(WEB_APP, g));
  await cp(WEB_APP, web, { recursive: true, filter: (p) => !generated.some((g) => p === g || p.startsWith(`${g}/`) || p.startsWith(`${g}\\`)) });
  await buildWeb(web, quiet);
  const ext = join(dir, 'extension');
  const lib = join(EXTENSION, 'lib');
  await cp(EXTENSION, ext, { recursive: true, filter: (p) => !(p === lib || p.startsWith(`${lib}/`) || p.startsWith(`${lib}\\`)) });
  await buildExtension(join(ext, 'lib'), quiet);
  return manifestOf(dir);
}

/** Build in a fresh temporary folder, removed afterwards unless `keep` is set. */
export async function buildManifest(keep?: string): Promise<Map<string, string>> {
  const dir = keep ?? (await mkdtemp(join(tmpdir(), 'noai-deploy-')));
  try {
    return await buildInto(dir);
  } finally {
    if (!keep) await rm(dir, { recursive: true, force: true });
  }
}

export type Fetch = (url: string) => Promise<{ ok: boolean; status: number; bytes(): Promise<Uint8Array> }>;
const httpGet: Fetch = async (url) => {
  const res = await fetch(url, { headers: { 'cache-control': 'no-cache' } });
  return { ok: res.ok, status: res.status, bytes: async () => new Uint8Array(await res.arrayBuffer()) };
};

/** A manifest from a path on disk or a URL. */
export async function readManifest(from: string, get: Fetch = httpGet): Promise<Map<string, string>> {
  if (/^https?:\/\//.test(from)) {
    const res = await get(from);
    if (!res.ok) throw new Error(`${from} answered ${String(res.status)}.`);
    return parseManifest(new TextDecoder().decode(await res.bytes()));
  }
  return parseManifest(await readFile(from, 'utf8'));
}

/**
 * Fetch each file of the site from a base URL and hash what came back. Only
 * the web/app part of the manifest: the extension is not served by the site.
 * A file the site does not have hashes as nothing, which reads as missing.
 */
export async function siteManifest(base: string, ours: Map<string, string>, get: Fetch = httpGet): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const origin = base.replace(/\/$/, '');
  for (const path of ours.keys()) {
    if (!path.startsWith('web/app/')) continue;
    const res = await get(`${origin}/${path.slice('web/app/'.length)}`);
    if (!res.ok) continue;
    out.set(path, createHash('sha256').update(await res.bytes()).digest('hex'));
  }
  return out;
}

export const describeDifferences = (d: Difference[]): string =>
  d.map((x) => `${x.kind === 'missing' ? 'missing here' : x.kind === 'extra' ? 'not there' : 'differs'}  ${x.path}`).join('\n');

export async function main(argv: string[], get: Fetch = httpGet, log: (s: string) => void = console.log): Promise<number> {
  const args = [...argv];
  const option = (name: string): string | undefined => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    return args.splice(i, 2)[1];
  };
  const out = option('--out');
  const against = option('--against');
  const site = option('--site');
  const keep = option('--keep');
  if (args.length) throw new Error('Usage: node scripts/verify-deploy.ts [--out <file>] [--against <file|url>] [--site <url>] [--keep <dir>]');
  const ours = await buildManifest(keep);
  const text = manifestText(ours);
  if (out) {
    await writeFile(out, text);
    log(`${String(ours.size)} files, manifest written to ${out}.`);
  } else log(text.trimEnd());
  let code = 0;
  if (against) {
    const theirs = await readManifest(against, get);
    const diff = compareManifests(ours, theirs);
    log(diff.length ? `${String(diff.length)} difference${diff.length === 1 ? '' : 's'} against ${against}:\n${describeDifferences(diff)}` : `Same as ${against}: ${String(theirs.size)} files, every hash equal.`);
    if (diff.length) code = 1;
  }
  if (site) {
    const theirs = await siteManifest(site, ours, get);
    const webOnly = new Map([...ours].filter(([p]) => p.startsWith('web/app/')));
    const diff = compareManifests(webOnly, theirs);
    log(diff.length ? `${String(diff.length)} difference${diff.length === 1 ? '' : 's'} against ${site}:\n${describeDifferences(diff)}` : `Same as ${site}: ${String(theirs.size)} files, every hash equal.`);
    if (diff.length) code = 1;
  }
  return code;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(e instanceof Error ? e.message : e);
      process.exitCode = 1;
    },
  );
}
