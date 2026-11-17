import assert from 'node:assert/strict';
import test from 'node:test';
import { entryScore, matchScore, parseWebUrl, registrableDomain } from '../src/shared/match.ts';

const domain = (url) => ({ url, matchRule: 'domain' });

test('domain rule matches subdomains of the same registrable domain', () => {
  assert.equal(matchScore(domain('https://example.com'), 'https://login.example.com/signin'), 1);
  assert.equal(matchScore(domain('example.com'), 'https://example.com/'), 2, 'same host scores higher');
  assert.equal(matchScore(domain('https://bank.example.co.uk'), 'https://www.example.co.uk/'), 1, 'multi-part suffixes');
});

test('spoofed and lookalike domains never match', () => {
  for (const page of [
    'https://evil-example.com/',
    'https://example.com.evil.net/',
    'https://examplе.com/', // Cyrillic е
    'https://xn--exampl-gwg.com/',
    'https://example.co/',
    'https://notexample.com/',
    'https://example.com@evil.net/',
  ]) assert.equal(matchScore(domain('https://example.com'), page), 0, page);
});

test('public suffixes and private suffixes are not treated as one site', () => {
  assert.equal(matchScore(domain('https://alice.github.io'), 'https://bob.github.io/'), 0);
  assert.equal(matchScore(domain('https://a.co.uk'), 'https://b.co.uk/'), 0);
  assert.equal(registrableDomain('login.example.co.uk'), 'example.co.uk');
});

test('http and https never match each other', () => {
  assert.equal(matchScore(domain('https://example.com'), 'http://example.com/'), 0);
  assert.equal(matchScore(domain('http://example.com'), 'https://example.com/'), 0);
});

test('hostname and exact rules', () => {
  assert.equal(matchScore({ url: 'https://example.com', matchRule: 'hostname' }, 'https://login.example.com/'), 0);
  assert.equal(matchScore({ url: 'https://login.example.com', matchRule: 'hostname' }, 'https://login.example.com/x'), 2);
  assert.equal(matchScore({ url: 'https://example.com:8443', matchRule: 'hostname' }, 'https://example.com/'), 0, 'ports matter');
  assert.equal(matchScore({ url: 'https://example.com/login', matchRule: 'exact' }, 'https://example.com/login/?next=1'), 3);
  assert.equal(matchScore({ url: 'https://example.com/login', matchRule: 'exact' }, 'https://example.com/admin'), 0);
});

test('IPs and localhost compare by host', () => {
  assert.equal(matchScore(domain('http://127.0.0.1:3000'), 'http://127.0.0.1:3000/login'), 2);
  assert.equal(matchScore(domain('http://127.0.0.1:3000'), 'http://127.0.0.2:3000/login'), 0);
  assert.equal(matchScore(domain('http://localhost:3000'), 'http://localhost:4000/'), 0);
});

test('non-web schemes are ignored', () => {
  assert.equal(parseWebUrl('javascript:alert(1)'), null);
  assert.equal(parseWebUrl('chrome-extension://abc/popup.html'), null);
  assert.equal(matchScore(domain('example.com'), 'file:///C:/example.com'), 0);
});

test('entryScore takes the best URL', () => {
  assert.equal(entryScore([domain('https://other.com'), { url: 'https://example.com/login', matchRule: 'exact' }], 'https://example.com/login'), 3);
  assert.equal(entryScore([], 'https://example.com/'), 0);
});

test('shared hosting missing from the public-suffix list: each customer is its own site', () => {
  assert.equal(registrableDomain('moments-cloud.eastus.cloudapp.azure.com'), 'moments-cloud.eastus.cloudapp.azure.com');
  assert.equal(registrableDomain('login.moments-cloud.eastus.cloudapp.azure.com'), 'moments-cloud.eastus.cloudapp.azure.com');
  assert.equal(registrableDomain('app.happyhill-1.eastus.azurecontainerapps.io'), 'happyhill-1.eastus.azurecontainerapps.io');
  assert.equal(registrableDomain('x.up.railway.app'), 'x.up.railway.app');
  assert.equal(registrableDomain('abc.lambda-url.us-east-1.on.aws'), 'abc.lambda-url.us-east-1.on.aws');
  assert.equal(registrableDomain('x.loca.lt'), 'x.loca.lt');
  // A "whole site" login for one VM doesn't match another customer's VM, but still matches itself.
  const saved = { url: 'https://moments-cloud.eastus.cloudapp.azure.com', matchRule: 'domain' };
  assert.equal(matchScore(saved, 'https://attacker.eastus.cloudapp.azure.com/login'), 0);
  assert.equal(matchScore(saved, 'https://attacker.westus.cloudapp.azure.com/login'), 0);
  assert.ok(matchScore(saved, 'https://moments-cloud.eastus.cloudapp.azure.com/signin') > 0);
  assert.equal(matchScore(saved, 'https://www.moments-cloud.eastus.cloudapp.azure.com/'), 1);
  // Unaffected: the bare suffix and ordinary domains.
  assert.equal(registrableDomain('portal.azure.com'), 'azure.com');
  assert.equal(registrableDomain('login.example.co.uk'), 'example.co.uk');
});

test('readable site names for saved logins', async () => {
  const { siteLabel } = await import('../src/shared/match.ts');
  assert.equal(siteLabel('moments-cloud.eastus.cloudapp.azure.com'), 'Moments Cloud');
  assert.equal(siteLabel('login.github.com'), 'Github');
  assert.equal(siteLabel('moments.moments-cloud-storage.workers.dev'), 'Moments Cloud Storage');
  assert.equal(siteLabel('accounts.example.co.uk'), 'Example');
  assert.equal(siteLabel('localhost'), 'localhost');
  assert.equal(siteLabel('192.168.1.10'), '192.168.1.10');
});
