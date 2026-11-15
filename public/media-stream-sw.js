const PART_SIZE = 16 * 1024 * 1024;
const sessions = new Map();
const pendingSessions = new Map();

function validMedia(media) {
  return Boolean(
    media && media.key && Number.isSafeInteger(media.bytes) && media.bytes > 0 &&
    Number.isInteger(media.parts) && media.parts === Math.ceil(media.bytes / PART_SIZE),
  );
}

function createSession(media, token, clientId) {
  return { ...media, token, clientId, completed: new Set(), cache: new Map(), pending: new Map() };
}

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('message', (event) => {
  const message = event.data;
  if (!message || typeof message.token !== 'string') return;

  if (message.type === 'register-media') {
    const media = message.media;
    if (!validMedia(media)) {
      event.ports[0]?.postMessage({ ok: false });
      return;
    }
    sessions.set(message.token, createSession(media, message.token, event.source?.id));
    event.ports[0]?.postMessage({ ok: true });
  } else if (message.type === 'remove-media') {
    const session = sessions.get(message.token);
    session?.cache.clear();
    sessions.delete(message.token);
    event.ports[0]?.postMessage({ ok: true });
  }
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  const prefix = '/__moments_media/';
  if (url.origin !== self.location.origin || !url.pathname.startsWith(prefix)) return;
  event.respondWith(handleMediaRequest(event.request, url.pathname.slice(prefix.length), event.clientId));
});

function getSession(token, clientId) {
  const current = sessions.get(token);
  if (current) return Promise.resolve(current);
  let pending = pendingSessions.get(token);
  if (!pending) {
    pending = (async () => {
      const client = clientId ? await self.clients.get(clientId) : null;
      if (!client) throw new Error('Media session expired');
      const media = await new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timer = setTimeout(() => {
          channel.port1.close();
          reject(new Error('Media session expired'));
        }, 10_000);
        channel.port1.onmessage = (event) => {
          clearTimeout(timer);
          channel.port1.close();
          if (event.data?.type !== 'media-session' || !validMedia(event.data.media)) reject(new Error('Media session expired'));
          else resolve(event.data.media);
        };
        client.postMessage({ type: 'provide-media-session', token }, [channel.port2]);
      });
      const session = createSession(media, token, clientId);
      sessions.set(token, session);
      return session;
    })().finally(() => pendingSessions.delete(token));
    pendingSessions.set(token, pending);
  }
  return pending;
}

function notify(session, part, phase) {
  if (!session.clientId) return;
  const completedBytes = [...session.completed].reduce(
    (sum, index) => sum + Math.min(PART_SIZE, session.bytes - index * PART_SIZE),
    0,
  );
  const progress = {
    completedParts: session.completed.size,
    totalParts: session.parts,
    currentPart: part + 1,
    fraction: Math.min(1, completedBytes / session.bytes),
    phase,
  };
  void self.clients.get(session.clientId).then((client) => {
    client?.postMessage({ type: 'media-progress', token: session.token, progress });
  });
}

async function decryptPart(session, part) {
  const headers = new Headers();
  if (session.access?.type === 'share' && session.access.access) headers.set('x-share-access', session.access.access);
  const excluded = [];
  const url = session.access?.type === 'share'
    ? `/api/public/shares/${encodeURIComponent(session.access.shareId)}/blob/${encodeURIComponent(session.id)}/orig/${part}`
    : `/api/items/${encodeURIComponent(session.id)}/blob/orig/${part}`;

  for (;;) {
    const requestHeaders = new Headers(headers);
    if (excluded.length) requestHeaders.set('x-exclude-replicas', excluded.join(','));
    notify(session, part, 'downloading');
    const response = await fetch(url, { headers: requestHeaders, credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Could not load video data (${response.status})`);
    const replica = response.headers.get('x-replica');
    const encrypted = new Uint8Array(await response.arrayBuffer());
    if (encrypted.byteLength < 28) throw new Error('Video data is incomplete');
    const iv = encrypted.subarray(0, 12);
    const ciphertext = encrypted.subarray(12);

    notify(session, part, 'decrypting');
    try {
      let clear;
      try {
        clear = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(`orig:${part}`) },
          session.key,
          ciphertext,
        );
      } catch {
        // Support older items encrypted before per-part AAD was added.
        clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, session.key, ciphertext);
      }
      const bytes = new Uint8Array(clear);
      session.completed.add(part);
      session.cache.set(part, bytes);
      while (session.cache.size > 2) session.cache.delete(session.cache.keys().next().value);
      notify(session, part, 'decrypting');
      return bytes;
    } catch (error) {
      if (!replica || excluded.length >= 5) throw error;
      excluded.push(replica);
      if (session.access?.type !== 'share') {
        void fetch(`/api/items/${encodeURIComponent(session.id)}/corrupt`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'x-moments': '1', 'content-type': 'application/json' },
          body: JSON.stringify({ variant: 'orig', part, replica }),
        }).catch(() => {});
      }
    }
  }
}

function getPart(session, part) {
  const cached = session.cache.get(part);
  if (cached) {
    session.cache.delete(part);
    session.cache.set(part, cached);
    return Promise.resolve(cached);
  }
  let pending = session.pending.get(part);
  if (!pending) {
    pending = decryptPart(session, part).finally(() => session.pending.delete(part));
    session.pending.set(part, pending);
  }
  return pending;
}

function parseRange(value, size) {
  if (!value) return { start: 0, end: size - 1, partial: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return null;
  return { start, end: Math.min(end, size - 1), partial: true };
}

async function handleMediaRequest(request, token, clientId) {
  let session;
  try {
    session = await getSession(token, clientId);
  } catch {
    return new Response('Media session expired', { status: 404 });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });

  const range = parseRange(request.headers.get('range'), session.bytes);
  if (!range) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${session.bytes}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' },
    });
  }

  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Type': session.mimeType || 'application/octet-stream',
    'Content-Length': String(range.end - range.start + 1),
  });
  if (range.partial) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${session.bytes}`);
  if (request.method === 'HEAD') return new Response(null, { status: range.partial ? 206 : 200, headers });

  let position = range.start;
  const body = new ReadableStream({
    async pull(controller) {
      if (position > range.end) {
        controller.close();
        return;
      }
      try {
        const part = Math.floor(position / PART_SIZE);
        const partStart = part * PART_SIZE;
        // Read one part ahead so the next 16 MB is downloading while this one plays.
        const ahead = part + 1;
        if (ahead < session.parts && ahead * PART_SIZE <= range.end && !session.cache.has(ahead)) {
          void getPart(session, ahead).catch(() => {});
        }
        const bytes = await getPart(session, part);
        const from = position - partStart;
        const to = Math.min(bytes.byteLength, range.end - partStart + 1);
        if (from >= to) throw new Error('Video chunk is shorter than expected');
        controller.enqueue(bytes.subarray(from, to));
        position = partStart + to;
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {},
  });
  return new Response(body, { status: range.partial ? 206 : 200, headers });
}
