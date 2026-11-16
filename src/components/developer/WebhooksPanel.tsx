import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Copy, Loader2, Pencil, Plus, Send, Trash2 } from '../ui/icons';
import { Button } from '../ui/Button';
import { ConfirmDialog, Field } from '../ui/Dialogs';
import { useUi } from '../../stores/ui';
import { cn } from '../../utils/format';
import {
  createWebhook, deleteWebhook, listDeliveries, listWebhooks, testWebhook, updateWebhook, VERIFY_SNIPPET, WEBHOOK_EVENT_LABELS,
  type Webhook, type WebhookDelivery, type WebhookEvent,
} from '../../services/webhooks';

const ALL_EVENTS = Object.keys(WEBHOOK_EVENT_LABELS) as WebhookEvent[];
const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      /* clipboard blocked */
    }
  };
  return { copied, copy };
}

/** URL + event picker, used to create and to edit a webhook. */
function WebhookForm({ initial, busy, submitLabel, onSubmit, onCancel }: {
  initial?: { url: string; events: WebhookEvent[] }; busy: boolean; submitLabel: string;
  onSubmit: (url: string, events: WebhookEvent[]) => void; onCancel: () => void;
}) {
  const [url, setUrl] = useState(initial?.url ?? '');
  const [events, setEvents] = useState<WebhookEvent[]>(initial?.events ?? ALL_EVENTS);
  const toggle = (e: WebhookEvent) => setEvents((all) => (all.includes(e) ? all.filter((x) => x !== e) : [...all, e]));
  return (
    <form className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-surface p-4 sm:p-5" onSubmit={(e) => { e.preventDefault(); onSubmit(url.trim(), events); }}>
      <Field label="Payload URL">
        <input type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/moments-webhook" className="input" autoComplete="off" spellCheck={false} />
      </Field>
      <fieldset>
        <legend className="mb-2 text-[13px] font-semibold text-muted">Events</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {ALL_EVENTS.map((e) => (
            <label key={e} className="flex items-start gap-2.5 text-[13.5px] text-fg">
              <input type="checkbox" checked={events.includes(e)} onChange={() => toggle(e)} className="mt-0.5 size-4 accent-[var(--primary)]" />
              <span>{WEBHOOK_EVENT_LABELS[e]}<span className="block font-mono text-[11.5px] text-muted">{e}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" onClick={onCancel}>Cancel</Button>
        <Button size="sm" type="submit" variant="primary" disabled={busy || !url.trim() || !events.length} icon={busy ? Loader2 : undefined} className={busy ? '[&_svg]:animate-spin' : ''}>{submitLabel}</Button>
      </div>
    </form>
  );
}

function StatusBadge({ hook }: { hook: Webhook }) {
  const [label, tone] = !hook.active ? ['Off', 'bg-red-500/10 text-red-500'] : hook.failureCount ? [`Failing (${hook.failureCount})`, 'bg-amber-500/15 text-amber-700 dark:text-amber-300'] : ['Active', 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'];
  return <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold uppercase', tone)}>{label}</span>;
}

function Deliveries({ hookId, refreshKey }: { hookId: string; refreshKey: number }) {
  const [rows, setRows] = useState<WebhookDelivery[] | null>(null);
  useEffect(() => {
    let alive = true;
    void listDeliveries(hookId).then((r) => alive && setRows(r.deliveries)).catch(() => alive && setRows([]));
    return () => { alive = false; };
  }, [hookId, refreshKey]);
  if (!rows) return <p className="px-1 py-3 text-xs text-muted">Loading deliveries…</p>;
  if (!rows.length) return <p className="px-1 py-3 text-xs text-muted">No deliveries yet. Use “Send test” to try it.</p>;
  return (
    <ul className="mt-2 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] text-xs">
      {rows.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
          <span className={cn('size-2 shrink-0 rounded-full', d.status === 'ok' ? 'bg-emerald-500' : d.status === 'failed' ? 'bg-red-500' : 'bg-amber-500')} aria-hidden />
          <span className="font-mono text-fg">{d.event}</span>
          <span className="text-muted">{d.responseCode ?? '—'}</span>
          <span className="text-muted">{d.status === 'retrying' && d.nextAttemptAt ? `retry ${when(d.nextAttemptAt)}` : d.status}{d.attempts > 1 ? ` · ${d.attempts} attempts` : ''}</span>
          {d.error && <span className="text-red-500">{d.error}</span>}
          <span className="ml-auto text-muted">{when(d.createdAt)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Settings → Developer → Webhooks: signed POSTs to the user's own server, Discord, Slack, Home Assistant… */
export function WebhooksPanel() {
  const toast = useUi((s) => s.toast);
  const { copied, copy } = useCopy();
  const [hooks, setHooks] = useState<Webhook[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [testing, setTesting] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Webhook | null>(null);

  const refresh = useCallback(() => listWebhooks().then((r) => setHooks(r.webhooks)).catch(() => setHooks([])), []);
  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const test = async (hook: Webhook) => {
    setTesting(hook.id);
    try {
      const { delivery } = await testWebhook(hook.id);
      toast(delivery?.status === 'ok' ? `Test delivered (${delivery.responseCode})` : `Test failed: ${delivery?.error ?? 'unknown error'}`);
      setOpen(hook.id);
      setRefreshKey((k) => k + 1);
      await refresh();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-fg">Webhooks</h3>
          <p className="mt-1 max-w-xl text-xs text-muted sm:text-sm">
            Moments sends a signed POST to your URL when something happens. Your library is end-to-end encrypted, so payloads contain only IDs, counts and timestamps, never titles, names or captions.
          </p>
        </div>
        {!creating && !secret && <Button variant="primary" size="sm" icon={Plus} onClick={() => setCreating(true)}>Add webhook</Button>}
      </div>

      {secret && (
        <div className="flex flex-col gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-fg"><AlertCircle size={16} className="text-amber-600" /> Copy your signing secret now</p>
          <p className="text-xs text-muted">Use it to check the X-Moments-Signature header. You won’t be able to see it again.</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-black/5 px-3 py-2 font-mono text-xs text-fg dark:bg-white/5">{secret}</code>
            <Button size="sm" icon={copied === 'secret' ? Check : Copy} onClick={() => void copy('secret', secret)}>{copied === 'secret' ? 'Copied' : 'Copy'}</Button>
          </div>
          <div className="flex justify-end"><Button size="sm" variant="primary" onClick={() => setSecret(null)}>Done</Button></div>
        </div>
      )}

      {creating && (
        <WebhookForm
          busy={busy}
          submitLabel="Create webhook"
          onCancel={() => setCreating(false)}
          onSubmit={(url, events) => void run(async () => {
            const created = await createWebhook(url, events);
            setSecret(created.secret);
            setCreating(false);
          })}
        />
      )}

      {hooks === null ? (
        <p className="p-8 text-center text-sm text-muted">Loading webhooks…</p>
      ) : hooks.length === 0 && !creating ? (
        <p className="rounded-2xl border border-[var(--border)] p-8 text-center text-sm text-muted">No webhooks yet. Add one to connect Moments to Discord, Slack, Home Assistant or your own server.</p>
      ) : (
        <ul className="grid gap-3">
          {hooks.map((h) => (
            <li key={h.id} className="rounded-2xl border border-[var(--border)] bg-surface p-4">
              {editing === h.id ? (
                <WebhookForm
                  initial={h}
                  busy={busy}
                  submitLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={(url, events) => void run(async () => { await updateWebhook(h.id, { url, events }); setEditing(null); })}
                />
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-fg" title={h.url}>{h.url}</span>
                    <StatusBadge hook={h} />
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {h.events.length === ALL_EVENTS.length ? 'All events' : h.events.join(', ')}
                    {h.lastDelivery ? ` · last ${h.lastDelivery.status}${h.lastDelivery.responseCode ? ` (${h.lastDelivery.responseCode})` : ''} ${when(h.lastDelivery.at)}` : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button size="sm" icon={testing === h.id ? Loader2 : Send} disabled={testing === h.id} className={testing === h.id ? '[&_svg]:animate-spin' : ''} onClick={() => void test(h)}>Send test</Button>
                    <Button size="sm" onClick={() => setOpen(open === h.id ? null : h.id)}>{open === h.id ? 'Hide deliveries' : 'Recent deliveries'}</Button>
                    <Button size="sm" icon={Pencil} onClick={() => setEditing(h.id)}>Edit</Button>
                    <Button size="sm" disabled={busy} onClick={() => void run(() => updateWebhook(h.id, { active: !h.active }))}>{h.active ? 'Turn off' : 'Turn on'}</Button>
                    <Button size="sm" icon={Trash2} className="text-red-500 hover:bg-red-500/10" onClick={() => setConfirmDelete(h)}>Delete</Button>
                  </div>
                  {open === h.id && <Deliveries hookId={h.id} refreshKey={refreshKey} />}
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      <details className="rounded-2xl border border-[var(--border)] p-4 text-xs text-muted">
        <summary className="cursor-pointer text-sm font-semibold text-fg">How to verify a delivery</summary>
        <div className="mt-3 flex flex-col gap-2">
          <p>
            Each request has <code>X-Moments-Event</code>, <code>X-Moments-Delivery</code>, <code>X-Moments-Timestamp</code> (Unix seconds) and{' '}
            <code>X-Moments-Signature: sha256=…</code>, an HMAC-SHA256 of <code>timestamp + "." + rawBody</code> with your secret. Reject timestamps more than 5 minutes old.
          </p>
          <p>Only HTTPS URLs on public hosts are allowed and redirects aren’t followed. Each request times out after 5 seconds. Failed deliveries are retried after about 1, 5 and 30 minutes. After 20 failures in a row the webhook turns itself off and you get a notification.</p>
          <div className="relative">
            <pre className="overflow-x-auto rounded-xl bg-black/5 p-3 font-mono text-[11.5px] leading-relaxed text-fg dark:bg-white/5">{VERIFY_SNIPPET}</pre>
            <Button size="sm" className="absolute right-2 top-2" icon={copied === 'snippet' ? Check : Copy} onClick={() => void copy('snippet', VERIFY_SNIPPET)}>{copied === 'snippet' ? 'Copied' : 'Copy'}</Button>
          </div>
        </div>
      </details>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => { const h = confirmDelete; setConfirmDelete(null); if (h) void run(() => deleteWebhook(h.id)); }}
        title="Delete this webhook?"
        description="Moments stops sending events to this URL and its delivery history is removed."
        confirmLabel="Delete"
        danger
      />
    </div>
  );
}
