import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { GlassFilter } from './components/ui/GlassFilter';
import { startLiquidGlass } from './utils/glass/engine';
import { usePreferences } from './stores/preferences';

// The user's Glass settings (Settings → Glass) on every neutral glass button, card and menu.
startLiquidGlass({
  selector: '.glass:not(.glass-primary):not(.glass-danger):not(.glass-dark), .liquid-glass',
  source: {
    get: () => usePreferences.getState().preferences.appearance.glass,
    subscribe: (listener) => usePreferences.subscribe((s, prev) => { if (s.preferences.appearance.glass !== prev.preferences.appearance.glass) listener(); }),
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <>
      <GlassFilter />
      <App />
    </>
  </StrictMode>,
);
