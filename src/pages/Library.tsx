import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowDownUp, ChevronRight, Clock3, CloudCog, Copy, Download, Eye, FolderUp, FileUp, Folder, FolderOpen, Heart, LayoutGrid, List, MapPin, MoreHorizontal, Pencil, Share2, Trash2, X } from '../components/ui/icons';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import { useUploads } from '../stores/uploads';
import type { LibraryFile } from '../types';
import { cn, formatBytes, formatDate, pluralize } from '../utils/format';
import { pickAndUpload, pickFolderAndUpload } from '../utils/pick';
import { loadVariant } from '../services/media';
import { extractZip } from '../services/archive';
import { saveBlob } from '../utils/download';
import { useProcessing } from '../stores/processing';
import { PageHeader } from '../components/layout/PageHeader';
import { FileBadge, extensionOf } from '../components/files/fileIcons';
import { Button } from '../components/ui/Button';
import { PromptDialog } from '../components/ui/Dialogs';
import { Menu } from '../components/ui/Menu';
import { EmptyState, Segmented, SectionTitle, SelectCheck } from '../components/ui/Primitives';

import { ChipsSkeleton, HeaderSkeleton, ListSkeleton, TileGridSkeleton } from '../components/ui/Skeletons';
type Tab = 'all' | 'documents' | 'videos' | 'screenshots' | 'other';
type Sort = 'name' | 'date' | 'size';

const TABS: { value: Tab; label: string }[] = [
  { value: 'all', label: 'All files' },
  { value: 'documents', label: 'Documents' },
  { value: 'videos', label: 'Videos' },
  { value: 'screenshots', label: 'Screenshots' },
  { value: 'other', label: 'Other' },
];

const isScreenshot = (f: LibraryFile) => f.folder === 'Screenshots' || /screen ?shot/i.test(f.name);

function inTab(f: LibraryFile, tab: Tab) {
  switch (tab) {
    case 'all':
      return true;
    case 'documents':
      return f.kind === 'document';
    case 'videos':
      return f.kind === 'video';
    case 'screenshots':
      return isScreenshot(f);
    case 'other':
      return f.kind !== 'document' && f.kind !== 'video' && !isScreenshot(f);
  }
}

