// Licensed under the Apache License, Version 2.0 (see root LICENSE).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeTotalCents } from '../src/pricing.mjs';

test('computes discounted totals deterministically', async () => {
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.strictEqual(computeTotalCents(1000, 10), 900);
});
