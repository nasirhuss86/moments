import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Bell, CheckCircle2, CloudCog, Download, Eye, FileText, ImagePlus, ShieldAlert, Link2 as Webhook, type AppIcon } from '../ui/icons';
import { useLibrary } from '../../stores/library';
import { useNotificationList, useNotifications } from '../../stores/notifications';
import { describeDevice, type Notification } from '../../services/notifications';
import { cn } from '../../utils/format';
import { IconButton } from '../ui/Button';
import { Avatar } from '../ui/Primitives';
import { Popover } from '../ui/Menu';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h`;
  return `${Math.round(m / 1440)}d`;
};

const PROVIDERS: Record<string, string> = { google: 'Google Drive', dropbox: 'Dropbox', onedrive: 'OneDrive' };

interface View { icon?: AppIcon; tone?: 'warn' | 'ok'; name?: string; text: React.ReactNode; to: string }

function useDescribe() {
  const albums = useLibrary((s) => s.albums);
  const shareTitles = useNotifications((s) => s.shareTitles);
  const album = (id: string | null | undefined) => `“${albums.find((a) => a.id === id)?.title ?? 'a shared album'}”`;
  const link = (n: Extract<Notification, { shareId: string }>) =>
    n.secure ? 'your Secure Vault link' : shareTitles[n.shareId] ? `“${shareTitles[n.shareId]}”` : n.shareKind === 'album' && n.albumId ? album(n.albumId) : 'your shared link';

  return (n: Notification): View => {
    switch (n.type) {
      case 'joined': return { name: n.name, text: <>joined {album(n.albumId)}</>, to: `/albums/${n.albumId}` };
      case 'added': return { name: n.name, text: <>added {n.count === 1 ? 'a photo' : `${n.count} photos`} to {album(n.albumId)}</>, to: `/albums/${n.albumId}` };
      case 'comment': return { name: n.name, text: <>commented in {album(n.albumId)}</>, to: `/albums/${n.albumId}` };
      case 'share_viewed': return { icon: Eye, text: <>Someone opened {link(n)}{n.views && n.views > 1 ? ` · ${n.views} views` : ''}</>, to: n.secure ? '/vault' : '/sharing' };
      case 'share_downloaded': return { icon: Download, text: <>Someone downloaded from {link(n)}</>, to: n.secure ? '/vault' : '/sharing' };
      case 'guest_upload': return { icon: ImagePlus, text: <>{n.count === 1 ? '1 guest upload is' : `${n.count} guest uploads are`} waiting in {album(n.albumId)}</>, to: `/albums/${n.albumId}` };
      case 'automation_done': return { icon: CheckCircle2, tone: 'ok', text: <>Automation “{n.name || 'Download'}” finished</>, to: '/automations' };
      case 'automation_failed': return { icon: AlertTriangle, tone: 'warn', text: <>Automation “{n.name || 'Download'}” failed</>, to: '/automations' };
      case 'cookies_reauth':
        return n.kind === 'cloud'
          ? { icon: CloudCog, tone: 'warn', text: <>Reconnect {PROVIDERS[n.provider ?? ''] ?? 'your cloud account'} to keep transfers running</>, to: '/cloud-transfers' }
          : { icon: AlertTriangle, tone: 'warn', text: n.kind === 'youtube' ? 'YouTube cookies stopped working. Save new ones to keep downloads running.' : 'The Google sign-in for Colab stopped working. Save new cookies.', to: '/automations' };
      case 'security': {
        const text = n.event === 'new_sign_in' ? `New sign-in from ${describeDevice(n.device)}` : n.event === 'password_changed' ? 'Your password was changed' : n.event === 'two_factor_enabled' ? 'Two-factor authentication was turned on' : 'Two-factor authentication was turned off';
        return { icon: ShieldAlert, tone: 'warn', text: <>{text}. Not you? Change your password in Settings.</>, to: '/settings' };
      }
      case 'webhook_disabled': return { icon: Webhook, tone: 'warn', text: 'A webhook was turned off after 20 failed deliveries in a row. Check its URL in Settings → Developer.', to: '/settings' };
      case 'vault_expiring': return { icon: FileText, tone: 'warn', text: <>{n.count === 1 ? '1 document' : `${n.count} documents`} in your Secure Vault expire within 30 days</>, to: '/vault' };
    }
  };
}

const keyOf = (n: Notification, i: number) => `${n.type}-${'id' in n ? n.id : 'albumId' in n ? n.albumId : 'jobId' in n ? n.jobId : ''}-${n.at}-${i}`;

/** The bell: album activity plus Phase 6.2 events, polled every minute (shared by desktop and mobile headers). */
export function NotificationBell({ size = 'lg', className }: { size?: 'md' | 'lg'; className?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const notes = useNotificationList();
  const seenAt = useNotifications((s) => s.seenAt);
  const markSeen = useNotifications((s) => s.markSeen);
  const start = useNotifications((s) => s.start);
  const describe = useDescribe();
  useEffect(() => start(), [start]);

  const unread = notes.filter((n) => n.at > seenAt).length;
  const width = Math.min(360, (typeof window === 'undefined' ? 360 : window.innerWidth) - 16);

  return (
    <>
      <div className={cn('relative', className)}>
        <IconButton
          ref={ref}
          icon={Bell}
          label={unread ? `Notifications, ${unread} new` : 'Notifications'}
          size={size}
          aria-expanded={open}
          onClick={() => {
            setOpen((o) => !o);
            if (unread) markSeen();
          }}
        />
        {unread > 0 && (
          <span className="pointer-events-none absolute right-[3px] top-[3px] flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#f0445b] px-1 text-[10px] font-bold leading-none text-white ring-2 ring-bg" aria-hidden>
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </div>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={width} className="p-2">
        <p className="px-3 pb-1 pt-2 text-[13px] font-bold text-fg">Notifications</p>
        {notes.length === 0 ? (
          <p className="px-3 pb-4 pt-2 text-[13.5px] leading-relaxed text-muted">Nothing new. Album activity, link views, guest uploads, automations and security alerts show up here.</p>
        ) : (
          <ul className="max-h-[60vh] overflow-y-auto">
            {notes.map((n, i) => {
              const v = describe(n);
              const Icon = v.icon;
              return (
                <li key={keyOf(n, i)}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      navigate(v.to);
                    }}
                    className="flex w-full gap-3 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-fg/[0.05]"
                  >
                    {v.name ? (
                      <Avatar name={v.name} size={32} />
                    ) : (
                      <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-full', v.tone === 'warn' ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-primary-soft text-primary')}>
                        {Icon && <Icon size={16} aria-hidden />}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-fg">
                      {v.name && <b className="font-semibold">{v.name} </b>}
                      {v.text}
                      <span className="mt-0.5 block text-[12px] text-subtle">{ago(n.at)}</span>
                    </span>
                    {n.at > seenAt && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" aria-label="New" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <button type="button" onClick={() => { setOpen(false); navigate('/settings#notifications'); }} className="mt-1 w-full rounded-[12px] px-3 py-2 text-left text-[12.5px] font-medium text-muted hover:bg-fg/[0.05] hover:text-fg">
          Choose what you’re notified about
        </button>
      </Popover>
    </>
  );
}
