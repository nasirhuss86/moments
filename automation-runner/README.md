# Moments automation runner

The runner executes supported automation steps outside the Cloudflare Worker, then streams encrypted chunks into the user's Moments library. It uses `yt-dlp` for supported websites, `aria2c` for torrent sources, and `ffmpeg` for audio extraction. It does not execute user-supplied shell commands or scripts.

Automation jobs are processed as plaintext on the trusted runner before the runner encrypts each file for the user's vault. This is a server-side processing path, so it does not retain device-only encryption during the download and conversion stages. Source URLs, cookies, upload keys, and resumable item keys are encrypted at rest in D1.

## Configure

1. Set `AUTOMATION_RUNNER_TOKEN` as a Wrangler secret for the Moments Worker:

   ```powershell
   npx wrangler secret put AUTOMATION_RUNNER_TOKEN
   ```

2. Set the same random value and the public Moments origin before starting the runner. Keep the value private:

   ```powershell
   $env:AUTOMATION_API_URL = 'https://your-moments-domain'
   $env:AUTOMATION_RUNNER_TOKEN = 'use-the-same-random-secret-as-the-worker'
   docker compose up -d --build
   ```

   For local Wrangler development from Docker Desktop, use `http://host.docker.internal:8790` for `AUTOMATION_API_URL`. Put the same token in `.dev.vars.test` when using `wrangler dev --env test`, or `.dev.vars` for the default environment.

3. Keep `automation-runner/data` on persistent storage. The runner deletes each job workspace after success, failure, or cancellation, and clears abandoned workspaces when it restarts. Resume state remains encrypted in D1; a resumed job re-downloads local media as needed.

## Supported automation settings

- **Website** uses `yt-dlp` extractors and an optional Netscape-format cookies file.
- **Torrent** accepts a magnet link or a public `.torrent` URL and downloads with `aria2c`.
- **Direct media URL** streams an HTTP(S) file to the runner.
- **Output** can keep the source, extract MP3 audio, or select the best available video.
- Every completed file is encrypted by the runner and uploaded in resumable 16 MiB parts.

Each runner handles one job at a time. The Colab setup notebook starts three independent workers with separate temporary workspaces, allowing up to three queued YouTube jobs to run in parallel. The Azure controller uses headless Chromium. Its Compose service has CPU, memory, process, and filesystem limits. Users can select supported steps and settings; arbitrary code execution is intentionally excluded.


## Azure controller and Colab YouTube runtime

The Azure VM runs one automation controller. It runs torrent, direct media, and non-YouTube website jobs itself. For YouTube URLs, it starts a headful Chromium browser inside Xvfb, imports the administrator's Google session cookies, opens the saved private Colab notebook, and triggers Run all. The notebook starts the same runner in Colab, which claims only YouTube jobs. Both workers upload encrypted parts directly into the user's library.

An administrator configures the private Drive notebook URL and Google Cookie-Editor JSON in Automations. Those Google cookies keep the headless browser signed into Colab; they are not sent to yt-dlp. Save the shared Netscape-format YouTube cookies.txt text once in the YouTube download cookies field. It is encrypted at rest in D1 and automatically passed to yt-dlp for every YouTube job. A pipeline's own cookies are used as a fallback when no shared YouTube cookies are configured. Use Copy connection details to put the API URL and runner token into the notebook copy before saving it. Keep that notebook private; its setup cell contains the runner token.

The Azure keeper and the Colab worker are deployed together by `.github/workflows/deploy-azure.yml`. The Azure image includes Playwright Chromium and runs the Colab keeper headlessly. The runner removes each temporary job directory after success, failure, or cancellation; Colab's runtime disk is also ephemeral. Encrypted resumable state remains in D1, and retries may download the source again.
