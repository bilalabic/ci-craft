// Licensed under the Apache License, Version 2.0 (see root LICENSE).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { status } from './index.mjs';
test('status', () => assert.equal(status(), 200));
