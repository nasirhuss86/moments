import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyYoutubeLine, runYoutubePlayerFallback, shouldTryNextPlayerClient } from './youtube-policy.mjs';

test('retries a failed YouTube download with the next configured player client', async () => {
  const attempts = [];
  const result = await runYoutubePlayerFallback(async (clientArgs) => {
    attempts.push(clientArgs);
    if (attempts.length === 1) throw new Error('HTTP Error 403: Forbidden');
    return 'downloaded';
  });

  assert.equal(result, 'downloaded');
  assert.deepEqual(attempts, [
    [],
    ['--extractor-args', 'youtube:player_client=web,android'],
  ]);
});

test('stops cycling player clients when retrying cannot help', async () => {
  const signals = new Set(['rate_limited']);
  let attempts = 0;
  await assert.rejects(
    runYoutubePlayerFallback(async () => { attempts += 1; throw new Error('rate limited'); }, async () => {}, () => shouldTryNextPlayerClient(signals)),
    /rate limited/,
  );
  assert.equal(attempts, 1);
});

test('classifies the yt-dlp messages for expired cookies, rate limits and sign-in checks', () => {
  assert.equal(classifyYoutubeLine('WARNING: [youtube] The provided YouTube account cookies are no longer valid. They have likely been rotated in the browser as a security measure.'), 'cookies_expired');
  assert.equal(classifyYoutubeLine("ERROR: [youtube] abc: This content isn't available, try again later. The current session has been rate-limited by YouTube for up to an hour."), 'rate_limited');
  assert.equal(classifyYoutubeLine('ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser or --cookies for the authentication.'), 'sign_in_required');
  assert.equal(classifyYoutubeLine('ERROR: [youtube] abc: Login details are needed to download this content.'), 'sign_in_required');
  assert.equal(classifyYoutubeLine('[youtube] abc: Sign in to confirm appears in a title but is not an error'), null);
  assert.equal(classifyYoutubeLine('[download]  42.0% of 10.00MiB at 1.00MiB/s ETA 00:05'), null);
});
