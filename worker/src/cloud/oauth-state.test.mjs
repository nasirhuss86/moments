import test from 'node:test';
import assert from 'node:assert/strict';
import { createOAuthState, parseOAuthState, createPkcePair } from './oauth-state.mjs';

test('OAuth state is signed and includes the provider, opaque nonce, and expiry', async () => {
  const now = 1_800_000_000_000;
  const state = await createOAuthState('server-secret', { provider: 'google', nonce: 'n_12345678901234567890', expiresAt: now + 300_000 });
  assert.deepEqual(await parseOAuthState('server-secret', state, now), {
    provider: 'google', nonce: 'n_12345678901234567890', expiresAt: now + 300_000,
  });
});

test('OAuth state rejects tampering, wrong secrets, unknown providers, and expired state', async () => {
  const now = 1_800_000_000_000;
  const state = await createOAuthState('server-secret', { provider: 'dropbox', nonce: 'n_12345678901234567890', expiresAt: now + 1000 });
  await assert.rejects(parseOAuthState('other-secret', state, now));
  await assert.rejects(parseOAuthState('server-secret', state.slice(0, -1) + 'x', now));
  await assert.rejects(parseOAuthState('server-secret', state, now + 1001));
  await assert.rejects(createOAuthState('server-secret', { provider: 'invalid', nonce: 'n', expiresAt: now + 1000 }));
});

test('PKCE verifier and challenge use a high-entropy verifier and S256 digest', async () => {
  const pair = await createPkcePair();
  assert.match(pair.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.match(pair.challenge, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(pair.verifier, pair.challenge);
});
