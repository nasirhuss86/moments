import { createHash, randomBytes, randomUUID, webcrypto } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lookup } from 'node:dns/promises';
import { classifyYoutubeLine, runYoutubePlayerFallback, shouldTryNextPlayerClient, YOUTUBE_RATE_LIMIT_COOLDOWN_MS } from './youtube-policy.mjs';

const apiUrl = (process.env.AUTOMATION_API_URL || '').replace(/\/$/, '');
const runnerToken = process.env.AUTOMATION_RUNNER_TOKEN || '';
const dataDir = resolve(process.env.AUTOMATION_DATA_DIR || '/data');
// The Colab pool's workers share one IP and one set of YouTube cookies, so they share one rate-limit cooldown.
const sharedDir = resolve(process.env.AUTOMATION_SHARED_DIR || dataDir);
const youtubeCooldownPath = join(sharedDir, 'youtube-rate-limit-until');
const pollMs = Math.max(1000, Number(process.env.AUTOMATION_POLL_MS) || 5000);
const runnerId = `runner_${randomUUID().replaceAll('-', '')}`;
const workerKind = process.env.AUTOMATION_WORKER_KIND === 'colab' ? 'colab' : 'azure';
const partSize = 16 * 1024 * 1024;
const encoder = new TextEncoder();

if (!apiUrl || !runnerToken) {
  console.error('Set AUTOMATION_API_URL and AUTOMATION_RUNNER_TOKEN before starting the runner.');
  process.exit(1);
}

const b64u = (bytes) => Buffer.from(bytes).toString('base64url');
const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

function isPrivateAddress(address) {
  const value = address.toLowerCase();
  if (value === '::1' || value.startsWith('fe80:') || value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7));
  const parts = value.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 || parts[0] >= 224 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168);
}

async function assertPublicUrl(value, allowMagnet = false) {
  if (allowMagnet && value.toLowerCase().startsWith('magnet:?')) return;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) source URLs are supported.');
  if (url.hostname === 'localhost' || url.hostname.endsWith('.localhost') || url.hostname.endsWith('.local')) throw new Error('Private network sources are blocked.');
  const addresses = await lookup(url.hostname, { all: true, verbatim: true }).catch(() => []);
  if (!addresses.length || addresses.some((entry) => isPrivateAddress(entry.address))) throw new Error('The source host did not resolve to a public address.');
}

function isYouTubeUrl(value) {
  const host = new URL(value).hostname.toLowerCase();
  return host === 'youtu.be' || host === 'youtube.com' || host.endsWith('.youtube.com') ||
    host === 'youtube-nocookie.com' || host.endsWith('.youtube-nocookie.com');
}

