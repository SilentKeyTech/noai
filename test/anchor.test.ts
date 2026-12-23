/**
 * Anchors: the chain's head, signed, written down, and put on record outside
 * the device by a git commit or an RFC 3161 time stamp. `noai verify` must
 * then say whether the chain still passes through each anchored entry, and
 * call a chain that no longer does a break. Both publishers run here with no
 * network: git in a temporary repository, the time stamping authority as a
 * responder of our own that answers the request it is given.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import {
  derExplicit, derGeneralizedTime, derInteger, derNull, derOctets, derOid, derSequence, derSet, derUtf8, gitMessage, main as publish, OID_SHA256, OID_SIGNED_DATA, OID_TST_INFO,
  type GitRunner, parseTimeStampResp, publishGit, publishRfc3161, readChildren, readOid, readTlv, runGit, timeStampReq,
} from '../scripts/anchor-publish.ts';
import { ask } from '../src/agent.ts';
import { type Anchor, anchorDigest, anchorLine, anchorsPath, appendAnchor, appendProof, checkpointOf, makeAnchor, readAnchors, verifyAnchors } from '../src/anchor.ts';
import { b64, newId, newSigningPair, scrub, sha256 } from '../src/crypto.ts';
import type { GateConfig, Transport } from '../src/gate.ts';
import { append, ledgerPath, readLedger, readReceipts, receiptsPath, signDisclosure, verifyCheckpoint } from '../src/ledger.ts';
import { DEFAULT_MODEL } from '../src/prompt.ts';
import type { DisclosureReceipt, SignedDisclosure } from '../src/types.ts';
import { addNote, createVault, type OpenVault, unwrapPrivateKey } from '../src/vault.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const PASS = 'a passphrase used only by this test';

async function tmp(prefix: string): Promise<string> {
  const d = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}

async function vault(): Promise<{ root: string; v: OpenVault }> {
  const root = await tmp('noai-anchor-');
  return { root, v: await createVault(root, PASS) };
}

function receipt(v: OpenVault, n: number): SignedDisclosure {
  const r: DisclosureReceipt = {
    version: 1,
    kind: 'noai.disclosure',
    statement: 'This device sent exactly the payload whose hash is below, and nothing else, to the named model.',
    receiptId: newId(),
    at: new Date().toISOString(),
    endpoint: 'provider.test',
    model: 'm',
    payloadHash: sha256('x'.repeat(n)),
    payloadBytes: n,
    sources: [],
    redactions: {},
    responseHash: sha256(''),
    usage: null,
    signer: v.data.device.publicKey,
  };
  const pk = unwrapPrivateKey(v);
  const signed = signDisclosure(r, pk);
  scrub(pk);
  return signed;
}

async function anchorNow(root: string, v: OpenVault): Promise<Anchor> {
  const pk = unwrapPrivateKey(v);
  try {
    return makeAnchor(await readLedger(root), pk, v.data.device.publicKey);
  } finally {
    scrub(pk);
  }
}

/** Drop the last `n` lines of both log files, as an attacker with write access could. */
async function cutEnd(root: string, n: number): Promise<void> {
  for (const p of [ledgerPath(root), receiptsPath(root)]) {
    const lines = (await readFile(p, 'utf8')).trimEnd().split('\n');
    await writeFile(p, `${lines.slice(0, lines.length - n).join('\n')}\n`);
  }
}

const verdicts = async (root: string) => verifyAnchors(await readLedger(root), await readReceipts(root), await readAnchors(root));

