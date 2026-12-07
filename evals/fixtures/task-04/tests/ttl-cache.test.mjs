// TTL cache expiration test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { TtlCache } from '../src/ttl-cache.mjs';

test('evicts entry after TTL expires', async () => {
  const cache = new TtlCache();
  cache.set('session', 'active', 10);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(cache.get('session'), undefined);
  cache.clear();
});