async function workerRequest(path, options = {}) {
  const response = await fetch(apiUrl + '/api' + path, {
    ...options,
    headers: {
      'x-moments': '1',
      'x-automation-runner-token': runnerToken,
      'x-automation-runner-id': runnerId,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || 'Moments returned ' + response.status);
    error.status = response.status;
    throw error;
  }
  return payload;
}

let activeUploadSignal = null;

async function uploadRequest(path, apiKey, options = {}) {
  const response = await fetch(apiUrl + '/api/v1' + path, {
    ...options,
    signal: options.signal || activeUploadSignal,
    headers: {
      authorization: 'Bearer ' + apiKey,
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...options.headers,
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || 'Moments upload returned ' + response.status);
  return payload;
}

function processDiagnostic(output) {
  const lines = output.split(/\r?\n/).filter(Boolean);
  return [...lines].reverse().find((line) => /\b(?:ERROR|FATAL)\b/i.test(line)) || lines.at(-1) || '';
}
function runProcess(command, args, { cwd, onLine, signal } = {}) {
  return new Promise((resolveProcess, reject) => {
    if (signal?.aborted) return reject(new Error('Job cancelled'));
    const child = spawn(command, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let output = '';
    let pending = '';
    let killTimer = null;
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
    };
    const onAbort = () => {
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
      killTimer.unref?.();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const consume = (chunk) => {
      pending += chunk.toString();
      const lines = pending.split(/[\r\n]+/);
      pending = lines.pop() || '';
      for (const line of lines) {
        output = (output + line + '\n').slice(-12000);
        onLine?.(line);
      }
    };
    child.stdout.on('data', consume);
    child.stderr.on('data', consume);
    child.on('error', (error) => {
      cleanup();
      reject(new Error('Could not start ' + command + ': ' + error.message));
    });
    child.on('close', (code) => {
      if (pending) onLine?.(pending);
      cleanup();
      if (signal?.aborted) reject(new Error('Job cancelled'));
      else if (code === 0) resolveProcess(output);
      else reject(new Error(command + ' exited with code ' + (code ?? 'unknown') + (output ? ': ' + processDiagnostic(output) : '')));
    });
  });
}

async function runYoutubeDlp(args, options) {
  return runProcess('yt-dlp', args, options);
}

async function youtubeCooldownUntil() {
  return Number(await readFile(youtubeCooldownPath, 'utf8').catch(() => '0')) || 0;
}

async function startYoutubeCooldown() {
  const until = Math.max(await youtubeCooldownUntil(), Date.now() + YOUTUBE_RATE_LIMIT_COOLDOWN_MS);
  await mkdir(sharedDir, { recursive: true, mode: 0o700 });
  await writeFile(youtubeCooldownPath, String(until), { mode: 0o600 });
}

/** Holds a YouTube job while the shared cooldown runs, reporting the wait instead of sitting at 0%. */
async function waitForYoutubeCooldown(report, signal) {
  while (true) {
    const remaining = await youtubeCooldownUntil() - Date.now();
    if (remaining <= 0) return;
    if (signal?.aborted) throw new Error('Job cancelled');
    await report({ stage: 'Download', stageNum: 1, progress: 0, detail: `YouTube rate-limited this runtime; waiting ${Math.ceil(remaining / 60_000)} min before retrying` });
    await sleep(Math.min(remaining, 15_000));
  }
}

/** Marks the shared YouTube cookies as needing reauthentication (or healthy again) in Moments. */
async function reportYoutubeCookieStatus(job, status, reason) {
  if (job.cookieSource !== 'shared' || !job.cookieVersion) return;
  await workerRequest('/automations/runner/cookie-status', {
    method: 'POST',
    body: JSON.stringify({ kind: 'youtube', version: job.cookieVersion, status, reason }),
  }).catch((error) => console.warn('[' + job.id + '] could not update YouTube cookie status: ' + error.message));
}

function youtubeCookieLabel(job) {
  if (job.cookieSource === 'shared') return 'the saved YouTube download cookies (Automations → YouTube download cookies)';
  if (job.cookieSource === 'automation') return 'this automation’s cookies.txt';
  return '';
}

function youtubeReauthMessage(job, signals, error) {
  const cookies = youtubeCookieLabel(job);
  const diagnostic = error instanceof Error ? error.message.slice(0, 400) : '';
  if (signals.has('cookies_expired') && cookies) {
    return `YouTube cookies need updating: yt-dlp reported that ${cookies} are no longer valid, so YouTube treated the job as signed out. Export a fresh YouTube cookies.txt, save it, then resume this job. ${diagnostic}`;
  }
  if (signals.has('sign_in_required')) {
    return cookies
      ? `YouTube cookies need updating: YouTube asked to sign in even with ${cookies}. Export a fresh YouTube cookies.txt, save it, then resume this job. ${diagnostic}`
      : `YouTube asked to sign in and no YouTube cookies are saved. Add a YouTube cookies.txt export in Automations → YouTube download cookies, then resume this job. ${diagnostic}`;
  }
  return null;
}

function formatSize(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value.toFixed(unit === 0 || value >= 100 ? 0 : 1)} ${units[unit]}`;
}

function formatRate(bytesPerSecond) {
  return `${formatSize(bytesPerSecond)}/s`;
}

function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}` : `${minutes}:${String(secs).padStart(2, '0')}`;
}

function throttledProgress(report, makeValues) {
  let lastSignature = '';
  let lastSentAt = 0;
  let pendingValues = null;
  let timer = null;
  const send = (values) => {
    const signature = JSON.stringify(values);
    if (signature === lastSignature) return;
    const wait = 1500 - (Date.now() - lastSentAt);
    if (wait > 0) {
      pendingValues = values;
      if (!timer) timer = setTimeout(() => {
        timer = null;
        const next = pendingValues;
        pendingValues = null;
        if (next) send(next);
      }, wait);
      return;
    }
    lastSignature = signature;
    lastSentAt = Date.now();
    void report(values).catch(() => {});
  };
  return (value) => {
    const input = typeof value === 'object' && value !== null ? value : { percent: value };
    const percent = Math.max(0, Math.min(100, Number(input.percent) || 0));
    send(makeValues({ ...input, percent }));
  };
}

function cleanName(value) {
  return basename(String(value).replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_')).slice(0, 220) || 'download.bin';
}

async function listFiles(root, current = root) {
  const entries = await readdir(current, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name === 'cookies.txt' || entry.name.toLowerCase().endsWith('.info.json')) continue;
    const path = join(current, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(root, path));
    else if (entry.isFile() && !/\.(info\.json|aria2|part|ytdl)$/i.test(entry.name)) files.push(path);
    if (files.length > 500) throw new Error('This job produced more than 500 files. Split it into smaller jobs.');
  }
  return files;
}

function mimeFor(path) {
  const ext = extname(path).toLowerCase();
  return ({
    '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo',
    '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.srt': 'text/plain', '.vtt': 'text/vtt',
  })[ext] || 'application/octet-stream';
}

async function downloadDirect(job, dir, report, signal) {
  await assertPublicUrl(job.sourceUrl);
  const response = await fetch(job.sourceUrl, { redirect: 'follow', signal });
  if (!response.ok || !response.body) throw new Error('Source download failed (' + response.status + ')');
  const disposition = response.headers.get('content-disposition') || '';
  const nameMatch = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
  const fromUrl = decodeURIComponent(new URL(job.sourceUrl).pathname.split('/').pop() || 'download.bin');
  const name = cleanName(decodeURIComponent(nameMatch?.[1] || nameMatch?.[2] || fromUrl));
  const target = join(dir, name);
  const total = Number(response.headers.get('content-length')) || 0;
  let received = 0;
  const startedAt = Date.now();
  const reportDownloadProgress = throttledProgress(report, ({ percent, detail }) => ({
    progress: Math.min(45, Math.floor(percent * 0.45)),
    detail,
  }));
  const writer = createWriteStream(target, { flags: 'w', mode: 0o600 });
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > 50 * 1024 * 1024 * 1024) throw new Error('Download exceeds the 50 GB per-job limit.');
      if (!writer.write(Buffer.from(value))) await new Promise((resolveWrite) => writer.once('drain', resolveWrite));
      const elapsed = Math.max(0.001, (Date.now() - startedAt) / 1000);
      const rate = received / elapsed;
      const percent = total ? received / total * 100 : 0;
      const remaining = total ? formatEta((total - received) / Math.max(rate, 1)) : '';
      const detail = [total ? `Downloading ${Math.floor(percent)}%` : `Downloaded ${formatSize(received)}`, formatRate(rate), remaining ? `ETA ${remaining}` : ''].filter(Boolean).join(' · ');
      reportDownloadProgress({ percent, detail });
    }
    writer.end();
    await new Promise((resolveEnd, rejectEnd) => { writer.once('finish', resolveEnd); writer.once('error', rejectEnd); });
  } catch (error) {
    await reader.cancel().catch(() => {});
    writer.destroy();
    throw error;
  }
  return target;
}

