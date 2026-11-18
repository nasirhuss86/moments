/**
 * Moments content script (classic script, every frame once the user allows it, or injected on demand).
 *
 * It never sees keys, the vault or the entry list. It only:
 * - finds login/sign-up/change-password fields and shows the Moments icon on the focused one
 *   (inside a CLOSED shadow root, so the page can't read or restyle it);
 * - opens the extension-origin menu iframe when the user clicks that icon (trusted clicks only);
 * - fills exactly what the background sends to this frame, then forgets it;
 * - on submit, sends the typed username/password once so the background can offer to save it.
 */
import { attachLenses } from './lens';
import { fieldRole, formKind, type FieldInfo, type FormKind } from '../shared/forms';
import type { FormKindWire, ToContent } from '../shared/protocol';

declare global { interface Window { __momentsContent?: boolean } }

if (!window.__momentsContent) {
  window.__momentsContent = true;
  start();
}

function start() {
  const ids = new WeakMap<HTMLInputElement, string>();
  const byId = new Map<string, WeakRef<HTMLInputElement>>();
  let counter = 0;
  const idOf = (el: HTMLInputElement) => {
    let id = ids.get(el);
    if (!id) { id = `f${(++counter).toString(36)}`; ids.set(el, id); byId.set(id, new WeakRef(el)); }
    return id;
  };

  // --- Field discovery ---------------------------------------------------------------------------

  function allInputs(root: Document | ShadowRoot = document, out: HTMLInputElement[] = []): HTMLInputElement[] {
    root.querySelectorAll('input').forEach((el) => out.push(el));
    // Open shadow roots only; closed ones are out of reach by design.
    root.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) allInputs(el.shadowRoot, out); });
    return out;
  }

  const visible = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };

  function labelOf(el: HTMLInputElement): string {
    const parts: string[] = [];
    el.labels?.forEach((l) => parts.push(l.textContent ?? ''));
    parts.push(el.getAttribute('aria-label') ?? '');
    const by = el.getAttribute('aria-labelledby');
    if (by) by.split(/\s+/).forEach((id) => parts.push(document.getElementById(id)?.textContent ?? ''));
    return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  }

  const info = (el: HTMLInputElement): FieldInfo => ({
    type: (el.getAttribute('type') || 'text').toLowerCase(), autocomplete: el.autocomplete || el.getAttribute('autocomplete') || '',
    name: el.name, id: el.id, placeholder: el.placeholder, label: labelOf(el), inputMode: el.inputMode, maxLength: el.maxLength > 0 ? el.maxLength : undefined,
  });

  /** The fields that belong with `el`: its <form>, or the nearest ancestor that holds a password field. */
  function groupOf(el: HTMLInputElement): HTMLInputElement[] {
    const inputs = allInputs().filter((i) => visible(i) && !i.disabled && !i.readOnly);
    if (el.form) return inputs.filter((i) => i.form === el.form);
    let node: HTMLElement | null = el.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      const inside = inputs.filter((i) => node!.contains(i));
      if (inside.some((i) => i.type === 'password') || depth === 5) return inside;
    }
    return inputs.filter((i) => !i.form);
  }

  function roles(group: HTMLInputElement[]) {
    const withRole = group.map((el) => ({ el, role: fieldRole(info(el)) }));
    const kind: FormKind = formKind(group.map(info));
    return {
      kind,
      username: withRole.find((x) => x.role === 'username')?.el ?? null,
      current: withRole.find((x) => x.role === 'current-password')?.el ?? null,
      newOnes: withRole.filter((x) => x.role === 'new-password').map((x) => x.el),
      passwords: withRole.filter((x) => x.role === 'current-password' || x.role === 'new-password').map((x) => x.el),
    };
  }

  const interesting = (el: HTMLInputElement) => {
    const r = fieldRole(info(el));
    return r === 'username' || r === 'current-password' || r === 'new-password' || r === 'otp';
  };

  // --- Filling (React/Vue-compatible) -------------------------------------------------------------

  function setValue(el: HTMLInputElement, value: string) {
    el.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function bestLoginField(): HTMLInputElement | null {
    const inputs = allInputs().filter((i) => visible(i) && !i.disabled);
    return inputs.find((i) => i.type === 'password') ?? inputs.find((i) => fieldRole(info(i)) === 'username') ?? null;
  }

  function fillCredentials(fieldId: string, username: string, password: string) {
    const anchor = fieldId === 'auto' ? bestLoginField() : byId.get(fieldId)?.deref() ?? null;
    if (!anchor || !anchor.isConnected) return;
    const g = roles(groupOf(anchor));
    if (g.username && username) setValue(g.username, username);
    const pw = g.current ?? g.passwords[0] ?? null;
    if (pw && password) setValue(pw, password);
    (pw ?? g.username)?.focus();
  }

  function fillGenerated(fieldId: string, password: string): string {
    const anchor = byId.get(fieldId)?.deref();
    if (!anchor) return '';
    const g = roles(groupOf(anchor));
    const targets = g.newOnes.length ? g.newOnes : g.passwords.filter((p) => p !== g.current || g.passwords.length === 1);
    targets.forEach((el) => setValue(el, password));
    return g.username?.value ?? '';
  }

  /** One code field, or split boxes (one digit each) in DOM order starting at the first box. */
  function fillOtp(fieldId: string, code: string) {
    const anchor = byId.get(fieldId)?.deref();
    if (!anchor || !/^\d{6,8}$/.test(code)) return;
    if (anchor.maxLength !== 1) { setValue(anchor, code); return; }
    const boxes = groupOf(anchor).filter((el) => el.maxLength === 1 && fieldRole(info(el)) === 'otp');
    boxes.slice(0, code.length).forEach((el, i) => setValue(el, code[i]));
    boxes[Math.min(code.length, boxes.length) - 1]?.focus();
  }

  // --- Icon + menu (closed shadow roots, extension-origin iframe) ---------------------------------

  // After the extension is reloaded or updated, this copy of the script is orphaned and every chrome.*
  // call throws "Extension context invalidated". Notice that and remove ourselves quietly.
  const life = new AbortController();
  const signal = life.signal;
  const alive = () => { try { return Boolean(chrome.runtime?.id); } catch { return false; } };
  const retire = () => { if (!signal.aborted) life.abort(); };
  async function ask<T>(msg: object): Promise<T | undefined> {
    if (!alive()) { retire(); return undefined; }
    try { return (await chrome.runtime.sendMessage(msg)) as T; } catch { if (!alive()) retire(); return undefined; }
  }
  const inlineUrl = (hash: string) => { if (!alive()) { retire(); return null; } try { return `${chrome.runtime.getURL('inline.html')}#${hash}`; } catch { retire(); return null; } };

  const host = document.createElement('moments-ui');
  host.style.cssText = 'all: initial; position: fixed; inset: 0 auto auto 0; width: 0; height: 0; z-index: 2147483647;';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      .icon { position: fixed; width: 24px; height: 24px; border: 0; padding: 0; margin: 0; border-radius: 8px; cursor: pointer;
        display: none; align-items: center; justify-content: center; background: rgba(255,255,255,.92);
        box-shadow: inset 0 0 0 1px rgba(255,255,255,.7), 0 0 0 1px rgba(73,56,245,.22), 0 2px 6px rgba(20,16,60,.18); transition: box-shadow .15s ease, transform .15s ease; }
      .icon:hover { box-shadow: inset 0 0 0 1px rgba(255,255,255,.7), 0 0 0 2px rgba(73,56,245,.55), 0 2px 8px rgba(20,16,60,.22); transform: scale(1.06); }
      .icon svg { width: 17px; height: 12px; display: block; pointer-events: none; }
      iframe { position: fixed; border: 0; border-radius: 14px; box-shadow: 0 12px 40px rgba(20,16,60,.28), 0 0 0 1px rgba(20,16,60,.08); background: transparent; color-scheme: normal; display: none; }
      /* Liquid glass: a frame can't bend or blur the page behind it, so a twin .lens element sits right
         behind each frame (lens.ts). The frame itself is transparent and draws the tint, rim and content. */
      iframe.menu, iframe.save, iframe.warn { border-radius: 22px; box-shadow: none; }
      .lens { display: none; }
    </style>
    <button class="icon" type="button" aria-label="Moments: fill a saved login" title="Moments">
      <svg viewBox="0 0 40 28" aria-hidden="true">
        <defs>
          <linearGradient id="mk-b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a69cff"/><stop offset="1" stop-color="#7a6cfb"/></linearGradient>
          <linearGradient id="mk-f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b4bf8"/><stop offset="1" stop-color="#3b2ae2"/></linearGradient>
        </defs>
        <g stroke-linejoin="round" stroke-width="3">
          <polygon points="25.5,6.5 38,26 13,26" fill="url(#mk-b)" stroke="url(#mk-b)"/>
          <polygon points="14.5,3 27.5,26 1.5,26" fill="url(#mk-f)" stroke="url(#mk-f)"/>
        </g>
        <polygon points="14.5,3.2 18.6,10.5 16.4,9.4 14.5,11 12.6,9.4 10.4,10.5" fill="#fff" fill-opacity=".92"/>
      </svg>
    </button>
    <iframe class="menu" title="Moments" allow="clipboard-write"></iframe>
    <iframe class="save" title="Moments"></iframe>
    <iframe class="warn" title="Moments security warning"></iframe>`;
  const icon = shadow.querySelector<HTMLButtonElement>('.icon')!;
  const menu = shadow.querySelector<HTMLIFrameElement>('.menu')!;
  const saveBar = shadow.querySelector<HTMLIFrameElement>('.save')!;
  const warnBar = shadow.querySelector<HTMLIFrameElement>('.warn')!;
  attachLenses(shadow, [menu, saveBar, warnBar], signal, alive);
  const attach = () => { if (!host.isConnected) document.documentElement.appendChild(host); };

  // While a menu or prompt is showing, notice the extension being reloaded or updated and take the
  // now-dead UI off the page (clicking it would only fail: "This prompt expired").
  let watchdog = 0;
  const showing = () => [menu, saveBar, warnBar].some((f) => f.style.display === 'block');
  const guard = () => {
    if (watchdog) return;
    watchdog = window.setInterval(() => {
      if (!alive()) retire();
      else if (!showing()) { clearInterval(watchdog); watchdog = 0; }
    }, 1500);
  };
  signal.addEventListener('abort', () => clearInterval(watchdog));

  let target: HTMLInputElement | null = null;

  // Keep the icon on its field while the page changes (single-page apps swap whole views without
  // scrolling or resizing). Checks are batched to one per animation frame.
  let raf = 0;
  const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; placeIcon(); }); };
  const watcher = new MutationObserver(schedule);
  signal.addEventListener('abort', () => { watcher.disconnect(); if (raf) cancelAnimationFrame(raf); host.remove(); });
  const watch = () => watcher.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });

  function placeIcon() {
    if (target && !target.isConnected) { target = null; watcher.disconnect(); closeMenu(); } // the field is gone
    if (!target || !visible(target)) { icon.style.display = 'none'; return; }
    const r = target.getBoundingClientRect();
    icon.style.left = `${Math.round(r.right - 32)}px`;
    icon.style.top = `${Math.round(r.top + (r.height - 24) / 2)}px`;
    icon.style.display = 'flex';
    if (menu.style.display === 'block') placeMenu(r);
  }

  function placeMenu(r = target?.getBoundingClientRect()) {
    if (!r) return;
    const width = 320;
    menu.style.width = `${width}px`;
    menu.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, Math.round(r.left)))}px`;
    menu.style.top = `${Math.round(r.bottom + 6)}px`;
  }

  function closeMenu() {
    menu.style.display = 'none';
    menu.removeAttribute('src');
  }

  document.addEventListener('focusin', (e) => {
    if (!alive()) { retire(); return; }
    const el = e.composedPath()[0];
    if (el instanceof HTMLInputElement && interesting(el)) {
      attach();
      target = el;
      watch();
      placeIcon();
    }
  }, { capture: true, signal });

  icon.addEventListener('mousedown', (e) => e.preventDefault()); // keep focus in the field
  icon.addEventListener('click', async (e) => {
    if (!e.isTrusted || !target) return; // the page can't script a "click" that opens the menu
    if (menu.style.display === 'block') { closeMenu(); return; }
    const kind = fieldRole(info(target)) === 'otp' ? 'otp' : roles(groupOf(target)).kind;
    const wire: FormKindWire = kind === 'none' ? 'login' : kind;
    // Where this form would send the password (only used to warn about http or another site).
    let formOrigin: string | null = null;
    try {
      const action = target.form?.getAttribute('action');
      if (action) { const u = new URL(target.form!.action, location.href); if (u.protocol === 'http:' || u.protocol === 'https:') formOrigin = u.origin; }
    } catch { /* unparseable action: no warning */ }
    const r = await ask<{ nonce?: string; height?: number }>({ v: 1, type: 'menu.open', fieldId: idOf(target), formKind: wire, formOrigin });
    const src = r?.nonce ? inlineUrl(`menu:${r.nonce}`) : null;
    if (!r || !src) return;
    menu.style.height = `${r.height ?? 200}px`;
    menu.src = src;
    placeMenu();
    menu.style.display = 'block';
    guard();
  });

  document.addEventListener('mousedown', (e) => {
    if (menu.style.display === 'block' && !e.composedPath().includes(host)) closeMenu();
  }, { capture: true, signal });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, { capture: true, signal });
  window.addEventListener('scroll', () => placeIcon(), { passive: true, capture: true, signal });
  window.addEventListener('resize', () => placeIcon(), { passive: true, signal });

  function showSaveBar(nonce: string, height: number) {
    if (window !== window.top) return;
    attach();
    saveBar.style.cssText += `display:block; width: 360px; height: ${height}px; top: 12px; right: 12px; left: auto;`;
    const src = inlineUrl(`save:${nonce}`);
    if (!src) return;
    saveBar.src = src;
    guard();
  }

  /** Full-width warning across the top of the page (wrong site / lookalike). */
  function showWarnBar(nonce: string, height: number) {
    if (window !== window.top) return;
    attach();
    warnBar.style.cssText = `display:block; position:fixed; top:0; left:0; right:0; width:100%; height:${height}px; border:0; border-radius:0; box-shadow:none; z-index:2147483647;`;
    const src = inlineUrl(`warn:${nonce}`);
    if (!src) return;
    warnBar.src = src;
    guard();
  }

  // --- Submit capture (once per submit) -----------------------------------------------------------

  let lastCapture = '';
  let lastAt = 0;
  function capture(from: HTMLElement | null) {
    const anchor = (from instanceof HTMLInputElement ? from : null) ?? (from?.closest('form')?.querySelector('input[type="password"]') as HTMLInputElement | null) ?? target;
    if (!anchor) return;
    const g = roles(groupOf(anchor));
    const pwEl = g.newOnes[0] ?? g.current ?? g.passwords[0];
    const password = pwEl?.value ?? '';
    if (!password || password.length > 1024) return;
    const username = (g.username?.value ?? '').slice(0, 256);
    const key = `${username}\u0000${password.length}\u0000${password.slice(-2)}`;
    if (key === lastCapture && Date.now() - lastAt < 4000) return;
    lastCapture = key; lastAt = Date.now();
    const kind = g.kind === 'none' || g.kind === 'otp' ? 'login' : g.kind;
    void ask({ v: 1, type: 'capture.submit', username, password, formKind: kind });
  }

  document.addEventListener('submit', (e) => { if (e.isTrusted) capture(e.target as HTMLElement); }, { capture: true, signal });
  document.addEventListener('keydown', (e) => {
    const el = e.composedPath()[0];
    if (e.isTrusted && e.key === 'Enter' && el instanceof HTMLInputElement && el.type === 'password') capture(el);
  }, { capture: true, signal });
  document.addEventListener('click', (e) => {
    if (!e.isTrusted) return;
    const btn = (e.composedPath()[0] as HTMLElement | null)?.closest?.('button, input[type="submit"], [role="button"]') as HTMLElement | null;
    if (!btn) return;
    const label = `${btn.textContent ?? ''} ${(btn as HTMLInputElement).value ?? ''} ${btn.getAttribute('aria-label') ?? ''}`.toLowerCase();
    const submitLike = (btn as HTMLButtonElement).type === 'submit' || /log ?in|sign ?(in|up)|continue|next|create|register|save|submit|change/.test(label);
    if (submitLike && (btn.closest('form')?.querySelector('input[type="password"]') || target?.type === 'password')) capture(btn);
  }, { capture: true, signal });

  // --- Messages from the background (this extension only) -----------------------------------------

  chrome.runtime.onMessage.addListener((msg: ToContent, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return false; // only the service worker
    switch (msg?.type) {
      case 'fill.credentials': fillCredentials(String(msg.fieldId), String(msg.username ?? ''), String(msg.password ?? '')); break;
      case 'fill.otp': fillOtp(String(msg.fieldId), String(msg.code ?? '')); break;
      case 'fill.generated': sendResponse({ username: fillGenerated(String(msg.fieldId), String(msg.password ?? '')) }); return false;
      case 'menu.close': closeMenu(); break;
      case 'savebar.show': showSaveBar(String(msg.nonce), Number(msg.height) || 196); break;
      case 'savebar.close': if (saveBar.getAttribute('src')?.endsWith(`:${String(msg.nonce)}`)) { saveBar.style.display = 'none'; saveBar.removeAttribute('src'); } break;
      case 'warnbar.show': showWarnBar(String(msg.nonce), Number(msg.height) || 132); break;
      case 'frame.resize': {
        // Grow only (prompts open at a size that fits their usual content), and never past 560px.
        const height = Math.min(560, Number(msg.height) || 0);
        for (const f of [menu, saveBar, warnBar]) {
          if (f.getAttribute('src')?.endsWith(`:${String(msg.nonce)}`) && height > f.getBoundingClientRect().height) f.style.height = `${height}px`;
        }
        break;
      }
      case 'warnbar.close': if (warnBar.getAttribute('src')?.endsWith(`:${String(msg.nonce)}`)) { warnBar.style.display = 'none'; warnBar.removeAttribute('src'); } break;
    }
    sendResponse({});
    return false;
  });

  // A save prompt from the previous page (the submit navigated here).
  if (window === window.top) {
    void ask<{ saveBar?: { nonce: string; height: number }; warnBar?: { nonce: string; height: number } }>({ v: 1, type: 'page.ready' }).then((r) => {
      if (r?.saveBar) showSaveBar(r.saveBar.nonce, r.saveBar.height);
      if (r?.warnBar) showWarnBar(r.warnBar.nonce, r.warnBar.height);
    }).catch(() => {});
  }
}
