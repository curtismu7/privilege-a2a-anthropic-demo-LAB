import assert from 'node:assert/strict';
import test from 'node:test';

import { httpStatusOf } from '../src/main-agent/httpStatus.js';

test('the extracted HTTP-status helper keeps nested SDK status behavior', () => {
  assert.equal(httpStatusOf({ errors: { status: 429 } }), 429);
  assert.equal(httpStatusOf([new Error('transport'), { status: 400 }]), 400);
  assert.equal(httpStatusOf({ cause: { status: 503 } }), 503);
  assert.equal(httpStatusOf(new Error('no HTTP status')), undefined);
});
