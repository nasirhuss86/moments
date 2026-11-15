import test from 'node:test';
import assert from 'node:assert/strict';
import { failureTransition, progressTransition, summarizeFiles } from './transfer-policy.mjs';

test('a failed cloud file requeues only while retry attempts remain', () => {
  assert.deepEqual(failureTransition(3, 5), { status: 'queued', attempts: 4 });
  assert.deepEqual(failureTransition(4, 5), { status: 'failed', attempts: 5 });
});

test('progress accepts an exported size discovered after metadata listing', () => {
  assert.deepEqual(progressTransition({ size: 0, doneBytes: 0 }, { size: 1234, doneBytes: 800 }), { size: 1234, doneBytes: 800 });
  assert.deepEqual(progressTransition({ size: 100, doneBytes: 70 }, { size: 50, doneBytes: 90 }), { size: 100, doneBytes: 90 });
});

test('an empty transfer can finish cleanly and reports zeroed counters', () => {
  assert.deepEqual(summarizeFiles([]), { total: 0, failed: 0, done: 0, bytes: 0, doneBytes: 0, status: 'complete' });
});