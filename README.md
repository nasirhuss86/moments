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

**Per-user storage (Worker).** Every account already has an opaque `u_…` user ID. New Archive.org items use that ID as the primary storage identifier; when a shard reaches **9,000 files or 900 GB** (a safety margin below Archive.org's roughly 1 TB guidance), the next item is named `<user-id>-2`, then `-3`, and so on. Replicas in additional Archive.org accounts include that account's stable ID in the identifier as well, because Archive.org identifiers are global. Items stay `noindex` and contain ciphertext only. Existing shared containers are copied into each owner's new containers in bounded background batches; old copies are queued for deletion only after the destination copy succeeds.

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

## Production deployment: Cloudflare Worker + Azure VM

The Cloudflare Worker hosts the API, D1 database, scheduled jobs, and Internet Archive integration. The Azure VM serves the web app and runs the single automation runner.

### Deploy the Cloudflare Worker and Azure VM

1. Deploy Worker/API changes with `npm run deploy`.
2. Pushing to `main` triggers GitHub Actions to rebuild the app and runner on the Azure VM. Configure the `AZURE_HOST`, `AZURE_USER`, `AZURE_SSH_KEY`, `AZURE_KNOWN_HOSTS`, `AZURE_DOMAIN`, and `AUTOMATION_RUNNER_TOKEN` repository secrets.

The Azure app and runner are managed together by `compose.azure.yaml`.

All supported job types run on the Azure runner. Local media workspaces are deleted after success, failure, or cancellation; encrypted resume state stays in D1. YouTube may still restrict requests from datacenter IPs.
