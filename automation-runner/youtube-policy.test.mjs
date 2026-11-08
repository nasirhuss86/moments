import assert from 'node:assert/strict';
import test from 'node:test';
import { runYoutubePlayerFallback } from './youtube-policy.mjs';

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
