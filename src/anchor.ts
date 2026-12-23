/**
 * Anchors: a checkpoint of the chain, written down so it can be put where
 * this device cannot reach.
 *
 * A checkpoint (ledger.ts) is the device's signed word about the chain's
 * length and last hash. An anchor is that word in one line, numbered by the
 * entry it points at, kept in anchors.jsonl in the vault root. On its own the
 * file proves little: whoever can rewrite the chain can rewrite the file too.
 * Its worth is in what scripts/anchor-publish.ts does with a line: commit it
 * to a git repository, or have an RFC 3161 time stamping authority sign the
 * hash of it. Either puts the chain's state at that moment on record outside
 * this machine, and the proof is kept here next to the anchor.
 *
 * `noai verify` reads the file and says, for each anchor, whether the chain
 * as it stands still passes through the entry the anchor named. A chain that
 * no longer holds that entry at that number has been cut or rewritten since.
 *
 * An anchor holds no disclosed text, only a number, two hashes and a time.
 */
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonical, sha256, unb64 } from './crypto.ts';
import { GENESIS, makeCheckpoint, type SignedCheckpoint, verifyCheckpoint } from './ledger.ts';
import type { LedgerEntry, SignedReceipt } from './types.ts';

export const anchorsPath = (root: string): string => join(root, 'anchors.jsonl');

export interface Anchor {
  version: 1;
  kind: 'noai.anchor';
  at: string;
  /** the number of the chain's last entry when the anchor was made */
  seq: number;
  /** entryHash of that entry */
  entryHash: string;
  /** the device's checkpoint signature over { length: seq + 1, head: entryHash, at, signer: publicKey } */
  signature: string;
  /** the device public key, SPKI DER base64url, as on every receipt */
  publicKey: string;
}

/** What a publisher did with an anchor, kept on the line after it. */
export type AnchorProof =
  | {
      version: 1;
      kind: 'noai.anchor-proof';
      method: 'git';
      /** sha256 of the anchor line, see anchorDigest */
      anchorHash: string;
      at: string;
      /** the file inside the repository, and the commit that added the line */
      path: string;
      commit: string;
    }
  | {
      version: 1;
      kind: 'noai.anchor-proof';
      method: 'rfc3161';
      anchorHash: string;
      at: string;
      /** the time stamping authority that answered */
      url: string;
      /** its TimeStampToken, DER, base64 */
      token: string;
      /** the time the authority signed, as it wrote it */
      genTime: string;
    };

/** The one line that leaves the device for publishing: canonical JSON, so every copy hashes the same. */
export const anchorLine = (a: Anchor): string => canonical(a);
/** sha256 of the anchor line. The RFC 3161 request carries this, and a proof names the anchor by it. */
export const anchorDigest = (a: Anchor): string => sha256(anchorLine(a));

/** Make an anchor of the chain as it stands. Refuses an empty chain: there is nothing to point at yet. */
export function makeAnchor(entries: LedgerEntry[], privateKeyDer: Buffer, publicKeyB64: string, at = new Date().toISOString()): Anchor {
  const last = entries[entries.length - 1];
  if (!last) throw new Error('Nothing has left this device yet, so there is nothing to anchor.');
  const cp = makeCheckpoint(entries, privateKeyDer, publicKeyB64, at);
  return { version: 1, kind: 'noai.anchor', at, seq: last.seq, entryHash: last.entryHash, signature: cp.signature, publicKey: publicKeyB64 };
}

/** The checkpoint an anchor stands for, so verifyCheckpoint can check its signature. */
export function checkpointOf(a: Anchor): SignedCheckpoint {
  return { checkpoint: { version: 1, kind: 'noai.checkpoint', length: a.seq + 1, head: a.entryHash, at: a.at, signer: a.publicKey }, signature: a.signature };
}

export const isAnchor = (x: unknown): x is Anchor => {
  const a = x as Anchor | null;
  return !!a && typeof a === 'object' && a.version === 1 && a.kind === 'noai.anchor' && typeof a.at === 'string' && Number.isInteger(a.seq) && a.seq >= 0 && typeof a.entryHash === 'string' && typeof a.signature === 'string' && typeof a.publicKey === 'string';
};

