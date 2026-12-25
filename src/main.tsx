if (typeof window !== 'undefined') {
  (window as unknown as { EXCALIDRAW_ASSET_PATH: string }).EXCALIDRAW_ASSET_PATH = '/';

  // Sanitize FontFace sources to strip external esm.sh fallback URLs to prevent noisy CSP console blocks
  if ('FontFace' in window) {
    const NativeFontFace = window.FontFace;
    window.FontFace = function (this: FontFace, ...args: ConstructorParameters<typeof FontFace>) {
      const [family, source, descriptors] = args;
      if (typeof source === 'string' && source.includes('esm.sh')) {
        const cleaned = source
          .split(',')
          .map((s) => s.trim())
          .filter((s) => !s.includes('esm.sh'))
          .join(', ');
        return new NativeFontFace(family, cleaned || source, descriptors);
      }
      return new NativeFontFace(family, source, descriptors);
    } as unknown as typeof FontFace;
    window.FontFace.prototype = NativeFontFace.prototype;
  }

  // Intercept any remote Excalidraw CDN fallback fetches in zero-CDN mode
  if (typeof window.fetch === 'function') {
    const originalFetch = window.fetch;
    window.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request)?.url;
      if (typeof url === 'string' && url.includes('esm.sh/@excalidraw')) {
        return Promise.reject(new TypeError('Blocked remote Excalidraw CDN request in zero-CDN mode.'));
      }
      return originalFetch.call(this, input, init);
    };
  }

  try {
    const t = localStorage.getItem('notepadxx_theme') || localStorage.getItem('theme');
    const isDark = t === 'dark' || ((!t || t === 'system') && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch {
    // LocalStorage or matchMedia unavailable in isolated environments
  }
}

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './lib/preload-helper'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="Application Error" fallbackMessage="An unexpected error occurred in the editor shell.">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
