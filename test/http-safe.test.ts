import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { bearer, unexpected } from '../src/http-safe.ts';

describe('reading a bearer token', () => {
  it('takes the token whatever the case and spacing', () => {
    assert.equal(bearer('Bearer abc'), 'abc');
    assert.equal(bearer('bearer \t  abc'), 'abc');
    assert.equal(bearer('BEARER a b'), 'a b');
  });

  it('gives nothing when there is no token', () => {
    for (const h of [undefined, '', 'Bearer', 'Bearer ', 'Bearer    ', 'Bearerabc', 'Basic abc']) assert.equal(bearer(h), '');
  });

  it('stays fast on a header that is mostly spaces', () => {
    const start = performance.now();
    for (let i = 0; i < 50; i++) bearer(`Bearer ${' '.repeat(200_000)}`);
    assert.ok(performance.now() - start < 1000);
  });
});

describe('an unexpected fault', () => {
  it('keeps the reason in the log and gives the caller a reference to it', (t) => {
    const log = t.mock.method(console, 'error', () => {});
    const told = unexpected(new Error('ENOENT: /srv/noai/vault.json'));
    assert.doesNotMatch(told, /srv|ENOENT/);
    const ref = /under ([0-9a-f]{8})\./.exec(told)?.[1] ?? 'none';
    assert.match(String(log.mock.calls[0]?.arguments[0]), new RegExp(`^\\[${ref}\\] ENOENT: /srv/noai/vault.json$`));
  });
});