async function downloadJob(job, dir, cookiePath, report, signal) {
  await assertPublicUrl(job.sourceUrl, job.config.sourceType === 'torrent');
  if (job.config.sourceType === 'direct') return [await downloadDirect(job, dir, report, signal)];
  if (job.config.sourceType === 'torrent') {
    const args = ['--console-log-level=notice', '--summary-interval=1', '--file-allocation=none', '--max-connection-per-server=4', '--max-concurrent-downloads=1'];
    if (cookiePath) args.push('--load-cookies', cookiePath);
    args.push('--dir', dir, '--', job.sourceUrl);
    const reportTorrentProgress = throttledProgress(report, ({ percent, detail }) => ({
      progress: Math.min(45, Math.floor(percent * 0.45)),
      detail,
    }));
    await runProcess('aria2c', args, { cwd: dir, signal, onLine: (line) => {
      const percent = /\((\d+(?:\.\d+)?)%\)/.exec(line);
      if (percent) {
        const rate = /\bDL:([\d.]+\s*(?:[kKMGT]?i?B))\b/.exec(line)?.[1];
        const eta = /\bETA:([\d:]+)/.exec(line)?.[1];
        reportTorrentProgress({ percent: Number(percent[1]), detail: [`Downloading torrent ${Math.floor(Number(percent[1]))}%`, rate ? `${rate}/s` : '', eta && eta !== '0s' ? `ETA ${eta}` : ''].filter(Boolean).join(' · ') });
      }
    } });
  } else {
    const output = join(dir, '%(id)s.%(ext)s');
    const args = ['--newline', '--no-cache-dir', '--js-runtimes', 'deno', '--concurrent-fragments', '8', '--progress', '--yes-playlist', '--write-info-json', '--output', output];
    if (isYouTubeUrl(job.sourceUrl)) args.push(
      '--force-ipv4', '--sleep-requests', '1.5', '--sleep-interval', '12', '--max-sleep-interval', '20',
      '--retries', '10', '--fragment-retries', '10', '--extractor-retries', '2',
      '--retry-sleep', 'extractor:exp=3:15:2', '--retry-sleep', 'http:exp=5:60:2',
    );
    if (job.config.outputMode === 'audio_mp3') args.push('--extract-audio', '--audio-format', 'mp3', '--audio-quality', '192K', '--embed-thumbnail');
    else {
      // StreamVault's selector: bv* also accepts video formats that already carry audio, then falls back to the best single file.
      args.push('--format', 'bv*+ba/b', '--format-sort', 'res,fps', '--format-sort-force');
      if (job.config.outputMode === 'video_best') args.push('--merge-output-format', 'mkv');
      if (job.config.outputMode === 'video_best' && isYouTubeUrl(job.sourceUrl) && process.env.AUTOMATION_ARIA2_AVAILABLE === '1') {
        args.push('--external-downloader', 'aria2c', '--external-downloader-args', 'aria2c:-x 8 -s 8 -c');
      }
    }

    if (job.config.embedMetadata) args.push('--embed-metadata');
    if (job.config.includeSubtitles) args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'all', '--sub-format', 'srt');
    if (cookiePath) args.push('--cookies', cookiePath);
    const reportDownloadProgress = throttledProgress(report, ({ percent, detail }) => ({
      progress: Math.min(45, Math.floor(percent * 0.45)),
      detail,
    }));
    const youtubeSignals = new Set();
    const reportDetail = (detail) => { void report({ detail }).catch(() => {}); };
    const onDownloadLine = (line) => {
      const youtubeSignal = classifyYoutubeLine(line);
      if (youtubeSignal) youtubeSignals.add(youtubeSignal);
      const pause = /^\[download\] Sleeping ([\d.]+) seconds/.exec(line);
      if (pause) return reportDetail(`Waiting ${Math.round(Number(pause[1]))}s between requests (rate-limit protection)`);
      const item = /^\[download\] Downloading item\s+(\d+)\s+of\s+(\d+)/.exec(line);
      if (item) return reportDetail(`Playlist item ${item[1]} of ${item[2]}`);
      if (/^\[Merger\] Merging formats/.test(line)) return reportDetail('Merging video and audio');
      if (/^\[ExtractAudio\] Destination:/.test(line)) return reportDetail('Converting audio to MP3');
      const percent = /(?:download:)?\s*(\d{1,3}(?:\.\d+)?)%/.exec(line);
      if (percent) {
        const rate = /\bat\s+([\d.]+\s*(?:[kKMGT]?i?B|B)\/s)/i.exec(line)?.[1];
        const eta = /\bETA\s+([\d:]+)/i.exec(line)?.[1];
        reportDownloadProgress({ percent: Number(percent[1]), detail: [`Downloading ${Math.floor(Number(percent[1]))}%`, rate || '', eta ? `ETA ${eta}` : ''].filter(Boolean).join(' · ') });
      }
    };
    const youtube = isYouTubeUrl(job.sourceUrl);
    const downloadUrl = new URL(job.sourceUrl);
    if (downloadUrl.hostname.toLowerCase() === 'music.youtube.com') downloadUrl.hostname = 'www.youtube.com';
    const executeYtDlp = (attemptArgs) => youtube
      ? runYoutubeDlp(attemptArgs, {
        cwd: dir,
        signal,
        onLine: onDownloadLine,
      })
      : runProcess('yt-dlp', attemptArgs, { cwd: dir, signal, onLine: onDownloadLine });
    const runAttempt = async (playerArgs) => {
      const attemptArgs = [...args, ...playerArgs, '--', downloadUrl.toString()];
      try {
        await executeYtDlp(attemptArgs);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!job.config.includeSubtitles || !message.includes('Unable to download video subtitles')) throw error;
        for (const file of await listFiles(dir).catch(() => [])) {
          if (/\.(srt|vtt)$/i.test(file)) await rm(file, { force: true });
        }
        const fallbackArgs = attemptArgs.slice();
        for (const flag of ['--write-subs', '--write-auto-subs']) {
          const index = fallbackArgs.indexOf(flag);
          if (index >= 0) fallbackArgs.splice(index, 1);
        }
        for (const flag of ['--sub-langs', '--sub-format']) {
          const index = fallbackArgs.indexOf(flag);
          if (index >= 0) fallbackArgs.splice(index, 2);
        }
        console.warn('[' + job.id + '] Subtitle endpoint rate-limited; retrying the media download without subtitles.');
        await executeYtDlp(fallbackArgs);
      }
    };
    if (youtube) {
      const onPlayerRetry = async (_error, nextAttempt) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (entry.isFile() && /\.(part|ytdl)$/i.test(entry.name)) await rm(join(dir, entry.name), { force: true });
        }
        const profile = nextAttempt + 1;
        console.warn('[' + job.id + '] YouTube download failed; retrying with player profile ' + profile + '/3.');
        await report({ stage: 'Download', stageNum: 1, progress: 0, detail: 'Retrying YouTube with player profile ' + profile + '/3' });
      };
      // Like GlassChat: a rate limit pauses every worker for the cooldown, then this job retries once.
      for (let rateLimitRetries = 0; ; rateLimitRetries++) {
        await waitForYoutubeCooldown(report, signal);
        await report({ stage: 'Download', stageNum: 1, progress: 0, detail: 'Checking YouTube access and available formats' });
        youtubeSignals.delete('rate_limited');
        try {
          await runYoutubePlayerFallback(runAttempt, onPlayerRetry, () => shouldTryNextPlayerClient(youtubeSignals));
          break;
        } catch (error) {
          if (signal.aborted) throw error;
          if (youtubeSignals.has('rate_limited')) {
            await startYoutubeCooldown();
            console.warn('[' + job.id + '] YouTube rate-limited this runtime; all workers pause YouTube jobs for the cooldown.');
            if (rateLimitRetries < 1) continue;
            throw new Error('YouTube rate-limited this download runtime (YouTube says for up to an hour). The job waited and retried once; resume it later. ' + (error instanceof Error ? error.message.slice(0, 400) : ''));
          }
          const reauth = youtubeReauthMessage(job, youtubeSignals, error);
          if (reauth) {
            await reportYoutubeCookieStatus(job, 'reauth_required', youtubeSignals.has('cookies_expired')
              ? 'yt-dlp reported the saved cookies are no longer valid (signed out or rotated).'
              : 'YouTube asked to sign in even with the saved cookies.');
            throw new Error(reauth);
          }
          throw error;
        }
      }
      // A public video can still download after the login was lost, so flag the cookies without failing the job.
      if (youtubeSignals.has('cookies_expired')) {
        await reportYoutubeCookieStatus(job, 'reauth_required', 'yt-dlp reported the saved cookies are no longer valid (signed out or rotated). The last job finished without signing in.');
      } else {
        await reportYoutubeCookieStatus(job, 'ok');
      }
    } else {
      await runAttempt([]);
    }
  }
  return await listFiles(dir);
}

