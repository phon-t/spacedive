import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../overlay/overlay.css';
import './studio.css';
import './hud.css';
import { HudApp } from './App';

window.addEventListener('error', (e) => {
  window.spacedive?.reportRendererError?.('hud', e.message || String(e.error), e.error?.stack);
});
window.addEventListener('unhandledrejection', (e) => {
  const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason));
  window.spacedive?.reportRendererError?.('hud:rejection', err.message, err.stack);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HudApp />
  </StrictMode>,
);
