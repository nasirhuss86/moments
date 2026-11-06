import { Hono } from 'hono';
import { body, fail, newId, now, requireAuth, str, type App, type Ctx } from '../lib';
import { InternetArchiveProvider, loadAccounts, randomId } from '../storage';

const LICENSES: Record<string, string> = {
  'cc0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'cc-by': 'https://creativecommons.org/licenses/by/4.0/',
  'cc-by-sa': 'https://creativecommons.org/licenses/by-sa/4.0/',
  'cc-by-nc': 'https://creativecommons.org/licenses/by-nc/4.0/',
  'all-rights-reserved': '',
};

const MAX_FILE_BYTES = 95 * 1024 * 1024;

interface PubRow {
  id: string;
  owner_id: string;
  album_id: string | null;
  identifier: string;
  title: string;
  meta: string;
  status: string;
  file_count: number;
  created_at: number;
}

const pubJson = (p: PubRow) => ({
  id: p.id,
  albumId: p.album_id,
  identifier: p.identifier,
  title: p.title,
  status: p.status,
  fileCount: p.file_count,
  createdAt: p.created_at,
  url: `https://archive.org/details/${p.identifier}`,
});

async function own(c: Ctx, id: string) {
  const p = await c.env.DB.prepare(`SELECT * FROM publications WHERE id = ? AND owner_id = ?`).bind(id, c.get('userId')).first<PubRow>();
  if (!p) fail(404, 'Publication not found');
  return p!;
}

/**
 * Publish to Internet Archive: the user deliberately makes an album public.
 * The browser decrypts the originals and sends plaintext here, which goes into
 * a new, public, searchable archive.org item.
 */
export const publish = new Hono<App>();
publish.use('/publish', requireAuth);
publish.use('/publish/*', requireAuth);

publish.get('/publish', async (c) => {
  const rows = await c.env.DB.prepare(`SELECT * FROM publications WHERE owner_id = ? ORDER BY created_at DESC`).bind(c.get('userId')).all<PubRow>();
  return c.json({ publications: rows.results.map(pubJson) });
});

publish.post('/publish', async (c) => {
  if (!(await loadAccounts(c.env)).some((a) => a.provider === 'internet-archive')) fail(503, 'Publishing isn’t set up on this server');
  const b = await body<{ albumId?: string; title: string; description?: string; license: string; creator: string }>(c);
  const title = str(b.title, 'title', 200).trim();
  if (!(b.license in LICENSES)) fail(400, 'Unknown license');
  const slug = title
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const identifier = `moments-${slug || 'album'}-${randomId(8)}`;
  const meta: Record<string, string> = {
    mediatype: 'image',
    collection: c.env.IA_PUBLISH_COLLECTION,
    title,
    creator: str(b.creator, 'creator', 120),
    subject: 'photos;Moments',
    date: new Date().toISOString().slice(0, 10),
  };
  if (b.description?.trim()) meta.description = b.description.trim().slice(0, 5000);
  if (LICENSES[b.license]) meta.licenseurl = LICENSES[b.license];
  const id = newId('p');
  await c.env.DB.prepare(`INSERT INTO publications (id, owner_id, album_id, identifier, title, meta, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'uploading', ?)`)
    .bind(id, c.get('userId'), b.albumId ?? null, identifier, title, JSON.stringify(meta), now())
    .run();
  return c.json({ id, identifier, url: `https://archive.org/details/${identifier}` });
});

/** Uploads one plaintext file. The first file creates the item with its metadata, so send it before the others. */
publish.put('/publish/:id/files', async (c) => {
  const p = await own(c, c.req.param('id'));
  if (p.status !== 'uploading') fail(409, 'Publication is closed');
  const name = str(c.req.query('name'), 'name', 200).replace(/[\\/:*?"<>|]+/g, '_');
  if (Number(c.req.header('content-length') || 0) > MAX_FILE_BYTES) fail(413, 'File too large to publish (95 MB max)');
  const data = await c.req.arrayBuffer();
  const first = p.file_count === 0;
  const ia = (await loadAccounts(c.env)).find((a) => a.provider === 'internet-archive' && a.accessKey && a.secret);
  if (!ia) fail(503, 'Publishing isn’t set up on this server');
  try {
    await new InternetArchiveProvider(ia!.accessKey!, ia!.secret!, ia!.collection, 0).publishFile(p.identifier, name, data, c.req.header('content-type') ?? '', first ? JSON.parse(p.meta) : null);
  } catch (e) {
    fail(503, (e as Error).message);
  }
  await c.env.DB.prepare(`UPDATE publications SET file_count = file_count + 1 WHERE id = ?`).bind(p.id).run();
  return c.json({ ok: true });
});

publish.post('/publish/:id/complete', async (c) => {
  const p = await own(c, c.req.param('id'));
  const { failed } = await body<{ failed?: boolean }>(c);
  await c.env.DB.prepare(`UPDATE publications SET status = ? WHERE id = ?`).bind(failed ? 'failed' : 'published', p.id).run();
  return c.json(pubJson({ ...p, status: failed ? 'failed' : 'published' }));
});
