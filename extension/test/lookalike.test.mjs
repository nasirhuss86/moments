import assert from 'node:assert/strict';
import test from 'node:test';
import { editDistance, lookalikeOf, skeleton, toUnicode } from '../src/shared/lookalike.ts';
import { checkPwnedPassword } from '../../src/services/secrets.ts';

const saved = ['login.example.com', 'www.paypal.com', 'github.com'];

test('punycode decodes to the Unicode the attacker used', () => {
  assert.equal(toUnicode('xn--exampl-8of.com'), 'examplе.com');
  assert.equal(skeleton('examplе.com'), 'example.com');
  assert.equal(toUnicode('plain.example.com'), 'plain.example.com');
});

test('flags homographs and near-miss spellings of saved sites', () => {
  assert.equal(lookalikeOf(new URL('https://examplе.com/').hostname, saved), 'example.com', 'Cyrillic е');
  assert.equal(lookalikeOf('xn--pypal-4ve.com', saved), 'paypal.com', 'Cyrillic а in paypal');
  assert.equal(lookalikeOf('examp1e.com', saved), 'example.com');
  assert.equal(lookalikeOf('exarnple.com', saved), 'example.com');
  assert.equal(lookalikeOf('secure.paypa1.com', saved), 'paypal.com');
  assert.equal(lookalikeOf('githuh.com', saved), 'github.com');
});

test('never flags the real site, its subdomains, or unrelated sites', () => {
  assert.equal(lookalikeOf('example.com', saved), null);
  assert.equal(lookalikeOf('accounts.example.com', saved), null, 'legit subdomain under the domain rule');
  assert.equal(lookalikeOf('github.io', saved), null);
  assert.equal(lookalikeOf('wikipedia.org', saved), null);
  assert.equal(lookalikeOf('ab.com', ['ac.com']), null, 'too short to judge');
  assert.equal(lookalikeOf('gitlab.com', saved), null, 'gitlab is not a github lookalike');
  assert.equal(lookalikeOf('paypai.com', ['paypal.com', 'mypaypai.com']) !== null, true);
});

test('edit distance', () => {
  assert.equal(editDistance('example', 'examp1e'), 1);
  assert.equal(editDistance('paypal', 'paypa'), 1);
  assert.equal(editDistance('github', 'gitlab'), 2);
  assert.equal(editDistance('abcdefgh', 'zzzzzzzzzzz'), 3, 'large length gaps short-circuit');
});

test('breach checks send only a 5-character hash prefix', async () => {
  const seen = [];
  const fake = async (url) => { seen.push(String(url)); return new Response('0018A45C4D1DEF81644B54AB7F969B88D65:3\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:42\r\n'); };
  const count = await checkPwnedPassword('password', fake); // SHA-1 5BAA6 1E4C9B93F3F0682250B6CF8331B7EE68FD8
  assert.equal(count, 42);
  assert.equal(seen.length, 1);
  assert.match(seen[0], /\/range\/5BAA6$/i, 'only the prefix is in the request');
  const path = new URL(seen[0]).pathname;
  assert.equal(path, '/range/5BAA6', 'the path is only the 5-character prefix');
  assert.ok(!seen[0].toUpperCase().includes('1E4C9B93F3F0682250B6CF8331B7EE68FD8'), 'never the full hash');
});
