/**
 * Truncation of the disclosure log. Someone who can write both log files can
 * drop the last entries of each, and the shorter chain still verifies on its
 * own. A signed checkpoint kept elsewhere must catch that, and a check without
 * one must say plainly that it cannot.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { newId, newSigningPair, b64, scrub, sha256 } from '../src/crypto.ts';
import {
  append,
  ledgerPath,
  makeCheckpoint,
  readLedger,
  readReceipts,
  receiptsPath,
  signDisclosure,
  verifyCheckpoint,
  verifyLedger,
  verifyLedgerComplete,
} from '../src/ledger.ts';
import type { DisclosureReceipt, SignedDisclosure } from '../src/types.ts';
import { createVault, type OpenVault, unwrapPrivateKey } from '../src/vault.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

async function vault(): Promise<{ root: string; v: OpenVault }> {
  const root = await mkdtemp(join(tmpdir(), 'noai-cp-'));
  dirs.push(root);
  return { root, v: await createVault(root, 'a passphrase used only by this test') };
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

async function checkpoint(root: string, v: OpenVault) {
  const pk = unwrapPrivateKey(v);
  const cp = makeCheckpoint(await readLedger(root), pk, v.data.device.publicKey);
  scrub(pk);
  return cp;
}

/** Drop the last `n` lines of both log files, as an attacker with write access could. */
async function cutEnd(root: string, n: number): Promise<void> {
  for (const p of [ledgerPath(root), receiptsPath(root)]) {
    const lines = (await readFile(p, 'utf8')).trimEnd().split('\n');
    await writeFile(p, `${lines.slice(0, lines.length - n).join('\n')}\n`);
  }
}

describe('a log cut short at the end', () => {
  it('still verifies on its own, which is why a checkpoint is needed', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 5; i++) await append(root, receipt(v, i));
    await cutEnd(root, 2);
    const verdict = verifyLedger(await readLedger(root), await readReceipts(root));
    assert.equal(verdict.valid, true);
    assert.equal(verdict.length, 3);
  });

  it('is caught against a checkpoint taken before the cut', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 5; i++) await append(root, receipt(v, i));
    const cp = await checkpoint(root, v);
    await cutEnd(root, 2);
    const verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp);
    assert.equal(verdict.valid, false);
    assert.equal(verdict.completeness, 'truncated');
    assert.match(verdict.reason, /removed from the end/);
  });

  it('is caught when the end is cut and new entries are written in its place', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 4; i++) await append(root, receipt(v, i));
    const cp = await checkpoint(root, v);
    await cutEnd(root, 2);
    for (let i = 10; i <= 12; i++) await append(root, receipt(v, i));
    const verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp);
    assert.equal(verdict.valid, false);
    assert.equal(verdict.completeness, 'truncated');
    assert.match(verdict.reason, /rewritten/);
  });
});

describe('a checkpoint', () => {
  it('vouches for the chain it saw and for newer entries written after it', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 3; i++) await append(root, receipt(v, i));
    const cp = await checkpoint(root, v);
    assert.equal(verifyCheckpoint(cp), true);
    let verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp);
    assert.equal(verdict.completeness, 'complete');
    await append(root, receipt(v, 4));
    verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp);
    assert.equal(verdict.completeness, 'complete');
    assert.equal(verdict.checkpointLength, 3);
    assert.match(verdict.reason, /1 newer entry/);
  });

  it('of an empty log vouches that nothing had left yet', async () => {
    const { root, v } = await vault();
    const cp = await checkpoint(root, v);
    assert.equal(cp.checkpoint.length, 0);
    await append(root, receipt(v, 1));
    assert.equal(verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp).completeness, 'complete');
  });

  it('that was edited, or signed by another key, vouches for nothing', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 3; i++) await append(root, receipt(v, i));
    const cp = await checkpoint(root, v);
    const edited = structuredClone(cp);
    edited.checkpoint.length = 1;
    assert.equal(verifyCheckpoint(edited), false);
    const bad = verifyLedgerComplete(await readLedger(root), await readReceipts(root), edited);
    assert.equal(bad.completeness, 'bad-checkpoint');
    assert.equal(bad.valid, false);
    const other = newSigningPair();
    const foreign = makeCheckpoint(await readLedger(root), other.privateKey, b64(other.publicKey));
    assert.equal(verifyCheckpoint(foreign), true);
    const alien = verifyLedgerComplete(await readLedger(root), await readReceipts(root), foreign);
    assert.equal(alien.completeness, 'bad-checkpoint');
    assert.equal(alien.valid, false);
  });

  it('does not vouch for a chain that is broken in the middle', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 4; i++) await append(root, receipt(v, i));
    const cp = await checkpoint(root, v);
    const lines = (await readFile(ledgerPath(root), 'utf8')).trimEnd().split('\n');
    [lines[1], lines[2]] = [lines[2]!, lines[1]!];
    await writeFile(ledgerPath(root), `${lines.join('\n')}\n`);
    const verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root), cp);
    assert.equal(verdict.valid, false);
    assert.notEqual(verdict.completeness, 'complete');
  });

  it('holds no disclosed text, only a count and a hash', async () => {
    const { root, v } = await vault();
    await append(root, receipt(v, 7));
    const cp = await checkpoint(root, v);
    assert.deepEqual(Object.keys(cp.checkpoint).sort(), ['at', 'head', 'kind', 'length', 'signer', 'version']);
  });
});

describe('a check without a checkpoint', () => {
  it('keeps its old verdict and says it cannot vouch for the end', async () => {
    const { root, v } = await vault();
    for (let i = 1; i <= 2; i++) await append(root, receipt(v, i));
    const verdict = verifyLedgerComplete(await readLedger(root), await readReceipts(root));
    assert.equal(verdict.valid, true);
    assert.equal(verdict.completeness, 'unchecked');
    assert.match(verdict.reason, /cannot show that nothing was cut from the end/);
  });
});
