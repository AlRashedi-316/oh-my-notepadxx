// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import * as offlineManager from '@/lib/offline-manager';

function ThrowError({ error }: { error: Error }): React.ReactNode {
  throw error;
}

describe('ErrorBoundary asset diagnostic classification', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;
  let originalConsoleError: typeof console.error;
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    originalConsoleError = console.error;
    console.error = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(navigator, 'onLine', {
      value: true,
      writable: true,
      configurable: true,
    });
  });

  afterEach(() => {
    console.error = originalConsoleError;
    Object.defineProperty(navigator, 'onLine', {
      value: originalOnLine,
      writable: true,
      configurable: true,
    });
    if (root) {
      flushSync(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('offers "Repair Cache & Reload" when corrupted chunk error is caught', async () => {
    const repairSpy = vi.spyOn(offlineManager, 'repairOfflineAssetsAndReload').mockResolvedValue();

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new SyntaxError("Unexpected token '<'")} />
        </ErrorBoundary>
      );
    });

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback?.getAttribute('data-classification')).toBe('corrupted');

    const diagnostic = container.querySelector('[data-testid="error-boundary-diagnostic"]');
    expect(diagnostic?.textContent).toContain('corrupted or outdated');

    const repairBtn = container.querySelector('[data-testid="error-boundary-repair-btn"]') as HTMLButtonElement | null;
    expect(repairBtn).not.toBeNull();
    expect(repairBtn?.textContent).toContain('Repair Cache & Reload');

    repairBtn?.click();
    await Promise.resolve();
    expect(repairSpy).toHaveBeenCalledTimes(1);
  });

  it('offers "Retry / Reconnect" when offline and asset package is not installed', () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new Error('Failed to fetch dynamically imported module: /assets/ExcalidrawWhiteboard-123.js')} />
        </ErrorBoundary>
      );
    });

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback?.getAttribute('data-classification')).toBe('not-installed');

    const diagnostic = container.querySelector('[data-testid="error-boundary-diagnostic"]');
    expect(diagnostic?.textContent).toContain('not yet cached');

    const resetBtn = container.querySelector('[data-testid="error-boundary-reset-btn"]');
    expect(resetBtn?.textContent).toContain('Retry / Reconnect');
    expect(container.querySelector('[data-testid="error-boundary-repair-btn"]')).toBeNull();
  });

  it('shows init-failed diagnostic hint without repair button for runtime init failures', () => {
    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new Error('Mermaid initialization failed')} />
        </ErrorBoundary>
      );
    });

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback?.getAttribute('data-classification')).toBe('init-failed');
    expect(container.querySelector('[data-testid="error-boundary-diagnostic"]')?.textContent).toContain('initialization failed');
    expect(container.querySelector('[data-testid="error-boundary-repair-btn"]')).toBeNull();
  });

  it('offers "Repair Cache & Reload" when incompatible asset version error is caught', async () => {
    const repairSpy = vi.spyOn(offlineManager, 'repairOfflineAssetsAndReload').mockResolvedValue();

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new Error('Manifest version mismatch: incompatible asset version')} />
        </ErrorBoundary>
      );
    });

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback?.getAttribute('data-classification')).toBe('incompatible');
    expect(container.querySelector('[data-testid="error-boundary-diagnostic"]')?.textContent).toContain('incompatible');

    const repairBtn = container.querySelector('[data-testid="error-boundary-repair-btn"]') as HTMLButtonElement | null;
    expect(repairBtn).not.toBeNull();
    expect(repairBtn?.textContent).toContain('Repair Cache & Reload');

    repairBtn?.click();
    await Promise.resolve();
    expect(repairSpy).toHaveBeenCalledTimes(1);
  });

  it('offers "Retry Download / Reload" when online download fails', () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new Error('Failed to fetch dynamically imported module: /assets/mermaid-core.js')} />
        </ErrorBoundary>
      );
    });

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback?.getAttribute('data-classification')).toBe('download-failed');
    expect(container.querySelector('[data-testid="error-boundary-diagnostic"]')?.textContent).toContain('download required assets');

    const resetBtn = container.querySelector('[data-testid="error-boundary-reset-btn"]');
    expect(resetBtn?.textContent).toContain('Retry Download / Reload');
    expect(container.querySelector('[data-testid="error-boundary-repair-btn"]')).toBeNull();
  });

  it('displays inline error state when repairOfflineAssetsAndReload rejects', async () => {
    vi.spyOn(offlineManager, 'repairOfflineAssetsAndReload').mockRejectedValue(
      new Error('Storage quota locked')
    );

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ThrowError error={new SyntaxError("Unexpected token '<'")} />
        </ErrorBoundary>
      );
    });

    const repairBtn = container.querySelector('[data-testid="error-boundary-repair-btn"]') as HTMLButtonElement | null;
    expect(repairBtn).not.toBeNull();

    repairBtn?.click();
    await new Promise((resolve) => setTimeout(resolve, 10));

    const repairError = container.querySelector('[data-testid="error-boundary-repair-error"]');
    expect(repairError).not.toBeNull();
    expect(repairError?.textContent).toContain('Storage quota locked');
    expect(repairBtn?.disabled).toBe(false);
  });
});
