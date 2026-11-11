import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Camera, Calendar, FileText, Film, Heart, Lock, MapPin, Search as SearchIcon, SearchX, Smartphone, X } from '../components/ui/icons';
import { matchesQuery, useActivePhotos } from '../hooks/usePhotos';
import { useLibrary } from '../stores/library';
import { useUi } from '../stores/ui';
import type { Photo } from '../types';
import { formatBytes, formatDate, pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { SelectionBar } from '../components/gallery/SelectionBar';
import { AlbumCover } from '../components/albums/AlbumCover';
import { EmptyState, SectionTitle } from '../components/ui/Primitives';
import { MediaImage } from '../components/ui/MediaImage';

const monthName = (d: Date) => d.toLocaleString(undefined, { month: 'long' });

function Tile({ label, sub, photo, onClick, icon: Icon }: { label: string; sub: string; photo?: Photo; onClick: () => void; icon: typeof MapPin }) {
  return (
    <button type="button" onClick={onClick} className="group relative block aspect-[16/10] w-full overflow-hidden rounded-[18px] bg-primary-soft text-left">
      {photo ? (
        <MediaImage photo={photo} variant="thumb" imgClassName="transition-transform duration-500 ease-out-soft group-hover:scale-[1.05]" />
      ) : (
        <span className="absolute inset-0 flex items-center justify-center text-primary">
          <Icon size={28} strokeWidth={1.7} />
        </span>
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/5 to-transparent" />
      <span className="absolute inset-x-3 bottom-2.5">
        <span className="block truncate text-[15px] font-bold text-white drop-shadow-sm">{label}</span>
        <span className="block text-[11.5px] font-medium text-white/80">{sub}</span>
      </span>
    </button>
  );
}

export default function Search() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const photos = useActivePhotos();
  const albums = useLibrary((s) => s.albums);
  const files = useLibrary((s) => s.files);

  useEffect(() => {
    if (window.matchMedia('(max-width: 1023px)').matches && !q) inputRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setQ = (v: string) =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        if (v) n.set('q', v);
        else n.delete('q');
        return n;
      },
      { replace: true },
    );

  const results = useMemo(() => {
    const query = q.trim();
    if (!query) return null;
    const lower = query.toLowerCase();
    return {
      photos: photos.filter((p) => matchesQuery(p, query)),
      albums: albums.filter((a) => a.title.toLowerCase().includes(lower) || a.description?.toLowerCase().includes(lower) || a.ownerName.toLowerCase().includes(lower)),
      files: files.filter((f) => !f.deletedAt && (f.name.toLowerCase().includes(lower) || f.folder.toLowerCase().includes(lower))),
    };
  }, [q, photos, albums, files]);
  const ids = useMemo(() => results?.photos.map((p) => p.id) ?? [], [results]);

  // Suggestions come only from what's actually in the library.
  const suggestions = useMemo(() => {
    const count = <T,>(list: T[], key: (t: T) => string | undefined) => {
      const m = new Map<string, Photo[]>();
      list.forEach((t) => {
        const k = key(t);
        if (k) m.set(k, [...(m.get(k) ?? []), t as unknown as Photo]);
      });
      return [...m.entries()].sort((a, b) => b[1].length - a[1].length);
    };
    const quick = [
      { q: 'favorite', label: 'Favorites', icon: Heart, list: photos.filter((p) => p.isFavorite) },
      { q: 'video', label: 'Videos', icon: Film, list: photos.filter((p) => p.isVideo) },
      { q: 'screenshot', label: 'Screenshots', icon: Smartphone, list: photos.filter((p) => p.category === 'screenshots') },
      { q: 'located', label: 'With location', icon: MapPin, list: photos.filter((p) => p.gps) },
    ].filter((c) => c.list.length);
    const places = count(photos, (p) => p.location).slice(0, 12);
    const cameras = count(photos, (p) => p.camera).slice(0, 8);
    const months = count(photos, (p) => {
      const d = new Date(p.takenAt);
      return `${monthName(d)} ${d.getFullYear()}`;
    }).slice(0, 10);
    return { quick, places, cameras, months };
  }, [photos]);

  const total = results ? results.photos.length + results.albums.length + results.files.length : 0;
  const cover = (list: Photo[]) => list.find((p) => p.parts.thumb && !p.isVideo) ?? list[0];

  return (
    <>
      {/* Mobile search header */}
      <div className="pt-safe sticky top-0 z-30 -mx-4 bg-bg/85 px-4 pb-3 backdrop-blur-xl sm:-mx-6 sm:px-6 lg:hidden">
        <div className="flex items-center gap-2 pt-2.5">
          <button type="button" onClick={() => navigate(-1)} aria-label="Back" className="ghost -ml-2 size-10 text-fg">
            <ArrowLeft size={21} />
          </button>
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              inputRef.current?.blur();
            }}
            className="search-field flex h-11 flex-1 items-center gap-2.5 rounded-full pl-4 pr-1.5"
          >
            <SearchIcon size={18} className="shrink-0 text-muted" aria-hidden />
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search your photos..."
              aria-label="Search your photos"
              className="h-full min-w-0 flex-1 bg-transparent text-[16px] font-medium text-fg outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
            />
            {q && (
              <button type="button" onClick={() => setQ('')} aria-label="Clear search" className="ghost size-8 text-muted">
                <X size={16} />
              </button>
            )}
          </form>
        </div>
      </div>

      <div className="hidden pt-3 lg:block">
        <PageHeader title={q ? `“${q}”` : 'Search'} subtitle={q ? pluralize(total, 'result') : 'Find photos by name, place, month, camera, album or file type'} />
      </div>

      {!results ? (
        <div className="anim-rise-in mt-4 flex flex-col gap-9 lg:mt-8">
          {photos.length === 0 && <EmptyState icon={SearchIcon} title="Nothing to search yet" description="Upload photos and you’ll be able to search them here." />}
          {suggestions.quick.length > 0 && (
            <section>
              <SectionTitle>Quick finds</SectionTitle>
              <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4">
                {suggestions.quick.map((c) => (
                  <li key={c.q}>
                    <Tile label={c.label} sub={pluralize(c.list.length, 'item')} photo={cover(c.list)} icon={c.icon} onClick={() => setQ(c.q)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {suggestions.months.length > 0 && (
            <section>
              <SectionTitle>Months</SectionTitle>
              <ul className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-5">
                {suggestions.months.map(([label, list]) => (
                  <li key={label}>
                    <Tile label={label} sub={pluralize(list.length, 'item')} photo={cover(list)} icon={Calendar} onClick={() => setQ(label)} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {suggestions.places.length > 0 && (
            <section>
              <SectionTitle>Places</SectionTitle>
              <div className="mt-3 flex flex-wrap gap-2">
                {suggestions.places.map(([place, list]) => (
                  <button key={place} type="button" onClick={() => setQ(place)} className="glass h-9 px-3.5 text-[13.5px] font-medium">
                    <MapPin size={14} className="text-primary" aria-hidden /> {place} <span className="text-muted">{list.length}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          {suggestions.cameras.length > 0 && (
            <section>
              <SectionTitle>Cameras</SectionTitle>
              <div className="mt-3 flex flex-wrap gap-2">
                {suggestions.cameras.map(([camera, list]) => (
                  <button key={camera} type="button" onClick={() => setQ(camera)} className="glass h-9 px-3.5 text-[13.5px] font-medium">
                    <Camera size={14} className="text-primary" aria-hidden /> {camera} <span className="text-muted">{list.length}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <p className="flex items-center gap-2 text-[13px] text-muted">
            <Lock size={14} aria-hidden /> Search runs privately on this device over your decrypted library. It doesn’t analyze image contents.
          </p>
        </div>
      ) : total === 0 ? (
        <EmptyState icon={SearchX} title={`No results for “${q}”`} description="Try a file name, a month like “March 2026”, a camera, a place you’ve added or an album name." />
      ) : (
        <div className="anim-rise-in mt-3 flex flex-col gap-8 lg:mt-7">
          <p className="text-[13px] font-medium text-muted lg:hidden">{pluralize(total, 'result')}</p>

          {results.albums.length > 0 && (
            <section>
              <SectionTitle>Albums</SectionTitle>
              <ul className="no-scrollbar -mx-4 mt-3 flex gap-3 overflow-x-auto px-4 sm:mx-0 sm:px-0">
                {results.albums.map((a) => (
                  <li key={a.id} className="w-[132px] shrink-0">
                    <Link to={`/albums/${a.id}`} className="group block">
                      <AlbumCover photo={a.cover} className="aspect-square rounded-[16px]" />
                      <p className="mt-2 truncate text-[14px] font-semibold text-fg">{a.title}</p>
                      <p className="text-[12.5px] text-muted">{pluralize(a.itemCount, 'item')}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {results.photos.length > 0 && (
            <section>
              <SectionTitle className="mb-3">
                Photos <span className="font-medium text-muted">· {results.photos.length}</span>
              </SectionTitle>
              <PhotoFeed photos={results.photos} groupBy="none" />
            </section>
          )}

          {results.files.length > 0 && (
            <section>
              <SectionTitle>Files</SectionTitle>
              <ul className="mt-2">
                {results.files.map((f, i) => (
                  <li key={f.id}>
                    <button type="button" onClick={() => useUi.getState().openFilePreview(results.files, i)} className="flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors hover:bg-fg/[0.04]">
                      <span className="flex size-10 items-center justify-center rounded-[12px] bg-surface-2 text-muted">
                        <FileText size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-semibold text-fg">{f.name}</span>
                        <span className="block text-[12.5px] text-muted">
                          {f.folder} · {formatDate(f.updatedAt)} · {formatBytes(f.bytes)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      <SelectionBar allIds={ids} />
    </>
  );
}
