/**
 * The relay. It exists for one reason: a browser cannot hold the Nebius API
 * key, so something small has to add it. It is kept small enough to read in a
 * minute, because it is the one component the owner has to trust.
 *
 * What it does:
 *   - accepts one shape of request: a NOAI disclosure, with NOAI's own system
 *     prompt, an allowlisted Nemotron model and a bounded size, byte for byte
 *     as the gate writes it. Anything else is refused, so the key cannot be
 *     borrowed as a general purpose model proxy
 *   - forwards the exact bytes it received, unparsed and unchanged, so the
 *     sha256 on the owner's receipt is the sha256 of what reached Nebius
 *   - adds the key, and returns Nebius's reply as received
 *
 * What it never does: log, store or inspect a body beyond those checks. There
 * is no console call in this file, and a test fails the build if one appears.
 *
 * When NOAI_RELAY_SIGNING_KEY is set it also countersigns every answer it
 * forwards (see signResponse below), so the receipt on the device can show
 * that this relay, holding this key, saw these exact request and response
 * bytes at this time. Without the key it behaves as before and adds nothing.
 *
 * One handler for every host: Netlify functions, the local server in
 * relay/serve.mjs, and the container for Nebius Serverless.
 */
import { DEFAULT_MODEL, FAST_MODEL, SYSTEM } from '../src/prompt.ts';

export const UPSTREAM = 'https://api.tokenfactory.nebius.com/v1/chat/completions';
export const MAX_BODY_BYTES = 8000;
export const MAX_TOKENS = 4096;
const MODELS = new Set([DEFAULT_MODEL, FAST_MODEL]);

// Best effort per-client limit, per warm instance. The real ceiling is the
// spending cap on the Nebius key itself, which the README tells you to set.
const WINDOW_MS = 10 * 60 * 1000;
const PER_WINDOW = 30;
const hits = new Map();

