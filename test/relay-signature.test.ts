/**
 * The relay's countersignature. With a key configured the relay signs every
 * answer it forwards, over the request it sent on, the answer it handed back
 * and the time. The device checks that word before it trusts the answer and
 * keeps it on the receipt; `noai verify` checks it again later from the
 * receipt alone. Without a key the relay is exactly what it was before.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { _resetLimits, RELAY_AT_HEADER, RELAY_KEY_HEADER, RELAY_SIGNATURE_HEADER, relay, relayMessage as relaySide, signingKey, signResponse } from '../relay/core.mjs';
import { ask } from '../src/agent.ts';
import { b64, newSigningPair, sha256, unb64 } from '../src/crypto.ts';
import { type GateConfig, GateRefused, type Transport } from '../src/gate.ts';
import { readLedger, readReceipts, verifyLedgerComplete, verifyReceipt } from '../src/ledger.ts';
import { DEFAULT_MODEL, requestBody } from '../src/prompt.ts';
import { relayAttestationFrom, relayMessage, verifyReceiptRelay, verifyRelayAttestation, verifyRelaySignatures } from '../src/relay-signature.ts';
import type { SignedDisclosure } from '../src/types.ts';
import { addNote, createVault } from '../src/vault.ts';
// @ts-expect-error plain JS module
import { respond } from '../web/app/lib/agent.js';
// @ts-expect-error plain JS module
import { readReceipts as webReceipts } from '../web/app/lib/ledger.js';
// @ts-expect-error plain JS module
import { memoryStore } from '../web/app/lib/store.js';
// @ts-expect-error plain JS module
import { addNote as webAddNote, createVault as webCreateVault } from '../web/app/lib/vault.js';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const PASS = 'a passphrase used only by this test';
const pair = newSigningPair();
/** PKCS8 DER, standard base64, as an operator would paste it from `openssl genpkey -algorithm ed25519 -outform DER | base64`. */
const KEY_PKCS8 = pair.privateKey.toString('base64');
/** the same key as its raw 32 byte seed */
const KEY_SEED = pair.privateKey.subarray(16).toString('base64');
const PUBLIC_SPKI = b64(pair.publicKey);

