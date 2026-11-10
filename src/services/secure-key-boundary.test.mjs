import assert from 'node:assert/strict';
import test from 'node:test';
import { importAes, randomBytes, unwrapRaw, wrapRaw } from './vault.ts';

const encoder = new TextEncoder();
const sameBytes = (left, right) => left.length === right.length && left.every((byte, index) => byte === right[index]);

test('API-key-accessible vault keys cannot unwrap secure keys', async () => {
  const apiToken = 'example-not-real-api-key';
  const vaultRaw = randomBytes(32);
  const passwordEncKey = await importAes(randomBytes(32), false);
  const secureKeyRaw = randomBytes(32);
  const tokenBase = await crypto.subtle.importKey('raw', encoder.encode(apiToken), 'HKDF', false, ['deriveKey']);
  const apiWrapKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: encoder.encode('moments-api-vault-wrap') },
    tokenBase, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
  const iv = randomBytes(12);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, apiWrapKey, vaultRaw));
  const envelope = new Uint8Array(12 + ciphertext.length);
  envelope.set(iv);
  envelope.set(ciphertext, 12);
  const recovered = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.subarray(0, 12) }, apiWrapKey, envelope.subarray(12)));
  const apiAccessibleVaultKey = await importAes(recovered, false);

  const wrapped = await wrapRaw(secureKeyRaw, passwordEncKey, 'secure-key');
  assert.equal(sameBytes(await unwrapRaw(wrapped, passwordEncKey, 'secure-key'), secureKeyRaw), true);
  await assert.rejects(unwrapRaw(wrapped, apiAccessibleVaultKey, 'secure-key'));
  await assert.rejects(unwrapRaw(wrapped, passwordEncKey));
});

test('password rewrapping preserves the secure key for a new device', async () => {
  const oldPasswordKey = await importAes(randomBytes(32), false);
  const newPasswordKey = await importAes(randomBytes(32), false);
  const secureKeyRaw = randomBytes(32);
  const oldWrapper = await wrapRaw(secureKeyRaw, oldPasswordKey, 'secure-key');
  const opened = await unwrapRaw(oldWrapper, oldPasswordKey, 'secure-key');
  const newWrapper = await wrapRaw(opened, newPasswordKey, 'secure-key');
  opened.fill(0);

  const onNewDevice = await unwrapRaw(newWrapper, newPasswordKey, 'secure-key');
  assert.equal(sameBytes(onNewDevice, secureKeyRaw), true);
  onNewDevice.fill(0);
  await assert.rejects(unwrapRaw(newWrapper, oldPasswordKey, 'secure-key'));
  secureKeyRaw.fill(0);
});
