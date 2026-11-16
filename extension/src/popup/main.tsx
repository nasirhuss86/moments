import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './popup.css';
import { App } from './App';

// Follow the system theme, like the web app's "System" setting.
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const apply = () => document.documentElement.classList.toggle('dark', dark.matches);
apply();
dark.addEventListener('change', apply);

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