function limited(client, now = Date.now()) {
  const recent = (hits.get(client) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(client, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > PER_WINDOW;
}

const reply = (status, error) =>
  new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Returns null if the body is a well formed NOAI disclosure, or the reason it is not. */
export function refuse(body) {
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    return 'Not JSON.';
  }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return 'Not a NOAI disclosure.';
  if (!MODELS.has(j.model)) return 'Model not allowed.';
  if (!Number.isInteger(j.max_tokens) || j.max_tokens < 1 || j.max_tokens > MAX_TOKENS) return 'max_tokens out of range.';
  const m = j.messages;
  if (!Array.isArray(m) || m.length !== 2) return 'Expected exactly a system and a user message.';
  if (m[0]?.role !== 'system' || m[0]?.content !== SYSTEM) return 'Not a NOAI disclosure.';
  if (m[1]?.role !== 'user' || typeof m[1]?.content !== 'string' || !m[1].content.startsWith('PASSAGES\n')) return 'Not a NOAI disclosure.';
  const allowed = new Set(['model', 'max_tokens', 'temperature', 'messages']);
  if (Object.keys(j).some((k) => !allowed.has(k))) return 'Unexpected field.';
  // The gate writes the body with JSON.stringify (src/prompt.ts requestBody): these four
  // fields in this order, a numeric temperature, and role and content alone in each
  // message. The bytes must read back to themselves, so no repeated key, spacing or
  // escaping can mean one thing to this parser and another to the one upstream.
  if (Object.keys(j).join() !== 'model,max_tokens,temperature,messages' || typeof j.temperature !== 'number') return 'Not a NOAI disclosure.';
  if (m.some((x) => Object.keys(x).join() !== 'role,content')) return 'Not a NOAI disclosure.';
  if (JSON.stringify(j) !== body) return 'Not a NOAI disclosure.';
  return null;
}

export async function relay(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return reply(405, 'POST only.');
  const origins = (env.NOAI_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  if (origins.length && !origins.includes(origin ?? '')) return reply(403, 'Origin not allowed.');
  if (!env.NEBIUS_API_KEY) return reply(503, 'The relay has no key configured.');
  let signer;
  try {
    signer = await signingKey(env);
  } catch {
    return reply(503, 'The relay signing key is not usable.');
  }

  const client = request.headers.get('x-nf-client-connection-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (limited(client)) return reply(429, 'Too many requests. Try again in a few minutes.');

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > MAX_BODY_BYTES) return reply(413, `Over the ${MAX_BODY_BYTES} byte ceiling.`);
  const body = new TextDecoder().decode(bytes);
  const why = refuse(body);
  if (why) return reply(400, why);

  const upstream = await fetchImpl(UPSTREAM, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.NEBIUS_API_KEY}` },
    body: bytes,
  });
  const answer = new Uint8Array(await upstream.arrayBuffer());
  return new Response(answer, {
    status: upstream.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...(await signResponse(signer, bytes, answer)) },
  });
}

// ---------------------------------------------------------------- signing

/**
 * The relay's countersignature. Over the UTF-8 bytes of three lines: the sha256
 * of the request body it forwarded, the sha256 of the response body it handed
 * back, and the time, each in hex or ISO 8601 as the receipt already records
 * them. A verifier rebuilds the same bytes from the receipt alone, so the
 * relay's word can be checked later by anyone holding the receipt and the
 * relay's public key, without the relay.
 *
 * Headers: x-noai-relay-signature (Ed25519, base64url), x-noai-relay-key
 * (the public key as SubjectPublicKeyInfo DER, base64url, the same form a
 * device key takes on a receipt), x-noai-relay-at (ISO 8601).
 *
 * The key comes from NOAI_RELAY_SIGNING_KEY: base64 (either alphabet) of the
 * PKCS8 DER of an Ed25519 private key, or of its raw 32 byte seed. Everything
 * here is WebCrypto, so the same file runs on Netlify, in Node and in a
 * container with no module imported.
 */
export const RELAY_SIGNATURE_HEADER = 'x-noai-relay-signature';
export const RELAY_KEY_HEADER = 'x-noai-relay-key';
export const RELAY_AT_HEADER = 'x-noai-relay-at';

// Ed25519 PKCS8 and SubjectPublicKeyInfo are fixed headers in front of the 32 raw bytes.
const PKCS8_PREFIX = '302e020100300506032b657004220420';
const SPKI_PREFIX = '302a300506032b6570032100';
const subtle = globalThis.crypto.subtle;

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
function b64url(bytes) {
  let s = '';
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function unb64(s) {
  const std = s.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  return Uint8Array.from(atob(std + '==='.slice((std.length + 3) % 4)), (c) => c.charCodeAt(0));
}
const sha256hex = async (bytes) => hex(new Uint8Array(await subtle.digest('SHA-256', bytes)));

/** The exact bytes signed. Kept to one line so the verifier in src/relay-signature.ts can spell the same. */
export const relayMessage = (requestHash, responseHash, at) => new TextEncoder().encode(`${requestHash}\n${responseHash}\n${at}`);

let cached = null;
/**
 * The configured signing key and its public half, or null when none is set.
 * Throws when the value is set but is not an Ed25519 key in either form.
 */
export async function signingKey(env) {
  const raw = (env.NOAI_RELAY_SIGNING_KEY ?? '').trim();
  if (!raw) return null;
  if (cached?.from === raw) return cached;
  let der = unb64(raw);
  if (der.length === 32) der = fromHex(PKCS8_PREFIX + hex(der));
  const key = await subtle.importKey('pkcs8', der, 'Ed25519', true, ['sign']);
  const jwk = await subtle.exportKey('jwk', key);
  cached = { key, publicKey: b64url(fromHex(SPKI_PREFIX + hex(unb64(jwk.x)))), from: raw };
  return cached;
}

/** The three signature headers for one forwarded answer, or nothing when no key is configured. */
export async function signResponse(signer, requestBytes, responseBytes, at = new Date().toISOString()) {
  if (!signer) return {};
  const message = relayMessage(await sha256hex(requestBytes), await sha256hex(responseBytes), at);
  const signature = new Uint8Array(await subtle.sign('Ed25519', signer.key, message));
  return { [RELAY_SIGNATURE_HEADER]: b64url(signature), [RELAY_KEY_HEADER]: signer.publicKey, [RELAY_AT_HEADER]: at };
}

// ---------------------------------------------------------------- voice

export const VOICE_TOKEN_URL = 'https://streaming.assemblyai.com/v3/token';
export const VOICE_TOKEN_SECONDS = 60;
export const VOICE_SESSION_SECONDS = 300;

/**
 * Speech to text needs AssemblyAI's key, which a browser cannot hold either.
 * This mints a single-use streaming token that expires in a minute and allows
 * one session of at most five minutes. The audio itself never passes through
 * the relay: the browser streams it straight to AssemblyAI with the token, and
 * receipts it on the device.
 */
export async function voiceToken(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return reply(405, 'POST only.');
  const origins = (env.NOAI_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get('origin');
  if (origins.length && !origins.includes(origin ?? '')) return reply(403, 'Origin not allowed.');
  if (!env.ASSEMBLYAI_API_KEY) return reply(503, 'Voice is not configured on this relay.');
  const client = request.headers.get('x-nf-client-connection-ip') ?? request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (limited(`voice:${client}`)) return reply(429, 'Too many requests. Try again in a few minutes.');

  const url = `${VOICE_TOKEN_URL}?expires_in_seconds=${VOICE_TOKEN_SECONDS}&max_session_duration_seconds=${VOICE_SESSION_SECONDS}`;
  const headers = { authorization: env.ASSEMBLYAI_API_KEY };
  // AssemblyAI's docs show both GET and POST for this endpoint; try GET, then POST.
  let res = await fetchImpl(url, { method: 'GET', headers });
  if (res.status === 405 || res.status === 404) res = await fetchImpl(url, { method: 'POST', headers });
  const text = await res.text();
  if (!res.ok) return reply(502, `The speech service answered ${res.status}.`);
  let token;
  try {
    token = JSON.parse(text).token;
  } catch {
    token = undefined;
  }
  if (typeof token !== 'string' || !token) return reply(502, 'The speech service returned no token.');
  return new Response(JSON.stringify({ token, expiresInSeconds: VOICE_TOKEN_SECONDS, maxSessionSeconds: VOICE_SESSION_SECONDS }), {
    status: 200,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

/** For tests. */
export function _resetLimits() {
  hits.clear();
}
