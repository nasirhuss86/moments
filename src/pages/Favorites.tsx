import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Heart } from '../components/ui/icons';
import { useActivePhotos } from '../hooks/usePhotos';
import { pluralize } from '../utils/format';
import { LayoutSwitcher, PageHeader } from '../components/layout/PageHeader';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { SelectionBar } from '../components/gallery/SelectionBar';
import { EmptyState } from '../components/ui/Primitives';
import { SelectButton } from './shared';

export default function Favorites() {
  const photos = useActivePhotos();
  const favorites = useMemo(() => photos.filter((p) => p.isFavorite), [photos]);
  const ids = useMemo(() => favorites.map((p) => p.id), [favorites]);

  return (
    <>
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Favorites"
        subtitle={favorites.length ? pluralize(favorites.length, 'favorite') : 'The photos you love most'}
        actions={
          <>
            <SelectButton disabled={!favorites.length} />
            <LayoutSwitcher className="hidden sm:inline-flex" />
            <LayoutSwitcher compact className="sm:hidden" />
          </>
        }
      />
      <div className="mt-5 lg:mt-7">
        <PhotoFeed
          photos={favorites}
          empty={
            <EmptyState
              icon={Heart}
              title="No favorites yet"
              description="Tap the heart on any photo and it will be saved here."
              action={
                <Link to="/" className="glass glass-primary h-10 px-[18px] text-sm font-semibold">
                  Browse photos
                </Link>
              }
            />
          }
        />
      </div>
      <SelectionBar allIds={ids} />
    </>
  );
}
