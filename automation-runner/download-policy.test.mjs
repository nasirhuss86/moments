import assert from 'node:assert/strict';
import test from 'node:test';
import { buildVideoFormatArgs } from './youtube-policy.mjs';

test('video selection keeps yt-dlp best audio and video defaults intact', () => {
  const args = buildVideoFormatArgs({ outputMode: 'original', isYoutube: false, aria2Available: false });
  assert.deepEqual(args, ['--format', 'bv+ba/b']);
  assert.equal(args.includes('--format-sort-force'), false);
});

test('best-video output requests a merged container and optional aria2 transport', () => {
  const args = buildVideoFormatArgs({ outputMode: 'video_best', isYoutube: true, aria2Available: true });
  assert.deepEqual(args, [
    '--format', 'bv+ba/b',
    '--merge-output-format', 'mkv',
    '--external-downloader', 'aria2c',
    '--external-downloader-args', 'aria2c:-x 8 -s 8 -c',
  ]);
});