async function makeMp3(files, dir, report, signal) {
  const converted = [];
  for (let i = 0; i < files.length; i++) {
    const source = files[i];
    if (!/^\.(mp4|mkv|webm|mov|avi|m4a|aac|wav|flac|ogg|opus)$/i.test(extname(source))) {
      if (/^\.(mp3)$/i.test(extname(source))) converted.push(source);
      continue;
    }
    const target = join(dir, basename(source, extname(source)) + '.mp3');
    const durationOutput = await runProcess('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', source], { cwd: dir, signal }).catch(() => '');
    const duration = Number.parseFloat(durationOutput.trim());
    let currentOutTime = 0;
    let currentSpeed = '';
    const reportConversionProgress = throttledProgress(report, ({ percent, detail }) => ({
      stage: 'Convert audio',
      stageNum: 2,
      progress: 55 + Math.floor(((i + percent / 100) / files.length) * 15),
      detail,
    }));
    await runProcess('ffmpeg', ['-nostdin', '-y', '-i', source, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', '-map_metadata', '0', '-progress', 'pipe:1', '-nostats', target], {
      cwd: dir,
      signal,
      onLine(line) {
        const [key, value] = line.split('=', 2);
        if (key === 'out_time_us' || key === 'out_time_ms') currentOutTime = Number(value) / 1_000_000;
        if (key === 'speed') currentSpeed = value.replace(/x$/, '') + '×';
        if (key === 'progress' && Number.isFinite(duration) && duration > 0) {
          const percent = Math.min(100, currentOutTime / duration * 100);
          reportConversionProgress({ percent, detail: `Converting ${basename(source)} ${Math.floor(percent)}%${currentSpeed ? ` · ${currentSpeed}` : ''}` });
        }
      },
    });
    converted.push(target);
    await report({ stage: 'Convert audio', stageNum: 2, progress: 55 + Math.floor((i + 1) / files.length * 15), detail: 'Converted ' + (i + 1) + '/' + files.length });
  }
  return converted;
}

