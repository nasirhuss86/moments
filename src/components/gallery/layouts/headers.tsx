import type { Section } from './types';
import { placesSummary } from './types';
import { cn } from '../../../utils/format';
import { SelectCheck } from '../../ui/Primitives';

interface HeaderProps {
  section: Section;
  selection: Set<string>;
  selecting: boolean;
  onToggleGroup: (ids: string[]) => void;
  className?: string;
}

function useGroupState(section: Section, selection: Set<string>) {
  const ids = section.photos.map((p) => p.id);
  const all = ids.length > 0 && ids.every((id) => selection.has(id));
  return { ids, all };
}

function GroupCheck({
  label,
  all,
  visible,
  onClick,
  size = 22,
}: {
  label: string;
  all: boolean;
  visible: boolean;
  onClick: () => void;
  size?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={all ? `Deselect ${label}` : `Select all from ${label}`}
      className={cn(
        'shrink-0 overflow-hidden transition-all duration-200',
        visible
          ? 'opacity-100'
          : 'w-0 opacity-0 focus-visible:w-auto focus-visible:opacity-100 [@media(hover:hover)]:group-hover/h:w-auto [@media(hover:hover)]:group-hover/h:opacity-100',
      )}
      style={visible ? { width: size } : undefined}
    >
      <SelectCheck checked={all} />
    </button>
  );
}

const monthName = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'long' });
const year = (iso: string) => new Date(iso).getFullYear();
const dayLabel = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const longDay = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

function label(section: Section) {
  return section.granularity === 'day' ? longDay(section.iso) : `${monthName(section.iso)} ${year(section.iso)}`;
}

/** Mosaic: quiet, muted month label above the feed. */
export function MosaicHeader({ section, selection, selecting, onToggleGroup }: HeaderProps) {
  const { ids, all } = useGroupState(section, selection);
  const text = label(section);
  return (
    <div className="group/h flex h-full items-center gap-2">
      <GroupCheck label={text} all={all} visible={selecting || all} onClick={() => onToggleGroup(ids)} />
      <h2 className="text-[14px] font-semibold tracking-[-0.005em] text-muted sm:text-[15px]">{text}</h2>
    </div>
  );
}

/** Timeline: compact day heading with the place underneath, select-all always one tap away. */
export function TimelineHeader({ section, selection, selecting, onToggleGroup }: HeaderProps) {
  const { ids, all } = useGroupState(section, selection);
  const text = section.granularity === 'day' ? dayLabel(section.iso) : `${monthName(section.iso)} ${year(section.iso)}`;
  const places = placesSummary(section.photos);
  return (
    <div className="group/h flex h-full min-w-0 items-end gap-1.5 pb-2 pr-2">
      <GroupCheck label={text} all={all} visible={selecting || all} onClick={() => onToggleGroup(ids)} size={20} />
      <div className="min-w-0">
        <h2 className="truncate text-[13px] font-semibold leading-tight text-fg">{text}</h2>
        {places && <p className="truncate text-[11.5px] leading-tight text-muted">{places}</p>}
      </div>
    </div>
  );
}

/** Studio: editorial month title — large month, muted year, places as a quiet subtitle. */
export function StudioHeader({ section, selection, selecting, onToggleGroup, className }: HeaderProps) {
  const { ids, all } = useGroupState(section, selection);
  const places = placesSummary(section.photos);
  const text = label(section);
  return (
    <div className={cn('group/h flex h-full items-end justify-between gap-3 pb-4', className)}>
      <div className="min-w-0">
        <h2 className="truncate text-[22px] font-bold leading-tight tracking-[-0.03em] text-fg lg:text-[26px]">
          {section.granularity === 'day' ? (
            longDay(section.iso)
          ) : (
            <>
              {monthName(section.iso)} <span className="font-semibold text-subtle">{year(section.iso)}</span>
            </>
          )}
        </h2>
        {places && <p className="mt-0.5 truncate text-[13px] font-medium text-muted">{places}</p>}
      </div>
      <button
        type="button"
        onClick={() => onToggleGroup(ids)}
        aria-label={all ? `Deselect ${text}` : `Select all from ${text}`}
        className={cn(
          'shrink-0 rounded-full px-2.5 py-1 text-[13px] font-semibold text-primary transition-opacity hover:bg-primary-soft',
          selecting || all ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 [@media(hover:hover)]:group-hover/h:opacity-100',
        )}
      >
        {all ? 'Deselect' : 'Select'}
      </button>
    </div>
  );
}
