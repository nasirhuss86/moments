import assert from 'node:assert/strict';
import test from 'node:test';
import { importAes, randomBytes } from './vault.ts';
import { EFF_WORDS } from './data/eff-words.ts';
import { encryptSecretsExport, decryptSecretsExport, validateExportPassword } from './secretExport.ts';
import {
  createSecretEnvelope,
  openSecretEnvelope,
  generatePassword,
  generatePassphrase,
  generateTotpCode,
  parseOtpAuthUri,
  parseSecretImport,
  findSecretDuplicates,
  checkPwnedPassword,
  parseSecretUrls,
  parseSecretCustomFields,
} from './secrets.ts';

const fakeEntry = {
  type: 'login', name: 'example-not-real account', folder: 'test-only', tags: [], favorite: false,
  usernames: ['example-not-real-user'], password: 'example-not-real-password', urls: [], customFields: [],
};

test('secret envelopes encrypt the complete entry and bind ciphertext and wrapped keys to the entry id', async () => {
  const secureKey = await importAes(randomBytes(32), false);
  const envelope = await createSecretEnvelope('s_example-not-real-1', fakeEntry, secureKey);
  const opened = await openSecretEnvelope({ id: 's_example-not-real-1', ...envelope }, secureKey);
  assert.equal(opened.type === fakeEntry.type && opened.name === fakeEntry.name && opened.password === fakeEntry.password, true);
  assert.equal(envelope.encData.includes(fakeEntry.password), false);
  let rejected = false;
  try { await openSecretEnvelope({ id: 's_example-not-real-2', ...envelope }, secureKey); } catch { rejected = true; }
  assert.equal(rejected, true);
});

test('password generator honors only enabled character sets and the requested length', () => {
  const digits = generatePassword({ length: 32, lowercase: false, uppercase: false, numbers: true, symbols: false });
  assert.equal(digits.length === 32 && /^[0-9]+$/.test(digits), true);
  const mixed = generatePassword({ length: 48, lowercase: true, uppercase: true, numbers: false, symbols: false });
  assert.equal(mixed.length === 48 && /^[A-Za-z]+$/.test(mixed) && /[a-z]/.test(mixed) && /[A-Z]/.test(mixed), true);
});

test('EFF passphrases use the bundled attributed list and apply formatting options', () => {
  const phrase = generatePassphrase({ words: 5, separator: '-', capitalize: true, includeNumber: true });
  const parts = phrase.split('-');
  const words = parts.slice(0, 5).map((part) => part.replace(/\d+$/, '').toLowerCase());
  assert.equal(parts.length === 6 && words.every((word) => EFF_WORDS.includes(word)), true);
  assert.equal(/\d+$/.test(parts[5]), true);
});