const good = requestBody(DEFAULT_MODEL, 4096, 'PASSAGES\n[P1] Family\nSami turns 30.\n\nQUESTION\nSami birthday');
const ANSWER = JSON.stringify({ choices: [{ message: { content: 'Sami turns 30. [P1]' }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
const req = (body = good): Request => new Request('https://noai.example/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
const upstream = async () => new Response(ANSWER, { status: 200 });

describe('the relay signs what it forwards', () => {
  it('adds no header when no key is configured, as before', async () => {
    _resetLimits();
    const res = await relay(req(), { NEBIUS_API_KEY: 'k' }, upstream);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), ANSWER);
    for (const h of [RELAY_SIGNATURE_HEADER, RELAY_KEY_HEADER, RELAY_AT_HEADER]) assert.equal(res.headers.get(h), null);
    assert.equal(await signingKey({}), null);
  });

  for (const [form, key] of [['PKCS8 DER', KEY_PKCS8], ['a raw 32 byte seed', KEY_SEED]] as const) {
    it(`signs with a key given as ${form}, and the device verifier accepts the signature`, async () => {
      _resetLimits();
      const res = await relay(req(), { NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: key }, upstream);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.equal(text, ANSWER, 'the answer is forwarded unchanged');
      const att = relayAttestationFrom(res.headers);
      assert.ok(att);
      assert.equal(att.key, PUBLIC_SPKI, 'the public key is the SPKI DER of the configured key, base64url, as a device key is');
      assert.ok(!Number.isNaN(Date.parse(att.at)));
      assert.equal(verifyRelayAttestation(att, sha256(good), sha256(text)), true);
      assert.equal(verifyRelayAttestation(att, sha256(`${good} `), sha256(text)), false, 'another request');
      assert.equal(verifyRelayAttestation(att, sha256(good), sha256(`${text} `)), false, 'another answer');
      assert.equal(verifyRelayAttestation({ ...att, at: new Date(0).toISOString() }, sha256(good), sha256(text)), false, 'another time');
      assert.equal(verifyRelayAttestation({ ...att, key: b64(newSigningPair().publicKey) }, sha256(good), sha256(text)), false, 'another key');
    });
  }

  it('signs the same bytes the verifier rebuilds from a receipt', () => {
    const [a, b, at] = [sha256('request'), sha256('response'), '2026-01-02T03:04:05.000Z'];
    assert.deepEqual(Buffer.from(relaySide(a, b, at)), relayMessage(a, b, at));
    assert.equal(relayMessage(a, b, at).toString('utf8'), `${a}\n${b}\n${at}`);
  });

  it('signs an upstream error too, so a refusal that came through the relay is also its word', async () => {
    _resetLimits();
    const res = await relay(req(), { NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: KEY_PKCS8 }, async () => new Response('{"error":"busy"}', { status: 503 }));
    assert.equal(res.status, 503);
    const att = relayAttestationFrom(res.headers);
    assert.ok(att);
    assert.equal(verifyRelayAttestation(att, sha256(good), sha256('{"error":"busy"}')), true);
  });

  it('answers 503 and sends nothing upstream when the key is set but unusable', async () => {
    _resetLimits();
    let called = false;
    const res = await relay(req(), { NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: Buffer.from('not a key').toString('base64') }, async () => {
      called = true;
      return upstream();
    });
    assert.equal(res.status, 503);
    assert.equal(called, false);
    assert.match((await res.json() as { error: string }).error, /signing key/);
  });

  it('signResponse with no signer adds nothing', async () => {
    assert.deepEqual(await signResponse(null, new Uint8Array(), new Uint8Array()), {});
  });
});

const cfg = (root: string): GateConfig => ({ root, baseUrl: 'https://noai.example/api', apiKey: 'test-key', model: DEFAULT_MODEL, maxPayloadBytes: 8000, maxTokens: 4096 });

/** A transport that goes through the real relay function with a fake upstream, and hands its headers back as fetch would. */
function throughRelay(env: Record<string, string>, tamper: (h: Headers) => void = () => undefined): { transport: Transport; sent: string[] } {
  const sent: string[] = [];
  const transport: Transport = async (_url, init) => {
    sent.push(init.body);
    _resetLimits();
    const res = await relay(new Request('https://noai.example/api/chat', { method: 'POST', body: init.body }), env, upstream);
    const headers = new Headers(res.headers);
    tamper(headers);
    const text = await res.text();
    return { ok: res.ok, status: res.status, text: async () => text, headers };
  };
  return { transport, sent };
}

async function vaultWithNote(): Promise<{ root: string; v: Awaited<ReturnType<typeof createVault>> }> {
  const root = await mkdtemp(join(tmpdir(), 'noai-relay-'));
  dirs.push(root);
  const v = await createVault(root, PASS);
  await addNote(v, 'Family', 'Sami turns 30 on 22 November.');
  return { root, v };
}

describe('the device checks the relay signature', () => {
  it('records a good signature on the receipt, where it verifies again from the receipt alone', async () => {
    const { root, v } = await vaultWithNote();
    const { transport, sent } = throughRelay({ NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: KEY_PKCS8 });
    const r = await ask(v, cfg(root), 'Sami birthday', 3, transport);
    const relayField = r.signed.receipt.relay;
    assert.ok(relayField, 'the receipt carries the relay field');
    assert.equal(relayField.key, PUBLIC_SPKI);
    assert.equal(r.signed.receipt.payloadHash, sha256(sent[0]!));
    assert.equal(verifyReceipt(r.signed), true, 'the device signature covers the relay field');
    assert.equal(verifyReceiptRelay(r.signed.receipt), true);
    const stored = await readReceipts(root);
    assert.equal(stored.length, 1);
    assert.equal(verifyReceiptRelay(stored[0]!.receipt), true);
    const verdict = verifyRelaySignatures(stored);
    assert.deepEqual(verdict, { signed: 1, failed: [], keys: [sha256(unb64(PUBLIC_SPKI)).slice(0, 16)] });
    const edited = structuredClone(stored[0]!);
    edited.receipt.responseHash = sha256('something else');
    assert.equal(verifyReceiptRelay(edited.receipt), false, 'the relay signature pins the response hash');
  });

  it('writes no relay field when the relay sent no signature, and the receipt still verifies', async () => {
    const { root, v } = await vaultWithNote();
    const { transport } = throughRelay({ NEBIUS_API_KEY: 'k' });
    const r = await ask(v, cfg(root), 'Sami birthday', 3, transport);
    assert.equal('relay' in r.signed.receipt, false);
    assert.equal(verifyReceipt(r.signed), true);
    assert.deepEqual(verifyRelaySignatures(await readReceipts(root)), { signed: 0, failed: [], keys: [] });
  });

  for (const [what, tamper] of [
    ['a signature that does not match', (h: Headers) => h.set(RELAY_SIGNATURE_HEADER, b64(Buffer.alloc(64, 7)))],
    ['a key that is not the one that signed', (h: Headers) => h.set(RELAY_KEY_HEADER, b64(newSigningPair().publicKey))],
    ['a time other than the one signed', (h: Headers) => h.set(RELAY_AT_HEADER, '2020-01-01T00:00:00.000Z')],
    ['a key without a signature', (h: Headers) => h.delete(RELAY_SIGNATURE_HEADER)],
    ['a signature without a key', (h: Headers) => h.delete(RELAY_KEY_HEADER)],
    ['a key that is not a key', (h: Headers) => h.set(RELAY_KEY_HEADER, 'not-a-key')],
  ] as const) {
    it(`refuses the answer under ${what}, and receipts the disclosure as unanswered`, async () => {
      const { root, v } = await vaultWithNote();
      const { transport } = throughRelay({ NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: KEY_PKCS8 }, tamper);
      await assert.rejects(ask(v, cfg(root), 'Sami birthday', 3, transport), (e: unknown) => e instanceof GateRefused && /relay's signature on this answer does not verify/.test(e.message));
      const stored = await readReceipts(root);
      assert.equal(stored.length, 1, 'the bytes left, so there is a receipt');
      assert.equal(stored[0]!.receipt.outcome, 'error');
      assert.equal('relay' in stored[0]!.receipt, false, 'a signature that failed is not kept as if it held');
      assert.equal(verifyLedgerComplete(await readLedger(root), stored).valid, true);
    });
  }

  it('leaves receipts written before relay signing exactly as they verify today', async () => {
    const { root, v } = await vaultWithNote();
    const plain: Transport = async () => ({ ok: true, status: 200, text: async () => ANSWER });
    const r = await ask(v, cfg(root), 'Sami birthday', 3, plain);
    assert.deepEqual(Object.keys(r.signed.receipt).includes('relay'), false);
    const stored = await readReceipts<SignedDisclosure>(root);
    assert.equal(verifyLedgerComplete(await readLedger(root), stored).valid, true);
    assert.deepEqual(verifyRelaySignatures(stored), { signed: 0, failed: [], keys: [] });
  });
});

describe('the browser gate checks the relay signature too', () => {
  const webCfg = { relayUrl: 'https://noai.example/api/chat', model: DEFAULT_MODEL, maxTokens: 4096, maxPayloadBytes: 8000 };
  const webTransport = (env: Record<string, string>, tamper: (h: Headers) => void = () => undefined) => async (_url: string, init: { body: string }) => {
    _resetLimits();
    const res = await relay(new Request('https://noai.example/api/chat', { method: 'POST', body: init.body }), env, upstream);
    const headers = new Headers(res.headers);
    tamper(headers);
    const text = await res.text();
    return { ok: res.ok, status: res.status, text: async () => text, headers };
  };

  it('records a good signature, which the desktop verifier then accepts', async () => {
    const store = memoryStore();
    const v = await webCreateVault(store, PASS);
    await webAddNote(v, 'Family', 'Sami turns 30 on 22 November.');
    const r = await respond(v, webCfg, 'Sami birthday', { transport: webTransport({ NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: KEY_SEED }) });
    assert.equal(r.signed.receipt.relay.key, PUBLIC_SPKI);
    assert.equal(verifyReceipt(r.signed), true);
    assert.equal(verifyReceiptRelay(r.signed.receipt), true);
    assert.deepEqual(verifyRelaySignatures(await webReceipts(store)).failed, []);
  });

  it('refuses a bad signature and receipts the disclosure as unanswered', async () => {
    const store = memoryStore();
    const v = await webCreateVault(store, PASS);
    await webAddNote(v, 'Family', 'Sami turns 30 on 22 November.');
    const tamper = (h: Headers) => h.set(RELAY_SIGNATURE_HEADER, b64(Buffer.alloc(64, 7)));
    await assert.rejects(respond(v, webCfg, 'Sami birthday', { transport: webTransport({ NEBIUS_API_KEY: 'k', NOAI_RELAY_SIGNING_KEY: KEY_SEED }, tamper) }), /relay's signature on this answer does not verify/);
    const receipts = await webReceipts(store);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].receipt.outcome, 'error');
    assert.equal('relay' in receipts[0].receipt, false);
  });

  it('writes no relay field when the relay does not sign', async () => {
    const store = memoryStore();
    const v = await webCreateVault(store, PASS);
    await webAddNote(v, 'Family', 'Sami turns 30 on 22 November.');
    const r = await respond(v, webCfg, 'Sami birthday', { transport: webTransport({ NEBIUS_API_KEY: 'k' }) });
    assert.equal('relay' in r.signed.receipt, false);
  });
});
