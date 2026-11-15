import test from 'node:test';
import assert from 'node:assert/strict';
import { duplicateSignature, isRetryable, retryDelay } from './cloud-transfer-policy.mjs';

test('duplicate signature matches normalized name, size and modified time', async () => {
  const first = await duplicateSignature({ name: '  IMG_01.JPG ', size: 120, modifiedTime: '2025-02-03T04:05:06.000Z' });
  const same = await duplicateSignature({ name: 'img_01.jpg', size: 120, modifiedTime: '2025-02-03T04:05:06Z' });
  const otherSize = await duplicateSignature({ name: 'img_01.jpg', size: 121, modifiedTime: '2025-02-03T04:05:06Z' });
  assert.equal(first, same);
  assert.notEqual(first, otherSize);
  assert.match(first, /^[a-f0-9]{64}$/);
});

test('retry policy honors Retry-After seconds and HTTP date', () => {
  const now = Date.parse('2026-11-12T12:00:00Z');
  assert.equal(retryDelay({ retryAfter: '3' }, 0, now), 3000);
  assert.equal(retryDelay({ retryAfter: 'Thu, 12 Nov 2026 12:00:07 GMT' }, 1, now), 7000);
});

test('retry policy backs off, caps delay, and stops on permanent errors or exhausted attempts', () => {
  assert.equal(retryDelay({}, 0), 1000);
  assert.equal(retryDelay({}, 3), 8000);
  assert.equal(retryDelay({}, 20), 60000);
  assert.equal(isRetryable(429, 0), true);
  assert.equal(isRetryable(503, 3), true);
  assert.equal(isRetryable(403, 0), false);
  assert.equal(isRetryable(429, 4, 5), false);
});