import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../overlay/overlay.css';
import './settings.css';
import { SettingsApp } from './SettingsApp';

window.addEventListener('error', (e) => {
  window.spacedive?.reportRendererError?.('settings', e.message || String(e.error), e.error?.stack);
});
window.addEventListener('unhandledrejection', (e) => {
  const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason));
  window.spacedive?.reportRendererError?.('settings:rejection', err.message, err.stack);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SettingsApp />
  </StrictMode>,
);