async function saveState(jobId, state) {
  await workerRequest(`/automations/runner/jobs/${jobId}/state`, { method: 'PATCH', body: JSON.stringify({ state }) });
}

async function makeVideoThumbnail(filePath, signal) {
  const thumbnailPath = join(dirname(filePath), '.' + basename(filePath) + '.moments-thumb.jpg');
  const durationOutput = await runProcess('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath,
  ], { signal }).catch(() => '');
  const parsedDuration = Number.parseFloat(durationOutput.trim());
  const durationSec = Number.isFinite(parsedDuration) && parsedDuration >= 0 ? parsedDuration : undefined;
  await runProcess('ffmpeg', [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-ss', '0.5', '-i', filePath,
    '-frames:v', '1', '-vf', 'scale=720:720:force_original_aspect_ratio=decrease', '-q:v', '4', thumbnailPath,
  ], { signal });
  return { path: thumbnailPath, durationSec };
}

async function encryptAes(rawKey, data, aad) {
  const key = await webcrypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = randomBytes(12);
  const ciphertext = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(aad) }, key, data));
  const result = new Uint8Array(iv.length + ciphertext.length);
  result.set(iv);
  result.set(ciphertext, iv.length);
  return result;
}

async function uploadFile(job, file, state, report, index, totalFiles) {
  const fileStat = await stat(file.path);
  const itemKey = file.itemKey ? Buffer.from(file.itemKey, 'base64url') : randomBytes(32);
  const partCount = Math.max(1, Math.ceil(fileStat.size / partSize));
  const video = file.mimeType.startsWith('video/');
  const thumbnail = video ? await makeVideoThumbnail(file.path, activeUploadSignal).catch((error) => {
    console.warn(`Could not generate a thumbnail for ${file.name}: ${error.message}`);
    return null;
  }) : null;
  if (!file.itemId) {
    const metadata = {
      fileName: file.name,
      title: file.metadata?.title || file.name,
      mimeType: file.mimeType,
      size: fileStat.size,
      createdAt: Date.now(),
      source: job.sourceUrl,
      category: job.category || undefined,
      label: job.label || undefined,
      artist: file.metadata?.artist || file.metadata?.uploader || undefined,
      album: file.metadata?.album || file.metadata?.playlist_title || undefined,
      folder: file.metadata?.isPlaylist ? cleanName(file.metadata.playlist_title || job.jobName) : undefined,
      durationSec: file.metadata?.durationSec || file.metadata?.duration || thumbnail?.durationSec,
      thumbType: thumbnail ? 'image/jpeg' : undefined,
    };
    const encMeta = b64u(await encryptAes(itemKey, encoder.encode(JSON.stringify(metadata)), 'meta'));
    const result = await uploadRequest('/uploads/init', job.apiKey, {
      method: 'POST',
      body: JSON.stringify({
        name: file.name,
        mimeType: file.mimeType,
        size: fileStat.size,
        rawItemKey: b64u(itemKey),
        encMeta,
        parts: { thumb: thumbnail ? 1 : 0, preview: 0, orig: partCount },
      }),
    });
    file.itemId = result.id;
    file.itemKey = b64u(itemKey);
    file.size = fileStat.size;
    await saveState(job.id, state);
  }
  const current = await uploadRequest(`/uploads/${file.itemId}/parts`, job.apiKey);
  if (!current.ready) {
    const completed = new Set(current.parts || []);
    const completedThumbs = new Set(current.variants?.thumb || []);
    if (thumbnail && current.expected?.thumb > 0 && !completedThumbs.has(0)) {
      const thumbBytes = await readFile(thumbnail.path);
      const ciphertext = await encryptAes(itemKey, thumbBytes, 'thumb:0');
      const digest = createHash('sha256').update(ciphertext).digest('hex');
      await uploadRequest(`/uploads/${file.itemId}/thumb/0`, job.apiKey, {
        method: 'PUT',
        body: ciphertext,
        headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': digest },
      });
    }
    const fs = await import('node:fs/promises');
    const handle = await fs.open(file.path, 'r');
    const uploadStartedAt = Date.now();
    try {
      let uploadedBytes = 0;
      let transferredBytes = 0;
      for (const completedPart of completed) {
        if (Number.isInteger(completedPart) && completedPart >= 0 && completedPart < partCount) {
          uploadedBytes += Math.min(partSize, Math.max(0, fileStat.size - completedPart * partSize));
        }
      }
      for (let part = 0; part < partCount; part++) {
        if (completed.has(part)) continue;
        const start = part * partSize;
        const length = Math.min(partSize, fileStat.size - start);
        const plain = Buffer.allocUnsafe(length);
        const read = await handle.read(plain, 0, length, start);
        if (read.bytesRead !== length) throw new Error(`Could not read ${file.name} part ${part + 1}`);
        const ciphertext = await encryptAes(itemKey, plain, `orig:${part}`);
        const digest = createHash('sha256').update(ciphertext).digest('hex');
        await uploadRequest(`/uploads/${file.itemId}/${part}`, job.apiKey, {
          method: 'PUT',
          body: ciphertext,
          headers: { 'content-type': 'application/octet-stream', 'x-content-sha256': digest },
        });
        uploadedBytes += length;
        transferredBytes += length;
        const percent = Math.floor(uploadedBytes / Math.max(1, fileStat.size) * 100);
        const elapsed = Math.max(0.001, (Date.now() - uploadStartedAt) / 1000);
        const rate = transferredBytes / elapsed;
        const eta = formatEta((fileStat.size - uploadedBytes) / Math.max(rate, 1));
        const pct = ((index + percent / 100) / totalFiles) * 100;
        await report({ stage: 'Upload to Moments', stageNum: job.totalStages, progress: 75 + Math.floor(pct * 0.25), uploadPct: percent, detail: `Uploading ${file.name} · ${percent}% · ${formatRate(rate)}${eta ? ` · ETA ${eta}` : ''}` });
      }
    } finally {
      await handle.close();
    }
    await uploadRequest(`/uploads/${file.itemId}/complete`, job.apiKey, { method: 'POST', body: '{}' });
  }
  file.uploaded = true;
  file.itemKey = undefined;
  await saveState(job.id, state);
  return { itemId: file.itemId, name: file.name, size: fileStat.size };
}

