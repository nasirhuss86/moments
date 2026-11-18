import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './popup.css';
import { App } from './App';
import { GlassFilter } from '../../../src/components/ui/GlassFilter';

import { initTheme } from '../shared/theme';
import { startLiquidGlass } from '../shared/liquidGlass';

initTheme();
startLiquidGlass();

createRoot(document.getElementById('root')!).render(<StrictMode><GlassFilter /><App /></StrictMode>);
