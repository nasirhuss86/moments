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
import { cloud } from './routes/cloud';
import { drops, publicDrops, sweepDrops } from './routes/drops';
import { pruneNotifications } from './notifications';
import { sweepWebhooks, webhooks } from './webhooks';
import { pruneStepUps, STEP_UP_CODE } from './stepup';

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
api.route('/', cloud);
api.route('/', publicDrops);
api.route('/', drops);
api.route('/', webhooks);

const app = new Hono<App>();
app.route('/api', api);
app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found' }, 404) : c.text('Not found', 404)));
app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message, ...(err.cause === STEP_UP_CODE ? { code: STEP_UP_CODE } : {}) }, err.status);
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
    const cloudTables = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('cloud_transfers', 'cloud_transfer_files', 'cloud_runner_slots', 'cloud_oauth_states')`).all<{ name: string }>();
    if (cloudTables.results.length === 4) {
      // Abandoned OAuth attempts (user closed the consent tab) hold a sealed PKCE verifier.
      await env.DB.prepare('DELETE FROM cloud_oauth_states WHERE expires_at < ?').bind(t).run();
      const stale = await env.DB.prepare(`SELECT id FROM cloud_transfers WHERE status = 'running' AND heartbeat_at < ?`)
        .bind(t - 10 * 60_000).all<{ id: string }>();
      const ids = stale.results.map((row) => row.id);
      if (ids.length) {
        const marks = ids.map(() => '?').join(',');
        await env.DB.batch([
          env.DB.prepare(`UPDATE cloud_transfers SET status = 'queued', runner_id = NULL, runner_slot = NULL, heartbeat_at = NULL, updated_at = ? WHERE id IN (${marks})`).bind(t, ...ids),
          env.DB.prepare(`UPDATE cloud_transfer_files SET status = 'queued', updated_at = ? WHERE transfer_id IN (${marks}) AND status = 'in_progress'`).bind(t, ...ids),
          env.DB.prepare(`UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL WHERE transfer_id IN (${marks})`).bind(...ids),
        ]);
      }
      // A slot whose transfer was deleted (account or connection removal) or already left
      // 'running' would otherwise block one of the two runner slots forever.
      await env.DB.prepare(
        `UPDATE cloud_runner_slots SET transfer_id = NULL, runner_id = NULL, claimed_at = NULL
         WHERE transfer_id IS NOT NULL AND claimed_at < ?
           AND NOT EXISTS (SELECT 1 FROM cloud_transfers t WHERE t.id = cloud_runner_slots.transfer_id AND t.status = 'running')`,
      ).bind(t - 10 * 60_000).run();
    }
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
    const hasDevices = await env.DB.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'device_sessions'`).first();
    // Expired or revoked device sessions are kept a week for the security log, then removed.
    if (hasDevices) await env.DB.prepare(`DELETE FROM device_sessions WHERE expires_at < ? OR (revoked = 1 AND last_used_at < ?)`).bind(t, t - 7 * 86_400_000).run();
    // Keeps every account in sync: confirm new copies, re-create missing or corrupt ones.
    await sweepDrops(env);
    await sweepWebhooks(env, _event.cron === '17 3 * * *');
    if (_event.cron === '17 3 * * *') {
      const hasNotifications = await env.DB.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'notifications'`).first();
      if (hasNotifications) await pruneNotifications(env).run();
      const hasStepUps = await env.DB.prepare(`SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'step_up_tokens'`).first();
      if (hasStepUps) await pruneStepUps(env).run();
    }
    // Relocation scans every replica row: once an hour (the run in the first 5 minutes), not every 5 minutes.
    ctx.waitUntil(maintenanceRound(env, { relocate: new Date(t).getUTCMinutes() < 5 }));
  },
} satisfies ExportedHandler<Env>;
