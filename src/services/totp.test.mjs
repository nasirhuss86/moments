import assert from 'node:assert/strict';
import test from 'node:test';
import { generateRecoveryCodes, generateTotpSeed, hashRecoveryCode } from './totp.ts';

test('creates a base32 authenticator seed and ten unique recovery codes', () => {
  const seed = generateTotpSeed();
  const codes = generateRecoveryCodes();
  assert.equal(/^[A-Z2-7]{32}$/.test(seed), true);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  assert.equal(codes.every((code) => /^[A-HJ-NP-Z2-9]{4}(?:-[A-HJ-NP-Z2-9]{4}){2}$/.test(code)), true);
});

test('hashes recovery codes consistently after formatting is removed', async () => {
  const code = 'ABCD-EFGH-JK23';
  assert.equal((await hashRecoveryCode('user-example', code)) === (await hashRecoveryCode('user-example', 'abcdefghjk23')), true);
  assert.equal((await hashRecoveryCode('other-user', code)) !== (await hashRecoveryCode('user-example', code)), true);
});
