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

The shared Colab session starts three isolated workers with separate temporary workspaces, allowing up to three jobs across all supported sources to run in parallel. The Azure process is the headless controller that keeps the configured notebook signed in; it does not claim media jobs. Users can select supported steps and settings; arbitrary code execution is intentionally excluded.


## Azure controller and shared Colab runtime

The Azure VM runs one automation controller. It opens the saved private Colab notebook in headless Chromium, imports the administrator's Google session cookies, and starts or stops the notebook runtime. The Colab pool claims all media jobs, including direct links, torrents, and video sites, then uploads encrypted parts into the user's library.

An administrator configures the private Drive notebook URL and Google Cookie-Editor JSON in Automations. Those Google cookies keep the headless browser signed into Colab; they are not sent to yt-dlp. Save the shared Netscape-format YouTube cookies.txt text once in the YouTube download cookies field. It is encrypted at rest in D1 and automatically passed to YouTube jobs. A pipeline's own cookies are used for other authenticated sources. The downloaded setup template embeds the runner source; use Copy connection details to put only the API URL and runner token into its setup cell. Save the private notebook copy and keep it private.

The Azure keeper and Colab worker are deployed together by `.github/workflows/deploy-azure.yml`. The Azure image includes Playwright Chromium and runs the Colab keeper headlessly. The keeper can stop or start the configured Colab runtime; stopping it requeues active jobs. The runner removes each temporary job directory after success, failure, or cancellation; Colab's runtime disk is also ephemeral. Encrypted resumable state remains in D1, and retries may download the source again.
