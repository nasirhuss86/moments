export const YOUTUBE_PLAYER_CLIENT_ARGS = [
  [],
  ['--extractor-args', 'youtube:player_client=web,android'],
  ['--extractor-args', 'youtube:player_client=tv,web'],
];

// Same cooldown the GlassChat notebook uses after YouTube's "rate-limited for up to an hour" error.
export const YOUTUBE_RATE_LIMIT_COOLDOWN_MS = 65 * 60_000;

/** Use yt-dlp's native quality ranking while selecting separate best video and audio streams. */
export function buildVideoFormatArgs({ outputMode, isYoutube, aria2Available }) {
  const args = ['--format', 'bv+ba/b'];
  if (outputMode === 'video_best') args.push('--merge-output-format', 'mkv');
  if (outputMode === 'video_best' && isYoutube && aria2Available) {
    args.push('--external-downloader', 'aria2c', '--external-downloader-args', 'aria2c:-x 8 -s 8 -c');
  }
  return args;
}

/**
 * Classifies one line of yt-dlp output. The matched strings come from yt-dlp's YouTube extractor:
 * - cookies_expired: warning emitted when the supplied account cookies lost their login (rotated or signed out).
 * - rate_limited: "...has been rate-limited by YouTube for up to an hour".
 * - sign_in_required: playability errors such as "Sign in to confirm you're not a bot" or "Login details are needed".
 */
export function classifyYoutubeLine(line) {
  const text = String(line || '');
  if (text.includes('The provided YouTube account cookies are no longer valid')) return 'cookies_expired';
  if (/rate-limited by YouTube/i.test(text)) return 'rate_limited';
  if (/^\s*ERROR:/.test(text) && /Sign in to confirm|Login details are needed/i.test(text)) return 'sign_in_required';
  return null;
}

/** Retrying another player client does not help once YouTube rate-limits the session or rejects the cookies. */
export function shouldTryNextPlayerClient(signals) {
  return !signals.has('rate_limited') && !signals.has('cookies_expired');
}

export async function runYoutubePlayerFallback(runAttempt, onRetry = async () => {}, shouldRetry = () => true) {
  let lastError;
  for (let index = 0; index < YOUTUBE_PLAYER_CLIENT_ARGS.length; index += 1) {
    try {
      return await runAttempt([...YOUTUBE_PLAYER_CLIENT_ARGS[index]]);
    } catch (error) {
      lastError = error;
      if (index === YOUTUBE_PLAYER_CLIENT_ARGS.length - 1 || !shouldRetry(error)) throw error;
      await onRetry(error, index + 1);
    }
  }
  throw lastError;
}
