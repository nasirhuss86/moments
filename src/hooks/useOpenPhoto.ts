import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useUi } from '../stores/ui';

/** Opens the viewer via `?photo=<id>` so the browser back button closes it. */
export function useOpenPhoto() {
  const [, setParams] = useSearchParams();
  const setViewerList = useUi((s) => s.setViewerList);

  return useCallback(
    (id: string, list: string[]) => {
      setViewerList(list);
      setParams(
        (p) => {
          const next = new URLSearchParams(p);
          next.set('photo', id);
          return next;
        },
        { state: { viewer: true } },
      );
    },
    [setParams, setViewerList],
  );
}
