/**
 * The model that finds names from the sentence. The tests use a tiny tokenizer
 * and a stand-in model, so they need no download. The last one runs the real
 * model when it is installed.
 */
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { createGatewayServer, parseTokens } from '../src/gateway-serve.ts';
import { loadNameModel, NAME_MODEL, type NameModel, nameSpans, readTokenizer } from '../src/name-model.ts';
import { readReceipts } from '../src/ledger.ts';
import { createVault } from '../src/vault.ts';

const dirs: string[] = [];
const temp = async (): Promise<string> => {
  const d = await mkdtemp(join(tmpdir(), 'noai-name-model-'));
  dirs.push(d);
  return d;
};
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const TOKEN = 'amal-secret-0123456789abcdef';

async function gateway(nameModel: NameModel | null) {
  const root = await temp();
  const vault = await createVault(root, 'a passphrase used only by this test');
  const sent: string[] = [];
  const server = createGatewayServer({
    vault,
    cfg: { root, baseUrl: 'https://provider.test/v1', apiKey: 'k', model: 'm', maxPayloadBytes: 200_000, timeoutMs: 5000 },
    tokens: parseTokens(`amal:${TOKEN}`),
    nameModel,
    transport: async (_url, init) => {
      sent.push(init.body);
      const said = (JSON.parse(init.body) as { messages: { content: string }[] }).messages.at(-1)!.content;
      const body = JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: said }, finish_reason: 'stop' }] });
      return { ok: true, status: 200, text: async () => body };
    },
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const ask = (content: string) =>
    fetch(`http://127.0.0.1:${String((server.address() as AddressInfo).port)}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ messages: [{ role: 'user', content }] }),
    });
  return { root, sent, ask, close: () => new Promise<void>((ok) => server.close(() => ok())) };
}

describe('names found from the sentence', () => {
  it('reads text into the tokens the model was trained on, and knows where each one stands', () => {
    const t = readTokenizer(
      JSON.stringify({
        added_tokens: [{ id: 0, content: '<eos>', special: true }, { id: 1, content: '<bos>', special: true }, { id: 9, content: '\n\n', special: false }],
        model: { vocab: { '▁': 2, a: 3, b: 4, ab: 5, '▁ab': 6, '<0xC3>': 7, '<0xA9>': 8 }, merges: [['a', 'b'], ['▁', 'ab']] },
      }),
    );
    assert.deepEqual(t.encode('ab ab'), [{ id: 6, from: 0, to: 2 }, { id: 6, from: 2, to: 5 }]);
    assert.deepEqual(t.encode('ab\n\nb').map((x) => [x.id, x.from, x.to]), [[6, 0, 2], [9, 2, 4], [2, 4, 4], [4, 4, 5]]);
    assert.deepEqual(t.encode('éb').map((x) => [x.id, x.from, x.to]), [[2, 0, 0], [7, 0, 1], [8, 0, 1], [4, 1, 2]], 'a letter it has no token for is read as its bytes');
  });

  it('keeps whole names, and drops what it is unsure of or what cuts a word in half', () => {
    const at = (text: string, ...parts: [number, number, number, boolean?][]) =>
      nameSpans(text, parts.map(([from, to]) => ({ id: 0, from, to })), parts.map((p) => p[2]), parts.map((p) => p[3] ?? false)).map((s) => text.slice(s.from, s.to));
    assert.deepEqual(at('Ask Zor Vath, now', [0, 3, 0], [3, 7, 0.9, true], [7, 8, 0], [8, 13, 0.95], [13, 17, 0]), ['Zor Vath']);
    assert.deepEqual(at('Ask Zorvath', [0, 3, 0], [3, 11, 0.6, true]), [], 'not sure enough');
    assert.deepEqual(at('Zorvathing', [0, 7, 0.99, true], [7, 10, 0]), [], 'half a word');
    assert.deepEqual(at('ولمياء هنا', [0, 1, 0], [1, 6, 0.99, true], [6, 10, 0]), ['لمياء'], 'a joined "and" stays outside the name');
  });

  it('hides on the gateway what only the model found, and puts it back', async () => {
    const g = await gateway({ name: 'stand-in', find: async (texts) => (texts.some((t) => t.includes('quorvane')) ? ['quorvane'] : []) });
    const res = await g.ask('the branch says quorvane wants the file');
    assert.equal(res.status, 200);
    assert.ok(!g.sent[0]!.includes('quorvane'));
    assert.match(g.sent[0]!, /the branch says \[PERSON_1\] wants the file/);
    const out = (await res.json()) as { choices: { message: { content: string } }[] };
    assert.equal(out.choices[0]!.message.content, 'the branch says quorvane wants the file');
    await g.close();
  });

  it('sends nothing when the model fails', async () => {
    const g = await gateway({ name: 'broken', find: async () => { throw new Error('out of memory'); } });
    const res = await g.ask('hello there');
    assert.equal(res.status, 500);
    assert.equal(g.sent.length, 0);
    assert.equal((await readReceipts(g.root)).length, 0);
    await g.close();
  });

  it('is absent without its files, and refuses files that were changed', async () => {
    const dir = await temp();
    assert.equal(await loadNameModel(dir), null);
    await writeFile(join(dir, NAME_MODEL.onnx), 'not the model');
    await writeFile(join(dir, NAME_MODEL.tokenizer), '{}');
    await assert.rejects(loadNameModel(dir), /does not match its pinned SHA-256/);
  });

  it('finds names in Arabic and English with the real model', async (t) => {
    const model = await loadNameModel();
    if (!model) return t.skip('run npm run name-model to include this test');
    assert.deepEqual(await model.find(['please tell layla hesham the card is ready']), ['layla hesham']);
    assert.deepEqual(await model.find(['مرحبا، أنا أحمد الكعبي، أحتاج كشف حساب']), ['أحمد الكعبي']);
    assert.deepEqual(await model.find(['The branch closes at four today.']), []);
    const long = `${'The branch closes at four today. '.repeat(120)}Please call Zorbek Tamarind.`;
    assert.deepEqual(await model.find([long]), ['Zorbek Tamarind'], 'a name past the first window');
  });
});
