/**
 * Put an anchor on record somewhere this device cannot rewrite.
 *
 *   node scripts/anchor-publish.ts git <repo dir>        commit the newest anchor to a git repository you own
 *   node scripts/anchor-publish.ts rfc3161 <url>         have an RFC 3161 time stamping authority sign its hash
 *   options: --root <vault root> (default NOAI_HOME or .noai), --seq <n> (an older anchor instead of the newest)
 *
 * Two publishers, each the simplest thing that an outsider can check:
 *
 *   git      appends the anchor line to noai-anchors/<device key>.jsonl in the
 *            repository and commits it with a fixed message. Push that commit
 *            anywhere (GitHub, a colleague's machine) and its hash, and the
 *            date the host recorded, say the chain had this head by then.
 *
 *   rfc3161  sends sha256(anchor line) to a time stamping authority and keeps
 *            the signed TimeStampToken it returns. The token says the
 *            authority saw that hash at that time. The line itself never
 *            leaves the device, and it holds no disclosed text anyway.
 *
 * Either proof is appended to anchors.jsonl after the anchor, and `noai verify`
 * lists it. This file is the only place NOAI itself runs git, and it is in
 * scripts/, outside src/, where test/gate.test.ts allows it. The HTTP call for
 * RFC 3161 is a parameter, so the tests use a responder of their own.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { type Anchor, type AnchorProof, anchorDigest, anchorLine, appendProof, keyFingerprint, readAnchors } from '../src/anchor.ts';
import { noaiHome } from '../src/home.ts';

// ---------------------------------------------------------------- git

export type GitRunner = (dir: string, args: string[]) => Promise<string>;

const execFileP = promisify(execFile);
export const runGit: GitRunner = async (dir, args) => {
  try {
    const { stdout } = await execFileP('git', args, { cwd: dir, encoding: 'utf8' });
    return stdout;
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Error(`git ${args[0] ?? ''} failed in ${dir}: ${(err.stderr ?? err.message).trim()}`);
  }
};

/** Where the anchors of one device go inside the repository. */
export const gitAnchorPath = (a: Anchor): string => `noai-anchors/${keyFingerprint(a.publicKey)}.jsonl`;

/** The commit message, the same shape every time, so a reader can grep a history for anchors. */
export function gitMessage(a: Anchor): string {
  return `noai anchor ${String(a.seq)} ${a.entryHash.slice(0, 16)}\n\nentry ${String(a.seq)} ${a.entryHash}\nat ${a.at}\nkey ${keyFingerprint(a.publicKey)}\nanchor sha256 ${anchorDigest(a)}\n`;
}

/** Append the anchor line to its file in the repository and commit that file alone. */
export async function publishGit(a: Anchor, dir: string, git: GitRunner = runGit, now = new Date()): Promise<AnchorProof> {
  const rel = gitAnchorPath(a);
  await mkdir(dirname(join(dir, rel)), { recursive: true });
  await appendFile(join(dir, rel), `${anchorLine(a)}\n`);
  await git(dir, ['add', '--', rel]);
  await git(dir, ['commit', '-q', '-m', gitMessage(a), '--', rel]);
  const commit = (await git(dir, ['rev-parse', 'HEAD'])).trim();
  return { version: 1, kind: 'noai.anchor-proof', method: 'git', anchorHash: anchorDigest(a), at: now.toISOString(), path: rel, commit };
}

// ---------------------------------------------------------------- DER, the little that RFC 3161 needs

const cat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

