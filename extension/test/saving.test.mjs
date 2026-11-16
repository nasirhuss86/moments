import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanVideoUrl, fileName, isPipelineSite, titleFromUrl } from '../src/shared/saving.ts';
import { parsePopupRequest } from '../src/shared/protocol.ts';

test('video URLs lose tracking but keep what yt-dlp needs', () => {
  assert.equal(cleanVideoUrl('https://www.youtube.com/watch?v=abc123&list=PL1&t=42&utm_source=x&si=y&feature=share#comments'), 'https://www.youtube.com/watch?v=abc123&list=PL1&t=42');
  assert.equal(cleanVideoUrl('https://www.instagram.com/reel/XYZ/?igshid=123&utm_medium=copy'), 'https://www.instagram.com/reel/XYZ/');
  assert.equal(cleanVideoUrl('https://youtu.be/abc?si=tracker'), 'https://youtu.be/abc');
  assert.throws(() => cleanVideoUrl('javascript:alert(1)'));
});

test('downloader sites', () => {
  assert.equal(isPipelineSite('https://www.youtube.com/watch?v=1'), true);
  assert.equal(isPipelineSite('https://m.tiktok.com/@a/video/1'), true);
  assert.equal(isPipelineSite('https://youtube.com.evil.net/watch'), false);
  assert.equal(isPipelineSite('https://notyoutube.com/'), false);
});

test('file names', () => {
  assert.equal(fileName('photo', 'image/jpeg'), 'photo.jpg');
  assert.equal(fileName('report.pdf', 'application/pdf'), 'report.pdf');
  assert.equal(fileName('a/b:c*?.png', 'image/png'), 'a b c .png');
  assert.equal(fileName('', 'image/webp'), 'Saved from the web.webp');
  assert.equal(fileName('x'.repeat(300), 'text/plain').length, 120);
  assert.equal(titleFromUrl('https://cdn.example.com/img/Sunset%20Beach.jpg?w=1200', 'x'), 'Sunset Beach.jpg');
  assert.equal(titleFromUrl('not a url', 'Fallback'), 'Fallback');
});

test('saves.start only accepts web URLs and plain album ids', () => {
  assert.deepEqual(parsePopupRequest({ v: 1, type: 'saves.start', target: 'url', url: 'https://example.com/a.png', albumId: null }), { v: 1, type: 'saves.start', target: 'url', url: 'https://example.com/a.png', albumId: null });
  assert.equal(parsePopupRequest({ v: 1, type: 'saves.start', target: 'url', url: 'file:///C:/secret.txt', albumId: null }), null);
  assert.equal(parsePopupRequest({ v: 1, type: 'saves.start', target: 'url', url: 'javascript:alert(1)', albumId: null }), null);
  assert.equal(parsePopupRequest({ v: 1, type: 'saves.start', target: 'nuke', url: null, albumId: null }), null);
  assert.equal(parsePopupRequest({ v: 1, type: 'saves.start', target: 'page', url: null, albumId: '../x' }), null);
});
