export const YOUTUBE_PLAYER_CLIENT_ARGS = [
  [],
  ['--extractor-args', 'youtube:player_client=web,android'],
  ['--extractor-args', 'youtube:player_client=tv,web'],
];

export async function runYoutubePlayerFallback(runAttempt, onRetry = async () => {}) {
  let lastError;
  for (let index = 0; index < YOUTUBE_PLAYER_CLIENT_ARGS.length; index += 1) {
    try {
      return await runAttempt([...YOUTUBE_PLAYER_CLIENT_ARGS[index]]);
    } catch (error) {
      lastError = error;
      if (index === YOUTUBE_PLAYER_CLIENT_ARGS.length - 1) throw error;
      await onRetry(error, index + 1);
    }
  }
  throw lastError;
}
