// Local fixture sites for the extension E2E: the same pages served on two origins,
// http://localhost:<A> and http://127.0.0.1:<B>, so cross-origin frames are real.
import { createServer } from 'node:http';

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;margin:40px} input{display:block;margin:8px 0;padding:8px;width:280px} iframe{width:420px;height:320px;border:1px solid #ccc}</style></head><body>${body}</body></html>`;

export function startFixtures(portA = 7101, portB = 7102) {
  const B = `http://127.0.0.1:${portB}`;
  const routes = {
    '/login.html': page('Login', `
      <h1>Sign in</h1>
      <form id="f" action="/welcome.html" method="get" onsubmit="event.preventDefault(); document.getElementById('out').textContent = 'submitted ' + this.user.value; setTimeout(() => location.href = '/welcome.html', 200)">
        <label>Email <input name="user" id="user" type="email" autocomplete="username"></label>
        <label>Password <input name="pass" id="pass" type="password" autocomplete="current-password"></label>
        <button type="submit">Sign in</button>
      </form><p id="out"></p>`),
    '/welcome.html': page('Welcome', '<h1>Welcome</h1>'),
    // "Controlled" inputs: the value lives in JS state, updated only by input events, and re-rendered.
    '/react.html': page('Controlled', `
      <h1>Controlled inputs</h1>
      <div id="app"></div>
      <script>
        const state = { user: '', pass: '' };
        const app = document.getElementById('app');
        app.innerHTML = '<input id="user" name="username" placeholder="Username"><input id="pass" type="password" placeholder="Password">';
        for (const k of ['user', 'pass']) {
          const el = document.getElementById(k);
          el.addEventListener('input', (e) => { state[k] = e.target.value; el.value = state[k]; window.__state = { ...state }; });
        }
      </script>`),
    '/two-step.html': page('Two step', `
      <h1>Two-step sign in</h1>
      <div id="step1"><input id="user" name="identifier" type="text" autocomplete="username" placeholder="Email or phone"><button id="next" onclick="document.getElementById('step1').hidden = true; document.getElementById('step2').hidden = false;">Next</button></div>
      <div id="step2" hidden><input id="pass" type="password" autocomplete="current-password"></div>`),
    '/signup.html': page('Sign up', `
      <h1>Create account</h1>
      <form onsubmit="event.preventDefault()">
        <input id="user" name="email" type="email" autocomplete="email" placeholder="Email">
        <input id="pass" name="password" type="password" autocomplete="new-password" placeholder="Choose a password">
        <input id="pass2" name="password_confirm" type="password" autocomplete="new-password" placeholder="Confirm password">
        <button type="submit">Create</button>
      </form>`),
    '/frame-same.html': page('Same-origin frame', `<h1>Same-origin frame</h1><iframe id="fr" src="/login.html"></iframe>`),
    '/frame-cross.html': page('Cross-origin frame', `<h1>Embeds another site's login</h1><iframe id="fr" src="${B}/login.html"></iframe>`),
  };
  const handler = (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    const body = routes[path];
    res.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body ?? 'not found');
  };
  const a = createServer(handler).listen(portA, 'localhost');
  const b = createServer(handler).listen(portB, '127.0.0.1');
  return { A: `http://localhost:${portA}`, B, close: () => { a.close(); b.close(); } };
}