function derLength(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let x = n; x > 0; x >>= 8) bytes.unshift(x & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

/** One tag-length-value. */
export const tlv = (tag: number, ...contents: Uint8Array[]): Uint8Array => {
  const value = cat(...contents);
  return cat(Uint8Array.of(tag), derLength(value.length), value);
};
export const derSequence = (...xs: Uint8Array[]): Uint8Array => tlv(0x30, ...xs);
export const derSet = (...xs: Uint8Array[]): Uint8Array => tlv(0x31, ...xs);
export const derOctets = (b: Uint8Array): Uint8Array => tlv(0x04, b);
export const derNull = (): Uint8Array => tlv(0x05);
export const derBool = (b: boolean): Uint8Array => tlv(0x01, Uint8Array.of(b ? 0xff : 0));
/** context tag [n], constructed, explicit */
export const derExplicit = (n: number, ...xs: Uint8Array[]): Uint8Array => tlv(0xa0 | n, ...xs);
export const derUtf8 = (s: string): Uint8Array => tlv(0x0c, new TextEncoder().encode(s));

/** INTEGER from a non-negative number or big-endian magnitude bytes. */
export function derInteger(v: number | Uint8Array): Uint8Array {
  let bytes: number[];
  if (typeof v === 'number') {
    if (!Number.isInteger(v) || v < 0) throw new Error('DER INTEGER here is non-negative.');
    bytes = [];
    for (let x = v; x > 0; x = Math.floor(x / 256)) bytes.unshift(x % 256);
    if (!bytes.length) bytes = [0];
  } else {
    bytes = [...v];
    while (bytes.length > 1 && bytes[0] === 0 && (bytes[1] ?? 0) < 0x80) bytes.shift();
  }
  if ((bytes[0] ?? 0) & 0x80) bytes.unshift(0);
  return tlv(0x02, Uint8Array.from(bytes));
}

export function derOid(oid: string): Uint8Array {
  const arcs = oid.split('.').map(Number);
  const [a, b, ...rest] = arcs;
  const bytes: number[] = [40 * (a ?? 0) + (b ?? 0)];
  for (const arc of rest) {
    const chunk: number[] = [arc & 0x7f];
    for (let x = Math.floor(arc / 128); x > 0; x = Math.floor(x / 128)) chunk.unshift((x & 0x7f) | 0x80);
    bytes.push(...chunk);
  }
  return tlv(0x06, Uint8Array.from(bytes));
}

/** GeneralizedTime, UTC, to the second, as RFC 3161 requires. */
export function derGeneralizedTime(d: Date): Uint8Array {
  const s = d.toISOString().replace(/[-:T]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return tlv(0x18, new TextEncoder().encode(s));
}

export interface Tlv {
  tag: number;
  value: Uint8Array;
  /** the whole element, header included */
  raw: Uint8Array;
}

/** Read one element at an offset. Throws on anything that does not fit. */
export function readTlv(bytes: Uint8Array, offset = 0): Tlv {
  const tag = bytes[offset];
  let first = bytes[offset + 1];
  if (tag === undefined || first === undefined) throw new Error('DER: cut short.');
  let o = offset + 2;
  let length = first;
  if (first & 0x80) {
    const n = first & 0x7f;
    if (n === 0 || n > 4) throw new Error('DER: a length this file does not read.');
    length = 0;
    for (let i = 0; i < n; i++) {
      first = bytes[o++];
      if (first === undefined) throw new Error('DER: cut short.');
      length = length * 256 + first;
    }
  }
  if (o + length > bytes.length) throw new Error('DER: cut short.');
  return { tag, value: bytes.subarray(o, o + length), raw: bytes.subarray(offset, o + length) };
}

/** Every element inside a constructed value, in order. */
export function readChildren(value: Uint8Array): Tlv[] {
  const out: Tlv[] = [];
  for (let o = 0; o < value.length; ) {
    const t = readTlv(value, o);
    out.push(t);
    o += t.raw.length;
  }
  return out;
}

export function readOid(t: Tlv): string {
  if (t.tag !== 0x06) throw new Error('DER: expected an OBJECT IDENTIFIER.');
  const b = t.value;
  const first = b[0] ?? 0;
  const arcs = [Math.floor(first / 40), first % 40];
  let acc = 0;
  for (const x of b.subarray(1)) {
    acc = acc * 128 + (x & 0x7f);
    if (!(x & 0x80)) {
      arcs.push(acc);
      acc = 0;
    }
  }
  return arcs.join('.');
}

const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const readIntegerHex = (t: Tlv): string => {
  if (t.tag !== 0x02) throw new Error('DER: expected an INTEGER.');
  let v = t.value;
  while (v.length > 1 && v[0] === 0) v = v.subarray(1);
  return hex(v);
};

/** "20260102030405Z" to ISO 8601. Fractions, when present, are kept. */
export function readGeneralizedTime(t: Tlv): string {
  if (t.tag !== 0x18) throw new Error('DER: expected a GeneralizedTime.');
  const s = new TextDecoder().decode(t.value);
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\.\d+)?Z$/.exec(s);
  if (!m) throw new Error(`DER: a GeneralizedTime this file does not read: ${s}`);
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ?? ''}Z`;
}

// ---------------------------------------------------------------- RFC 3161

export const OID_SHA256 = '2.16.840.1.101.3.4.2.1';
export const OID_SIGNED_DATA = '1.2.840.113549.1.7.2';
export const OID_TST_INFO = '1.2.840.113549.1.9.16.1.4';
const PKI_STATUS = ['granted', 'grantedWithMods', 'rejection', 'waiting', 'revocationWarning', 'revocationNotification'];

/** A TimeStampReq for one sha256 digest, with a nonce and a request for the authority's certificate. */
export function timeStampReq(digest: Uint8Array, nonce: Uint8Array): Uint8Array {
  if (digest.length !== 32) throw new Error('The digest must be sha256.');
  return derSequence(derInteger(1), derSequence(derSequence(derOid(OID_SHA256), derNull()), derOctets(digest)), derInteger(nonce), derBool(true));
}

export interface TimeStampResp {
  status: number;
  statusText: string;
  /** the TimeStampToken (a CMS ContentInfo), DER, when one was granted */
  token: Uint8Array | null;
  /** from the TSTInfo inside the token */
  digest: string | null;
  genTime: string | null;
  nonce: string | null;
  serial: string | null;
  policy: string | null;
}

/** Read a TimeStampResp as far as the fields a verifier needs. The CMS signature inside the token is kept, not checked here. */
export function parseTimeStampResp(der: Uint8Array): TimeStampResp {
  const resp = readTlv(der);
  if (resp.tag !== 0x30 || resp.raw.length !== der.length) throw new Error('Not a TimeStampResp.');
  const [statusInfo, tokenTlv] = readChildren(resp.value);
  if (!statusInfo || statusInfo.tag !== 0x30) throw new Error('Not a TimeStampResp.');
  const statusKids = readChildren(statusInfo.value);
  const status = parseInt(readIntegerHex(statusKids[0]!), 16);
  const words = statusKids[1]?.tag === 0x30 ? readChildren(statusKids[1].value).map((t) => new TextDecoder().decode(t.value)).join(' ') : '';
  const statusText = [PKI_STATUS[status] ?? `status ${String(status)}`, words].filter(Boolean).join(': ');
  const out: TimeStampResp = { status, statusText, token: null, digest: null, genTime: null, nonce: null, serial: null, policy: null };
  if (!tokenTlv) return out;
  if (tokenTlv.tag !== 0x30) throw new Error('Not a TimeStampToken.');
  const [contentType, content] = readChildren(tokenTlv.value);
  if (!contentType || readOid(contentType) !== OID_SIGNED_DATA || content?.tag !== 0xa0) throw new Error('The token is not CMS SignedData.');
  const signedData = readChildren(content.value)[0];
  if (signedData?.tag !== 0x30) throw new Error('The token is not CMS SignedData.');
  const encap = readChildren(signedData.value)[2];
  if (encap?.tag !== 0x30) throw new Error('The token has no content.');
  const [eType, eContent] = readChildren(encap.value);
  if (!eType || readOid(eType) !== OID_TST_INFO || eContent?.tag !== 0xa0) throw new Error('The token does not carry a TSTInfo.');
  const octets = readChildren(eContent.value)[0];
  if (octets?.tag !== 0x04) throw new Error('The token does not carry a TSTInfo.');
  const tst = readTlv(octets.value);
  if (tst.tag !== 0x30) throw new Error('The TSTInfo is not a SEQUENCE.');
  const f = readChildren(tst.value);
  const [, policy, imprint, serial, genTime] = f;
  if (!policy || !imprint || !serial || !genTime) throw new Error('The TSTInfo is cut short.');
  const [alg, hashed] = readChildren(imprint.value);
  if (!alg || !hashed || hashed.tag !== 0x04) throw new Error('The TSTInfo has no message imprint.');
  if (readOid(readChildren(alg.value)[0]!) !== OID_SHA256) throw new Error('The authority hashed with something other than sha256.');
  // after genTime: accuracy SEQUENCE, ordering BOOLEAN, nonce INTEGER, tsa [0], extensions [1], each optional
  const nonce = f.slice(5).find((t) => t.tag === 0x02);
  out.token = tokenTlv.raw;
  out.digest = hex(hashed.value);
  out.genTime = readGeneralizedTime(genTime);
  out.nonce = nonce ? readIntegerHex(nonce) : null;
  out.serial = readIntegerHex(serial);
  out.policy = readOid(policy);
  return out;
}

/** POST a TimeStampReq and return the raw TimeStampResp. */
export type TimeStampPost = (url: string, request: Uint8Array) => Promise<Uint8Array>;

export const httpPost: TimeStampPost = async (url, request) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/timestamp-query', accept: 'application/timestamp-reply' }, body: request.slice().buffer as ArrayBuffer });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${String(res.status)}.`);
  return new Uint8Array(await res.arrayBuffer());
};

