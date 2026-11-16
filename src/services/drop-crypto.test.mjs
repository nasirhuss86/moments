import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDropKeys, decryptDropTitle, dropFragment, encryptDropTitle, importDropPrivateKey, parseDropFragment, unwrapFromDrop, wrapForDrop,
} from './drop-crypto.mjs';

test('the link owner recovers a guest item key and uploader name', async () => {
  const link = await createDropKeys();
  const itemKey = crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await wrapForDrop(link.publicKey, itemKey, 'Aunt Example');
  const privateKey = await importDropPrivateKey(link.privatePkcs8);
  const opened = await unwrapFromDrop(privateKey, link.publicKey, wrapped);
  assert.deepEqual(opened.rawItemKey, itemKey);
  assert.equal(opened.uploaderName, 'Aunt Example');
  assert.match(wrapped.ephemeralPublicKey, /^[A-Za-z0-9_-]{87}$/);
});

test('each file uses a fresh ephemeral key, and another link cannot open it', async () => {
  const link = await createDropKeys();
  const other = await createDropKeys();
  const itemKey = crypto.getRandomValues(new Uint8Array(32));
  const a = await wrapForDrop(link.publicKey, itemKey);
  const b = await wrapForDrop(link.publicKey, itemKey);
  assert.notEqual(a.ephemeralPublicKey, b.ephemeralPublicKey);
  assert.notEqual(a.wrappedItemKey, b.wrappedItemKey);
  assert.equal(a.uploaderNameEnc, null);
  await assert.rejects(unwrapFromDrop(await importDropPrivateKey(other.privatePkcs8), other.publicKey, a));
});

test('a tampered wrapped key or swapped ephemeral key fails authentication', async () => {
  const link = await createDropKeys();
  const privateKey = await importDropPrivateKey(link.privatePkcs8);
  const a = await wrapForDrop(link.publicKey, crypto.getRandomValues(new Uint8Array(32)));
  const b = await wrapForDrop(link.publicKey, crypto.getRandomValues(new Uint8Array(32)));
  await assert.rejects(unwrapFromDrop(privateKey, link.publicKey, { ...a, ephemeralPublicKey: b.ephemeralPublicKey }));
  const bytes = a.wrappedItemKey.split('');
  bytes[20] = bytes[20] === 'A' ? 'B' : 'A';
  await assert.rejects(unwrapFromDrop(privateKey, link.publicKey, { ...a, wrappedItemKey: bytes.join('') }));
});

test('fragment round-trips and the title decrypts only with its title key', async () => {
  const link = await createDropKeys();
  const parsed = parseDropFragment('#' + dropFragment(link.publicKey, link.titleKey));
  assert.equal(parsed.publicKey, link.publicKey);
  assert.deepEqual(parsed.titleKey, link.titleKey);
  const encTitle = await encryptDropTitle(link.titleKey, 'Beach day');
  assert.equal(await decryptDropTitle(parsed.titleKey, encTitle), 'Beach day');
  await assert.rejects(decryptDropTitle(crypto.getRandomValues(new Uint8Array(32)), encTitle));
  assert.equal(parseDropFragment('#not-a-key'), null);
  assert.equal(parseDropFragment(''), null);
});
