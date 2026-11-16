import assert from 'node:assert/strict';
import test from 'node:test';
import { maskUsername, parsePopupRequest } from '../src/shared/protocol.ts';

test('accepts well-formed popup requests', () => {
  assert.deepEqual(parsePopupRequest({ v: 1, type: 'state.get' }), { v: 1, type: 'state.get' });
  assert.deepEqual(parsePopupRequest({ v: 1, type: 'vault.unlock', password: 'pw' }), { v: 1, type: 'vault.unlock', password: 'pw' });
  assert.deepEqual(parsePopupRequest({ v: 1, type: 'auth.signIn', username: 'jane', password: 'pw', deviceName: 'Chrome' }), { v: 1, type: 'auth.signIn', username: 'jane', password: 'pw', deviceName: 'Chrome' });
});

test('drops unknown fields instead of passing them through', () => {
  assert.deepEqual(parsePopupRequest({ v: 1, type: 'vault.lock', origin: 'https://evil.example' }), { v: 1, type: 'vault.lock' });
});

test('rejects malformed, unknown and wrong-version messages', () => {
  for (const bad of [
    null, undefined, 'state.get', 42, [], {},
    { type: 'state.get' },
    { v: 2, type: 'state.get' },
    { v: 1, type: 'fill.everything' },
    { v: 1, type: 'vault.unlock' },
    { v: 1, type: 'vault.unlock', password: '' },
    { v: 1, type: 'vault.unlock', password: 'x'.repeat(1025) },
    { v: 1, type: 'auth.signIn', username: '', password: 'pw', deviceName: 'x' },
    { v: 1, type: 'auth.signIn', username: 'jane', password: 'pw', deviceName: 'x'.repeat(61) },
    { v: 1, type: 'auth.twoFactor', code: '123' },
    { v: 1, type: 'auth.twoFactor', code: 123456 },
  ]) assert.equal(parsePopupRequest(bad), null, JSON.stringify(bad));
});

test('masks usernames', () => {
  assert.equal(maskUsername('jane.doe@gmail.com'), 'ja•••@gmail.com');
  assert.equal(maskUsername('admin'), 'ad•••');
  assert.equal(maskUsername('a'), 'a•••');
  assert.equal(maskUsername(''), '');
});