export default function Library() {
  const libLoaded = useLibrary((st) => st.loaded);
  const [params, setParams] = useSearchParams();
  const folder = params.get('folder');
  const tab = (params.get('tab') as Tab) || 'all';
  const allFiles = useLibrary((s) => s.files);
  const { renameFile, trashFiles, restoreFiles } = useLibrary.getState();
  const toast = useUi((s) => s.toast);
  const openFilePreview = useUi((s) => s.openFilePreview);
  const [sort, setSort] = useState<Sort>('date');
  const [layout, setLayout] = useState<'list' | 'grid'>('list');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<LibraryFile | null>(null);
  const [extractingId, setExtractingId] = useState<string | null>(null);

  const files = useMemo(() => allFiles.filter((f) => !f.deletedAt), [allFiles]);
  const folders = useMemo(() => {
    const m = new Map<string, { count: number; bytes: number }>();
    files.forEach((f) => {
      const cur = m.get(f.folder) ?? { count: 0, bytes: 0 };
      m.set(f.folder, { count: cur.count + 1, bytes: cur.bytes + f.bytes });
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [files]);

  const visible = useMemo(() => {
    const list = files.filter((f) => (folder ? f.folder === folder : inTab(f, tab)));
    return list.sort((a, b) =>
      sort === 'name' ? a.name.localeCompare(b.name) : sort === 'size' ? b.bytes - a.bytes : b.updatedAt.localeCompare(a.updatedAt),
    );
  }, [files, folder, tab, sort]);

  useEffect(() => {
    setSelected(new Set());
  }, [folder, tab]);

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
        return n;
      },
      { replace: false },
    );

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const download = async (list: LibraryFile[]) => {
    toast(list.length === 1 ? 'Decrypting…' : `Decrypting ${list.length} files…`);
    for (const f of list) {
      try {
        saveBlob(await loadVariant({ id: f.id, access: { type: 'own' }, parts: f.parts, mimeType: f.mimeType }, 'orig'), f.name);
      } catch (e) {
        toast(`${f.name}: ${(e as Error).message}`);
      }
    }
  };

  const extract = async (f: LibraryFile) => {
    if (extractingId) return;
    setExtractingId(f.id);
    toast(`Decrypting ${f.name}…`);
    try {
      const blob = await loadVariant({ id: f.id, access: { type: 'own' }, parts: f.parts, mimeType: f.mimeType }, 'orig');
      const entries = await extractZip(blob);
      const folderName = f.name.replace(/\.zip$/i, '').trim() || 'Extracted files';
      await useUploads.getState().enqueueFolder(entries.map(({ file, path }) => ({ file, path: `${folderName}/${path}` })));
      toast(`Queued ${pluralize(entries.length, 'file')} for upload`);
    } catch (error) {
      toast(`${f.name}: ${(error as Error).message || 'ZIP extraction failed'}`);
    } finally {
      setExtractingId(null);
    }
  };
  const remove = (ids: string[]) => {
    setSelected(new Set());
    void trashFiles(ids).then(() => toast(`${pluralize(ids.length, 'file')} moved to Trash`, { label: 'Undo', run: () => void restoreFiles(ids) }));
  };

  const fileActions = (f: LibraryFile) => [
    { label: 'Preview', icon: Eye, onSelect: () => openFilePreview(visible, visible.indexOf(f)) },
    { label: 'Download', icon: Download, onSelect: () => void download([f]) },
    ...(f.name.toLowerCase().endsWith('.zip') ? [{ label: extractingId === f.id ? 'Extracting…' : 'Extract to folder', icon: FolderOpen, disabled: Boolean(extractingId), onSelect: () => void extract(f) }] : []),
    { label: 'Rename', icon: Pencil, onSelect: () => setRenaming(f) },
    'separator' as const,
    { label: 'Move to Trash', icon: Trash2, danger: true, onSelect: () => remove([f.id]) },
  ];

  const sortLabel = { name: 'Name', date: 'Date modified', size: 'Size' }[sort];
  const selectedFiles = visible.filter((f) => selected.has(f.id));

  if (!libLoaded) return <>
      <HeaderSkeleton actions={2} />
      <ChipsSkeleton count={5} className="mt-5" />
      <TileGridSkeleton className="mt-7" />
      <ListSkeleton rows={7} className="mt-8" />
    </>;

  return (
    <>
      <PageHeader
        className="pt-4 lg:pt-3"
        title={
          folder ? (
            <span className="flex items-center gap-1.5">
              <Link to="/library" className="text-muted transition-colors hover:text-fg">
                Library
              </Link>
              <ChevronRight size={24} className="shrink-0 text-subtle" aria-hidden />
              <span className="truncate">{folder}</span>
            </span>
          ) : (
            'Library'
          )
        }
        subtitle={`${pluralize(visible.length, 'file')} · ${formatBytes(visible.reduce((n, f) => n + f.bytes, 0))}`}
        actions={
          <>
          <Button icon={FolderUp} className="hidden h-9 px-4 text-[13px] sm:inline-flex lg:h-10 lg:text-sm" onClick={pickFolderAndUpload}>
            Upload folder
          </Button>
          <Button variant="primary" icon={FileUp} className="h-9 px-4 text-[13px] lg:h-10 lg:text-sm" onClick={() => pickAndUpload('')}>
            <span>
              Upload<span className="hidden sm:inline"> files</span>
            </span>
          </Button>
          </>
        }
      />

      {!folder && <Collections />}

      {!folder && (
        <>
          <div className="no-scrollbar -mx-4 mt-5 flex gap-2 overflow-x-auto px-4 py-1 sm:mx-0 sm:px-0 lg:mt-6">
            {TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={tab === t.value}
                onClick={() => set({ tab: t.value === 'all' ? null : t.value })}
                className={cn('glass h-[34px] shrink-0 px-4 text-[13.5px] font-medium', tab === t.value && 'glass-active')}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'all' && (
            <section className="mt-7">
              <SectionTitle>Folders</SectionTitle>
              <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
                {folders.map(([name, info]) => (
                  <li key={name}>
                    <button
                      type="button"
                      onClick={() => set({ folder: name, tab: null })}
                      className="flex w-full items-center gap-3 rounded-[18px] bg-surface p-3 text-left shadow-[0_0_0_1px_var(--border)] transition-[box-shadow,transform] duration-200 hover:shadow-[0_0_0_1px_var(--border),0_6px_18px_-8px_rgb(30_26_80/0.18)] active:scale-[0.98]"
                    >
                      <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-primary-soft text-primary">
                        <Folder size={19} weight="Filled" fillOpacity={0.18} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-semibold text-fg">{name}</span>
                        <span className="block text-[12px] text-muted">{pluralize(info.count, 'file')}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      {/* Toolbar */}
      <div className="mt-8 flex min-h-10 items-center justify-between gap-3">
        {selected.size > 0 ? (
          <div className="anim-fade-in flex items-center gap-1">
            <button type="button" onClick={() => setSelected(new Set())} aria-label="Clear selection" className="ghost size-9 text-fg">
              <X size={18} />
            </button>
            <span className="mr-2 text-[14px] font-semibold text-fg">{selected.size} selected</span>
            <Button size="sm" icon={Download} onClick={() => void download(selectedFiles)}>
              Download
            </Button>
            <Button size="sm" icon={Trash2} className="text-danger" onClick={() => remove([...selected])}>
              Delete
            </Button>
          </div>
        ) : (
          <SectionTitle>{folder ? 'Files' : TABS.find((t) => t.value === tab)!.label}</SectionTitle>
        )}
        <div className="flex items-center gap-2">
          <Menu
            width={200}
            title="Sort by"
            items={(['date', 'name', 'size'] as Sort[]).map((s) => ({
              label: { name: 'Name', date: 'Date modified', size: 'Size' }[s],
              checked: sort === s,
              onSelect: () => setSort(s),
            }))}
            trigger={(p) => (
              <Button size="sm" icon={ArrowDownUp} {...p}>
                <span className="hidden sm:inline">{sortLabel}</span>
              </Button>
            )}
          />
          <Segmented
            label="Layout"
            iconOnly
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'list', label: 'List', icon: List },
              { value: 'grid', label: 'Grid', icon: LayoutGrid },
            ]}
          />
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          icon={FolderOpen}
          title="Nothing here yet"
          description="Upload documents, videos and other files. They’re encrypted before they leave this device."
          action={
            <Button variant="primary" icon={FileUp} onClick={() => pickAndUpload('')}>
              Upload files
            </Button>
          }
        />
      ) : layout === 'list' ? (
        <div className="mt-2">
          <div className="hidden items-center gap-4 border-b border-line px-3 pb-2 text-[12px] font-semibold uppercase tracking-wide text-subtle md:flex">
            <span className="w-[22px]" />
            <span className="flex-1">Name</span>
            <span className="w-28">Folder</span>
            <span className="w-32">Modified</span>
            <span className="w-20 text-right">Size</span>
            <span className="w-9" />
          </div>
          <ul>
            {visible.map((f) => {
              const on = selected.has(f.id);
              return (
                <li
                  key={f.id}
                  className={cn('group flex items-center gap-3 rounded-2xl px-2 py-2 transition-colors md:gap-4 md:px-3', on ? 'bg-primary-soft' : 'hover:bg-fg/[0.035]')}
                >
                  <button type="button" onClick={() => toggle(f.id)} aria-label={on ? `Deselect ${f.name}` : `Select ${f.name}`} className="shrink-0">
                    <SelectCheck checked={on} className={cn(!on && selected.size === 0 && '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100')} />
                  </button>
                  <button type="button" onClick={() => (selected.size ? toggle(f.id) : openFilePreview(visible, visible.indexOf(f)))} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <FileBadge kind={f.kind} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-semibold text-fg">{f.name}</span>
                      <span className="block truncate text-[12.5px] text-muted md:hidden">
                        {formatDate(f.updatedAt)} · {formatBytes(f.bytes)}
                      </span>
                      <span className="hidden text-[12px] text-subtle md:block">{extensionOf(f.name)}</span>
                    </span>
                  </button>
                  <span className="hidden w-28 truncate text-[13px] text-muted md:block">{f.folder}</span>
                  <span className="hidden w-32 text-[13px] text-muted md:block">{formatDate(f.updatedAt)}</span>
                  <span className="hidden w-20 text-right text-[13px] tabular-nums text-muted md:block">{formatBytes(f.bytes)}</span>
                  <Menu
                    width={200}
                    title={f.name}
                    items={fileActions(f)}
                    trigger={(p) => (
                      <button type="button" aria-label={`Actions for ${f.name}`} className="ghost size-9 shrink-0 text-muted" {...p}>
                        <MoreHorizontal size={18} />
                      </button>
                    )}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
          {visible.map((f) => {
            const on = selected.has(f.id);
            return (
              <li key={f.id} className="group relative">
                <button
                  type="button"
                  onClick={() => (selected.size ? toggle(f.id) : openFilePreview(visible, visible.indexOf(f)))}
                  className={cn(
                    'flex w-full flex-col items-start rounded-[20px] p-3.5 text-left transition-[box-shadow,background-color] duration-200',
                    on ? 'bg-primary-soft shadow-[0_0_0_1.5px_var(--primary)]' : 'bg-surface shadow-[0_0_0_1px_var(--border)] hover:shadow-[0_0_0_1px_var(--border),0_6px_18px_-8px_rgb(30_26_80/0.18)]',
                  )}
                >
                  <FileBadge kind={f.kind} size={48} />
                  <span className="mt-4 line-clamp-2 min-h-[2.5em] text-[13.5px] font-semibold leading-tight text-fg">{f.name}</span>
                  <span className="mt-1 text-[12px] text-muted">{formatBytes(f.bytes)}</span>
                </button>
                <div className="absolute right-2 top-2">
                  <Menu
                    width={200}
                    title={f.name}
                    items={fileActions(f)}
                    trigger={(p) => (
                      <button type="button" aria-label={`Actions for ${f.name}`} className="ghost size-8 text-muted" {...p}>
                        <MoreHorizontal size={17} />
                      </button>
                    )}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <PromptDialog
        open={Boolean(renaming)}
        onClose={() => setRenaming(null)}
        title="Rename file"
        label="File name"
        initialValue={renaming?.name ?? ''}
        submitLabel="Rename"
        selectUntil={(v) => (v.lastIndexOf('.') > 0 ? v.lastIndexOf('.') : v.length)}
        onSubmit={(name) => renaming && void renameFile(renaming.id, name)}
      />
    </>
  );
}

const COLLECTIONS = [
  { to: '/map', label: 'Places', icon: MapPin, mobileOnly: true },
  { to: '/sharing', label: 'Sharing', icon: Share2, mobileOnly: true },
  { to: '/favorites', label: 'Favorites', icon: Heart, mobileOnly: true },
  { to: '/recent', label: 'Recent', icon: Clock3, mobileOnly: true },
  { to: '/duplicates', label: 'Duplicates', icon: Copy, mobileOnly: false },
  { to: '/processing', label: 'Processing', icon: CloudCog, mobileOnly: false },
  { to: '/trash', label: 'Trash', icon: Trash2, mobileOnly: true },
];

/** Shortcuts to collections that don't have room in the phone tab bar. */
function Collections() {
  const processing = useProcessing((s) => Object.keys(s.items).length);
  return (
    <ul className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex lg:flex-wrap">
      {COLLECTIONS.filter((c) => c.to !== '/processing' || processing > 0).map((c) => (
        <li key={c.to} className={cn(c.mobileOnly && 'lg:hidden')}>
          <Link to={c.to} className="flex items-center gap-2.5 rounded-[16px] bg-surface px-3 py-2.5 text-[14px] font-semibold text-fg shadow-[0_0_0_1px_var(--border)] transition-shadow hover:shadow-[0_0_0_1px_var(--border),0_6px_18px_-8px_rgb(30_26_80/0.18)]">
            <c.icon size={17} className="text-primary" aria-hidden />
            {c.label}
            {c.to === '/processing' && <span className="ml-auto rounded-full bg-[#f5b83d]/20 px-1.5 text-[11px] font-bold text-[#a8690a]">{processing}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