describe('an anchor', () => {
  it('is the signed head of the chain in one line, with no disclosed text', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 3; i++) await append(root, receipt(v, i));
    const a = await anchorNow(root, v);
    assert.equal(a.seq, 2);
    assert.equal(a.entryHash, (await readLedger(root))[2]!.entryHash);
    assert.equal(verifyCheckpoint(checkpointOf(a)), true, 'the signature is a checkpoint signature over length 3 and this head');
    assert.deepEqual(Object.keys(a).sort(), ['at', 'entryHash', 'kind', 'publicKey', 'seq', 'signature', 'version']);
    assert.equal(anchorLine(a), JSON.stringify(JSON.parse(anchorLine(a))), 'the line is JSON');
    assert.equal(anchorDigest(a), sha256(anchorLine(a)));
  });

  it('cannot be made of an empty chain', async () => {
    const { root, v } = await vault();
    await assert.rejects(anchorNow(root, v), /nothing to anchor/);
  });

  it('is reached by the chain it saw and by a chain that grew since', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 3; i++) await append(root, receipt(v, i));
    await appendAnchor(root, await anchorNow(root, v));
    let [a] = await verdicts(root);
    assert.equal(a!.state, 'reached');
    assert.equal(a!.later, 0);
    await append(root, receipt(v, 4));
    await append(root, receipt(v, 5));
    [a] = await verdicts(root);
    assert.equal(a!.state, 'reached');
    assert.equal(a!.later, 2);
    assert.match(a!.reason, /2 newer entries/);
  });

  it('is a break when the end was cut, and when the end was cut and rewritten', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 4; i++) await append(root, receipt(v, i));
    await appendAnchor(root, await anchorNow(root, v));
    await cutEnd(root, 2);
    let [a] = await verdicts(root);
    assert.equal(a!.state, 'broken');
    assert.match(a!.reason, /removed from the end/);
    for (let i = 10; i <= 12; i++) await append(root, receipt(v, i));
    [a] = await verdicts(root);
    assert.equal(a!.state, 'broken');
    assert.match(a!.reason, /rewritten/);
  });

  it('that was edited, or signed by another key, vouches for nothing', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 2; i++) await append(root, receipt(v, i));
    const a = await anchorNow(root, v);
    await appendAnchor(root, { ...a, seq: 0 });
    const other = newSigningPair();
    await appendAnchor(root, makeAnchor(await readLedger(root), other.privateKey, b64(other.publicKey)));
    const [edited, foreign] = await verdicts(root);
    assert.equal(edited!.state, 'bad-anchor');
    assert.match(edited!.reason, /fails its signature/);
    assert.equal(foreign!.state, 'bad-anchor');
    assert.match(foreign!.reason, /signed none of these receipts/);
  });

  it('keeps each anchor on its own line after a cut file, and reads past a line that is not one', async () => {
    const { root, v } = await vault();
    await append(root, receipt(v, 1));
    await appendAnchor(root, await anchorNow(root, v));
    await appendFile(anchorsPath(root), '{"half":');
    await append(root, receipt(v, 2));
    await appendAnchor(root, await anchorNow(root, v));
    const file = await readAnchors(root);
    assert.equal(file.anchors.length, 2);
    assert.deepEqual(file.unreadable, [2]);
    assert.deepEqual(file.anchors.map((a) => a.seq), [0, 1]);
    assert.deepEqual((await readFile(anchorsPath(root), 'utf8')).split('\n').length, 4, 'three lines and a final newline');
  });
});

describe('the git publisher', () => {
  /** git with a test identity, so the commit does not depend on the machine's configuration */
  const git: GitRunner = (dir, args) => runGit(dir, ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args]);

  it('appends the anchor line to a file named after the device key and commits that file with a fixed message', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 2; i++) await append(root, receipt(v, i));
    const repo = await tmp('noai-anchor-repo-');
    await runGit(repo, ['init', '-q']);
    const a = await anchorNow(root, v);
    const proof = await publishGit(a, repo, git);
    assert.equal(proof.method, 'git');
    if (proof.method !== 'git') return;
    assert.equal(proof.anchorHash, anchorDigest(a));
    assert.match(proof.path, /^noai-anchors\/[0-9a-f]{16}\.jsonl$/);
    assert.match(proof.commit, /^[0-9a-f]{40}$/);
    assert.equal(await readFile(join(repo, proof.path), 'utf8'), `${anchorLine(a)}\n`);
    const log = await runGit(repo, ['log', '-1', '--format=%H%n%B']);
    assert.equal(log.split('\n')[0], proof.commit);
    assert.equal(log.slice(41).trimEnd(), gitMessage(a).trimEnd());
    assert.match(gitMessage(a), new RegExp(`^noai anchor 1 ${a.entryHash.slice(0, 16)}\n\nentry 1 ${a.entryHash}\nat ${a.at}\n`));
    assert.equal((await runGit(repo, ['status', '--porcelain'])).trim(), '', 'nothing left uncommitted');

    // A second anchor appends to the same file in a second commit, and the proof lands in anchors.jsonl for verify to show.
    await append(root, receipt(v, 3));
    const b = await anchorNow(root, v);
    await appendAnchor(root, a);
    await appendAnchor(root, b);
    await appendProof(root, proof);
    const second = await publishGit(b, repo, git);
    assert.equal((await readFile(join(repo, proof.path), 'utf8')).split('\n').length, 3);
    assert.equal((await runGit(repo, ['rev-list', '--count', 'HEAD'])).trim(), '2');
    await appendProof(root, second);
    const [va, vb] = await verdicts(root);
    assert.equal(va!.state, 'reached');
    assert.deepEqual(va!.proofs, [proof]);
    assert.deepEqual(vb!.proofs, [second]);
  });

  it('reports a git failure in words, not a stack', async () => {
    const { root, v } = await vault();
    await append(root, receipt(v, 1));
    const notARepo = await tmp('noai-anchor-plain-');
    await assert.rejects(publishGit(await anchorNow(root, v), notARepo), /git add failed/);
  });
});

