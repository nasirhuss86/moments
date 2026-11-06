# Moments

An end-to-end encrypted photo library. React 19 + TypeScript + Vite + Tailwind v4 on the front, a Cloudflare Worker (Hono + D1) behind it, and encrypted files stored on **Internet Archive** (or Cloudflare R2).

```sh
npm install
npm run dev          # Vite on :5173 + Worker on :8790 (migrates the local database first)
```

Secrets live in `.dev.vars` (git-ignored), never in the web app:

```
IA_ACCESS_KEY=...
IA_SECRET_KEY=...
SERVER_SECRET=<random hex>
```

## How it works

**Encryption (in the browser).** Your password is stretched with PBKDF2 (600k rounds) into two keys: one proves the password to the server, the other never leaves the device and unlocks a random *vault key*. Every file gets its own AES-256-GCM key, wrapped by the vault key. File bytes are encrypted in 16 MB chunks; titles, dates, GPS and camera details are encrypted too. The server and archive.org only see ciphertext under random names. Search, memories, duplicates and the map all run on decrypted data in the browser.

**Accounts.** Username + password only (3–24 characters, unique, case-insensitive). No name, no email. The first account on a new server becomes its admin.

**Replication (backups).** Admins add any number of archive.org accounts in **Admin → Storage accounts** (keys are checked, then stored encrypted on the server). Every chunk is uploaded to all enabled accounts at once and tracked per copy in `replicas`. Reads use the first healthy copy; if one is missing, or fails to decrypt (AES-GCM detects any corruption), the next copy is used and the bad one is queued for repair. A repair job (every 5 minutes, or *Sync & repair now* in the dashboard) re-creates missing or corrupt copies from a healthy one, and backfills newly added accounts with existing data. *Copies required per upload* sets how many must succeed for an upload to count.

**Smart uploader (Worker).** `storage_items` is a ledger of archive.org items per account. Each chunk reserves room in that account's newest open item; when an item would pass **9,000 files or 900 GB** (under archive.org's ~10k files / 1 TB guidance) a new identifier is opened automatically. Items are created `noindex`, with `mediatype=data`. Uploads retry on archive.org's `503 SlowDown`, and already-stored chunks are skipped, so retries resume.

The app itself never names the storage provider; only admins see it.

**Processing.** archive.org takes a minute or two to serve new files. Fresh chunks are kept in Cloudflare's edge cache meanwhile, the uploading device keeps its own copy, and the **Processing** screen tracks every chunk until the server confirms archive.org is serving it.

**Sharing.**
- *Links*: the key travels after `#` in the URL (browsers never send it). Optional password (the key is then derived from it), expiry, download permission, QR code, view counts, revoke.
- *Shared albums*: invite links with “can add photos” or “view only”, members, comments and notifications. The album key is re-wrapped for each member's vault.
- *Publish to Internet Archive*: deliberately makes one of your albums a public archive.org item (decrypted originals, your title, description and license).

**Previews.** Every file opens in the app, decrypted locally: images, HEIC and camera RAW (converted on-device; they also get real thumbnails), PDF, video, audio, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), CSV/TSV tables, JSON, Markdown, any text or code file with line numbers, zip archives (browse and open the files inside), fonts, and a hex view for anything else.

**Other features:** three gallery layouts (Mosaic, Timeline, Studio) synced per account, memories (On this day, trips, best of), slideshow, map of GPS photos, duplicate finder (exact + look-alike), zip downloads, editable titles and places, 30-day trash, password change without re-uploading, and signing out other devices.

## Structure

```
worker/src/          index (routes, cron) · storage (archive.org + R2 providers, smart allocator, purge queue)
  routes/            account · items · albums · shares · publish · admin
migrations/          D1 schema
src/services/        vault (keys, crypto) · api · media (fetch + decrypt + cache) · processing (EXIF, thumbnails, hashes)
                     share · zip · keyring · preferences
src/stores/          session · library · uploads · processing · preferences · ui
src/components/      layout · gallery (+ layouts/) · photo-viewer · albums · sharing · upload · ui
src/pages/           Photos · Albums · AlbumDetail · Favorites · Recent · Search · Places (MapPage) · Sharing
                     Library · Trash · Duplicates · Processing · Settings · Admin · Auth · SharePublic · Invite
```

## Deploy

1. `npx wrangler login`
2. `npx wrangler d1 create moments`, then put the id in `wrangler.toml`
3. `npx wrangler secret put IA_ACCESS_KEY` (and `IA_SECRET_KEY`, `SERVER_SECRET`)
4. `npm run deploy`

`npx wrangler dev --env test` runs the same app against local R2 instead of archive.org, which is handy for testing.

## Railway deployment

The frontend can run on Railway, while the API, D1 database, scheduled jobs, and Internet Archive storage remain on Cloudflare. This keeps the existing Worker bindings and database intact. Railway serves the frontend and proxies `/api/*` to the deployed Worker on the same origin, so the browser's current API paths and session cookies continue to work. Moving the API and database fully to Railway would require replacing the Cloudflare Worker/D1 backend.

### Deploy the web app

1. Deploy the Cloudflare Worker first: create a production D1 database, put its ID in `wrangler.toml`, set the Worker secrets, then run `npm run deploy`.
2. Create a Railway service from this repository with the repository root as its root directory. Railway will build the root `Dockerfile`.
3. Set `CLOUDFLARE_API_ORIGIN` to the deployed Worker origin, for example `https://moments.example.workers.dev`. Use the origin only, without `/api` or a trailing path.
4. Generate a Railway public domain and set the service healthcheck path to `/health`.

The container listens on Railway's injected `PORT`, serves the Vite `dist` build with SPA routing, and streams `/api/*` requests to the Worker.

### Run the automation runner on Railway

Create a second Railway service from the same repository and set its root directory to `automation-runner`. It uses `automation-runner/Dockerfile`. Attach a Railway volume at `/data` to preserve resumable job downloads, and set these variables:

- `AUTOMATION_API_URL`: the public origin of the Railway web service, such as `https://moments-production.up.railway.app`.
- `AUTOMATION_RUNNER_TOKEN`: the same high-entropy value configured as the Cloudflare Worker secret with `npx wrangler secret put AUTOMATION_RUNNER_TOKEN`.
- `AUTOMATION_DATA_DIR`: `/data`.
- `RAILWAY_RUN_UID`: `0`. The container entrypoint fixes volume directory ownership, then drops the runner process to the unprivileged `node` user.

The runner does not need a public domain. The Railway web service must have `CLOUDFLARE_API_ORIGIN` set, and the Worker must be deployed with the matching runner token before jobs are queued.