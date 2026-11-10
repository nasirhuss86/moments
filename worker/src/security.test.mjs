import assert from 'node:assert/strict';
import test from 'node:test';
import { openTotpSeed, sealTotpSeed } from './totp-seal.ts';

const env = { SERVER_SECRET: 'example-not-real-server-secret-for-tests' };
const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('seals the TOTP seed at rest and binds it to the account', async () => {
  const wrapped = await sealTotpSeed(env, 'user-example', seed);
  assert.equal(wrapped.includes(seed), false);
  assert.equal((await openTotpSeed(env, 'user-example', wrapped)) === seed, true);
  await assert.rejects(openTotpSeed(env, 'other-user', wrapped));
});

test('rejects modified sealed TOTP data', async () => {
  const wrapped = await sealTotpSeed(env, 'user-example', seed);
  const bytes = Buffer.from(wrapped, 'base64url');
  bytes[bytes.length - 1] ^= 1;
  const changed = bytes.toString('base64url');
  await assert.rejects(openTotpSeed(env, 'user-example', changed));
});
