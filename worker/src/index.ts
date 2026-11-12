import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from './env';
import { requireAppHeader, type App } from './lib';
import { maintenanceRound, purgeStatements } from './storage';
import { account } from './routes/account';
import { items } from './routes/items';
import { albums } from './routes/albums';
import { publicShares, shares } from './routes/shares';
import { publish } from './routes/publish';
import { admin } from './routes/admin';
import { apiV1 } from './routes/api_v1';
import { automations } from './routes/automations';
import { secrets } from './routes/secrets';
import { secureDocuments } from './routes/secureDocuments';

const api = new Hono<App>();
api.use('*', requireAppHeader);
api.get('/health', (c) => c.json({ ok: true, storage: c.env.STORAGE_PROVIDER }));
api.route('/', account);
api.route('/', publicShares);
api.route('/', shares);
api.route('/', items);
api.route('/', albums);
api.route('/', publish);
api.route('/', admin);
api.route('/', apiV1);
api.route('/', automations);
api.route('/', secrets);
api.route('/', secureDocuments);

const app = new Hono<App>();
app.route('/api', api);
app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.text('Not found', 404)));
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'Something went wrong' }, 500);
});

const TRASH_DAYS = 30;

export default {
  fetch: app.fetch,

  /** Every 5 minutes: empty old trash, drop abandoned uploads and expired sessions, keep storage copies healthy. */
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const t = Date.now();
    await env.DB.prepare(
      `UPDATE automation_jobs SET status = 'queued', resume = 1, runner_id = NULL, stage = 'Runner restarted; resuming', heartbeat_at = NULL, updated_at = ?
       WHERE status = 'running' AND heartbeat_at < ?`,
    ).bind(t, t - 10 * 60_000).run();
    const secureVaultTables = await env.DB.prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('secrets', 'secret_versions')`,
    ).all<{ name: string }>();
    if (secureVaultTables.results.length === 2) {
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM secret_versions WHERE secret_id IN (SELECT id FROM secrets WHERE deleted_at IS NOT NULL AND deleted_at < ?)`)
          .bind(t - TRASH_DAYS * 86_400_000),
        env.DB.prepare(`DELETE FROM secrets WHERE deleted_at IS NOT NULL AND deleted_at < ?`)
          .bind(t - TRASH_DAYS * 86_400_000),
      ]);
    }
    const stale = await env.DB.prepare(
      `SELECT id FROM items WHERE (deleted_at IS NOT NULL AND deleted_at < ?) OR (status = 'uploading' AND created_at < ?) LIMIT 500`,
    )
      .bind(t - TRASH_DAYS * 86_400_000, t - 2 * 86_400_000)
      .all<{ id: string }>();
    const ids = stale.results.map((r) => r.id);
    if (ids.length) {
      const marks = ids.map(() => '?').join(',');
      await env.DB.batch([
        ...purgeStatements(env, ids),
        env.DB.prepare(`DELETE FROM album_items WHERE item_id IN (${marks})`).bind(...ids),
        env.DB.prepare(`DELETE FROM share_items WHERE item_id IN (${marks})`).bind(...ids),
        env.DB.prepare(`DELETE FROM items WHERE id IN (${marks})`).bind(...ids),
      ]);
    }
    await env.DB.prepare(`DELETE FROM sessions WHERE expires_at < ?`).bind(t).run();
    // Keeps every account in sync: confirm new copies, re-create missing or corrupt ones.
    ctx.waitUntil(maintenanceRound(env));
  },
} satisfies ExportedHandler<Env>;