/** Have an authority time stamp sha256(anchor line), and keep its token as the proof. */
export async function publishRfc3161(a: Anchor, url: string, post: TimeStampPost = httpPost, now = new Date(), nonce: Uint8Array = randomBytes(8)): Promise<AnchorProof> {
  const digestHex = anchorDigest(a);
  const resp = parseTimeStampResp(await post(url, timeStampReq(Buffer.from(digestHex, 'hex'), nonce)));
  if (resp.status !== 0 && resp.status !== 1) throw new Error(`The time stamping authority refused: ${resp.statusText}.`);
  if (!resp.token || !resp.genTime) throw new Error('The time stamping authority granted the request but returned no token.');
  if (resp.digest !== digestHex) throw new Error('The token is for another hash, not this anchor.');
  if (resp.nonce !== readIntegerHex(readTlv(derInteger(nonce)))) throw new Error('The token does not answer this request: the nonce differs.');
  return { version: 1, kind: 'noai.anchor-proof', method: 'rfc3161', anchorHash: digestHex, at: now.toISOString(), url, token: Buffer.from(resp.token).toString('base64'), genTime: resp.genTime };
}

// ---------------------------------------------------------------- command line

export async function main(argv: string[]): Promise<string> {
  const args = [...argv];
  const option = (name: string): string | undefined => {
    const i = args.indexOf(name);
    if (i < 0) return undefined;
    const [, value] = args.splice(i, 2);
    return value;
  };
  const root = resolve(option('--root') ?? noaiHome());
  const seqArg = option('--seq');
  const [method, target] = args;
  if ((method !== 'git' && method !== 'rfc3161') || !target) throw new Error('Usage: node scripts/anchor-publish.ts git <repo dir> | rfc3161 <url>  [--root <vault root>] [--seq <n>]');
  const { anchors } = await readAnchors(root);
  const anchor = seqArg === undefined ? anchors[anchors.length - 1] : anchors.filter((a) => a.seq === Number(seqArg)).pop();
  if (!anchor) throw new Error(anchors.length ? `No anchor for entry ${seqArg ?? ''} in ${root}.` : `No anchors in ${root}. Run noai anchor first.`);
  const proof = method === 'git' ? await publishGit(anchor, resolve(target)) : await publishRfc3161(anchor, target);
  await appendProof(root, proof);
  return proof.method === 'git'
    ? `Anchor of entry ${String(anchor.seq)} committed as ${proof.commit} (${proof.path}) in ${resolve(target)}. Push it to a repository you own.`
    : `Anchor of entry ${String(anchor.seq)} time stamped by ${target} at ${proof.genTime}. The token is in ${root}/anchors.jsonl.`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(console.log, (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
