import assert from 'node:assert/strict';
import test from 'node:test';
import { frameOf, warningFor } from '../src/shared/frames.ts';
import { parseContentRequest, parseInlineRequest } from '../src/shared/protocol.ts';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const sender = (over = {}) => ({ id: EXT, tab: { id: 7, url: 'https://bank.example.com/login' }, frameId: 0, url: 'https://bank.example.com/login', origin: 'https://bank.example.com', ...over });

test('frame identity comes from Chrome’s sender, not the message', () => {
  const f = frameOf(sender(), EXT);
  assert.equal(f.url.origin, 'https://bank.example.com');
  assert.equal(f.tabId, 7);
  // A page that lies in its message body changes nothing: there is no origin field to lie with.
  assert.deepEqual(parseContentRequest({ v: 1, type: 'menu.open', fieldId: 'f1', formKind: 'login', origin: 'https://bank.example.com', url: 'https://bank.example.com' }), { v: 1, type: 'menu.open', fieldId: 'f1', formKind: 'login', formOrigin: null });
  assert.deepEqual(parseContentRequest({ v: 1, type: 'capture.submit', username: 'a', password: 'b', formKind: 'login', origin: 'x' }), { v: 1, type: 'capture.submit', username: 'a', password: 'b', formKind: 'login' });
});

test('rejects senders that are not this extension’s content script in a web page', () => {
  assert.equal(frameOf(sender({ id: 'someotherextensionid' }), EXT), null, 'another extension');
  assert.equal(frameOf(sender({ tab: undefined }), EXT), null, 'not in a tab');
  assert.equal(frameOf(sender({ frameId: undefined }), EXT), null, 'no frame');
  assert.equal(frameOf(sender({ url: 'chrome-extension://x/popup.html', origin: undefined }), EXT), null, 'extension page');
  assert.equal(frameOf(sender({ url: 'file:///C:/bank.html', origin: undefined }), EXT), null, 'file page');
  assert.equal(frameOf(sender({ url: 'https://bank.example.com/login', origin: 'https://evil.example.net' }), EXT), null, 'url and origin disagree');
});

test('cross-origin frames and http pages need confirmation; same-origin frames do not', () => {
  assert.equal(warningFor(frameOf(sender(), EXT)), null, 'top frame');
  assert.equal(warningFor(frameOf(sender({ frameId: 3 }), EXT)), null, 'same-origin child frame');
  const cross = warningFor(frameOf(sender({ frameId: 3, tab: { id: 7, url: 'https://evil.example.net/' } }), EXT));
  assert.equal(cross.kind, 'cross-origin');
  assert.equal(cross.frameOrigin, 'https://bank.example.com');
  assert.equal(cross.pageOrigin, 'https://evil.example.net');
  const http = warningFor(frameOf(sender({ url: 'http://bank.example.com/login', origin: 'http://bank.example.com', tab: { id: 7, url: 'http://bank.example.com/login' } }), EXT));
  assert.equal(http.kind, 'insecure');
  assert.equal(warningFor(frameOf(sender({ url: 'http://localhost:3000/', origin: 'http://localhost:3000', tab: { id: 7, url: 'http://localhost:3000/' } }), EXT)), null, 'localhost is fine');
});

test('in-page UI messages need a valid nonce and entry id', () => {
  const nonce = 'A'.repeat(32);
  assert.equal(parseInlineRequest({ v: 1, type: 'inline.fill', nonce: 'short', entryId: 's_abcdefghijkl' }), null);
  assert.equal(parseInlineRequest({ v: 1, type: 'inline.fill', nonce, entryId: '../../admin' }), null);
  assert.equal(parseInlineRequest({ v: 1, type: 'inline.fill', nonce, entryId: 's_abcdefghijkl', force: 'yes' }).force, false, 'force must be exactly true');
  assert.equal(parseInlineRequest({ v: 1, type: 'inline.save.decide', nonce, action: 'delete', name: 'x', matchRule: 'domain' }), null);
  assert.equal(parseInlineRequest({ v: 1, type: 'inline.unknown', nonce }), null);
  assert.deepEqual(parseInlineRequest({ v: 1, type: 'inline.resize', nonce, height: 260 }), { v: 1, type: 'inline.resize', nonce, height: 260 });
  for (const height of [12, 5000, 260.5, '260', undefined]) assert.equal(parseInlineRequest({ v: 1, type: 'inline.resize', nonce, height }), null, `bad height ${height}`);
});

test('forms that post the password over http or to another site need confirmation', () => {
  const f = frameOf(sender(), EXT);
  assert.equal(warningFor(f, 'https://bank.example.com'), null, 'same origin');
  assert.equal(warningFor(f, null), null, 'no action');
  assert.equal(warningFor(f, 'http://collect.evil.example').kind, 'form-insecure');
  const elsewhere = warningFor(f, 'https://collect.evil.example');
  assert.equal(elsewhere.kind, 'form-elsewhere');
  assert.equal(elsewhere.formOrigin, 'https://collect.evil.example');
  assert.equal(parseContentRequest({ v: 1, type: 'menu.open', fieldId: 'f1', formKind: 'login', formOrigin: 'javascript:alert(1)' }), null, 'only http(s) origins');
  assert.equal(parseContentRequest({ v: 1, type: 'menu.open', fieldId: 'f1', formKind: 'login', formOrigin: 'https://x.example/path' }), null, 'an origin, not a URL');
});