function toBase32(value) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0;
  let buffer = 0;
  let output = '';
  for (const byte of Buffer.from(value, 'ascii')) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += alphabet[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) output += alphabet[(buffer << (5 - bits)) & 31];
  return output;
}
test('TOTP matches RFC 6238 and parses authenticator URIs', async () => {
  const code = await generateTotpCode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', { algorithm: 'SHA1', digits: 6, period: 30 }, 59_000);
  assert.equal(code === '287082', true);
  const parsed = parseOtpAuthUri('otpauth://totp/Example%3Aalice%40example.com?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Example&algorithm=SHA1&digits=6&period=30');
  assert.equal(parsed.secret === 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' && parsed.issuer === 'Example', true);
});

test('import parsers cover Bitwarden, 1Password, browser, Firefox, KeePass and env formats', () => {
  const cases = [
    ['bitwarden-json', JSON.stringify({ items: [{ type: 1, name: 'bw', login: { username: 'u', password: 'p', uris: [{ uri: 'https://example.test' }] } }] })],
    ['bitwarden-csv', 'folder,favorite,type,name,notes,fields,login_uri,login_username,login_password\n,test,login,bw csv,, ,https://example.test,u,p'],
    ['onepassword-csv', 'Title,URL,Username,Password,Notes\nOne,https://example.test,u,p,n'],
    ['browser-csv', 'name,url,username,password\nChrome,https://example.test,u,p'],
    ['firefox-csv', 'url,username,password,httpRealm,formActionOrigin,guid\nhttps://example.test,u,p,,,id'],
    ['keepass-csv', 'Group,Title,Username,Password,URL,Notes\nFolder,KeePass,u,p,https://example.test,n'],
    ['keepass-xml', '<KeePassFile><Root><Group><Entry><String><Key>Title</Key><Value>KeePass XML</Value></String><String><Key>UserName</Key><Value>u</Value></String><String><Key>Password</Key><Value>p</Value></String><String><Key>URL</Key><Value>https://example.test</Value></String></Entry></Group></Root></KeePassFile>'],
    ['env', 'API_URL=https://example.test\nAPI_TOKEN=example-not-real-token'],
  ];
  for (const [format, text] of cases) {
    const imported = parseSecretImport(format, text);
    assert.equal(imported.length > 0 && imported[0].name.length > 0, true);
  }
  assert.equal(parseSecretImport('env', 'A=1\nB=2', 'per-variable').length === 2, true);
});

test('encrypted export round-trips entries and rejects a wrong password', async () => {
  const file = await encryptSecretsExport([fakeEntry], 'example-not-real-export-password');
  assert.equal(file.includes(fakeEntry.password), false);
  const entries = await decryptSecretsExport(file, 'example-not-real-export-password');
  assert.equal(entries.length === 1 && entries[0].password === fakeEntry.password, true);
  let rejected = false;
  try { await decryptSecretsExport(file, 'example-not-real-wrong-password'); } catch { rejected = true; }
  assert.equal(rejected, true);
});
test('opt-in breach helper sends only the five-character hash prefix', async () => {
  const password = 'example-not-real-password-for-hibp';
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(password)));
  const hash = [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('').toUpperCase();
  let requested = '';
  const count = await checkPwnedPassword(password, async (url) => {
    requested = String(url);
    return new Response(`${hash.slice(5)}:7\r\n`, { status: 200 });
  });
  assert.equal(count === 7 && requested.endsWith(`/range/${hash.slice(0, 5)}`) && !requested.includes(password), true);
});
test('duplicate detection compares normalized login identity in decrypted memory', () => {
  const existing = [{ ...fakeEntry, name: 'Example', usernames: ['Person@Example.test'], urls: [{ url: 'https://example.test/login', matchRule: 'domain' }] }];
  const incoming = [{ ...fakeEntry, name: 'example', usernames: ['person@example.test'], urls: [{ url: 'https://example.test/login', matchRule: 'domain' }] }];
  assert.equal(findSecretDuplicates(incoming, existing)[0] === true, true);
});
test('plain CSV export accepts account-password verification without encrypted export confirmation', () => {
  assert.equal(validateExportPassword('csv', 'example-not-real-account-password', ''), null);
  assert.equal(validateExportPassword('csv', '', ''), 'Enter your Moments account password.');
  assert.equal(validateExportPassword('encrypted', 'short', 'short'), 'Use at least 10 characters for the export password.');
  assert.equal(validateExportPassword('encrypted', 'example-not-real-long-password', 'example-not-real-other-password'), 'The passwords do not match.');
});
test('TOTP matches all RFC 6238 Appendix B algorithms at the 59-second vector', async () => {
  const vectors = [
    ['12345678901234567890', 'SHA1', '94287082'],
    ['12345678901234567890123456789012', 'SHA256', '46119246'],
    ['1234567890123456789012345678901234567890123456789012345678901234', 'SHA512', '90693936'],
  ];
  for (const [secret, algorithm, expected] of vectors) {
    const code = await generateTotpCode(toBase32(secret), { algorithm, digits: 8, period: 30 }, 59_000);
    assert.equal(code, expected);
  }
});
test('login URL rules and custom-field visibility types survive the editor text format', () => {
  assert.deepEqual(parseSecretUrls('[exact] https://example.test/login\n[hostname] https://example.test'), [
    { url: 'https://example.test/login', matchRule: 'exact' },
    { url: 'https://example.test', matchRule: 'hostname' },
  ]);
  assert.deepEqual(parseSecretCustomFields('[hidden] API token=example-not-real\n[boolean] enabled=true\nNotes=visible'), [
    { label: 'API token', value: 'example-not-real', type: 'hidden' },
    { label: 'enabled', value: 'true', type: 'boolean' },
    { label: 'Notes', value: 'visible', type: 'text' },
  ]);
});
test('every secure entry type round-trips through its own encrypted item key', async () => {
  const base = { folder: '', tags: [], favorite: false, notes: '' };
  const entries = [
    { ...base, type: 'login', name: 'example-not-real login', usernames: ['example-not-real-user'], password: 'example-not-real-password', urls: [{ url: 'https://example.test', matchRule: 'exact' }], totpSecret: '', totpAlgorithm: 'SHA1', totpDigits: 6, totpPeriod: 30, customFields: [{ label: 'flag', value: 'true', type: 'boolean' }] },
    { ...base, type: 'api_key', name: 'example-not-real API', service: 'example', environment: 'dev', customEnvironment: '', pairs: [{ label: 'token', value: 'example-not-real-token' }], scopes: ['read'], createdOn: '', rotatedOn: '', expiresOn: '', docsUrl: '' },
    { ...base, type: 'ssh_key', name: 'example-not-real SSH', privateKey: 'example-not-real-private-key', publicKey: 'ssh-ed25519 example-not-real-public', passphrase: 'example-not-real-passphrase', fingerprint: '', hosts: ['example.test'] },
    { ...base, type: 'secure_note', name: 'example-not-real note', body: '# example-not-real' },
    { ...base, type: 'payment_card', name: 'example-not-real card', cardholder: 'Example', number: '4111111111111111', expiryMonth: '12', expiryYear: '2030', cvv: '123', billingNote: '' },
    { ...base, type: 'identity', name: 'example-not-real identity', legalName: 'Example Person', address: '', phone: '', email: 'example@example.test', idNumbers: [{ label: 'ID', value: 'example-not-real-id' }] },
    { ...base, type: 'wifi', name: 'example-not-real Wi-Fi', ssid: 'example-not-real-network', password: 'example-not-real-password', security: 'WPA', customSecurity: '' },
    { ...base, type: 'recovery_codes', name: 'example-not-real recovery', service: 'example', codes: [{ value: 'example-not-real-code', used: false }] },
  ];
  const secureKey = await importAes(randomBytes(32), false);
  for (const [index, entry] of entries.entries()) {
    const id = 's_example-not-real-type-' + index;
    const envelope = await createSecretEnvelope(id, entry, secureKey);
    const opened = await openSecretEnvelope({ id, ...envelope }, secureKey);
    assert.deepEqual(opened, entry);
    assert.equal(envelope.encData.includes('example-not-real'), false);
  }
});