/** A time stamping authority of our own: reads the request and answers it, with whatever is asked to go wrong. */
function authority(opts: { status?: number; words?: string; digest?: Uint8Array; nonce?: Uint8Array; noToken?: boolean; at?: Date } = {}) {
  const seen: Uint8Array[] = [];
  const post = async (_url: string, request: Uint8Array): Promise<Uint8Array> => {
    seen.push(request);
    const [, imprint, nonce] = readChildren(readTlv(request).value);
    const digest = opts.digest ?? readChildren(imprint!.value)[1]!.value;
    const statusInfo = derSequence(derInteger(opts.status ?? 0), ...(opts.words ? [derSequence(derUtf8(opts.words))] : []));
    if (opts.noToken || (opts.status ?? 0) > 1) return derSequence(statusInfo);
    const tstInfo = derSequence(
      derInteger(1),
      derOid('1.3.6.1.4.1.99999.1.1'),
      derSequence(derSequence(derOid(OID_SHA256), derNull()), derOctets(digest)),
      derInteger(4242),
      derGeneralizedTime(opts.at ?? new Date('2026-03-04T05:06:07Z')),
      opts.nonce ? derInteger(opts.nonce) : nonce!.raw,
    );
    const signedData = derSequence(derInteger(3), derSet(), derSequence(derOid(OID_TST_INFO), derExplicit(0, derOctets(tstInfo))), derSet());
    return derSequence(statusInfo, derSequence(derOid(OID_SIGNED_DATA), derExplicit(0, signedData)));
  };
  return { post, seen };
}

