import type { AccentPreset, ThemeMode } from '../../shared/types';

export function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'light' || mode === 'dark') return mode;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

export function applyTheme(mode: ThemeMode, accent: AccentPreset = 'monochrome'): () => void {
  const apply = () => {
    document.documentElement.setAttribute('data-theme', resolveTheme(mode));
    document.documentElement.setAttribute('data-accent', accent);
  };
  apply();
  if (mode !== 'system' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-color-scheme: light)');
  const onChange = () => apply();
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}