export const isProof = (x: unknown): x is AnchorProof => {
  const p = x as AnchorProof | null;
  return !!p && typeof p === 'object' && p.version === 1 && p.kind === 'noai.anchor-proof' && (p.method === 'git' || p.method === 'rfc3161') && typeof p.anchorHash === 'string';
};

export interface AnchorFile {
  anchors: Anchor[];
  proofs: AnchorProof[];
  /** lines that are neither, kept by number (from 1) so the owner can look */
  unreadable: number[];
}

export async function readAnchors(root: string): Promise<AnchorFile> {
  const out: AnchorFile = { anchors: [], proofs: [], unreadable: [] };
  const path = anchorsPath(root);
  if (!existsSync(path)) return out;
  const lines = (await readFile(path, 'utf8')).split('\n');
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(l);
    } catch {
      parsed = undefined;
    }
    if (isAnchor(parsed)) out.anchors.push(parsed);
    else if (isProof(parsed)) out.proofs.push(parsed);
    else out.unreadable.push(i + 1);
  });
  return out;
}

async function appendLine(root: string, line: string): Promise<void> {
  await mkdir(root, { recursive: true });
  const path = anchorsPath(root);
  // A crash can leave the file without its final newline. The next line must not be glued to the cut one.
  let glue = '';
  if (existsSync(path)) {
    const current = await readFile(path, 'utf8');
    if (current.length && !current.endsWith('\n')) glue = '\n';
  }
  await appendFile(path, `${glue}${line}\n`, { mode: 0o600 });
}

export const appendAnchor = (root: string, a: Anchor): Promise<void> => appendLine(root, anchorLine(a));
export const appendProof = (root: string, p: AnchorProof): Promise<void> => appendLine(root, JSON.stringify(p));

export type AnchorState =
  /** the chain still holds the anchored entry at its number, and may have grown since */
  | 'reached'
  /** the chain is shorter than the anchor, or the entry at that number is another one */
  | 'broken'
  /** the anchor's own signature fails, or another key signed it */
  | 'bad-anchor';

export interface AnchorVerdict {
  anchor: Anchor;
  state: AnchorState;
  /** how many entries follow the anchored one */
  later: number;
  reason: string;
  proofs: AnchorProof[];
}

/**
 * Each anchor against the chain as it stands. An anchor whose entry is not
 * where it said is a break, whatever else verifies: the chain the anchor saw
 * is not this chain.
 */
export function verifyAnchors(entries: LedgerEntry[], receipts: SignedReceipt[], file: AnchorFile): AnchorVerdict[] {
  const signers = new Set(receipts.filter((r) => typeof r?.receipt?.signer === 'string').map((r) => r.receipt.signer));
  return file.anchors.map((anchor) => {
    const proofs = file.proofs.filter((p) => p.anchorHash === anchorDigest(anchor));
    const out = (state: AnchorState, reason: string, later = 0): AnchorVerdict => ({ anchor, state, later, reason, proofs });
    if (!verifyCheckpoint(checkpointOf(anchor))) return out('bad-anchor', `The anchor from ${anchor.at} fails its signature, so it vouches for nothing.`);
    if (signers.size && !signers.has(anchor.publicKey)) return out('bad-anchor', `The anchor from ${anchor.at} was signed by a key that signed none of these receipts.`);
    if (anchor.entryHash === GENESIS) return out('bad-anchor', `The anchor from ${anchor.at} points at no entry.`);
    const here = entries[anchor.seq];
    if (!here) return out('broken', `The anchor from ${anchor.at} saw entry ${String(anchor.seq)}; only ${String(entries.length)} entries are here. Entries were removed from the end.`);
    if (here.entryHash !== anchor.entryHash) return out('broken', `Entry ${String(anchor.seq)} is not the one the anchor from ${anchor.at} saw. The chain was rewritten.`);
    const later = entries.length - anchor.seq - 1;
    return out('reached', `The chain reaches the anchor from ${anchor.at} at entry ${String(anchor.seq)}${later ? `, with ${String(later)} newer entr${later === 1 ? 'y' : 'ies'} after it` : ''}.`, later);
  });
}

/** A short name for the device key, the same one `noai init` prints. */
export const keyFingerprint = (publicKeyB64: string): string => sha256(unb64(publicKeyB64)).slice(0, 16);
