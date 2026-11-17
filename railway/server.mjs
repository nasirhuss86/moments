import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import http from 'node:http';
import https from 'node:https';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const apiOriginValue = process.env.CLOUDFLARE_API_ORIGIN?.trim();
if (!apiOriginValue) throw new Error('Set CLOUDFLARE_API_ORIGIN to the origin of the deployed Cloudflare Worker.');

const apiOrigin = new URL(apiOriginValue);
if (!['http:', 'https:'].includes(apiOrigin.protocol) || apiOrigin.username || apiOrigin.password || apiOrigin.pathname !== '/' || apiOrigin.search || apiOrigin.hash) {
  throw new Error('CLOUDFLARE_API_ORIGIN must be an HTTP(S) origin without a path, credentials, query, or fragment.');
}

const mimeTypes = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.gif', 'image/gif'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.map', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.webmanifest', 'application/manifest+json'],
  ['.webp', 'image/webp'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.zip', 'application/zip'],
]);

function sendJson(res, statusCode, value) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function proxyApi(req, res) {
  const rawUrl = req.url || '/api';
  const queryAt = rawUrl.indexOf('?');
  const target = new URL(apiOrigin);
  target.pathname = queryAt < 0 ? rawUrl : rawUrl.slice(0, queryAt);
  target.search = queryAt < 0 ? '' : rawUrl.slice(queryAt);

  const hopByHop = new Set(['connection', 'expect', 'host', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
  for (const token of String(req.headers.connection || '').split(',')) {
    if (token.trim()) hopByHop.add(token.trim().toLowerCase());
  }
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined && !hopByHop.has(name.toLowerCase())) headers[name] = value;
  }

  const transport = target.protocol === 'https:' ? https : http;
  const upstream = transport.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || undefined,
    method: req.method,
    path: `${target.pathname}${target.search}`,
    headers,
  }, (upstreamRes) => {
    const responseHeaders = {};
    const responseHopByHop = new Set(hopByHop);
    for (const token of String(upstreamRes.headers.connection || '').split(',')) {
      if (token.trim()) responseHopByHop.add(token.trim().toLowerCase());
    }
    for (const [name, value] of Object.entries(upstreamRes.headers)) {
      if (value !== undefined && !responseHopByHop.has(name.toLowerCase())) responseHeaders[name] = value;
    }
    res.writeHead(upstreamRes.statusCode || 502, responseHeaders);
    upstreamRes.pipe(res);
  });

  upstream.setTimeout(10 * 60 * 1000, () => upstream.destroy(new Error('Cloudflare API request timed out.')));
  upstream.on('error', (error) => {
    console.error('Cloudflare API proxy failed:', error.message);
    if (!res.headersSent) sendJson(res, 502, { error: 'The API service is temporarily unavailable.' });
    else res.destroy(error);
  });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy();
  });
  req.pipe(upstream);
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-length': '0' });
    res.end();
    return;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendJson(res, 400, { error: 'Invalid URL path.' });
    return;
  }

  let filePath = resolve(root, `.${decodedPath}`);
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
    sendJson(res, 404, { error: 'Not found.' });
    return;
  }

  let info = await stat(filePath).catch(() => null);
  if (info?.isDirectory()) {
    filePath = resolve(filePath, 'index.html');
    info = await stat(filePath).catch(() => null);
  }
  if (!info?.isFile()) {
    if (extname(decodedPath)) {
      sendJson(res, 404, { error: 'Not found.' });
      return;
    }
    filePath = resolve(root, 'index.html');
    info = await stat(filePath).catch(() => null);
  }
  if (!info?.isFile()) {
    sendJson(res, 503, { error: 'The frontend build is missing.' });
    return;
  }

  const isAsset = decodedPath.startsWith('/assets/');
  const isYoutubeSetup = decodedPath === '/moments_youtube_setup.ipynb';
  res.writeHead(200, {
    'content-type': isYoutubeSetup ? 'application/x-ipynb+json; charset=utf-8' : mimeTypes.get(extname(filePath).toLowerCase()) || 'application/octet-stream',
    'content-length': info.size,
    'cache-control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(filePath).on('error', (error) => {
    console.error('Static file read failed:', error.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'Could not read the frontend asset.' });
    else res.destroy(error);
  }).pipe(res);
}

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');

const server = createServer((req, res) => {
  const rawUrl = req.url || '/';
  const queryAt = rawUrl.indexOf('?');
  const pathname = queryAt < 0 ? rawUrl : rawUrl.slice(0, queryAt);

  if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: true }));
    return;
  }
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    proxyApi(req, res);
    return;
  }
  void serveStatic(req, res, pathname).catch((error) => {
    console.error('Static request failed:', error.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'Could not serve the frontend.' });
    else res.destroy(error);
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`Moments web service listening on 0.0.0.0:${port}; API proxy: ${apiOrigin.origin}`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
