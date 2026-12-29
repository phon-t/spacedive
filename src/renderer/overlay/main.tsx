import { spaceDive } from '../lib/bridge';
import type { SessionSnapshot } from '@shared/types';
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import './overlay.css';
import { OverlayLayer } from './OverlayLayer';

function OverlayApp() {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);

  useEffect(() => {
    void spaceDive.getSnapshot().then(setSnap);
    return spaceDive.onSnapshot(setSnap);
  }, []);

  if (!snap) return null;

  return (
    <OverlayLayer
      annotations={snap.annotations}
      cursor={snap.cursor}
      cursorStyle={snap.cursorStyle}
      showCanvasLabels={snap.overlayStyle?.showCanvasLabels}
      pendingConfirmation={snap.pendingConfirmation}
      onResolveConfirmation={(id, decision) => void spaceDive.resolveConfirmation(id, decision)}
      onDismiss={(id) => void spaceDive.dismissAnnotation(id)}
      onHoverInteractive={(interactive) => void spaceDive.setOverlayInteractive(interactive)}
    />
  );
}

window.addEventListener('error', (e) => {
  window.spacedive?.reportRendererError?.('overlay', e.message || String(e.error), e.error?.stack);
});
window.addEventListener('unhandledrejection', (e) => {
  const err = e.reason instanceof Error ? e.reason : new Error(String(e.reason));
  window.spacedive?.reportRendererError?.('overlay:rejection', err.message, err.stack);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OverlayApp />
  </StrictMode>,
);
