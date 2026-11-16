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

## Connected cloud storage

The app can import and export through Google Drive, Dropbox and OneDrive. Provider credentials and refresh tokens stay encrypted on the Worker. A short-lived access token is used in memory only for Google Picker and browser-mode exports. Imports use a temporary write-only upload key that is revoked when a transfer ends. Secure Vault documents can only be exported from the active browser session.

### Register provider applications

Set each provider's OAuth redirect URI to the matching callback below. For local development, Vite proxies /api to Wrangler, so the public redirect uses port 5173.

- Local: http://localhost:5173/api/cloud/{provider}/callback
- Production: https://moments-cloud.eastus.cloudapp.azure.com/api/cloud/{provider}/callback

Replace {provider} with google, dropbox or onedrive.

**Google Drive**
1. In Google Cloud Console, enable the Google Drive API and Google Picker API.
2. Create a Web application OAuth client and add the two Google callback URIs above.
3. Configure the OAuth consent screen. drive.file is used for files selected with Google Picker. Entire Drive import asks for the additional restricted drive.readonly scope; until Google verifies the app, configure test users in the consent screen.
4. Create a browser API key for Picker and set its HTTP referrer restrictions to the local and production app origins. Use the Google Cloud project number as the Picker App ID.

**Dropbox**
1. Create a scoped Dropbox app and set its OAuth redirect URIs to the Dropbox callback URIs above.
2. Enable account_info.read, files.metadata.read, files.content.read and files.content.write.
3. Keep the app's offline access enabled so Dropbox can issue a refresh token.

**OneDrive**
1. Register an app in Microsoft Entra ID and configure its supported account types.
2. Add a Web redirect URI for each environment using the OneDrive callback URI above.
3. Add delegated Microsoft Graph permissions User.Read and Files.ReadWrite, and allow the offline_access scope.

### Configure Worker credentials

For local development, add the configured values to the ignored .dev.vars file:

    GOOGLE_CLIENT_ID=...
    GOOGLE_CLIENT_SECRET=...
    GOOGLE_API_KEY=...
    GOOGLE_APP_ID=...
    DROPBOX_APP_KEY=...
    DROPBOX_APP_SECRET=...
    MS_CLIENT_ID=...
    MS_CLIENT_SECRET=...

For production, store these as Worker secrets (names only; never put values in wrangler.toml):

    npx wrangler secret put GOOGLE_CLIENT_ID
    npx wrangler secret put GOOGLE_CLIENT_SECRET
    npx wrangler secret put GOOGLE_API_KEY
    npx wrangler secret put GOOGLE_APP_ID
    npx wrangler secret put DROPBOX_APP_KEY
    npx wrangler secret put DROPBOX_APP_SECRET
    npx wrangler secret put MS_CLIENT_ID
    npx wrangler secret put MS_CLIENT_SECRET

### Testing without real providers

`npm run test:api:cloud` drives the whole OAuth, refresh, transfer and disconnect flow against a local mock provider. Start `wrangler dev --env test` with a fresh `--persist-to` directory and fake values for all eight provider variables. Also pass `SERVER_SECRET` and `AUTOMATION_RUNNER_TOKEN`, plus `CLOUD_PROVIDER_TEST_ORIGIN=http://127.0.0.1:8791`. Then run the test with `MOMENTS_API_TEST_ORIGIN` and `MOMENTS_TEST_RUNNER_TOKEN` set. The full command is at the top of `worker/src/cloud.integration.mjs`. `CLOUD_PROVIDER_TEST_ORIGIN` is honoured only for a loopback `http://` origin; never set it in production.

After changing provider settings, reconnect that account in Settings → Connected storage. Google restricts entire-drive access to consented test users until its restricted-scope review is complete.

## Browser extension (Chrome / Edge)

The `extension/` folder is a Manifest V3 extension that signs in with its own revocable **device session** and keeps your keys in the browser's memory. It signs in, locks and unlocks, fills, saves and generates passwords, and works as a 2FA authenticator, saves images, videos, files and pages into your library, warns you about fake and lookalike sites, and unlocks with Windows Hello or Touch ID.

- **Build:** `npm run ext:build`. To point it at another API, set `VITE_EXT_API_BASE` first, for example `VITE_EXT_API_BASE=http://127.0.0.1:8790 npm run ext:build`. Other commands: `npm run ext:dev` rebuilds on change, and `npm run ext:zip` makes a store-ready zip without source maps.
- **Load it:** open `chrome://extensions` (or `edge://extensions`), turn on Developer mode, choose **Load unpacked** and pick `extension/dist`.
- **Sign in:** use your Moments username and password in the popup. The password stays in the browser. The extension derives your keys locally, exactly like the website, then forgets the password. If 2FA is on, it asks for a code.
- **Where things are kept:**
  - The device token (revocable) is in `chrome.storage.local`.
  - The keys are only in memory and `chrome.storage.session`, which is never written to disk and is cleared when the browser restarts.
  - No passwords or entries are stored.
- **Locking:** after your Secure Vault auto-lock time, when the computer locks, when the browser restarts, or from the Lock button. **Sign out** also revokes the device.
- **Devices:** Settings → Security lists signed-in extensions, each with Revoke. "Sign out other devices" and changing your password revoke them all.
- **What extensions can't do:** extension tokens are refused on admin pages and on account changes (password, 2FA, API keys, webhooks, devices, and anything that needs password confirmation).
- **Passwords (Phase 7.1):**
  - **Fill.** Click the Moments icon in a login field and pick a login, use **Fill** in the popup, or press **Ctrl+Shift+L**. Only logins saved for that site are offered. Matching uses each entry's rule: whole site (registrable domain, from the bundled public-suffix list), this host, or this page. http and https never match each other.
  - **Refusals.** Moments won't fill into a frame from another site, or on an http page, unless you choose "fill anyway".
  - **Save and update.** After you sign in, a bar offers to save the login or update a changed password. Updates keep the old password as an earlier version.
  - **Generate.** On sign-up and change-password forms the menu offers a strong password. It fills both fields and offers to save straight away.
  - **Copy.** Copied usernames and passwords are cleared from the clipboard after 30 seconds.
