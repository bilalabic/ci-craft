// Licensed under the Apache License, Version 2.0 (see root LICENSE).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok } from '../src/server.mjs';
test('ok', () => assert.equal(ok(), true));
