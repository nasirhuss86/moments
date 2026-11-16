import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { GlassFilter } from './components/ui/GlassFilter';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <>
      <GlassFilter />
      <App />
    </>
  </StrictMode>,
);
