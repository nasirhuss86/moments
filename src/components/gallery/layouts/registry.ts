import { Grid3x3, LayoutDashboard, LayoutGrid } from '../../ui/icons';
import type { GalleryLayout } from '../../../types';
import type { GalleryLayoutDefinition } from './types';
import { MasonryGallery } from './MasonryGallery';
import { TimelineGallery } from './TimelineGallery';
import { StudioGallery } from './StudioGallery';

export const GALLERY_LAYOUTS: Record<GalleryLayout, GalleryLayoutDefinition> = {
  mosaic: {
    id: 'mosaic',
    name: 'Mosaic',
    description: 'Explore your photos in a beautiful staggered masonry grid.',
    icon: LayoutDashboard,
    // A discovery feed: one continuous, balanced masonry with no gaps at date breaks.
    timeline: 'none',
    dateSections: false,
    bleedOnMobile: false,
    Component: MasonryGallery,
  },
  timeline: {
    id: 'timeline',
    name: 'Timeline',
    description: 'Browse photos in a familiar, compact date-organized grid.',
    icon: Grid3x3,
    timeline: 'day',
    dateSections: true,
    bleedOnMobile: false,
    Component: TimelineGallery,
  },
  studio: {
    id: 'studio',
    name: 'Studio',
    description: 'Enjoy a clean, spacious photography experience.',
    icon: LayoutGrid,
    timeline: 'month',
    dateSections: true,
    bleedOnMobile: true,
    Component: StudioGallery,
  },
};

export const GALLERY_LAYOUT_ORDER: GalleryLayout[] = ['mosaic', 'timeline', 'studio'];
