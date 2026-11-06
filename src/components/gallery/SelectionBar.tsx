import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CheckCheck, Download, FolderPlus, Heart, HeartOff, Share2, Trash2, X, type LucideIcon } from 'lucide-react';
import { useUi } from '../../stores/ui';
import { useLibrary } from '../../stores/library';
import { usePhotoActions } from '../../hooks/usePhotoActions';
import { usePresence } from '../../hooks/usePresence';
import { cn, pluralize } from '../../utils/format';

export interface ExtraAction {
  label: string;
  icon: LucideIcon;
  onSelect: (ids: string[]) => void;
  danger?: boolean;
}

/**
 * Floating action bar for multi-select. A pill at the bottom on desktop; a full
 * width bar that covers the tab bar on phones.
 */
export function SelectionBar({ allIds, extra }: { allIds: string[]; extra?: ExtraAction[] }) {
  const selection = useUi((s) => s.selection);
  const selecting = useUi((s) => s.selecting);
  const clear = useUi((s) => s.clearSelection);
  const setSelection = useUi((s) => s.setSelection);
  const photos = useLibrary((s) => s.photos);
  const viewerSource = useUi((s) => s.viewerSource);
  const actions = usePhotoActions();
  const open = selecting || selection.size > 0;
  const { mounted, closing } = usePresence(open, 200);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) clear();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, clear]);

  // Leaving the page clears the selection.
  useEffect(() => () => clear(), [clear]);

  if (!mounted) return null;

  const ids = [...selection];
  const chosen = photos.filter((p) => selection.has(p.id));
  const chosenOwn = chosen.map((p) => p.id);
  // Shared-album photos you don't own can still be downloaded.
  const chosenAll = [...chosen, ...viewerSource.filter((p) => selection.has(p.id) && !chosen.some((c) => c.id === p.id))];
  const allFav = chosen.length > 0 && chosen.every((p) => p.isFavorite);
  const none = ids.length === 0;
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  const btns: { label: string; icon: LucideIcon; run: () => void; danger?: boolean }[] = [
    {
      label: allFav ? 'Unfavorite' : 'Favorite',
      icon: allFav ? HeartOff : Heart,
      run: () => actions.favorite(ids, !allFav),
    },
    { label: 'Add to album', icon: FolderPlus, run: () => actions.addToAlbum(ids) },
    { label: 'Share', icon: Share2, run: () => actions.share(chosenOwn) },
    { label: 'Download', icon: Download, run: () => void actions.download(chosenAll) },
    ...(extra ?? []).map((e) => ({ label: e.label, icon: e.icon, danger: e.danger, run: () => e.onSelect(ids) })),
    { label: 'Delete', icon: Trash2, danger: true, run: () => actions.trash(ids) },
  ];

  return createPortal(
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 z-[60] flex justify-center lg:bottom-7 lg:pl-[228px] lg:pr-6',
        closing ? 'anim-pop-out' : 'anim-pop-in',
      )}
      role="toolbar"
      aria-label="Selection actions"
    >
      <div className="glass-surface flex w-full flex-col pb-safe lg:w-auto lg:flex-row lg:items-center lg:rounded-full lg:p-1.5 lg:pl-2">
        {/* Count + select all */}
        <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 lg:border-0 lg:px-0 lg:py-0">
          <div className="flex items-center gap-1">
            <button type="button" onClick={clear} aria-label="Cancel selection" className="ghost size-9 text-fg">
              <X size={19} />
            </button>
            <span className="min-w-[92px] text-[14.5px] font-semibold tabular-nums text-fg">
              {none ? 'Select items' : `${pluralize(ids.length, 'item')}`}
            </span>
          </div>
          <button
            type="button"
            onClick={() => (allSelected ? setSelection([]) : setSelection(allIds))}
            className="glass h-8 px-3.5 text-[13px] font-semibold lg:mr-2"
          >
            {!allSelected && <CheckCheck size={15} aria-hidden />}
            {allSelected ? 'Deselect all' : 'Select all'}
          </button>
        </div>

        <div className="hidden h-6 w-px bg-line lg:block" aria-hidden />

        <div className="grid auto-cols-fr grid-flow-col px-1 py-1 lg:flex lg:gap-0.5 lg:px-1.5 lg:py-0">
          {btns.map((b) => (
            <ActionBtn key={b.label} label={b.label} icon={b.icon} danger={b.danger} disabled={none} onClick={b.run} />
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ActionBtn({
  label,
  icon: Icon,
  onClick,
  danger,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}): ReactNode {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className={cn(
        'flex flex-col items-center gap-1 rounded-2xl px-2 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-35',
        'lg:h-10 lg:flex-row lg:gap-2 lg:rounded-full lg:px-3.5 lg:text-[13px]',
        'hover:enabled:bg-fg/[0.06]',
        danger ? 'text-danger' : 'text-fg',
      )}
    >
      <Icon size={20} strokeWidth={2} className="lg:size-[17px]" aria-hidden />
      <span className="max-w-full truncate">{label}</span>
    </button>
  );
}
