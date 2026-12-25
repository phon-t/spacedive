import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../overlay/overlay.css';
import './studio.css';
import './hud.css';
import { HudApp } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HudApp />
  </StrictMode>,
);
