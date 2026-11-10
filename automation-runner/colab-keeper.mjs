import { createHash, randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const runnerId = 'colab_keeper_' + randomUUID().replaceAll('-', '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const configPollMs = 5_000;
const browserHeartbeatMs = 60_000;
const startupGraceMs = 12 * 60_000;
const maxFailureBackoffMs = 5 * 60_000;
// After Google asks to sign in, wait for new cookies instead of relaunching the browser every few seconds.
const signInRecheckMs = 30 * 60_000;
const signInMessage = 'Google sign-in is required. Paste a fresh Google sign-in cookie export in Automations → Colab browser connection.';

class SignInRequiredError extends Error {}

function parseNetscapeCookies(raw) {
  return raw.split(/\r?\n/).flatMap((line) => {
    if (!line || (line.startsWith('#') && !/^#HttpOnly_/i.test(line))) return [];
    const fields = line.split('\t');
    if (fields.length !== 7) return [];
    const [rawDomain, includeSubdomains, cookiePath, secure, expiryText, name, value] = fields;
    const httpOnly = /^#HttpOnly_/i.test(rawDomain);
    const domainName = rawDomain.replace(/^#HttpOnly_/i, '').trim().toLowerCase().replace(/^\./, '');
    const expiry = Number(expiryText);
    if (!domainName || !name || !cookiePath.startsWith('/') ||
        !/^(true|false)$/i.test(includeSubdomains) || !/^(true|false)$/i.test(secure) ||
        !/^-?\d+$/.test(expiryText) || !Number.isFinite(expiry)) return [];
    return [{
      name,
      value,
      domain: includeSubdomains.toLowerCase() === 'true' ? '.' + domainName : domainName,
      path: cookiePath,
      secure: secure.toLowerCase() === 'true',
      httpOnly,
      sameSite: 'Lax',
      ...(expiry > 0 ? { expires: Math.floor(expiry) } : {}),
    }];
  });
}

function parseCookies(raw) {
  const input = raw.replace(/^\uFEFF/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(input);
  } catch {
    const cookies = parseNetscapeCookies(input);
    if (!cookies.length) throw new Error('Google cookie export must be Cookie-Editor JSON or Netscape cookies.txt.');
    return cookies;
  }
  const source = Array.isArray(parsed) ? parsed : parsed?.cookies;
  if (!Array.isArray(source)) throw new Error('Google cookie export must be Cookie-Editor JSON or Netscape cookies.txt.');
  return source.flatMap((cookie) => {
    if (!cookie || typeof cookie.name !== 'string' || typeof cookie.value !== 'string' || typeof cookie.domain !== 'string') return [];
    let domain = cookie.domain.trim().toLowerCase();
    if (!domain) return [];
    if (!cookie.hostOnly && !domain.startsWith('.')) domain = '.' + domain;
    const sameSiteValue = String(cookie.sameSite || '').toLowerCase();
    const sameSite = sameSiteValue.startsWith('no') ? 'None' : sameSiteValue.startsWith('str') ? 'Strict' : 'Lax';
    const expiry = cookie.expirationDate ?? cookie.expires ?? cookie.expiry;
    return [{
      name: cookie.name,
      value: cookie.value,
      domain,
      path: typeof cookie.path === 'string' && cookie.path ? cookie.path : '/',
      secure: cookie.secure !== false,
      httpOnly: Boolean(cookie.httpOnly || cookie.http_only),
      sameSite,
      ...(typeof expiry === 'number' && expiry > 0 ? { expires: Math.floor(expiry) } : {}),
    }];
  });
}

function isGoogleSignIn(url) {
  return /accounts\.google\.com\/.*\/signin\/identifier/i.test(url) && !/oauth\/v2\/consent/i.test(url);
}

async function request(apiUrl, runnerToken, path, options = {}) {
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
  if (!response.ok) throw new Error(payload.error || 'Moments returned ' + response.status);
  return payload;
}

async function dismissColabDialogs(page, attempts = 12) {
  const labels = ['Run anyway', 'Run Anyway', 'Connect without GPU', 'Connect to Google Drive'];
  for (let attempt = 0; attempt < attempts; attempt++) {
    for (const label of labels) {
      const button = page.getByText(label, { exact: true }).first();
      if (await button.count().catch(() => 0)) {
        await button.click({ timeout: 1500 }).catch(() => {});
        await sleep(500);
      }
    }
    await sleep(1000);
  }
}

async function disconnectRuntime(page) {
  const runtimeMenu = page.getByText('Runtime', { exact: true }).first();
  if (!(await runtimeMenu.count().catch(() => 0))) return false;
  await runtimeMenu.click({ timeout: 5000 }).catch(() => {});
  await sleep(500);
  const disconnect = page.getByText(/^(Disconnect and delete runtime|Disconnect runtime)$/i).first();
  if (!(await disconnect.count().catch(() => 0))) return false;
  try {
    await disconnect.click({ timeout: 5000 });
  } catch {
    return false;
  }
  await sleep(500);
  for (const label of ['Yes, disconnect', 'Yes', 'Delete runtime', 'Disconnect']) {
    const confirm = page.getByRole('button', { name: label, exact: true }).first();
    if (await confirm.count().catch(() => 0)) {
      await confirm.click({ timeout: 3000 }).catch(() => {});
      break;
    }
  }
  await sleep(3000);
  return true;
}

async function connectRuntime(page) {
  return page.evaluate(() => {
    const element = document.querySelector('colab-connect-button');
    const button = element?.shadowRoot?.querySelector('#connect') || element?.querySelector('paper-button');
    if (button) {
      button.click();
      return 'colab-connect-button';
    }
    const textButton = [...document.querySelectorAll('paper-button,button')]
      .find((item) => /connect/i.test(item.textContent?.trim() || '') && item.offsetParent);
    if (textButton) {
      textButton.click();
      return 'text-button';
    }
    const editor = document.querySelector('.CodeMirror');
    if (editor?.CodeMirror) {
      editor.CodeMirror.focus();
      return 'editor-focus';
    }
    return 'not-found';
  });
}

export function startColabKeeper({ apiUrl, runnerToken }) {
  const state = { browser: null, context: null, page: null, signature: '', runtimeState: null, launchedAt: 0, lastBrowserHeartbeat: 0, lastRestartAt: 0, lastError: '', failures: 0, blockedSignature: '', blockedUntil: 0 };

  const reportGoogleCookies = (config, status, reason) => request(apiUrl, runnerToken, '/automations/runner/cookie-status', {
    method: 'POST',
    body: JSON.stringify({ kind: 'google', version: config.updatedAt, status, reason }),
  }).catch((error) => console.warn('[colab-keeper] could not update Google cookie status: ' + error.message));

  const stopBrowser = async () => {
    await state.context?.close().catch(() => {});
    await state.browser?.close().catch(() => {});
    state.context = null;
    state.browser = null;
    state.page = null;
    state.signature = '';
    state.runtimeState = null;
  };

  const applyRuntimeState = async (page, requestedState, restartFirst = false) => {
    if (requestedState === 'stopped') {
      const stopped = await disconnectRuntime(page);
      if (!stopped) {
        console.warn('[colab-keeper] Colab did not expose a disconnect-runtime menu action; will retry');
        return;
      }
      state.runtimeState = 'stopped';
      state.lastBrowserHeartbeat = Date.now();
      console.log('[colab-keeper] Colab runtime stop requested');
      return;
    }
    if (restartFirst) await disconnectRuntime(page);
    const connected = await connectRuntime(page);
    if (connected === 'not-found') throw new Error('Could not find the Colab Connect control');
    await sleep(8000);
    const runAllButton = page.getByRole('button', { name: 'Run all' }).first();
    try {
      await runAllButton.waitFor({ state: 'visible', timeout: 45_000 });
      await runAllButton.click({ timeout: 15_000 });
      console.log('[colab-keeper] clicked the Colab Run all button');
    } catch (error) {
      console.warn('[colab-keeper] Run all button unavailable; using keyboard shortcut: ' + error.message);
      await page.keyboard.press('Control+F9').catch((shortcutError) => {
        console.warn('[colab-keeper] Run all shortcut failed: ' + shortcutError.message);
      });
    }
    await dismissColabDialogs(page);
    state.runtimeState = 'running';
    state.lastBrowserHeartbeat = Date.now();
    console.log('[colab-keeper] Colab runtime started');
  };

  const openNotebook = async (config) => {
    await stopBrowser();
    const cookies = parseCookies(config.cookiesJson);
    if (!cookies.length) throw new Error('The saved Google cookie export has no usable cookies.');
    state.browser = await chromium.launch({
      headless: true,
      args: [
        '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
        '--disable-blink-features=AutomationControlled', '--disable-infobars',
      ],
    });
    state.browser.on('disconnected', () => { state.browser = null; });
    state.context = await state.browser.newContext({ viewport: { width: 1280, height: 800 } });
    await state.context.addCookies(cookies);
    state.page = await state.context.newPage();
    await state.page.goto(config.notebookUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await sleep(8_000);
    if (isGoogleSignIn(state.page.url())) throw new SignInRequiredError(signInMessage);
    await state.page.bringToFront().catch(() => {});
    await applyRuntimeState(state.page, config.runtimeState === 'stopped' ? 'stopped' : 'running', config.runtimeState !== 'stopped');
    state.signature = createHash('sha256').update(config.cookiesJson).update(config.notebookUrl).update(String(config.updatedAt || '')).digest('hex');
    state.launchedAt = Date.now();
    state.lastBrowserHeartbeat = Date.now();
    state.lastRestartAt = Date.now();
    state.lastError = '';
    state.failures = 0;
    state.blockedSignature = '';
    void reportGoogleCookies(config, 'ok');
    console.log('[colab-keeper] opened the configured notebook; desired runtime state is ' + state.runtimeState);
  };

  const run = async () => {
    let lastMissingConfigLog = 0;
    while (true) {
      let config = null;
      let signature = '';
      try {
        config = await request(apiUrl, runnerToken, '/automations/runner/colab-config');
        if (!config.configured) {
          if (state.page && !state.page.isClosed() && state.runtimeState !== 'stopped') {
            await disconnectRuntime(state.page).catch(() => false);
          }
          await stopBrowser();
          if (Date.now() - lastMissingConfigLog > 5 * 60_000) {
            console.log('[colab-keeper] waiting for an admin to configure Google cookies and a private notebook URL');
            lastMissingConfigLog = Date.now();
          }
          await sleep(configPollMs);
          continue;
        }

        signature = createHash('sha256').update(config.cookiesJson).update(config.notebookUrl).update(String(config.updatedAt || '')).digest('hex');
        if (state.blockedSignature === signature && Date.now() < state.blockedUntil) {
          await sleep(configPollMs);
          continue;
        }
        if (!state.page || state.page.isClosed() || !state.browser?.isConnected() || state.signature !== signature) {
          await openNotebook(config);
        } else {
          const desiredRuntimeState = config.runtimeState === 'stopped' ? 'stopped' : 'running';
          if (state.runtimeState !== desiredRuntimeState) await applyRuntimeState(state.page, desiredRuntimeState);
        }

        if (state.runtimeState !== 'stopped' && Date.now() - state.lastBrowserHeartbeat >= browserHeartbeatMs && state.page && !state.page.isClosed()) {
          // Like the GlassChat keeper, clear late Colab prompts before nudging Connect.
          await dismissColabDialogs(state.page, 2);
          const result = await connectRuntime(state.page).catch((error) => 'error:' + error.message);
          state.lastBrowserHeartbeat = Date.now();
          if (String(result).startsWith('error')) console.warn('[colab-keeper] runtime heartbeat: ' + result);
        }

        const status = await request(apiUrl, runnerToken, '/automations/runner/status?worker=colab');
        const age = Date.now() - state.launchedAt;
        if (config.runtimeState !== 'stopped' && !status.online && age > startupGraceMs && Date.now() - state.lastRestartAt > startupGraceMs) {
          console.warn('[colab-keeper] Colab worker has not checked in; restarting the notebook runtime');
          await openNotebook(config);
        }
        if (state.page && isGoogleSignIn(state.page.url())) throw new SignInRequiredError(signInMessage);
        await sleep(configPollMs);
      } catch (error) {
        const message = String(error?.message || error);
        if (message !== state.lastError) console.error('[colab-keeper] ' + message);
        state.lastError = message;
        await stopBrowser();
        if (error instanceof SignInRequiredError && config?.configured) {
          state.blockedSignature = signature;
          state.blockedUntil = Date.now() + signInRecheckMs;
          await reportGoogleCookies(config, 'reauth_required', 'Colab redirected the headless browser to Google sign-in. The saved Google sign-in cookies have expired or were signed out.');
          console.warn('[colab-keeper] paused until the Google sign-in cookies are replaced (rechecking every 30 minutes)');
          continue;
        }
        state.failures += 1;
        await sleep(Math.min(maxFailureBackoffMs, configPollMs * 2 ** Math.min(state.failures - 1, 6)));
      }
    }
  };

  void run().catch((error) => console.error('[colab-keeper] stopped unexpectedly: ' + error.message));
}