async function runJob(job) {
  const dir = join(dataDir, 'jobs', job.id.replace(/[^A-Za-z0-9_-]/g, '_'));
  const controller = new AbortController();
  activeUploadSignal = controller.signal;
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await mkdir(join(dataDir, 'jobs'), { recursive: true, mode: 0o700 });
  if (!job.resume) await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const cookiePath = job.cookiesText ? join(dir, 'cookies.txt') : null;
  if (cookiePath) {
    await writeFile(cookiePath, job.cookiesText, { mode: 0o600 });
    await chmod(cookiePath, 0o600);
  }

  let state = job.resumeState && Array.isArray(job.resumeState.files) ? job.resumeState : { downloaded: false, files: [] };
  const totalStages = job.totalStages;
  let reportQueue = Promise.resolve();
  let lastReport = {};
  const report = async (values) => {
    if (controller.signal.aborted) throw new Error('Job cancelled');
    const snapshot = { ...lastReport, ...values };
    lastReport = snapshot;
    const request = reportQueue.catch(() => {}).then(() => {
      if (controller.signal.aborted) throw new Error('Job cancelled');
      return workerRequest('/automations/runner/jobs/' + job.id, {
        method: 'PATCH',
        body: JSON.stringify({ ...snapshot, totalStages }),
      });
    });
    reportQueue = request;
    try {
      await request;
    } catch (error) {
      if (error.status === 409) {
        controller.abort();
        throw new Error('Job cancelled');
      }
      console.warn('[' + job.id + '] progress update failed: ' + error.message);
    }
  };
  const heartbeat = setInterval(() => {
    void report({}).catch((error) => {
      if (error.message !== 'Job cancelled') console.warn('[' + job.id + '] heartbeat: ' + error.message);
    });
  }, 20_000);

  try {
    let paths = await listFiles(dir).catch(() => []);
    if (!state.downloaded || !paths.length) {
      const previousFiles = new Map((state.files || []).filter((file) => file.relativePath).map((file) => [file.relativePath, file]));
      await report({ stage: 'Download', stageNum: 1, progress: 0, detail: 'Starting source download' });
      paths = await downloadJob(job, dir, cookiePath, report, controller.signal);
      if (!paths.length) throw new Error('The source did not produce any files.');
      if (job.config.outputMode === 'audio_mp3' && job.config.sourceType !== 'yt-dlp') {
        paths = await makeMp3(paths, dir, report, controller.signal);
      }
      state = {
        downloaded: true,
        files: paths.map((path) => {
          const relativePath = relative(dir, path).split(sep).join('/');
          const previous = previousFiles.get(relativePath);
          return previous
            ? { ...previous, path, relativePath, name: cleanName(basename(path)), mimeType: mimeFor(path) }
            : { path, relativePath, name: cleanName(basename(path)), mimeType: mimeFor(path), metadata: {}, uploaded: false };
        }),
      };
      await report({ stage: job.config.outputMode === 'audio_mp3' ? 'Prepare audio' : 'Prepare files', stageNum: 2, progress: 60, detail: paths.length + ' file(s) ready' });
      for (const file of state.files) {
        const infoPath = file.path.replace(/\.[^.]+$/, '') + '.info.json';
        try {
          const info = JSON.parse(await readFile(infoPath, 'utf8'));
          const playlistTitle = info.playlist_title || (info.playlist_index != null ? info.playlist : undefined);
          file.metadata = {
            title: info.track || info.title,
            artist: info.artist || (Array.isArray(info.artists) ? info.artists.join(', ') : undefined) || info.creator || info.uploader,
            uploader: info.uploader,
            album: info.album || info.release_title || playlistTitle,
            playlist_title: playlistTitle,
            isPlaylist: Boolean(playlistTitle || info.playlist_index != null || Number(info.playlist_count) > 1),
            duration: info.duration,
          };
        } catch { /* direct downloads and torrents may not include metadata */ }
      }
      if (job.config.outputMode === 'audio_mp3') await report({ stage: 'Embed metadata', stageNum: 3, progress: 70, detail: 'Metadata and artwork are ready' });
      await saveState(job.id, state);
    } else {
      state.files = state.files.filter((file) => file.path && file.relativePath).map((file) => ({ ...file, path: join(dir, ...file.relativePath.split('/')) }));
      await report({ stage: 'Resume', stageNum: Math.min(2, totalStages), progress: 60, detail: 'Resuming saved download and upload state' });
    }

    const pending = state.files.filter((file) => !file.uploaded);
    if (!pending.length && state.files.some((file) => file.uploaded)) {
      const results = state.files.filter((file) => file.uploaded).map(({ itemId, name, size }) => ({ itemId, name, size }));
      await workerRequest('/automations/runner/jobs/' + job.id + '/complete', { method: 'POST', body: JSON.stringify({ results }) });
      await rm(dir, { recursive: true, force: true });
      return;
    }
    await report({ stage: 'Upload to Moments', stageNum: totalStages, progress: 75, detail: 'Uploading ' + pending.length + ' file(s)' });
    const results = state.files.filter((file) => file.uploaded).map(({ itemId, name, size }) => ({ itemId, name, size }));
    for (let i = 0; i < pending.length; i++) {
      const file = pending[i];
      if (!(await stat(file.path).catch(() => null))) throw new Error('Saved output is missing: ' + file.name + '. Resume by downloading the source again.');
      results.push(await uploadFile(job, file, state, report, i, pending.length));
    }
    await workerRequest('/automations/runner/jobs/' + job.id + '/complete', { method: 'POST', body: JSON.stringify({ results }) });
    await rm(dir, { recursive: true, force: true });
  } catch (error) {
    if (controller.signal.aborted || error.status === 409) throw new Error('Job cancelled');
    throw error;
  } finally {
    clearInterval(heartbeat);
    activeUploadSignal = null;
    await reportQueue.catch(() => {});
    if (cookiePath) await rm(cookiePath, { force: true }).catch(() => {});
  }
}

