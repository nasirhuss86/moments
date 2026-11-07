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

3. Keep `automation-runner/data` on persistent storage. It holds in-progress downloads so interrupted jobs can resume. The runner deletes job files after successful uploads.

## Supported automation settings

- **Website** uses `yt-dlp` extractors and an optional Netscape-format cookies file.
- **Torrent** accepts a magnet link or a public `.torrent` URL and downloads with `aria2c`.
- **Direct media URL** streams an HTTP(S) file to the runner.
- **Output** can keep the source, extract MP3 audio, or select the best available video.
- Every completed file is encrypted by the runner and uploaded in resumable 16 MiB parts.

Each runner handles one job at a time. The compose service has CPU, memory, process, and filesystem limits. Users can select supported steps and settings; arbitrary code execution is intentionally excluded.


## YouTube downloads from Google Colab

YouTube jobs are routed to the Colab worker because YouTube can block datacenter download IPs. Other website, torrent, and direct URL jobs can run on the self-hosted Azure runner.

1. Open the Moments YouTube worker notebook: https://colab.research.google.com/github/yawar-aquil/moments/blob/main/automation-runner/notebook/moments_youtube_colab.ipynb
2. Use the same AUTOMATION_RUNNER_TOKEN configured in the Cloudflare Moments Worker and paste it when prompted. The notebook asks each runtime session and does not save the token in the notebook.
3. Run all notebook cells and leave the final cell running. The app shows whether the Colab worker is online.
4. The worker receives the saved cookies for each job from Moments and uploads encrypted parts directly to the library. Download work uses the Colab runtime disk, so keep the runtime active until a job completes. If Colab disconnects, start the notebook again and resume the job in Moments.

Enter your deployed Moments HTTPS URL in the notebook setup cell each time you start the Colab runner.