describe('the RFC 3161 publisher', () => {
  it('builds a TimeStampReq for sha256 of the anchor line, with a nonce and a certificate request', async () => {
    const digest = Buffer.from(sha256('anchor'), 'hex');
    const nonce = Uint8Array.from([0x80, 1, 2, 3, 4, 5, 6, 7]);
    const req = readTlv(timeStampReq(digest, nonce));
    assert.equal(req.tag, 0x30);
    const [version, imprint, n, certReq] = readChildren(req.value);
    assert.deepEqual([...version!.value], [1]);
    const [alg, hashed] = readChildren(imprint!.value);
    assert.equal(readOid(readChildren(alg!.value)[0]!), OID_SHA256);
    assert.deepEqual(Buffer.from(hashed!.value), digest);
    assert.deepEqual([...n!.value], [0, 0x80, 1, 2, 3, 4, 5, 6, 7], 'a positive INTEGER gets a leading zero');
    assert.deepEqual([certReq!.tag, ...certReq!.value], [0x01, 0xff]);
    assert.throws(() => timeStampReq(new Uint8Array(20), nonce), /sha256/);
  });

  it('keeps the token when the authority answers for this hash and this nonce', async () => {
    const { root, v } = await vault();
    await append(root, receipt(v, 1));
    const a = await anchorNow(root, v);
    const tsa = authority();
    const proof = await publishRfc3161(a, 'https://tsa.example/stamp', tsa.post, new Date('2026-03-04T05:06:08Z'));
    assert.equal(proof.method, 'rfc3161');
    if (proof.method !== 'rfc3161') return;
    assert.equal(proof.anchorHash, anchorDigest(a));
    assert.equal(proof.url, 'https://tsa.example/stamp');
    assert.equal(proof.genTime, '2026-03-04T05:06:07Z');
    assert.equal(tsa.seen.length, 1);
    const sent = readChildren(readTlv(tsa.seen[0]!).value);
    assert.equal(Buffer.from(readChildren(sent[1]!.value)[1]!.value).toString('hex'), anchorDigest(a), 'only the hash of the line was sent');
    assert.ok(!Buffer.from(tsa.seen[0]!).toString('latin1').includes(a.entryHash), 'the line itself did not leave');
    const token = parseTimeStampResp(derSequence(derSequence(derInteger(0)), Buffer.from(proof.token, 'base64')));
    assert.equal(token.digest, anchorDigest(a));
    assert.equal(token.serial, '1092');
    assert.equal(token.policy, '1.3.6.1.4.1.99999.1.1');
  });

  it('refuses a token for another hash, another nonce, a refusal, or no token', async () => {
    const { root, v } = await vault();
    await append(root, receipt(v, 1));
    const a = await anchorNow(root, v);
    const url = 'https://tsa.example/stamp';
    await assert.rejects(publishRfc3161(a, url, authority({ digest: Buffer.from(sha256('other'), 'hex') }).post), /another hash/);
    await assert.rejects(publishRfc3161(a, url, authority({ nonce: Uint8Array.from([9, 9, 9]) }).post), /nonce differs/);
    await assert.rejects(publishRfc3161(a, url, authority({ status: 2, words: 'bad request' }).post), /refused: rejection: bad request/);
    await assert.rejects(publishRfc3161(a, url, authority({ noToken: true }).post), /no token/);
    await assert.rejects(publishRfc3161(a, url, async () => Uint8Array.from([0x30, 0x01])), /cut short/);
    await assert.rejects(publishRfc3161(a, url, async () => derOctets(new Uint8Array(3))), /Not a TimeStampResp/);
  });

  it('reads status words and a fractional GeneralizedTime', () => {
    const resp = parseTimeStampResp(derSequence(derSequence(derInteger(1), derSequence(derUtf8('with'), derUtf8('mods')))));
    assert.equal(resp.status, 1);
    assert.equal(resp.statusText, 'grantedWithMods: with mods');
    assert.equal(resp.token, null);
    const time = Uint8Array.from([0x18, 17, ...Buffer.from('20260304050607.5Z')]);
    const tstInfo = derSequence(derInteger(1), derOid('1.2'), derSequence(derSequence(derOid(OID_SHA256), derNull()), derOctets(new Uint8Array(32))), derInteger(1), time);
    const signedData = derSequence(derInteger(3), derSet(), derSequence(derOid(OID_TST_INFO), derExplicit(0, derOctets(tstInfo))), derSet());
    const parsed = parseTimeStampResp(derSequence(derSequence(derInteger(0)), derSequence(derOid(OID_SIGNED_DATA), derExplicit(0, signedData))));
    assert.equal(parsed.genTime, '2026-03-04T05:06:07.5Z');
    assert.equal(parsed.nonce, null);
  });
});

// ---------------------------------------------------------------- the commands, as a user runs them

