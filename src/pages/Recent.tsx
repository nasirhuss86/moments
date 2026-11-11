import { useMemo } from 'react';
import { Clock3 } from '../components/ui/icons';
import { applyFilter, RECENT_DAYS, useActivePhotos } from '../hooks/usePhotos';
import { pluralize } from '../utils/format';
import { LayoutSwitcher, PageHeader } from '../components/layout/PageHeader';
import { PhotoFeed } from '../components/gallery/PhotoFeed';
import { SelectionBar } from '../components/gallery/SelectionBar';
import { EmptyState } from '../components/ui/Primitives';
import { SelectButton } from './shared';

export default function Recent() {
  const photos = useActivePhotos();
  const recent = useMemo(() => applyFilter(photos, 'recent'), [photos]);
  const ids = useMemo(() => recent.map((p) => p.id), [recent]);

  return (
    <>
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Recent"
        subtitle={`${pluralize(recent.length, 'item')} added in the last ${RECENT_DAYS} days`}
        actions={
          <>
            <SelectButton disabled={!recent.length} />
            <LayoutSwitcher className="hidden sm:inline-flex" />
            <LayoutSwitcher compact className="sm:hidden" />
          </>
        }
      />
      <div className="mt-5 lg:mt-7">
        <PhotoFeed
          photos={recent}
          groupBy="day"
          dateField="addedAt"
          empty={<EmptyState icon={Clock3} title="Nothing new" description={`Photos added in the last ${RECENT_DAYS} days will show up here.`} />}
        />
      </div>
      <SelectionBar allIds={ids} />
    </>
  );
}
