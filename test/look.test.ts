/**
 * The guest look: who may see it, what a broken file does, and what the chat
 * page is told about the message as the AI received it. No network.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createGatewayServer } from '../src/gateway-serve.ts';
import { addStaff } from '../src/staff.ts';
import { createVault } from '../src/vault.ts';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const LOOK = {
  for: ['omar'],
  name: 'Example Bank',
  colors: { main: '#1144CC', deep: '#0A1A55', glow: '#7788FF', tint: '#E8EDFF' },
  starters: [{ label: 'A refund letter', text: 'Write to the customer.' }, { label: 'No text' }],
};

async function start() {
  const root = await mkdtemp(join(tmpdir(), 'noai-look-'));
  dirs.push(root);
  const vault = await createVault(root, 'a passphrase used only by this test');
  const server = createGatewayServer({
    vault,
    cfg: { root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'm', maxPayloadBytes: 200_000, timeoutMs: 5000 },
    streamTransport: async () => ({
      ok: true,
      status: 200,
      body: (async function* () {
        yield Buffer.from('data: {"choices":[{"delta":{"content":"Done."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      })(),
      text: async () => '',
    }),
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as AddressInfo).port;
  const omar = (await addStaff(root, 'omar')).token;
  const amal = (await addStaff(root, 'amal')).token;
  const call = (path: string, token: string, init: RequestInit = {}) =>
    fetch(`http://127.0.0.1:${String(port)}${path}`, { ...init, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init.headers as Record<string, string>) } });
  const look = async (token: string) => ((await (await call('/v1/look', token)).json()) as { look: unknown }).look;
  return { root, omar, amal, call, look, save: (v: string) => writeFile(join(root, 'look.json'), v), close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

describe('the guest look', () => {
  it('goes only to the people it names, and needs a sign-in', async () => {
    const g = await start();
    assert.equal(await g.look(g.omar), null, 'there was a look with no file');
    await g.save(JSON.stringify(LOOK));
    assert.deepEqual(await g.look(g.omar), { name: 'Example Bank', colors: LOOK.colors, starters: [LOOK.starters[0]] });
    assert.equal(await g.look(g.amal), null);
    const out = await g.call('/v1/look', 'wrong-token-of-a-fair-length');
    assert.equal(out.status, 401);
    await out.text();
    await g.close();
  });

  it('is ignored when the file is broken or a colour is not a colour', async () => {
    const g = await start();
    for (const bad of ['{ not json', 'null', '[]', JSON.stringify({ ...LOOK, for: 'omar' }), JSON.stringify({ ...LOOK, colors: { ...LOOK.colors, main: 'url(https://x.test)' } })]) {
      await g.save(bad);
      assert.equal(await g.look(g.omar), null, bad);
    }
    await g.close();
  });

  it('shows the message as the AI received it only when asked, and never a hidden value', async () => {
    const g = await start();
    const body = JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'Write to Fahad Al-Otaibi, ID 1098765432.' }] });
    const plain = await (await g.call('/v1/chat/completions', g.omar, { method: 'POST', body })).text();
    assert.doesNotMatch(plain, /noai_sent/);
    const asked = await (await g.call('/v1/chat/completions', g.omar, { method: 'POST', body, headers: { 'x-noai-show-sent': '1' } })).text();
    assert.match(asked, /"noai_sent":"Write to \[PERSON_1\], ID \[ID_1\]\."/);
    assert.doesNotMatch(asked, /Fahad|1098765432/);
    assert.ok(asked.indexOf('noai_sent') < asked.indexOf('Done.'), 'it came after the answer');
    await g.close();
  });
});
