import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Database,
  HardDrive,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import { del, get, patch, post, put } from '../services/api';
import { useSession } from '../stores/session';
import { useUi } from '../stores/ui';
import { cn, formatBytes, formatDate, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Dialogs';
import { Avatar, EmptyState, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';

interface Overview {
  users: number;
  items: number;
  bytes: number;
  chunks: number;
  accounts: { total: number; enabled: number };
  health: { full: number; degraded: number; lost: number; processing: number };
  queue: { pending: number; corrupt: number; purge: number };
  settings: { minCopies: number; maxFilesPerItem: number; maxBytesPerItem: number };
  canAddTestStorage: boolean;
}

interface StorageAccount {
  id: string;
  label: string;
  provider: 'internet-archive' | 'r2';
  accessKey: string | null;
  collection: string | null;
  screenname: string | null;
  enabled: boolean;
  status: string;
  lastError: string | null;
  lastCheckedAt: number | null;
  createdAt: number;
  copies: number;
  pending: number;
  corrupt: number;
  bytes: number;
  containers: number;
  openContainer: string | null;
  openFiles: number;
}

interface AdminUser {
  id: string;
  username: string;
  isAdmin: boolean;
  createdAt: number;
  items: number;
  bytes: number;
  lastSeen: number | null;
}

const iso = (t: number) => new Date(t).toISOString();

function Stat({ icon: Icon, label, value, sub, tone = 'default' }: { icon: typeof Users; label: string; value: ReactNode; sub?: ReactNode; tone?: 'default' | 'good' | 'warn' | 'bad' }) {
  const tones = {
    default: 'bg-primary-soft text-primary',
    good: 'bg-[#e4f6ee] text-[#16a06b] dark:bg-[#16a06b]/15 dark:text-[#5ad6a2]',
    warn: 'bg-[#fff2df] text-[#d9822b] dark:bg-[#d9822b]/15 dark:text-[#f5b56b]',
    bad: 'bg-danger/10 text-danger',
  };
  return (
    <div className="rounded-[20px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)]">
      <span className={cn('flex size-9 items-center justify-center rounded-[11px]', tones[tone])}>
        <Icon size={18} />
      </span>
      <p className="mt-3 text-[24px] font-extrabold tabular-nums tracking-[-0.03em] text-fg">{value}</p>
      <p className="text-[13px] font-semibold text-fg">{label}</p>
      {sub && <p className="mt-0.5 text-[12px] text-muted">{sub}</p>}
    </div>
  );
}

function AccountSheet({ open, onClose, onSaved, editing, canTest }: { open: boolean; onClose: () => void; onSaved: () => void; editing: StorageAccount | null; canTest: boolean }) {
  const [label, setLabel] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [collection, setCollection] = useState('');
  const [test, setTest] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLabel(editing?.label ?? '');
    setAccessKey('');
    setSecretKey('');
    setCollection(editing?.collection ?? '');
    setTest(false);
    setError(null);
  }, [open, editing]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (editing) {
        await patch(`/admin/accounts/${editing.id}`, { label, collection: collection || undefined, ...(accessKey || secretKey ? { accessKey, secretKey } : {}) });
      } else {
        await post('/admin/accounts', test ? { label, provider: 'r2' } : { label, accessKey, secretKey, collection: collection || undefined });
      }
      onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title={editing ? `Edit “${editing.label}”` : 'Add storage account'}
      description={editing ? 'Leave the keys empty to keep the current ones.' : 'Every new upload is written to all enabled accounts. Existing files are copied over automatically.'}
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="lg" disabled={busy || !label.trim() || (!editing && !test && (!accessKey || !secretKey))} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void save()}>
            {busy ? <Loader2 size={17} className="animate-spin" /> : editing ? 'Save' : 'Check keys & add'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Field label="Name">
          <input data-autofocus className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Backup 2" maxLength={60} />
        </Field>
        {canTest && !editing && (
          <label className="flex items-center gap-2.5 text-[13.5px] text-fg">
            <input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} className="size-4 accent-[#4938f5]" />
            Local test storage (development server only)
          </label>
        )}
        {!test && (
          <>
            <Field label="S3 access key">
              <input className="input font-mono text-[14px]" value={accessKey} onChange={(e) => setAccessKey(e.target.value.trim())} autoComplete="off" spellCheck={false} placeholder={editing?.accessKey ?? ''} />
            </Field>
            <Field label="S3 secret key">
              <input className="input font-mono text-[14px]" type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value.trim())} autoComplete="new-password" spellCheck={false} />
            </Field>
            <Field label="Collection (optional)">
              <input className="input" value={collection} onChange={(e) => setCollection(e.target.value.trim())} placeholder="opensource_media" />
            </Field>
            <p className="text-[12.5px] leading-relaxed text-muted">
              Keys come from the account’s S3 API keys page on archive.org. They’re checked before saving and stored encrypted on the server; nobody can read them back.
            </p>
          </>
        )}
        {error && <p className="text-[13px] font-medium text-danger">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

function RemoveSheet({ account, onClose, onDone }: { account: StorageAccount | null; onClose: () => void; onDone: () => void }) {
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDeleteFiles(false);
    setError(null);
  }, [account]);

  const remove = async (force = false) => {
    if (!account) return;
    setBusy(true);
    setError(null);
    try {
      await del(`/admin/accounts/${account.id}?deleteFiles=${deleteFiles ? 1 : 0}${force ? '&force=1' : ''}`);
      onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet
      open={Boolean(account)}
      onClose={onClose}
      size="sm"
      title={`Remove “${account?.label}”?`}
      description="New uploads stop going here. Files that only exist on this account would be lost, so removal is refused until another account has a copy."
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" size="lg" disabled={busy} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void remove()}>
            Remove account
          </Button>
        </>
      }
    >
      <label className="flex cursor-pointer gap-3 rounded-2xl bg-surface-2 p-3.5 text-[13.5px] leading-snug text-fg">
        <input type="checkbox" checked={deleteFiles} onChange={(e) => setDeleteFiles(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[#4938f5]" />
        <span>
          <b>Also delete its copies</b> from that storage account. Leave this off to keep the files there untouched.
        </span>
      </label>
      {error && (
        <div className="mt-4 rounded-2xl bg-danger/10 p-3.5 text-[13px] text-danger">
          <p className="font-medium">{error}</p>
          {/only copy/.test(error) && (
            <button type="button" onClick={() => void remove(true)} className="mt-2 font-semibold underline">
              Remove anyway (those files will be lost)
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}


function AdminLoginView({ onLoginSuccess }: { onLoginSuccess: (username: string) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await post<{ ok: boolean; username: string }>('/admin/auth/login', {
        username: username.trim(),
        password,
      });
      onLoginSuccess(res.username);
    } catch (err) {
      setError((err as Error).message || 'Invalid admin username or password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-[28px] bg-surface/95 dark:bg-[#161622]/95 p-7 backdrop-blur-2xl border border-[var(--border)] shadow-[0_24px_60px_-15px_rgba(0,0,0,0.35)] flex flex-col gap-5 select-none">
        
        <div className="flex flex-col items-center text-center gap-2">
          <div className="size-14 rounded-2xl bg-gradient-to-tr from-primary to-violet-600 text-white flex items-center justify-center shadow-lg shadow-primary/30">
            <Lock size={26} />
          </div>
          <h2 className="text-xl font-bold tracking-tight text-fg mt-1">Moments Admin Portal</h2>
          <p className="text-xs text-muted max-w-xs">
            Restricted access. Please enter your administrator credentials to proceed.
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-600 dark:text-red-400 font-medium">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
          <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
            Admin Username
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
              className="h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
            Admin Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
          </label>

          <Button
            type="submit"
            variant="primary"
            disabled={loading}
            className="w-full h-11 mt-1 font-semibold"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : 'Sign In as Administrator'}
          </Button>
        </form>

        <p className="text-[11px] text-center text-muted">
          Default initial credentials: <code className="font-mono text-fg">admin</code> / <code className="font-mono text-fg">admin</code>
        </p>

      </div>
    </div>
  );
}

function ChangeCredentialsSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useUi((s) => s.toast);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword || !newUsername || !newPassword) return;
    setSubmitting(true);
    try {
      await post('/admin/auth/credentials', {
        currentPassword,
        newUsername: newUsername.trim(),
        newPassword,
      });
      toast('Admin credentials updated successfully');
      setCurrentPassword('');
      setNewUsername('');
      setNewPassword('');
      onClose();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Change Admin Credentials" size="sm">
      <form onSubmit={handleSubmit} className="flex flex-col gap-3.5 py-2">
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
          Current Password
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
            className="h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
          New Admin Username
          <input
            type="text"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            required
            className="h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg"
          />
        </label>
        <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
          New Admin Password
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            className="h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg"
          />
        </label>
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button variant="ghost" type="button" onClick={onClose}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={submitting}>
            {submitting ? 'Saving…' : 'Update Credentials'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}

export default function Admin() {
  const me = useSession((s) => s.account);
  const toast = useUi((s) => s.toast);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [accounts, setAccounts] = useState<StorageAccount[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [editing, setEditing] = useState<StorageAccount | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StorageAccount | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [maint, setMaint] = useState<string | null>(null);
  const [settings, setSettings] = useState({ minCopies: 1, maxFilesPerItem: 9000, maxGb: 900 });
  const stopRef = useRef(false);
  const [adminAuth, setAdminAuth] = useState<{ checked: boolean; authenticated: boolean; username?: string }>({
    checked: false,
    authenticated: false,
  });
  const [changeCredsOpen, setChangeCredsOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [o, a, u] = await Promise.all([get<Overview>('/admin/overview'), get<{ accounts: StorageAccount[] }>('/admin/accounts'), get<{ users: AdminUser[] }>('/admin/users')]);
      setOverview(o);
      setAccounts(a.accounts);
      setUsers(u.users);
      setSettings((s) => (s.minCopies === 1 && s.maxFilesPerItem === 9000 ? { minCopies: o.settings.minCopies, maxFilesPerItem: o.settings.maxFilesPerItem, maxGb: Math.round(o.settings.maxBytesPerItem / 1e9) } : s));
    } catch (e) {
      if ((e as Error).message?.includes('Admin authentication required')) {
        setAdminAuth({ checked: true, authenticated: false });
      } else {
        toast((e as Error).message);
      }
    }
  }, [toast]);

  useEffect(() => {
    get<{ authenticated: boolean; username?: string }>('/admin/auth/check')
      .then((res) => {
        setAdminAuth({ checked: true, authenticated: Boolean(res.authenticated), username: res.username });
        if (res.authenticated) void load();
      })
      .catch(() => {
        setAdminAuth({ checked: true, authenticated: false });
      });
  }, [load]);

  useEffect(() => {
    if (!adminAuth.authenticated) return;
    const t = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(t);
  }, [load, adminAuth.authenticated]);

  const handleAdminLogout = async () => {
    try {
      await post('/admin/auth/logout');
      setAdminAuth({ checked: true, authenticated: false });
      toast('Signed out of admin dashboard');
    } catch (err) {
      toast((err as Error).message);
    }
  };

  useEffect(
    () => () => {
      stopRef.current = true;
    },
    [],
  );

  if (!adminAuth.checked) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 size={24} className="animate-spin text-muted" />
      </div>
    );
  }

  if (!adminAuth.authenticated) {
    return <AdminLoginView onLoginSuccess={(u) => { setAdminAuth({ checked: true, authenticated: true, username: u }); void load(); }} />;
  }

  /** Runs maintenance steps until everything is in sync (or the page is left). */
  const runMaintenance = async () => {
    stopRef.current = false;
    let repaired = 0;
    try {
      for (let i = 0; i < 200 && !stopRef.current; i++) {
        const r = await post<{ repaired: number; failed: number; remaining: { repair: number; purge: number } }>('/admin/maintenance');
        repaired += r.repaired;
        setMaint(`Syncing copies… ${r.remaining.repair} left`);
        if (!r.remaining.repair && !r.remaining.purge) break;
        if (!r.repaired && r.failed) {
          setMaint(null);
          toast(`${repaired} copies made. Some copies are still processing on storage; try again in a few minutes.`);
          void load();
          return;
        }
      }
      toast(repaired ? `Done: ${pluralize(repaired, 'copy', 'copies')} created` : 'Everything is already in sync');
    } catch (e) {
      toast((e as Error).message);
    }
    setMaint(null);
    void load();
  };

  const verify = async () => {
    setMaint('Checking random copies…');
    try {
      const r = await post<{ checked: number; good: number; bad: number }>('/admin/verify');
      toast(r.checked ? `${r.good}/${r.checked} copies verified${r.bad ? ` · ${r.bad} queued for repair` : ''}` : 'Nothing to check yet');
    } catch (e) {
      toast((e as Error).message);
    }
    setMaint(null);
    void load();
  };

  const testAccount = async (a: StorageAccount) => {
    setTesting(a.id);
    try {
      const r = await post<{ ok: boolean; error: string | null }>(`/admin/accounts/${a.id}/test`);
      toast(r.ok ? `${a.label}: working` : `${a.label}: ${r.error}`);
    } catch (e) {
      toast((e as Error).message);
    }
    setTesting(null);
    void load();
  };

  const toggle = async (a: StorageAccount) => {
    try {
      await patch(`/admin/accounts/${a.id}`, { enabled: !a.enabled });
      toast(a.enabled ? `${a.label} paused` : `${a.label} enabled; catching up on missed files`);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const saveSettings = async () => {
    try {
      await put('/admin/settings', { minCopies: settings.minCopies, maxFilesPerItem: settings.maxFilesPerItem, maxBytesPerItem: settings.maxGb * 1e9 });
      toast('Settings saved');
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const h = overview?.health;
  const total = (h?.full ?? 0) + (h?.degraded ?? 0) + (h?.lost ?? 0);
  const safePct = total ? Math.floor(((h?.full ?? 0) / total) * 100) : 100;
  const enabledCount = overview?.accounts.enabled ?? 0;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Admin"
        subtitle={`System management · Logged in as ${adminAuth.username || 'admin'}`}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="glass"
              icon={KeyRound}
              className="h-9 px-3 text-[13px] lg:h-10 lg:text-sm"
              onClick={() => setChangeCredsOpen(true)}
            >
              Credentials
            </Button>
            <Button
              variant="ghost"
              icon={LogOut}
              className="h-9 px-3 text-[13px] lg:h-10 lg:text-sm text-red-500 hover:bg-red-500/10"
              onClick={handleAdminLogout}
            >
              Sign Out
            </Button>
            <Button
              variant="primary"
              icon={Plus}
              className="h-9 px-4 text-[13px] lg:h-10 lg:text-sm"
              onClick={() => setAdding(true)}
            >
              Add storage
            </Button>
          </div>
        }
      />

      {!overview ? (
        <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-36 rounded-[20px]" />
          ))}
        </div>
      ) : (
        <>
          <section className="mt-7 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              icon={safePct === 100 ? ShieldCheck : h!.lost ? ShieldAlert : Activity}
              tone={h!.lost ? 'bad' : safePct === 100 ? 'good' : 'warn'}
              label={enabledCount > 1 ? `Backed up on all ${enabledCount} accounts` : 'Stored'}
              value={`${safePct}%`}
              sub={h!.lost ? `${h!.lost} chunks have no healthy copy` : h!.degraded ? `${h!.degraded} chunks still syncing` : `${pluralize(overview.chunks, 'chunk')}`}
            />
            <Stat icon={HardDrive} label="Data stored" value={formatBytes(overview.bytes)} sub={`${pluralize(overview.items, 'file')} · ×${Math.max(1, enabledCount)} copies`} />
            <Stat icon={Users} label="Users" value={overview.users} />
            <Stat
              icon={Wrench}
              tone={overview.queue.corrupt ? 'bad' : overview.queue.pending ? 'warn' : 'good'}
              label="Repair queue"
              value={overview.queue.pending + overview.queue.corrupt}
              sub={overview.queue.corrupt ? `${overview.queue.corrupt} corrupt · ${overview.queue.pending} missing` : h!.processing ? `${h!.processing} chunks processing` : 'All copies healthy'}
            />
          </section>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button icon={maint ? Loader2 : RefreshCw} disabled={Boolean(maint)} className={maint ? '[&_svg]:animate-spin' : ''} onClick={() => void runMaintenance()}>
              {maint ?? 'Sync & repair now'}
            </Button>
            <Button icon={CheckCircle2} disabled={Boolean(maint)} onClick={() => void verify()}>
              Verify integrity
            </Button>
            <p className="text-[12.5px] text-muted">Also runs automatically every few minutes.</p>
          </div>

          <section className="mt-10">
            <SectionTitle className="flex items-center gap-2">
              <Database size={16} className="text-primary" /> Storage accounts
            </SectionTitle>
            <p className="mt-1 text-[13px] text-muted">Each upload is written to every enabled account at once. If one loses a file, it’s served from another and copied back.</p>
            <ul className="mt-4 grid gap-3 md:grid-cols-2">
              {accounts.map((a) => {
                const fill = overview.settings.maxFilesPerItem ? Math.min(100, (a.openFiles / overview.settings.maxFilesPerItem) * 100) : 0;
                const syncing = a.pending > 0;
                return (
                  <li key={a.id} className={cn('rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)]', !a.enabled && 'opacity-60')}>
                    <div className="flex items-start gap-3">
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-primary-soft text-primary">
                        <HardDrive size={19} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 truncate text-[15px] font-bold text-fg">
                          {a.label}
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide',
                              !a.enabled
                                ? 'bg-surface-3 text-muted'
                                : a.status === 'error' || a.corrupt
                                  ? 'bg-danger/10 text-danger'
                                  : syncing
                                    ? 'bg-[#fff2df] text-[#a8690a]'
                                    : 'bg-[#e4f6ee] text-[#16a06b]',
                            )}
                          >
                            {!a.enabled ? 'Paused' : a.status === 'error' ? 'Error' : a.corrupt ? 'Repairing' : syncing ? 'Syncing' : 'Healthy'}
                          </span>
                        </p>
                        <p className="truncate text-[12.5px] text-muted">
                          {a.provider === 'r2' ? 'Local test storage' : `${a.screenname ?? 'archive.org'} · ${a.accessKey ?? ''}`}
                          {a.collection ? ` · ${a.collection}` : ''}
                        </p>
                      </div>
                    </div>
                    <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                      {[
                        ['Copies', a.copies.toLocaleString()],
                        ['Stored', formatBytes(a.bytes)],
                        ['Items', a.containers.toLocaleString()],
                      ].map(([k, v]) => (
                        <div key={k} className="rounded-2xl bg-surface-2 px-2 py-2">
                          <dt className="text-[11px] font-semibold text-muted">{k}</dt>
                          <dd className="text-[14.5px] font-bold tabular-nums text-fg">{v}</dd>
                        </div>
                      ))}
                    </dl>
                    {a.openContainer && (
                      <div className="mt-3">
                        <div className="flex justify-between text-[11.5px] text-muted">
                          <span className="truncate font-mono">{a.openContainer}</span>
                          <span className="shrink-0 tabular-nums">
                            {a.openFiles.toLocaleString()}/{overview.settings.maxFilesPerItem.toLocaleString()} files
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-primary-soft">
                          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, fill)}%` }} />
                        </div>
                      </div>
                    )}
                    {(syncing || a.corrupt > 0) && (
                      <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-[#a8690a]">
                        <RefreshCw size={13} /> {a.pending ? `${a.pending.toLocaleString()} copies to sync` : ''}
                        {a.corrupt ? ` ${a.corrupt} corrupt being replaced` : ''}
                      </p>
                    )}
                    {a.lastError && a.status === 'error' && (
                      <p className="mt-3 flex items-start gap-1.5 text-[12.5px] text-danger">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {a.lastError}
                      </p>
                    )}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Button size="sm" icon={testing === a.id ? Loader2 : CheckCircle2} disabled={testing === a.id} className={testing === a.id ? '[&_svg]:animate-spin' : ''} onClick={() => void testAccount(a)}>
                        Test
                      </Button>
                      <Button size="sm" onClick={() => void toggle(a)}>
                        {a.enabled ? 'Pause' : 'Enable'}
                      </Button>
                      {a.provider === 'internet-archive' && (
                        <Button size="sm" icon={Pencil} onClick={() => setEditing(a)}>
                          Edit
                        </Button>
                      )}
                      <Button size="sm" icon={Trash2} className="text-danger" onClick={() => setRemoving(a)}>
                        Remove
                      </Button>
                    </div>
                    <p className="mt-3 text-[11.5px] text-subtle">
                      Added {formatDate(iso(a.createdAt))}
                      {a.lastCheckedAt ? ` · checked ${formatDate(iso(a.lastCheckedAt))}` : ''}
                    </p>
                  </li>
                );
              })}
              <li>
                <button
                  type="button"
                  onClick={() => setAdding(true)}
                  className="flex h-full min-h-[180px] w-full flex-col items-center justify-center gap-2 rounded-[22px] bg-surface-2 p-4 text-center text-muted shadow-[inset_0_0_0_1px_var(--border)] transition-colors hover:bg-primary-soft hover:text-primary"
                >
                  <Plus size={22} />
                  <span className="text-[14px] font-semibold">Add a backup account</span>
                  <span className="max-w-[240px] text-[12.5px]">Files are copied to it automatically, so losing one account loses nothing.</span>
                </button>
              </li>
            </ul>
          </section>

          <section className="mt-10">
            <SectionTitle className="flex items-center gap-2">
              <Copy size={16} className="text-primary" /> Replication & uploader
            </SectionTitle>
            <div className="mt-4 grid gap-4 rounded-[22px] bg-surface p-5 shadow-[0_0_0_1px_var(--border)] sm:grid-cols-3">
              <Field label="Copies required per upload">
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, enabledCount)}
                  className="input"
                  value={settings.minCopies}
                  onChange={(e) => setSettings((s) => ({ ...s, minCopies: Number(e.target.value) }))}
                />
              </Field>
              <Field label="Max files per storage item">
                <input type="number" min={100} max={10000} className="input" value={settings.maxFilesPerItem} onChange={(e) => setSettings((s) => ({ ...s, maxFilesPerItem: Number(e.target.value) }))} />
              </Field>
              <Field label="Max size per storage item (GB)">
                <input type="number" min={1} max={1000} className="input" value={settings.maxGb} onChange={(e) => setSettings((s) => ({ ...s, maxGb: Number(e.target.value) }))} />
              </Field>
              <p className="text-[12.5px] leading-relaxed text-muted sm:col-span-2">
                Uploads go to every enabled account; this sets how many must succeed before an upload counts. Missing copies are filled in by the repair job. A new storage item is opened before either limit is reached.
              </p>
              <div className="flex items-end justify-end">
                <Button variant="primary" icon={KeyRound} onClick={() => void saveSettings()}>
                  Save settings
                </Button>
              </div>
            </div>
          </section>

          <section className="mt-10 pb-6">
            <SectionTitle className="flex items-center gap-2">
              <Users size={16} className="text-primary" /> Users
            </SectionTitle>
            <ul className="mt-3 flex flex-col">
              {users.map((u) => (
                <li key={u.id} className="flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-fg/[0.035]">
                  <Avatar name={u.username} size={38} />
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2 truncate text-[14.5px] font-semibold text-fg">
                      @{u.username}
                      {u.isAdmin && <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10.5px] font-bold uppercase text-primary-soft-fg">Admin</span>}
                      {me && u.id === me.id && <span className="font-medium text-muted">(you)</span>}
                    </p>
                    <p className="truncate text-[12.5px] text-muted">
                      {pluralize(u.items, 'file')} · {formatBytes(u.bytes)} · joined {formatDate(iso(u.createdAt))}
                      {u.lastSeen ? ` · last sign-in ${formatDate(iso(u.lastSeen))}` : ''}
                    </p>
                  </div>
                  {(!me || u.id !== me.id) && (
                    <>
                      <Button
                        size="sm"
                        onClick={() =>
                          void patch(`/admin/users/${u.id}`, { isAdmin: !u.isAdmin })
                            .then(load)
                            .catch((e) => toast((e as Error).message))
                        }
                      >
                        {u.isAdmin ? 'Remove admin' : 'Make admin'}
                      </Button>
                      <Button
                        size="sm"
                        className="hidden sm:inline-flex"
                        onClick={() =>
                          void post(`/admin/users/${u.id}/signout`)
                            .then(() => toast(`@${u.username} was signed out everywhere`))
                            .catch((e) => toast((e as Error).message))
                        }
                      >
                        Sign out
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <AccountSheet open={adding || Boolean(editing)} editing={editing} canTest={Boolean(overview?.canAddTestStorage)} onClose={() => (setAdding(false), setEditing(null))} onSaved={() => void load()} />
      <RemoveSheet account={removing} onClose={() => setRemoving(null)} onDone={() => void load()} />
    </div>
  );
}