const script = (name: string): string => new URL(`../${name}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
interface Run { code: number; stdout: string; stderr: string }
function run(file: string, args: string[], root: string, env: Record<string, string> = {}): Promise<Run> {
  const base: Record<string, string> = { NOAI_HOME: root, NOAI_PASSPHRASE: PASS, NOAI_MODEL_DIR: join(root, 'no-model'), GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  for (const k of ['PATH', 'HOME', 'SYSTEMROOT', 'SystemRoot']) if (process.env[k]) base[k] = process.env[k]!;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], { cwd: root, env: { ...base, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c: Buffer) => (stdout += c.toString()));
    child.stderr.on('data', (c: Buffer) => (stderr += c.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}
const SLOW = { timeout: 180_000 };

describe('noai anchor and noai verify', () => {
  it('anchor writes the line, verify reports it reached, then broken once the end is cut', SLOW, async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 3; i++) await append(root, receipt(v, i));
    const anchored = await run(script('src/cli.ts'), ['anchor'], root);
    assert.equal(anchored.code, 0, anchored.stderr);
    assert.match(anchored.stdout, /^\{"at":/);
    assert.match(anchored.stdout, /Anchored entry 2 /);
    const file = await readAnchors(root);
    assert.equal(file.anchors.length, 1);

    let verify = await run(script('src/cli.ts'), ['verify'], root);
    assert.equal(verify.code, 0, verify.stderr);
    assert.match(verify.stdout, /^VALID: All 3 disclosures/);
    assert.match(verify.stdout, /RELAY: none of the 3 receipts/);
    assert.match(verify.stdout, /ANCHOR REACHED: .*entry 2\. Not published yet\./);

    const repo = await tmp('noai-anchor-cli-repo-');
    await runGit(repo, ['init', '-q']);
    const published = await run(script('scripts/anchor-publish.ts'), ['git', repo, '--root', root], root);
    assert.equal(published.code, 0, published.stderr);
    assert.match(published.stdout, /committed as [0-9a-f]{40}/);

    verify = await run(script('src/cli.ts'), ['verify'], root);
    assert.equal(verify.code, 0, verify.stderr);
    assert.match(verify.stdout, /ANCHOR REACHED: .* On record: git commit [0-9a-f]{12} \(noai-anchors\/[0-9a-f]{16}\.jsonl\)\./);

    await cutEnd(root, 1);
    verify = await run(script('src/cli.ts'), ['verify'], root);
    assert.equal(verify.code, 1);
    assert.match(verify.stdout, /^VALID: All 2 disclosures/, 'the chain alone still verifies');
    assert.match(verify.stdout, /ANCHOR BROKEN: .*removed from the end/);
  });

  it('anchor refuses an empty chain and publish refuses when there is nothing to publish', SLOW, async () => {
    const { root } = await vault();
    const r = await run(script('src/cli.ts'), ['anchor'], root);
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /nothing to anchor/);
    assert.equal(r.stdout, '');
    await assert.rejects(publish(['git', root, '--root', root]), /No anchors in/);
    await assert.rejects(publish(['ftp', root]), /Usage/);
  });

  it('verify counts relay signatures from the receipts alone', SLOW, async () => {
    const root = await tmp('noai-anchor-relay-');
    const v = await createVault(root, PASS);
    await addNote(v, 'Family', 'Sami turns 30 on 22 November.');
    const pair = newSigningPair();
    const answer = JSON.stringify({ choices: [{ message: { content: 'Sami turns 30. [P1]' }, finish_reason: 'stop' }] });
    const { signResponse, signingKey } = await import('../relay/core.mjs');
    const signer = await signingKey({ NOAI_RELAY_SIGNING_KEY: pair.privateKey.toString('base64') });
    const signing: Transport = async (_url, init) => ({ ok: true, status: 200, text: async () => answer, headers: new Headers(await signResponse(signer, Buffer.from(init.body), Buffer.from(answer))) });
    const plain: Transport = async () => ({ ok: true, status: 200, text: async () => answer });
    const cfg: GateConfig = { root, baseUrl: 'https://noai.example/api', apiKey: 'k', model: DEFAULT_MODEL, maxPayloadBytes: 8000, maxTokens: 4096 };
    await ask(v, cfg, 'Sami birthday', 3, signing);
    await ask(v, cfg, 'Sami birthday', 3, plain);
    await ask(v, cfg, 'Sami birthday', 3, signing);
    let verify = await run(script('src/cli.ts'), ['verify'], root);
    assert.equal(verify.code, 0, verify.stderr);
    assert.match(verify.stdout, /RELAY OK: 2 of 3 receipts were countersigned by the relay, and every signature verifies\. Relay key: [0-9a-f]{16}\./);

    // Edit the response hash on a relay-signed receipt and re-sign it with the device key: the chain holds, the relay's word does not.
    const receipts = await readReceipts(root);
    const target = receipts.findIndex((r) => r.receipt.relay);
    const forged = structuredClone(receipts[target]!);
    forged.receipt.responseHash = sha256('another answer');
    const pk = unwrapPrivateKey(v);
    const resigned = signDisclosure(forged.receipt, pk);
    scrub(pk);
    receipts[target] = resigned;
    await writeFile(receiptsPath(root), receipts.map((r) => `${JSON.stringify(r)}\n`).join(''));
    verify = await run(script('src/cli.ts'), ['verify'], root);
    assert.equal(verify.code, 1);
    assert.match(verify.stdout, new RegExp(`RELAY BROKEN: 1 of 2 relay signatures fail, on receipt ${String(target)}\\.`));
  });
});
