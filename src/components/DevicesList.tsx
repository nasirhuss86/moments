import { useCallback, useEffect, useState } from 'react';
import { Laptop } from './ui/icons';
import { Button } from './ui/Button';
import { ConfirmDialog } from './ui/Dialogs';
import { del, get } from '../services/api';
import { useUi } from '../stores/ui';

interface Device { id: string; name: string; kind: string; createdAt: number; lastUsedAt: number }

const when = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Settings → Security: browser extensions signed in to this account, each revocable on its own. */
export function DevicesList() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [revoke, setRevoke] = useState<Device | null>(null);
  const toast = useUi((s) => s.toast);
  const load = useCallback(() => get<{ devices: Device[] }>('/me/devices').then((r) => setDevices(r.devices)).catch(() => setDevices([])), []);
  useEffect(() => { void load(); }, [load]);

  if (!devices?.length) return null;
  return (
    <div className="px-4 py-4">
      <p className="text-[14.5px] font-semibold text-fg">Browser extensions</p>
      <p className="mb-3 text-[13px] text-muted">Signed in with their own key. Revoking one signs it out right away.</p>
      <ul className="flex flex-col gap-2">
        {devices.map((d) => (
          <li key={d.id} className="flex items-center gap-3 rounded-2xl border border-line px-3 py-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] bg-primary-soft text-primary"><Laptop size={17} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[14px] font-medium text-fg">{d.name}</span>
              <span className="block text-[12.5px] text-muted">Added {when(d.createdAt)} · last used {when(d.lastUsedAt)}</span>
            </span>
            <Button size="sm" onClick={() => setRevoke(d)}>Revoke</Button>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={Boolean(revoke)}
        onClose={() => setRevoke(null)}
        onConfirm={() => { const d = revoke; setRevoke(null); if (d) void del(`/me/devices/${d.id}`).then(() => { toast(`${d.name} signed out`); void load(); }).catch((e) => toast((e as Error).message)); }}
        title="Revoke this extension?"
        description="It’s signed out immediately and its stored keys stop working. You can sign in again from the extension."
        confirmLabel="Revoke"
        danger
      />
    </div>
  );
}
