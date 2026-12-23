// Licensed under the Apache License, Version 2.0 (see root LICENSE).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { add } from './index.mjs';
test('add', () => assert.equal(add(1, 2), 3));
