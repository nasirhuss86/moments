import type { Photo } from '../types';

export interface Memory {
  id: string;
  kind: 'on-this-day' | 'trip' | 'this-week' | 'best-of';
  title: string;
  subtitle: string;
  photos: Photo[];
  cover: Photo;
}

const DAY = 86_400_000;
const monthDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const monthYear = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** Prefers favorites and landscape shots for covers. */
function pickCover(photos: Photo[]) {
  return photos.find((p) => p.isFavorite && !p.isVideo) ?? photos.find((p) => !p.isVideo && p.width >= p.height) ?? photos[0];
}

function mostCommon(values: (string | undefined)[]) {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/**
 * Builds memories on the device from decrypted metadata only:
 * on this day in past years, trips away from home, this week, and the best of past months.
 */
export function computeMemories(all: Photo[], now = new Date()): Memory[] {
  const photos = all.filter((p) => !p.deletedAt).sort((a, b) => a.takenAt.localeCompare(b.takenAt));
  if (photos.length < 3) return [];
  const out: Memory[] = [];
  const t = now.getTime();

  // On this day (±1 day, previous years), one memory per year.
  const byYear = new Map<number, Photo[]>();
  for (const p of photos) {
    const d = new Date(p.takenAt);
    if (d.getFullYear() >= now.getFullYear()) continue;
    const sameDay = new Date(now.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (Math.abs(sameDay - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) <= DAY) {
      byYear.set(d.getFullYear(), [...(byYear.get(d.getFullYear()) ?? []), p]);
    }
  }
  for (const [year, list] of [...byYear.entries()].sort((a, b) => b[0] - a[0])) {
    if (list.length < 2) continue;
    const ago = now.getFullYear() - year;
    out.push({ id: `otd-${year}`, kind: 'on-this-day', title: 'On this day', subtitle: `${ago} year${ago > 1 ? 's' : ''} ago · ${year}`, photos: list, cover: pickCover(list) });
  }

  // Trips: runs of photos taken far from "home" (the most common place), close together in time.
  const located = photos.filter((p) => p.gps);
  if (located.length >= 8) {
    const cells = new Map<string, { n: number; lat: number; lng: number }>();
    for (const p of located) {
      const k = `${p.gps!.lat.toFixed(1)},${p.gps!.lng.toFixed(1)}`;
      const c = cells.get(k) ?? { n: 0, lat: p.gps!.lat, lng: p.gps!.lng };
      c.n++;
      cells.set(k, c);
    }
    const home = [...cells.values()].sort((a, b) => b.n - a.n)[0];
    let run: Photo[] = [];
    const flush = () => {
      const span = run.length ? new Date(run[run.length - 1].takenAt).getTime() - new Date(run[0].takenAt).getTime() : 0;
      if (run.length >= 6 && span >= DAY * 0.5) {
        const first = new Date(run[0].takenAt);
        const last = new Date(run[run.length - 1].takenAt);
        const place = mostCommon(run.map((p) => p.location));
        const range = first.toDateString() === last.toDateString() ? monthDay.format(first) : `${monthDay.format(first)} – ${monthDay.format(last)}`;
        out.push({ id: `trip-${run[0].id}`, kind: 'trip', title: place ? `Trip to ${place}` : 'Trip', subtitle: `${range}, ${last.getFullYear()} · ${run.length} photos`, photos: run, cover: pickCover(run) });
      }
      run = [];
    };
    for (const p of located) {
      const away = km(p.gps!, home) > 80;
      const prev = run[run.length - 1];
      const gap = prev ? new Date(p.takenAt).getTime() - new Date(prev.takenAt).getTime() : 0;
      if (away && (!prev || gap < 2 * DAY)) run.push(p);
      else {
        flush();
        if (away) run.push(p);
      }
    }
    flush();
  }

  // This week.
  const week = photos.filter((p) => t - new Date(p.takenAt).getTime() < 7 * DAY && new Date(p.takenAt).getTime() <= t);
  if (week.length >= 5) out.push({ id: 'this-week', kind: 'this-week', title: 'This week', subtitle: `${week.length} photos`, photos: week, cover: pickCover(week) });

  // Best of a past month: months with several favorites.
  const favMonths = new Map<string, Photo[]>();
  for (const p of photos) {
    if (!p.isFavorite) continue;
    const d = new Date(p.takenAt);
    if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) continue;
    const k = `${d.getFullYear()}-${d.getMonth()}`;
    favMonths.set(k, [...(favMonths.get(k) ?? []), p]);
  }
  for (const list of [...favMonths.values()].reverse().slice(0, 3)) {
    if (list.length < 3) continue;
    const label = monthYear.format(new Date(list[0].takenAt));
    out.push({ id: `best-${label}`, kind: 'best-of', title: `Best of ${label.split(' ')[0]}`, subtitle: `${label} · ${list.length} favorites`, photos: list, cover: pickCover(list) });
  }

  return out.slice(0, 12);
}
