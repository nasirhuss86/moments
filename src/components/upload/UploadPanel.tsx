import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, FileText, Lock, RotateCw, X } from 'lucide-react';
import { useUploads } from '../../stores/uploads';
import { useUi } from '../../stores/ui';
import type { UploadItem } from '../../types';
import { cn, formatBytes, pluralize } from '../../utils/format';

function statusText(it: UploadItem) {
  switch (it.status) {
    case 'queued':
      return 'Waiting…';
    case 'preparing':
      return 'Encrypting on this device…';
    case 'uploading':
      return `${Math.round(it.progress * 100)}% · ${formatBytes(it.bytes)}`;
    case 'done':
      return `Uploaded · ${formatBytes(it.bytes)}`;
    case 'cancelled':
      return 'Cancelled';
    case 'duplicate':
      return 'Already in your library · skipped';
    case 'error':
      return it.error ?? 'Failed';
  }
}

export function UploadPanel() {
  const items = useUploads((s) => s.items);
  const { cancel, retry, dismiss, clearFinished, uploadAnyway } = useUploads.getState();
  const selecting = useUi((s) => s.selecting || s.selection.size > 0);
  const [collapsed, setCollapsed] = useState(false);

  if (!items.length) return null;

  const active = items.filter((i) => i.status === 'queued' || i.status === 'preparing' || i.status === 'uploading');
  const done = items.filter((i) => i.status === 'done').length;
  const skipped = items.filter((i) => i.status === 'duplicate').length;
  const failed = items.filter((i) => i.status === 'error').length;
  const total = items.reduce((n, i) => n + i.bytes, 0) || 1;
  const overall = items.reduce((n, i) => n + i.bytes * (i.status === 'cancelled' ? 0 : i.progress), 0) / total;

  const title = active.length
    ? `Uploading ${pluralize(active.length, 'item')}`
    : failed
      ? `${pluralize(failed, 'upload')} failed`
      : done
        ? `${pluralize(done, 'upload')} complete${skipped ? ` · ${skipped} skipped` : ''}`
        : `${pluralize(skipped, 'duplicate')} skipped`;

  return createPortal(
    <section
      aria-label="Uploads"
      className={cn(
        'glass-surface anim-pop-in fixed inset-x-3 z-50 overflow-hidden rounded-[22px] sm:inset-x-auto sm:right-6 sm:w-[360px]',
        selecting ? 'bottom-[calc(132px+env(safe-area-inset-bottom))] lg:bottom-24' : 'bottom-[calc(76px+env(safe-area-inset-bottom))] lg:bottom-28',
        'lg:right-8',
      )}
    >
      <div className="flex items-center gap-3 px-4 pb-3 pt-3.5">
        <div className="relative size-9 shrink-0">
          <svg viewBox="0 0 36 36" className="size-9 -rotate-90" aria-hidden>
            <circle cx="18" cy="18" r="15" fill="none" stroke="var(--primary-soft)" strokeWidth="3.5" />
            <circle
              cx="18"
              cy="18"
              r="15"
              fill="none"
              stroke="var(--primary)"
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeDasharray={`${overall * 94.25} 94.25`}
              className="transition-[stroke-dasharray] duration-300"
            />
          </svg>
          {!active.length && !failed && (
            <span className="absolute inset-0 flex items-center justify-center text-primary">
              <Check size={16} strokeWidth={3} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold text-fg">{title}</p>
          <p className="flex items-center gap-1 text-[12px] text-muted">
            <Lock size={11} aria-hidden /> End-to-end encrypted
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand uploads' : 'Collapse uploads'}
          aria-expanded={!collapsed}
          className="ghost size-8 text-muted"
        >
          <ChevronDown size={18} className={cn('transition-transform duration-200', collapsed && 'rotate-180')} />
        </button>
        {!active.length && (
          <button type="button" onClick={() => (failed ? items.forEach((i) => dismiss(i.id)) : clearFinished())} aria-label="Close uploads" className="ghost size-8 text-muted">
            <X size={18} />
          </button>
        )}
      </div>

      {!collapsed && (
        <ul className="max-h-[min(300px,40dvh)] overflow-y-auto border-t border-line px-2 py-1.5">
          {items.map((it) => (
            <li key={it.id} className="flex items-center gap-3 rounded-xl px-2 py-2">
              {it.previewUrl ? (
                <img src={it.previewUrl} alt="" className="size-10 shrink-0 rounded-[10px] bg-skeleton object-cover" />
              ) : (
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-surface-2 text-muted">
                  <FileText size={18} />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium text-fg">{it.fileName}</p>
                <p className={cn('truncate text-[12px]', it.status === 'error' ? 'text-danger' : 'text-muted')}>{statusText(it)}</p>
                {(it.status === 'preparing' || it.status === 'uploading' || it.status === 'queued') && (
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-primary-soft">
                    <div
                      className={cn('h-full rounded-full bg-primary transition-[width] duration-300', it.status === 'queued' && 'opacity-0')}
                      style={{ width: `${Math.max(4, it.progress * 100)}%` }}
                    />
                  </div>
                )}
              </div>
              {it.status === 'done' ? (
                <span className="flex size-8 items-center justify-center text-primary" aria-label="Done">
                  <Check size={17} strokeWidth={2.6} />
                </span>
              ) : it.status === 'duplicate' ? (
                <div className="flex items-center">
                  <button type="button" onClick={() => uploadAnyway(it.id)} className="h-7 rounded-full px-2.5 text-[12px] font-semibold text-primary hover:bg-primary-soft">
                    Upload anyway
                  </button>
                  <button type="button" onClick={() => dismiss(it.id)} aria-label={`Remove ${it.fileName}`} title="Remove" className="ghost size-8 text-muted">
                    <X size={16} />
                  </button>
                </div>
              ) : it.status === 'error' || it.status === 'cancelled' ? (
                <div className="flex">
                  <button type="button" onClick={() => retry(it.id)} aria-label={`Retry ${it.fileName}`} title="Retry" className="ghost size-8 text-primary">
                    <RotateCw size={16} />
                  </button>
                  <button type="button" onClick={() => dismiss(it.id)} aria-label={`Remove ${it.fileName}`} title="Remove" className="ghost size-8 text-muted">
                    <X size={16} />
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => cancel(it.id)} aria-label={`Cancel ${it.fileName}`} title="Cancel" className="ghost size-8 text-muted">
                  <X size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>,
    document.body,
  );
}
