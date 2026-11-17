import { lazy, Suspense, useEffect } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import { AppShell, Splash } from './components/layout/AppShell';
import { useThemeSync } from './hooks/useTheme';
import { useAutoHideScrollbars } from './hooks/useAutoHideScrollbars';
import Photos from './pages/Photos';
import { PageSkeleton } from './components/ui/Skeletons';
import { usePreferences } from './stores/preferences';
import { useSession } from './stores/session';
import { useSecureVaultAutoLock } from './hooks/useSecureVaultAutoLock';

const Albums = lazy(() => import('./pages/Albums'));
const AlbumDetail = lazy(() => import('./pages/AlbumDetail'));
const Favorites = lazy(() => import('./pages/Favorites'));
const Recent = lazy(() => import('./pages/Recent'));
const Search = lazy(() => import('./pages/Search'));
const Library = lazy(() => import('./pages/Library'));
const Trash = lazy(() => import('./pages/Trash'));
const Settings = lazy(() => import('./pages/Settings'));
const Sharing = lazy(() => import('./pages/Sharing'));
const MapPage = lazy(() => import('./pages/MapPage'));
const Duplicates = lazy(() => import('./pages/Duplicates'));
const Processing = lazy(() => import('./pages/Processing'));
const Automations = lazy(() => import('./pages/Automations'));
const CloudTransfers = lazy(() => import('./pages/CloudTransfers'));
const Admin = lazy(() => import('./pages/Admin'));
const SecureVault = lazy(() => import('./pages/SecureVault'));
const Auth = lazy(() => import('./pages/Auth'));
const SharePublic = lazy(() => import('./pages/SharePublic'));
const DropUpload = lazy(() => import('./pages/DropUpload'));
const Invite = lazy(() => import('./pages/Invite'));
const Landing = lazy(() => import('./pages/Landing'));
const GetExtension = lazy(() => import('./pages/GetExtension'));

const page = (el: React.ReactNode) => <Suspense fallback={<PageSkeleton />}>{el}</Suspense>;
const standalone = (el: React.ReactNode) => <Suspense fallback={<Splash />}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: '/', element: standalone(<Landing />) },
  { path: '/welcome', element: <Navigate to="/" replace /> },
  { path: '/login', element: standalone(<Auth mode="login" />) },
  { path: '/signup', element: standalone(<Auth mode="signup" />) },
  { path: '/extension', element: standalone(<GetExtension />) },
  { path: '/s/:id', element: standalone(<SharePublic />) },
  { path: '/u/:id', element: standalone(<DropUpload />) },
  { path: '/invite/:token', element: standalone(<Invite />) },
  {
    element: <AppShell />,
    children: [
      { path: 'dashboard', element: <Photos /> },
      { path: 'albums', element: page(<Albums />) },
      { path: 'albums/:id', element: page(<AlbumDetail />) },
      { path: 'favorites', element: page(<Favorites />) },
      { path: 'recent', element: page(<Recent />) },
      { path: 'search', element: page(<Search />) },
      { path: 'library', element: page(<Library />) },
      { path: 'trash', element: page(<Trash />) },
      { path: 'settings', element: page(<Settings />) },
      { path: 'vault', element: page(<SecureVault />) },
      { path: 'sharing', element: page(<Sharing />) },
      { path: 'map', element: page(<MapPage />) },
      { path: 'duplicates', element: page(<Duplicates />) },
      { path: 'processing', element: page(<Processing />) },
      { path: 'automations', element: page(<Automations />) },
      { path: 'cloud-transfers', element: page(<CloudTransfers />) },
      { path: 'admin', element: page(<Admin />) },
      { path: '*', element: <Navigate to="/dashboard" replace /> },
    ],
  },
]);

export default function App() {
  useThemeSync();
  useAutoHideScrollbars();
  useSecureVaultAutoLock();
  const status = useSession((s) => s.status);
  const accountId = useSession((s) => s.account?.id);

  useEffect(() => {
    void useSession.getState().init();
  }, []);

  // Preferences follow the signed-in account (and sync across its devices).
  useEffect(() => {
    if (status === 'ready' && accountId) return usePreferences.getState().connect(accountId);
  }, [status, accountId]);

  return <RouterProvider router={router} />;
}