- **2FA codes (Phase 7.2):**
  - **In the popup.** The **2FA codes** tab shows live codes for logins with an authenticator secret, with copy.
  - **On websites.** In a 2FA field (one box or six separate boxes) the Moments icon offers the code.
  - **Auto-copy.** After a password fill, the login's code is copied for the next step. This is a setting, on by default.
  - **Adding one.** Choose **Scan QR code on this page**, right-click **Scan QR code for Moments authenticator**, or paste an `otpauth://` link. Moments shows the live code to confirm, then attaches it to the site's login or saves a new one. The screenshot is decoded in memory and thrown away; it's never stored or uploaded.
  - **Extra protection.** Optionally, **Require my password before showing codes** asks for your password again, which then lasts 2 minutes. With it on, one unlock no longer reveals both your password and your second factor.
- **Save to Moments (Phase 7.3):**
  - **Right-click.** Right-click an image, video, file link or page, choose **Save to Moments**, then pick **Library** or one of your albums. **Library, using my login on this site** fetches with your cookies for files behind a login.
  - **Encryption.** The extension fetches the file, makes the thumbnail and preview on your computer, and encrypts and uploads it with the same code the website uses. The server only ever receives ciphertext.
  - **Pages.** Saving a page stores a screenshot of what's visible.
  - **Video sites.** On YouTube, Instagram, TikTok and similar sites, **Save this video with the Moments downloader** sends the cleaned link (tracking stripped, `v=`/`list=`/`t=` kept) to your downloader automation. This path is labelled honestly: the downloader sees the file while saving it.
  - **Progress.** It shows as a badge, a notification and the popup's **Saves** tab, which can also cancel a save.
- **Security extras (Phase 7.4):**
  - **Wrong-site warning.** If you submit a saved password on a site it isn't saved for, a red bar warns you ("You saved this password for example.com. This page is examp1e-login.net") with **Leave page** or **I trust this site**, which adds the site to that login after a second click. The check uses an HMAC of each saved password under a random key made at unlock. Both stay in memory only and are dropped on lock.
  - **Lookalike warning.** As a page loads, sites imitating one you have a login for are flagged: Unicode or punycode homographs, and near-miss spellings such as `examp1e.com` or `exarnple.com`. Real subdomains of your saved sites are never flagged.
  - **Insecure forms.** Filling into a form that sends your password over http or to another site needs "fill anyway".
  - **Breach checks.** The save bar shows if a password appears in known breaches, and the popup's **Health** tab can check them all. Only the first 5 characters of each password's SHA-1 hash are sent to Have I Been Pwned.
  - **Health tab.** It also lists reused, weak and old passwords, and sites that offer 2FA you haven't set up. That last one uses a bundled list of sites, never an online lookup.
- **Fingerprint or face unlock (Phase 7.5):**
  - **Setup.** Under Passwords, choose **Fingerprint or face unlock → Set up**. It shows only when Windows Hello or Touch ID is available. A small window creates a passkey bound to the extension; it's never registered with Moments and never signs you in. Its WebAuthn PRF secret wraps your keys (AAD `ext-prf`), and only that wrapped blob is stored.
  - **Unlocking.** Choose **Unlock with fingerprint or face**. Your device token must still be valid, and your password always works too.
  - **Turning it off.** **Turn off** deletes the wrapped blob. Signing out, revoking the browser in Settings, or changing your password (which revokes every browser) also makes the blob useless, and it's deleted the next time it's tried.
  - **No PRF support.** Authenticators without PRF are refused at setup.
- **Field icons on every site** need the optional "all sites" permission, which you turn on in the popup. Without it the extension only touches the current tab when you click Fill or press the shortcut (`activeTab`).
- **Permissions:**
  - `storage` keeps the device token and the in-memory keys.
  - `alarms` runs auto-lock and clipboard clearing.
  - `idle` locks when the computer locks.
  - `scripting` and `activeTab` let it fill the current tab when you ask.
  - `offscreen` and `clipboardWrite` copy 2FA codes and clear the clipboard.
  - `contextMenus` adds the right-click Save to Moments and the QR scan.
  - `notifications` says when a save finishes or fails.
  - Host access to the Moments API origin.
  - Optional: all sites, for the field icons.
- **Safety:**
  - The page never sees the entry list. The icon and menu live in a closed shadow root and an extension-origin frame.
  - Each fill sends one username and password to one frame.
  - The site is always taken from the browser, never from the page.
- **Tests:** `npm run ext:test` runs the unit tests. `npm run test:api:devices` covers device sessions against a local test Worker. `npm run ext:e2e` drives the built extension in real Chrome over the DevTools protocol (`Extensions.loadUnpacked`), against local fixture sites on two origins. Build it for the test with `EXT_TEST_GRANT_ALL_SITES=1` (tests can't click Chrome's permission prompt) and the matching `VITE_EXT_API_BASE`, and set `MOMENTS_API_TEST_ORIGIN`. Set `MOMENTS_E2E_CHROME` to an Edge path to test Edge.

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
