/**
 * The relay's countersignature, checked on the device and again by anyone
 * who later holds the receipt.
 *
 * A receipt is the device's word about what left it. When the bytes went
 * through NOAI's relay and the relay has a signing key, the relay adds its
 * own word: an Ed25519 signature over the sha256 of the request it forwarded,
 * the sha256 of the response it handed back, and the time. Both hashes are
 * already on the receipt (payloadHash, responseHash), so the signed bytes can
 * be rebuilt from the receipt alone and checked with the relay's public key.
 * The relay side is signResponse in relay/core.mjs; the two must agree on
 * relayMessage to the byte, and test/relay-signature.test.ts holds them to it.
 */
import { sha256, unb64, verifyBytes } from './crypto.ts';
import type { DisclosureReceipt, SignedDisclosure } from './types.ts';

export const RELAY_SIGNATURE_HEADER = 'x-noai-relay-signature';
export const RELAY_KEY_HEADER = 'x-noai-relay-key';
export const RELAY_AT_HEADER = 'x-noai-relay-at';

export type RelayAttestation = NonNullable<DisclosureReceipt['relay']>;

/** The exact bytes the relay signs: the two hashes and the time, one per line, as UTF-8. */
export const relayMessage = (requestHash: string, responseHash: string, at: string): Buffer => Buffer.from(`${requestHash}\n${responseHash}\n${at}`, 'utf8');

/** Anything that answers headers.get, which is what fetch's Response and the gate's Transport give. */
export interface HeaderBag {
  get(name: string): string | null;
}

/**
 * The three relay headers as an attestation, or null when the answer carries
 * none of them. One or two of the three present is still an attestation, and
 * one that will fail, so a relay that signs cannot half sign.
 */
export function relayAttestationFrom(headers: HeaderBag | undefined): RelayAttestation | null {
  if (!headers) return null;
  const key = headers.get(RELAY_KEY_HEADER);
  const signature = headers.get(RELAY_SIGNATURE_HEADER);
  const at = headers.get(RELAY_AT_HEADER);
  if (key === null && signature === null && at === null) return null;
  return { key: key ?? '', signature: signature ?? '', at: at ?? '' };
}

/** True when the relay's signature verifies over these two hashes and its own time. */
export function verifyRelayAttestation(relay: RelayAttestation, payloadHash: string, responseHash: string): boolean {
  if (!relay || typeof relay.key !== 'string' || typeof relay.signature !== 'string' || typeof relay.at !== 'string') return false;
  if (!relay.key || !relay.signature || !relay.at || Number.isNaN(Date.parse(relay.at))) return false;
  try {
    return verifyBytes(unb64(relay.key), relayMessage(payloadHash, responseHash, relay.at), unb64(relay.signature));
  } catch {
    return false;
  }
}

/** Check the attestation a receipt carries against the hashes on that same receipt. */
export function verifyReceiptRelay(receipt: DisclosureReceipt): boolean {
  return !!receipt.relay && verifyRelayAttestation(receipt.relay, receipt.payloadHash, receipt.responseHash);
}

export interface RelayVerdict {
  /** how many receipts carry a relay signature */
  signed: number;
  /** the receipts, by position in the list, whose relay signature fails */
  failed: number[];
  /** every distinct relay key seen, as a short fingerprint, so an owner can see whether one relay or several signed */
  keys: string[];
}

/** Every relay signature in a list of receipts. Receipts of other kinds, and those without a relay field, are passed over. */
export function verifyRelaySignatures(receipts: { receipt: { kind?: string } }[]): RelayVerdict {
  const out: RelayVerdict = { signed: 0, failed: [], keys: [] };
  const keys = new Set<string>();
  receipts.forEach((s, i) => {
    const r = (s as SignedDisclosure).receipt;
    if (r?.kind !== 'noai.disclosure' || !r.relay) return;
    out.signed++;
    if (!verifyReceiptRelay(r)) out.failed.push(i);
    else if (typeof r.relay.key === 'string') keys.add(sha256(unb64(r.relay.key)).slice(0, 16));
  });
  out.keys = [...keys];
  return out;
}
