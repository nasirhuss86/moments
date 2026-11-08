import { createHash, randomUUID } from 'node:crypto';
import { chromium } from 'playwright';

const runnerId = 'colab_keeper_' + randomUUID().replaceAll('-', '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const configPollMs = 30_000;
const browserHeartbeatMs = 60_000;
const startupGraceMs = 12 * 60_000;

function parseCookies(raw) {
  const parsed = JSON.parse(raw);
  const source = Array.isArray(parsed) ? parsed : parsed?.cookies;
  if (!Array.isArray(source)) throw new Error('Google cookie export must be a Cookie-Editor JSON array.');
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

async function dismissColabDialogs(page) {
  const labels = ['Run anyway', 'Run Anyway', 'Connect without GPU', 'Connect to Google Drive'];
  for (let attempt = 0; attempt < 12; attempt++) {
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
  const state = { browser: null, context: null, page: null, signature: '', launchedAt: 0, lastBrowserHeartbeat: 0, lastRestartAt: 0, lastError: '' };

  const stopBrowser = async () => {
    await state.context?.close().catch(() => {});
    await state.browser?.close().catch(() => {});
    state.context = null;
    state.browser = null;
    state.page = null;
    state.signature = '';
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
    if (isGoogleSignIn(state.page.url())) throw new Error('Google sign-in is required. Refresh the Colab cookie export in Automations.');
    await state.page.bringToFront().catch(() => {});
    const runAllButton = state.page.getByRole('button', { name: 'Run all', exact: true }).first();
    try {
      await runAllButton.waitFor({ state: 'visible', timeout: 45_000 });
      await runAllButton.click({ timeout: 15_000 });
      console.log('[colab-keeper] clicked the Colab Run all button');
    } catch (error) {
      console.warn('[colab-keeper] Run all button unavailable; using keyboard shortcut: ' + error.message);
      await state.page.keyboard.press('Control+F9').catch((shortcutError) => {
        console.warn('[colab-keeper] Run all shortcut failed: ' + shortcutError.message);
      });
    }
    await dismissColabDialogs(state.page);
    state.signature = createHash('sha256').update(config.cookiesJson).update(config.notebookUrl).update(String(config.updatedAt || '')).digest('hex');
    state.launchedAt = Date.now();
    state.lastBrowserHeartbeat = 0;
    state.lastRestartAt = Date.now();
    state.lastError = '';
    console.log('[colab-keeper] opened the configured notebook and started Run all');
  };

  const run = async () => {
    let lastMissingConfigLog = 0;
    while (true) {
      try {
        const config = await request(apiUrl, runnerToken, '/automations/runner/colab-config');
        if (!config.configured) {
          await stopBrowser();
          if (Date.now() - lastMissingConfigLog > 5 * 60_000) {
            console.log('[colab-keeper] waiting for an admin to configure Google cookies and a private notebook URL');
            lastMissingConfigLog = Date.now();
          }
          await sleep(configPollMs);
          continue;
        }

        const signature = createHash('sha256').update(config.cookiesJson).update(config.notebookUrl).update(String(config.updatedAt || '')).digest('hex');
        if (!state.page || state.page.isClosed() || !state.browser?.isConnected() || state.signature !== signature) {
          await openNotebook(config);
        }

        if (Date.now() - state.lastBrowserHeartbeat >= browserHeartbeatMs && state.page && !state.page.isClosed()) {
          const result = await connectRuntime(state.page).catch((error) => 'error:' + error.message);
          state.lastBrowserHeartbeat = Date.now();
          if (String(result).startsWith('error')) console.warn('[colab-keeper] runtime heartbeat: ' + result);
        }

        const status = await request(apiUrl, runnerToken, '/automations/runner/status?worker=colab');
        const age = Date.now() - state.launchedAt;
        if (!status.online && age > startupGraceMs && Date.now() - state.lastRestartAt > startupGraceMs) {
          console.warn('[colab-keeper] Colab worker has not checked in; restarting the notebook runtime');
          await openNotebook(config);
        }
        if (state.page && isGoogleSignIn(state.page.url())) throw new Error('Google sign-in is required. Refresh the Colab cookie export in Automations.');
        await sleep(configPollMs);
      } catch (error) {
        const message = String(error?.message || error);
        if (message !== state.lastError) console.error('[colab-keeper] ' + message);
        state.lastError = message;
        await stopBrowser();
        await sleep(configPollMs);
      }
    }
  };

  void run().catch((error) => console.error('[colab-keeper] stopped unexpectedly: ' + error.message));
}
