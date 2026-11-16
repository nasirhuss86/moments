import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { Plus } from '../ui/icons';
import { useUi } from '../../stores/ui';
import { useIsDesktop } from '../../hooks/useMediaQuery';
import { ScrollRootContext } from '../../hooks/useScrollRoot';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import { BottomNav, MobileHeader } from './MobileChrome';
import { PhotoViewer } from '../photo-viewer/PhotoViewer';
import { AddSheet } from '../upload/AddSheet';
import { UploadPanel } from '../upload/UploadPanel';
import { DropOverlay } from '../upload/DropOverlay';
import { AlbumPicker } from '../albums/AlbumPicker';
import { Toaster } from '../ui/Toaster';
import { StepUpDialog } from '../StepUpDialog';
import { CommandPalette, KeyboardShortcuts } from '../CommandPalette';
import { ShareSheet } from '../sharing/ShareSheet';
import { Slideshow } from '../photo-viewer/Slideshow';
import { FilePreview } from '../files/FilePreview';
import { useSession } from '../../stores/session';
import { listenForLibraryChanges, useLibrary } from '../../stores/library';
import { useProcessing } from '../../stores/processing';
import { useMaintenance } from '../../stores/maintenance';
import { Logo } from '../ui/Logo';

/** Signed-in app. Redirects to sign-in, then loads and decrypts the library. */
export function AppShell() {
  const status = useSession((s) => s.status);
  const location = useLocation();

  useEffect(() => {
    if (status !== 'ready') return;
    const stopLibrarySync = listenForLibraryChanges();
    void useLibrary.getState().load();
    useProcessing.getState().start();
    const stopMaintenance = useMaintenance.getState().start();
    return () => {
      stopLibrarySync();
      stopMaintenance();
      useProcessing.getState().stop();
      useLibrary.getState().reset();
    };
  }, [status]);

  if (status === 'loading') return <Splash />;
  if (status === 'signedOut') return <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  return <Shell />;
}

export function Splash() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-sidebar">
      <Logo stacked center />
      <span className="h-1 w-24 overflow-hidden rounded-full bg-primary-soft">
        <span className="block h-full w-1/2 animate-[shimmer_1.2s_linear_infinite] rounded-full bg-primary" />
      </span>
    </div>
  );
}

function Shell() {
  const { pathname, search } = useLocation();
  const libraryLoaded = useLibrary((s) => s.loaded);
  const selecting = useUi((s) => s.selecting || s.selection.size > 0);
  const setAddSheetOpen = useUi((s) => s.setAddSheetOpen);
  const heroPage = pathname === '/dashboard';
  const desktop = useIsDesktop();
  const [card, setCard] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (libraryLoaded) void useLibrary.getState().refreshChanges().catch(() => {});
  }, [pathname, search, libraryLoaded]);
  // The card scrolls on its own, so reset it on navigation like the browser does for the window.
  useEffect(() => {
    if (card) card.scrollTop = 0;
    else window.scrollTo(0, 0);
  }, [pathname, card]);

  return (
    <div className="flex min-h-dvh bg-bg lg:h-dvh lg:overflow-hidden lg:bg-sidebar">
      <Sidebar />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <TopBar />
        {/* Desktop gallery content scrolls inside its own rounded surface below the app bar. */}
        <div
          ref={setCard}
          className="card-scroll flex min-h-0 min-w-0 flex-1 flex-col lg:mx-3 lg:mb-3 lg:overflow-y-auto lg:overscroll-contain lg:rounded-[28px] lg:bg-bg lg:shadow-[0_0_0_1px_rgb(44_51_61/0.04),0_10px_40px_-18px_rgb(44_51_61/0.12)] dark:lg:shadow-[0_0_0_1px_rgb(255_255_255/0.05),0_10px_40px_-18px_rgb(0_0_0/0.6)]"
        >
          <ScrollRootContext.Provider value={desktop ? card : null}>
            {pathname !== '/search' && <MobileHeader transparent={heroPage} />}
            <main
              key={pathname.split('/')[1]}
              className="anim-page w-full min-w-0 flex-1 px-4 pb-[calc(96px+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-16"
            >
              <Outlet />
            </main>
          </ScrollRootContext.Provider>
        </div>
      </div>

      {!selecting && <BottomNav />}

      {!selecting && (
        <button
          type="button"
          aria-label="Add photos, videos or files"
          onClick={() => setAddSheetOpen(true)}
          className="glass glass-primary fixed bottom-9 right-10 z-40 hidden size-14 lg:inline-flex"
        >
          <Plus size={26} strokeWidth={2.5} aria-hidden />
        </button>
      )}

      <PhotoViewer />
      <AddSheet />
      <UploadPanel />
      <DropOverlay />
      <AlbumPicker />
      <ShareSheet />
      <Slideshow />
      <FilePreview />
      <Toaster />
      <StepUpDialog />
      <CommandPalette />
      <KeyboardShortcuts />
    </div>
  );
}
