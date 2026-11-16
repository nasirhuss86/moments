import assert from 'node:assert/strict';
import test from 'node:test';
import { unwrapWithPrf, wrapWithPrf } from '../src/shared/prf.ts';
import { b64u, encryptBytes, fromB64u, importAes } from '../../src/services/vault.ts';
import { parsePopupRequest } from '../src/shared/protocol.ts';

const prf = () => crypto.getRandomValues(new Uint8Array(32));
const keys = { vault: 'example-not-real-vault-key-b64', hash: 'example-not-real-hash-key-b64', secure: 'example-not-real-secure-key-b64' };

test('PRF wrap/unwrap round trip with a mocked PRF output', async () => {
  const out = prf();
  const wrapped = await wrapWithPrf(out, keys);
  assert.ok(!wrapped.includes('example-not-real'), 'the blob is ciphertext');
  assert.deepEqual(await unwrapWithPrf(out, wrapped), keys);
});

test('a different PRF output (other credential, or a new enrolment) cannot unwrap', async () => {
  const wrapped = await wrapWithPrf(prf(), keys);
  await assert.rejects(() => unwrapWithPrf(prf(), wrapped));
});

test('tampered blobs and other AAD contexts are rejected', async () => {
  const out = prf();
  const wrapped = fromB64u(await wrapWithPrf(out, keys));
  wrapped[wrapped.length - 1] ^= 1;
  await assert.rejects(() => unwrapWithPrf(out, b64u(wrapped)));
  // Same key material but a different AAD label (e.g. an item key wrap) is not accepted as a PRF blob.
  const otherAad = b64u(await encryptBytes(await importAes(out), new TextEncoder().encode('{}'), 'key'));
  await assert.rejects(() => unwrapWithPrf(out, otherAad));
});

test('short PRF outputs are refused', async () => {
  await assert.rejects(() => wrapWithPrf(new Uint8Array(16), keys));
});

test('PRF messages validate their fields', () => {
  const b = 'A'.repeat(43);
  assert.ok(parsePopupRequest({ v: 1, type: 'prf.unlock', output: b }));
  assert.equal(parsePopupRequest({ v: 1, type: 'prf.unlock', output: 'x' }), null);
  assert.equal(parsePopupRequest({ v: 1, type: 'prf.enroll', credentialId: '!!', salt: b, output: b }), null);
  assert.ok(parsePopupRequest({ v: 1, type: 'prf.enroll', credentialId: 'abcDEF_-123', salt: b, output: b }));
});
