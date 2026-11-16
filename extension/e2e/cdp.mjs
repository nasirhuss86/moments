// Minimal Chrome DevTools Protocol driver over --remote-debugging-pipe (no Playwright/Puppeteer).
// Branded Chrome 137+ ignores --load-extension; the supported way to load an unpacked extension for
// tests is Extensions.loadUnpacked, which needs the pipe transport and --enable-unsafe-extension-debugging.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const CHROME = process.env.MOMENTS_E2E_CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

export async function launch({ headless = true, args: extraArgs = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'moments-ext-e2e-'));
  const args = [
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-features=Translate',
    ...(headless ? ['--headless=new'] : []), ...extraArgs, 'about:blank',
  ];
  const proc = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const write = proc.stdio[3];
  const read = proc.stdio[4];
  let nextId = 1;
  const waiting = new Map();
  const listeners = new Set();
  let buffer = '';
  read.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let i;
    while ((i = buffer.indexOf('\0')) >= 0) {
      const msg = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      if (msg.id && waiting.has(msg.id)) {
        const { resolve, reject } = waiting.get(msg.id);
        waiting.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data ?? ''}`)); else resolve(msg.result);
      } else for (const l of listeners) l(msg);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    write.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });

  const browser = {
    send,
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    async loadExtension(path) { return (await send('Extensions.loadUnpacked', { path })).id; },
    /** Opens a page and returns helpers bound to its session. */
    async open(url) {
      const { targetId } = await send('Target.createTarget', { url });
      return browser.attach(targetId);
    },
    /** Waits for a target matching `pred` (e.g. an extension iframe) and attaches to it. */
    async waitForTarget(pred, label, ms = 15_000) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        const t = (await browser.targets()).find(pred);
        if (t) return browser.attach(t.targetId);
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(`Timed out waiting for target: ${label}`);
    },
    async attach(targetId) {
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      await send('Runtime.enable', {}, sessionId);
      await send('Page.enable', {}, sessionId).catch(() => {});
      const page = {
        targetId,
        sessionId,
        async navigate(url) { await send('Page.navigate', { url }, sessionId); },
        /** A real (trusted) mouse click at viewport coordinates. */
        async click(x, y) {
          for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
            await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId);
          }
        },
        async press(key, code = key, keyCode = 13) {
          await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, text: key === 'Enter' ? String.fromCharCode(13) : undefined }, sessionId);
          await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode }, sessionId);
        },
        async type(text) { await send('Input.insertText', { text }, sessionId); },
        async eval(expression) {
          const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
          if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
          return r.result.value;
        },
        async waitFor(expression, label, ms = 20_000) {
          const end = Date.now() + ms;
          let last;
          while (Date.now() < end) {
            last = await page.eval(expression).catch((e) => e.message);
            if (last === true) return;
            await new Promise((r) => setTimeout(r, 150));
          }
          throw new Error(`Timed out waiting for ${label} (last: ${JSON.stringify(last)})`);
        },
        close: () => send('Target.closeTarget', { targetId }),
      };
      return page;
    },
    async targets() { return (await send('Target.getTargets')).targetInfos; },
    async close() {
      try { await send('Browser.close'); } catch { /* already gone */ }
      await new Promise((r) => setTimeout(r, 500));
      proc.kill();
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold files */ }
    },
  };
  await send('Target.setDiscoverTargets', { discover: true });
  return browser;
}

/** Sets a React-controlled input's value the way a user typing would. */
export const typeInto = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) throw new Error('missing ' + ${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
})()`;