function startColabWorkerPool() {
  const configured = Number.parseInt(process.env.AUTOMATION_COLAB_WORKERS || '3', 10);
  const workerCount = Math.max(1, Math.min(3, Number.isFinite(configured) ? configured : 3));
  const workers = new Map();
  const restartTimers = new Set();
  let stopping = false;

  const startWorker = (index) => {
    const workerEnv = {
      ...process.env,
      AUTOMATION_COLAB_WORKER_CHILD: '1',
      AUTOMATION_DATA_DIR: join(dataDir, 'colab-worker-' + (index + 1)),
      AUTOMATION_SHARED_DIR: dataDir,
    };
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url)], { env: workerEnv, stdio: 'inherit' });
    workers.set(index, child);
    child.on('error', (error) => console.error('[colab-pool] worker ' + (index + 1) + ' failed to start: ' + error.message));
    child.on('exit', (code, signal) => {
      if (workers.get(index) === child) workers.delete(index);
      if (stopping) return;
      console.warn('[colab-pool] worker ' + (index + 1) + ' exited (code=' + code + ', signal=' + signal + '); restarting in 5 seconds');
      const timer = setTimeout(() => {
        restartTimers.delete(timer);
        startWorker(index);
      }, 5000);
      restartTimers.add(timer);
    });
  };

  const stopWorkers = () => {
    if (stopping) return;
    stopping = true;
    for (const timer of restartTimers) clearTimeout(timer);
    for (const child of workers.values()) child.kill('SIGTERM');
  };
  process.once('SIGINT', stopWorkers);
  process.once('SIGTERM', stopWorkers);

  console.log('[colab-pool] starting ' + workerCount + ' concurrent YouTube job workers');
  for (let index = 0; index < workerCount; index++) startWorker(index);
}
async function main() {
  if (workerKind === 'colab' && process.env.AUTOMATION_COLAB_WORKER_CHILD !== '1') {
    let aria2Available = false;
    try { await runProcess('deno', ['--version'], { cwd: process.cwd() }); } catch {
      console.log('[colab-pool] installing Deno for YouTube JavaScript challenge support');
      await runProcess('bash', ['-lc', 'curl -fsSL https://deno.land/install.sh | sh'], { cwd: process.cwd() });
      process.env.PATH = join(process.env.HOME || '/root', '.deno', 'bin') + ':' + (process.env.PATH || '');
      await runProcess('deno', ['--version'], { cwd: process.cwd() });
    }
    try { await runProcess('aria2c', ['--version'], { cwd: process.cwd() }); aria2Available = true; } catch {}
    if (!aria2Available) {
      const packages = ['aria2'];
      try {
        await runProcess('apt-get', ['install', '-y', '-qq', '--no-install-recommends', ...packages], { cwd: process.cwd() });
        if (!aria2Available) { await runProcess('aria2c', ['--version'], { cwd: process.cwd() }); aria2Available = true; }
      } catch {
        console.warn('[colab-pool] optional aria2 install failed; continuing with available download tools.');
      }
    }
    process.env.AUTOMATION_ARIA2_AVAILABLE = aria2Available ? '1' : '0';
    try {
      // curl-cffi gives yt-dlp browser impersonation (StreamVault installs it for Cloudflare-protected sites).
      await runProcess('python3', ['-m', 'pip', 'install', '--disable-pip-version-check', '-q', '-U', '--pre', 'yt-dlp[default,curl-cffi]'], { cwd: process.cwd() });
      const version = await runProcess('yt-dlp', ['--version'], { cwd: process.cwd() });
      console.log('[colab-pool] using yt-dlp ' + version.trim());
    } catch {
      console.warn('[colab-pool] nightly update unavailable; using the installed yt-dlp version');
    }
    startColabWorkerPool();
    return;
  }
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const jobsDir = join(dataDir, 'jobs');
  await mkdir(jobsDir, { recursive: true, mode: 0o700 });
  const abandoned = await readdir(jobsDir, { withFileTypes: true });
  for (const entry of abandoned) {
    await rm(join(jobsDir, entry.name), { recursive: true, force: true });
  }
  if (abandoned.length) console.log('Removed ' + abandoned.length + ' temporary job workspace(s) from the previous runner session.');
  console.log('Moments ' + workerKind + ' automation runner ' + runnerId + ' connected to ' + apiUrl);
  if (workerKind === 'azure') {
    const { startColabKeeper } = await import('./colab-keeper.mjs');
    startColabKeeper({ apiUrl, runnerToken });
  }
  const heartbeat = setInterval(() => {
    void workerRequest('/automations/runner/heartbeat?worker=' + workerKind, { method: 'POST' })
      .catch((error) => console.warn('Runner heartbeat failed: ' + error.message));
  }, 30_000);
  heartbeat.unref?.();
  while (true) {
    try {
      const { job } = await workerRequest('/automations/runner/next?worker=' + workerKind);
      if (!job) {
        await sleep(pollMs);
        continue;
      }
      const cookieNote = job.config.sourceType === 'yt-dlp' && isYouTubeUrl(job.sourceUrl)
        ? ' [YouTube cookies: ' + (job.cookieSource || (job.cookiesText ? 'automation' : 'none')) + ']'
        : '';
      console.log('[' + job.id + '] started ' + job.jobName + ' (' + job.config.sourceType + '/' + job.config.outputMode + ')' + cookieNote);
      try {
        await runJob(job);
        console.log('[' + job.id + '] complete');
      } catch (error) {
        if (error.message === 'Job cancelled') {
          console.log('[' + job.id + '] cancelled by user');
        } else {
          console.error('[' + job.id + '] failed: ' + error.message);
          await workerRequest('/automations/runner/jobs/' + job.id + '/complete', {
            method: 'POST',
            body: JSON.stringify({ error: String(error.message || 'Automation failed').slice(0, 1000) }),
          }).catch((updateError) => console.error('[' + job.id + '] could not report failure: ' + updateError.message));
        }
      } finally {
        const jobDir = join(dataDir, 'jobs', job.id.replace(/[^A-Za-z0-9_-]/g, '_'));
        await rm(jobDir, { recursive: true, force: true }).catch((error) => {
          console.error('[' + job.id + '] temporary-file cleanup failed: ' + error.message);
        });
      }
    } catch (error) {
      console.error('Runner poll failed: ' + error.message);
      await sleep(Math.max(pollMs, 10_000));
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
