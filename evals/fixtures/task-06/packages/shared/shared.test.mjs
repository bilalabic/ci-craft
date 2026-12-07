import assert from 'node:assert/strict';
import test from 'node:test';

test('shared utility smoke check', () => {
  assert.equal('shared'.toUpperCase(), 'SHARED');
});
