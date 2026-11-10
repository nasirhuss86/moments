import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeTotpSecret, totpCode, verifyTotpCode } from './totp.ts';

const rfcSecret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('matches the RFC 6238 SHA-1 six-digit vector', async () => {
  assert.equal(await totpCode(rfcSecret, 59_000), '287082');
});

test('accepts one adjacent time step and rejects codes outside the window', async () => {
  const code = await totpCode(rfcSecret, 59_000);
  assert.equal(await verifyTotpCode(rfcSecret, code, 89_000), true);
  assert.equal(await verifyTotpCode(rfcSecret, code, 119_000), false);
  assert.equal(await verifyTotpCode(rfcSecret, 'not-a-code', 59_000), false);
});

test('rejects malformed base32 secrets', () => {
  assert.throws(() => decodeTotpSecret('invalid-secret'));
});
