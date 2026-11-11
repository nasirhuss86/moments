import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPinOff } from '../components/ui/icons';
import { useActivePhotos } from '../hooks/usePhotos';
import { useOpenPhoto } from '../hooks/useOpenPhoto';
import { mediaUrl } from '../services/media';
import type { Photo } from '../types';
import { pluralize } from '../utils/format';
import { PageHeader } from '../components/layout/PageHeader';
import { EmptyState } from '../components/ui/Primitives';

import { HeaderSkeleton } from '../components/ui/Skeletons';
import { useLibrary } from '../stores/library';
const CELL_PX = 72;

function markerHtml(count: number) {
  return `<div class="moments-pin"><div class="moments-pin-img"></div>${count > 1 ? `<span class="moments-pin-count">${count > 999 ? '999+' : count}</span>` : ''}</div>`;
}

/** Photos with GPS on a map, clustered by screen distance. Thumbnails are decrypted on this device. */
export default function MapPage() {
  const libLoaded = useLibrary((st) => st.loaded);
  const photos = useActivePhotos();
  const located = useMemo(() => photos.filter((p) => p.gps), [photos]);
  const open = useOpenPhoto();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const tiles = useRef<L.TileLayer | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, worldCopyJump: true, attributionControl: true }).setView([20, 0], 2);
    layer.current = L.layerGroup().addTo(map.current);
    return () => {
      map.current?.remove();
      map.current = null;
    };
  }, [located.length > 0]);

  useEffect(() => {
    if (!map.current) return;
    tiles.current?.remove();
    // OpenStreetMap's standard tiles need no API key. Dark mode darkens the same tiles with a CSS filter.
    tiles.current = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map.current);
  }, [located.length > 0]);

  useEffect(() => {
    const m = map.current;
    if (!m || !located.length) return;
    const bounds = L.latLngBounds(located.map((p) => [p.gps!.lat, p.gps!.lng] as [number, number]));
    m.fitBounds(bounds, { padding: [60, 60], maxZoom: 13 });
  }, [located.length > 0]); // fit once

  useEffect(() => {
    const m = map.current;
    const g = layer.current;
    if (!m || !g) return;
    const draw = () => {
      g.clearLayers();
      const cells = new Map<string, Photo[]>();
      for (const p of located) {
        const pt = m.project([p.gps!.lat, p.gps!.lng], m.getZoom());
        const k = `${Math.floor(pt.x / CELL_PX)}:${Math.floor(pt.y / CELL_PX)}`;
        cells.set(k, [...(cells.get(k) ?? []), p]);
      }
      for (const group of cells.values()) {
        const lat = group.reduce((n, p) => n + p.gps!.lat, 0) / group.length;
        const lng = group.reduce((n, p) => n + p.gps!.lng, 0) / group.length;
        const cover = group.find((p) => p.isFavorite) ?? group[0];
        const marker = L.marker([lat, lng], {
          icon: L.divIcon({ html: markerHtml(group.length), className: '', iconSize: [56, 56], iconAnchor: [28, 62] }),
          title: group.length > 1 ? pluralize(group.length, 'photo') : cover.title,
          keyboard: true,
        });
        marker.on('add', () => {
          if (!cover.parts.thumb) return;
          void mediaUrl(cover, 'thumb')
            .then((u) => {
              const img = marker.getElement()?.querySelector<HTMLElement>('.moments-pin-img');
              if (img) img.style.backgroundImage = `url("${u}")`;
            })
            .catch(() => {});
        });
        marker.on('click', () => {
          if (group.length > 1 && m.getZoom() < 16) {
            m.flyToBounds(L.latLngBounds(group.map((p) => [p.gps!.lat, p.gps!.lng] as [number, number])), { padding: [80, 80], maxZoom: 17, duration: 0.6 });
          } else {
            open(group[0].id, group.map((p) => p.id));
          }
        });
        g.addLayer(marker);
      }
    };
    draw();
    m.on('zoomend', draw);
    return () => {
      m.off('zoomend', draw);
    };
  }, [located, open]);

  if (!libLoaded) return <div className="flex h-[calc(100dvh-180px)] min-h-[420px] flex-col lg:h-[calc(100dvh-140px)]">
      <HeaderSkeleton actions={0} />
      <div className="skeleton mt-5 flex-1 rounded-[24px]" />
    </div>;

  return (
    <div className="flex h-[calc(100dvh-180px)] min-h-[420px] flex-col lg:h-[calc(100dvh-140px)]">
      <PageHeader className="pt-4 lg:pt-3" title="Places" subtitle={located.length ? `${pluralize(located.length, 'photo')} with a location` : 'Photos with GPS show up on the map'} />
      {located.length === 0 ? (
        <EmptyState icon={MapPinOff} title="No locations yet" description="Photos taken with location turned on appear here automatically. The location is read on your device and stored encrypted." />
      ) : (
        <div ref={el} className="mt-5 min-h-0 flex-1 overflow-hidden rounded-[24px] shadow-[0_0_0_1px_var(--border)]" role="region" aria-label="Map of your photos" />
      )}
    </div>
  );
}
