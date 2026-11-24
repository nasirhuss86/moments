import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ChevronRight, CloudCog, Code2, Copy, Droplet, Globe, KeyRound, LogOut, Monitor, Moon, Search, ShieldCheck, Smartphone, Sun, Workflow } from '../components/ui/icons';
import { DeveloperPortal } from '../components/developer/DeveloperPortal';
import { SecurityControls } from '../components/SecurityControls';
import { DevicesList } from '../components/DevicesList';
import { GlassControls } from '../components/glass/GlassControls';
import { canBend } from '../utils/glass/engine';
import { DEFAULT_GLASS, PRESETS, presetOf } from '../utils/glass/prefs';
import { cn } from '../utils/format';
import { post } from '../services/api';
import { useLibrary } from '../stores/library';
import { useSession } from '../stores/session';
import { useUi } from '../stores/ui';
import { usePreferences, useThemePref } from '../stores/preferences';
import { useProcessing } from '../stores/processing';
import { formatBytes, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { PrivacySheet } from '../components/layout/PrivacySheet';
import { LayoutPicker } from '../components/gallery/LayoutPicker';
import { ConfirmDialog, Field } from '../components/ui/Dialogs';
import { Avatar, Segmented } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { Button } from '../components/ui/Button';
import { HeaderSkeleton, ListSkeleton } from '../components/ui/Skeletons';
import { useSecureVault } from '../services/secureVault';
import type { NotificationKind } from '../types';

function Group({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return (
    <section id={id} className="scroll-mt-24">
      <h2 className="mb-2 px-1 text-[13px] font-semibold text-muted">{title}</h2>
      <div className="overflow-hidden rounded-[20px] bg-surface shadow-[0_0_0_1px_var(--border)] [&>*+*]:border-t [&>*+*]:border-line">{children}</div>
    </section>
  );
}

function Row({ icon: Icon, label, detail, right, onClick, to, danger }: { icon?: typeof Sun; label: string; detail?: string; right?: ReactNode; onClick?: () => void; to?: string; danger?: boolean }) {
  const inner = (
    <>
      {Icon && (
        <span className={`flex size-9 shrink-0 items-center justify-center rounded-[11px] ${danger ? 'bg-danger/10 text-danger' : 'bg-primary-soft text-primary'}`}>
          <Icon size={18} />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block text-[14.5px] font-semibold ${danger ? 'text-danger' : 'text-fg'}`}>{label}</span>
        {detail && <span className="block text-[13px] text-muted">{detail}</span>}
      </span>
      {right}
      {(onClick || to) && <ChevronRight size={18} className="text-subtle" aria-hidden />}
    </>
  );
  const cls = 'flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-fg/[0.03]';
  if (to)
    return (
      <Link to={to} className={cls}>
        {inner}
      </Link>
    );
  return onClick ? (
    <button type="button" onClick={onClick} className={cls}>
      {inner}
    </button>
  ) : (
    <div className="flex items-center gap-3.5 px-4 py-3.5">{inner}</div>
  );
}

function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const changePassword = useSession((s) => s.changePassword);
  const toast = useUi((s) => s.toast);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    if (next.length < 10) return setError('Use at least 10 characters.');
    if (next !== confirm) return setError('New passwords don’t match.');
    setBusy(true);
    try {
      await changePassword(current, next);
      toast('Password changed. Other devices were signed out.');
      onClose();
      setCurrent('');
      setNext('');
      setConfirm('');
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
      title="Change password"
      description="Your files aren’t re-uploaded. Only the key that unlocks them is re-wrapped."
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" size="lg" disabled={busy || !current || !next} className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={() => void submit()}>
            {busy ? 'Re-wrapping keys…' : 'Change password'}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Field label="Current password">
          <input data-autofocus className="input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password">
          <input className="input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="Confirm new password">
          <input className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </Field>
        {error && <p className="text-[13px] font-medium text-danger">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2',
        checked ? 'bg-primary' : 'bg-black/15 dark:bg-white/20'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none inline-block size-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out',
          checked ? 'translate-x-5' : 'translate-x-0'
        )}
      />
    </button>
  );
}

/** Settings → Glass: the liquid-glass look on buttons, cards and menus, saved to the account. */
function GlassSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const glass = usePreferences((s) => s.preferences.appearance.glass);
  const setGlass = usePreferences((s) => s.setGlass);
  const bendable = useMemo(() => canBend(), []);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      title="Glass"
      description="How glass buttons, cards and menus look. Saved to your account, so it follows you to every device and the browser extension."
      footer={
        <>
          <Button size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" disabled={glass.classic} onClick={() => setGlass(DEFAULT_GLASS)}>
            Reset to Classic
          </Button>
          <Button variant="primary" size="lg" className="w-full sm:h-10 sm:w-auto sm:text-sm" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <GlassControls prefs={glass} onChange={setGlass} bendable={bendable} cardClass="rounded-[20px] shadow-[0_0_0_1px_var(--border)]" rowClass="rounded-[14px]" lensClass="liquid-glass" />
        {!bendable && <p className="px-1 text-[12.5px] leading-snug text-muted">This browser can’t bend the background, so you’ll see the frost, tint and light effects without refraction. Open Moments in Chrome or Edge on a computer for the full effect.</p>}
      </div>
    </Sheet>
  );
}

const NOTIFICATION_OPTIONS: { kind: NotificationKind; label: string; detail: string }[] = [
  { kind: 'album_activity', label: 'Shared album activity', detail: 'People joining, adding photos and commenting' },
  { kind: 'share_viewed', label: 'Link opened', detail: 'At most once an hour per link' },
  { kind: 'share_downloaded', label: 'Link downloads', detail: 'When a visitor saves originals' },
  { kind: 'guest_upload', label: 'Guest uploads waiting', detail: 'Photos added through Collect photos links' },
  { kind: 'automation_done', label: 'Automation finished', detail: 'A download pipeline completed' },
  { kind: 'automation_failed', label: 'Automation failed', detail: 'A download pipeline stopped with an error' },
  { kind: 'cookies_reauth', label: 'Reconnect needed', detail: 'Cloud accounts or saved cookies stopped working' },
  { kind: 'security', label: 'Security alerts', detail: 'New sign-ins, password and two-factor changes' },
  { kind: 'webhook_disabled', label: 'Webhook turned off', detail: 'After 20 failed deliveries in a row' },
  { kind: 'vault_expiring', label: 'Expiring documents', detail: 'Checked on this device while the Secure Vault is unlocked' },
];

function NotificationSettings() {
  const muted = usePreferences((s) => s.preferences.notifications.muted);
  const setMuted = usePreferences((s) => s.setNotificationMuted);
  return (
    <Group title="Notifications" id="notifications">
      {NOTIFICATION_OPTIONS.map((o) => (
        <div key={o.kind} className="flex items-center justify-between gap-3 px-4 py-3.5">
          <span className="min-w-0">
            <span className="block text-[14.5px] font-semibold text-fg">{o.label}</span>
            <span className="block text-[13px] text-muted">{o.detail}</span>
          </span>
          <Toggle checked={!muted.includes(o.kind)} onChange={(on) => setMuted(o.kind, !on)} label={`${o.label} notifications`} />
        </div>
      ))}
    </Group>
  );
}

export default function Settings() {
  const account = useSession((s) => s.account);
  const location = useLocation();
  const logout = useSession((s) => s.logout);
  const photos = useLibrary((s) => s.photos);
  const files = useLibrary((s) => s.files);
  const theme = useThemePref();
  const setTheme = usePreferences((s) => s.setTheme);
  const processing = useProcessing((s) => Object.keys(s.items).length);
  const toast = useUi((s) => s.toast);
  const navigate = useNavigate();
  const [privacy, setPrivacy] = useState(false);
  const [password, setPassword] = useState(false);
  const [signOutOthers, setSignOutOthers] = useState(false);
  const devOptions = usePreferences((s) => s.preferences.appearance.developerOptions ?? false);
  const setDevOptions = usePreferences((s) => s.setDeveloperOptions);
  const [devPortalOpen, setDevPortalOpen] = useState(false);
  const [glassOpen, setGlassOpen] = useState(false);
  const glassStyle = usePreferences((s) => presetOf(s.preferences.appearance.glass));

  useEffect(() => {
    if (account && location.hash === '#notifications') document.getElementById('notifications')?.scrollIntoView({ block: 'start' });
  }, [account, location.hash]);

  const usage = useMemo(() => {
    const media = photos.reduce((n, p) => n + p.bytes, 0);
    const docs = files.reduce((n, f) => n + f.bytes, 0);
    return { media, docs, total: media + docs };
  }, [photos, files]);

  if (!account)
    return (
      <div className="mx-auto max-w-3xl">
        <HeaderSkeleton actions={0} />
        <ListSkeleton rows={6} className="mt-8" />
      </div>
    );
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader className="pt-4 lg:pt-3" title="Settings" />

      <div className="mt-7 flex flex-col gap-7">
        <div className="flex items-center gap-4 px-1">
          <Avatar name={account.username} size={60} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[18px] font-bold tracking-[-0.01em] text-fg">@{account.username}</p>
            <p className="truncate text-[14px] text-muted">Member since {new Date(account.createdAt).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
          </div>
        </div>

        <Group title="Appearance">
          <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
            <span>
              <span className="block text-[14.5px] font-semibold text-fg">Theme</span>
              <span className="block text-[13px] text-muted">Match system follows your device setting.</span>
            </span>
            <Segmented
              label="Theme"
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'light', label: 'Light', icon: Sun },
                { value: 'dark', label: 'Dark', icon: Moon },
                { value: 'system', label: 'System', icon: Monitor },
              ]}
            />
          </div>
          <div className="px-4 pb-4 pt-4">
            <p className="text-[14.5px] font-semibold text-fg">Gallery layout</p>
            <p className="mb-3.5 text-[13px] text-muted">Applies everywhere photos are shown, on all your devices.</p>
            <LayoutPicker />
          </div>
          <Row icon={Droplet} label="Glass" detail={`${glassStyle ? PRESETS[glassStyle].label : 'Custom'} · refraction, frost, tint and light effects`} onClick={() => setGlassOpen(true)} />
        </Group>

        <Group title="Storage">
          <div className="px-4 py-4">
            <div className="flex items-baseline justify-between">
              <p className="text-[14.5px] font-semibold text-fg">{formatBytes(usage.total)} stored</p>
              <p className="text-[13px] text-muted">Unlimited · encrypted</p>
            </div>
            <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-primary-soft" aria-hidden>
              <div className="h-full bg-primary" style={{ width: `${usage.total ? (usage.media / usage.total) * 100 : 0}%` }} />
              <div className="h-full bg-[#f5a623]" style={{ width: `${usage.total ? (usage.docs / usage.total) * 100 : 0}%` }} />
            </div>
            <div className="mt-3 flex gap-5 text-[12.5px] text-muted">
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-primary" /> {pluralize(photos.length, 'photo')} & videos · {formatBytes(usage.media)}
              </span>
              <span className="flex items-center gap-1.5">
                <span className="size-2 rounded-full bg-[#f5a623]" /> {pluralize(files.length, 'file')} · {formatBytes(usage.docs)}
              </span>
            </div>
          </div>
          <Row icon={CloudCog} label="Connected storage" detail="Import and export files from cloud accounts" to="/cloud-transfers" />
          <Row icon={CloudCog} label="Processing" detail={processing ? `${pluralize(processing, 'item')} still processing` : 'Everything is available'} to="/processing" />
          <Row icon={Workflow} label="Automations" detail="Build and monitor download pipelines" to="/automations" />
          <Row icon={Copy} label="Find duplicates" detail="Copies and near-identical shots" to="/duplicates" />
        </Group>

        <Group title="Developer">
          <div className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3.5 min-w-0 pr-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary">
                <Code2 size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <span className="block text-[14.5px] font-semibold text-fg">Developer Options</span>
                <span className="block text-[13px] text-muted">API keys, authenticated video & photo embeds, and programmatic uploads</span>
              </div>
            </div>
            <Toggle checked={devOptions} onChange={setDevOptions} label="Toggle developer options" />
          </div>
          {devOptions && (
            <Row
              icon={KeyRound}
              label="Developer Portal & API Keys"
              detail="Manage API keys, generate external embed snippets, and API console"
              onClick={() => setDevPortalOpen(true)}
            />
          )}
        </Group>

        <NotificationSettings />

        <Group title="Security">
          <Row icon={ShieldCheck} label="End-to-end encryption" detail="How your photos stay private" onClick={() => setPrivacy(true)} />
          <Row icon={Search} label="On-device search" detail="Your library is searched in this browser, never on a server" />
          <Row icon={KeyRound} label="Change password" detail="We can’t reset it, so keep it safe" onClick={() => setPassword(true)} />
          <Row icon={Globe} label="Browser extension" detail="Fill and save passwords from your Secure Vault on any site" to="/extension" />
          <Row icon={Smartphone} label="Sign out other devices" detail="Keeps this device signed in" onClick={() => setSignOutOthers(true)} />
          <DevicesList />
          <SecurityControls />
          <Row icon={LogOut} label="Sign out" danger onClick={() => void logout().then(() => navigate('/login', { replace: true }))} />
        </Group>

        <p className="px-1 pb-4 text-center text-[12px] text-subtle">Moments · encrypted photo library</p>
      </div>

      <Sheet open={devPortalOpen} onClose={() => setDevPortalOpen(false)} title="Developer Portal & API" size="lg">
        <DeveloperPortal onClose={() => setDevPortalOpen(false)} />
      </Sheet>
      <GlassSheet open={glassOpen} onClose={() => setGlassOpen(false)} />
      <PrivacySheet open={privacy} onClose={() => setPrivacy(false)} />
      <PasswordSheet open={password} onClose={() => setPassword(false)} />
      <ConfirmDialog
        open={signOutOthers}
        onClose={() => setSignOutOthers(false)}
        title="Sign out other devices?"
        description="Every other browser and phone will need your password again."
        confirmLabel="Sign out others"
        onConfirm={() => {
          useSecureVault.getState().lock();
          void post('/me/sessions/revoke-others').then(() => toast('Other devices signed out'), (e) => toast((e as Error).message));
        }}
      />
    </div>
  );
}
