import assert from 'node:assert/strict';
import test from 'node:test';
import { isNewer } from '../src/shared/update.ts';

test('compares dotted versions numerically', () => {
  assert.equal(isNewer('0.5.0', '0.4.0'), true);
  assert.equal(isNewer('0.10.0', '0.9.9'), true, 'not string order');
  assert.equal(isNewer('1.0', '0.99.99'), true);
  assert.equal(isNewer('0.4.0', '0.4.0'), false);
  assert.equal(isNewer('0.4', '0.4.0'), false, 'missing parts are zero');
  assert.equal(isNewer('0.3.9', '0.4.0'), false, 'older is not an update');
});
