// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { act } from 'react';
import { toast } from 'sonner';
import { usePWA, isNewerVersion, APP_VERSION } from '@/hooks/usePWA';
import { RibbonToolbar } from '@/components/RibbonToolbar';

// Configure React act environment for testing
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('sonner', () => {
  const toastMock = vi.fn();
  (toastMock as unknown as Record<string, unknown>).info = vi.fn();
  (toastMock as unknown as Record<string, unknown>).success = vi.fn();
  (toastMock as unknown as Record<string, unknown>).error = vi.fn();
  (toastMock as unknown as Record<string, unknown>).warning = vi.fn();
  (toastMock as unknown as Record<string, unknown>).loading = vi.fn();
  (toastMock as unknown as Record<string, unknown>).dismiss = vi.fn();
  return { toast: toastMock };
});

function renderHook<T>(hookFn: () => T) {
  const resultRef = { current: undefined as T | undefined };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  function TestComponent() {
    resultRef.current = hookFn();
    return null;
  }

  flushSync(() => {
    root.render(<TestComponent />);
  });

  return {
    result: resultRef as { current: T },
    unmount: () => {
      flushSync(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('PWA Version Comparison (isNewerVersion)', () => {
  it('correctly compares semantic versions', () => {
    expect(isNewerVersion('1.2.1', '1.2.0')).toBe(true);
    expect(isNewerVersion('1.3.0', '1.2.0')).toBe(true);
    expect(isNewerVersion('2.0.0', '1.2.0')).toBe(true);
    expect(isNewerVersion('v1.2.1', '1.2.0')).toBe(true);
    expect(isNewerVersion('v2.0.0', 'v1.2.0')).toBe(true);

    expect(isNewerVersion('1.2.0', '1.2.0')).toBe(false);
    expect(isNewerVersion('1.1.9', '1.2.0')).toBe(false);
    expect(isNewerVersion('0.9.9', '1.2.0')).toBe(false);
    expect(isNewerVersion('v1.2.0', '1.2.0')).toBe(false);
  });
});

describe('usePWA - checkForUpdates & Update Lifecycle', () => {
  const originalOnLine = navigator.onLine;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    window.matchMedia = vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: originalOnLine, configurable: true, writable: true });
    globalThis.fetch = originalFetch;
  });

  it('detects offline state and alerts the user without network requests', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true });
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    let checkResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      checkResult = await result.current.checkForUpdates();
    });
    expect(checkResult.status).toBe('offline');
    expect(checkResult.message).toContain('You are currently offline');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledWith(
      'You are currently offline',
      expect.objectContaining({
        description: 'Connect to the internet to check for updates.',
      })
    );

    unmount();
  });

  it('reports up to date when the server version matches the current version', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: APP_VERSION }),
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    let checkResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      checkResult = await result.current.checkForUpdates();
    });
    expect(checkResult.status).toBe('up-to-date');
    expect(checkResult.message).toBe(`Oh My NotepadXX is up to date (v${APP_VERSION}).`);
    expect(checkResult.version).toBe(APP_VERSION);
    expect(toast.success).toHaveBeenCalledWith(
      'Application Up to Date',
      expect.objectContaining({
        description: `Oh My NotepadXX is up to date (v${APP_VERSION}).`,
      })
    );

    unmount();
  });

  it('detects a newer available version and prompts user with action button', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const [major = 1, minor = 0] = APP_VERSION.replace(/^v/i, '').split('.').map(Number);
    const newVersion = `${major}.${minor + 1}.0`;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ version: newVersion }),
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    let checkResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      checkResult = await result.current.checkForUpdates();
    });

    expect(checkResult.status).toBe('update-available');
    expect(checkResult.version).toBe(newVersion);
    expect(result.current.updateAvailable).toBe(true);

    expect(toast).toHaveBeenCalledWith(
      'App Update Available',
      expect.objectContaining({
        action: expect.objectContaining({
          label: 'Update Now',
        }),
      })
    );

    unmount();
  });

  it('displays failure message when unable to check for updates', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network offline or DNS error')) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    let checkResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      checkResult = await result.current.checkForUpdates();
    });

    expect(checkResult.status).toBe('error');
    expect(result.current.updateStatus).toBe('error');
    expect(result.current.updateCheckResult?.status).toBe('error');
    expect(toast.error).toHaveBeenCalledWith(
      'Unable to check for updates',
      expect.any(Object)
    );

    unmount();
  });

  it('supports retry mechanism after network recovery', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('503 Service Unavailable'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ version: APP_VERSION }),
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    // Initial state
    expect(result.current.updateStatus).toBe('idle');
    expect(result.current.updateCheckResult).toBeNull();

    // First attempt fails
    let firstResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      firstResult = await result.current.checkForUpdates();
    });
    expect(firstResult.status).toBe('error');
    expect(result.current.updateStatus).toBe('error');

    // Retry succeeds
    let retryResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      retryResult = await result.current.checkForUpdates();
    });
    expect(retryResult.status).toBe('up-to-date');
    expect(result.current.updateStatus).toBe('up-to-date');
    expect(result.current.updateCheckResult?.version).toBe(APP_VERSION);

    unmount();
  });

  it('handles timeout when remote update check hangs', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true, writable: true });
    globalThis.fetch = vi.fn().mockImplementation((_url, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }) as unknown as typeof fetch;

    const { result, unmount } = renderHook(() =>
      usePWA({
        beforeUpdate: vi.fn(),
        onUpdateError: vi.fn(),
        checkTimeoutMs: 50,
      })
    );

    let checkResult!: Awaited<ReturnType<typeof result.current.checkForUpdates>>;
    await act(async () => {
      checkResult = await result.current.checkForUpdates();
    });

    expect(checkResult.status).toBe('error');
    expect(checkResult.message).toContain('timed out');
    expect(result.current.updateStatus).toBe('error');

    unmount();
  });
});

describe('RibbonToolbar - Check for Update Button', () => {
  it('renders Check for Update button in the Help tab and handles click', () => {
    const onCheckForUpdate = vi.fn();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <RibbonToolbar
          activeTabId="help"
          onTabChange={vi.fn()}
          onAddTab={vi.fn()}
          onAddTemplate={vi.fn()}
          onOpenNewFileDialog={vi.fn()}
          onOpenFile={vi.fn()}
          onSaveFile={vi.fn()}
          onCloseTab={vi.fn()}
          finishMenuAction={vi.fn()}
          pendingMenuActionRef={{ current: null }}
          showSearchDrawer={false}
          onToggleSearchDrawer={vi.fn()}
          onFind={vi.fn()}
          onReplace={vi.fn()}
          showDiffDialog={false}
          onOpenDiffDialog={vi.fn()}
          splitActive={false}
          splitDirection="horizontal"
          onSplit={vi.fn()}
          wordWrap={true}
          onToggleWrap={vi.fn()}
          showWorkspaceSidebar={false}
          onToggleWorkspaceSidebar={vi.fn()}
          showOutlinePanel={false}
          onToggleOutlinePanel={vi.fn()}
          showExportDialog={false}
          onOpenExportDialog={vi.fn()}
          onEnterZenMode={vi.fn()}
          currentLanguage="plaintext"
          onLanguageChange={vi.fn()}
          currentFontSize={14}
          onFontSizeChange={vi.fn()}
          onCreateBackup={vi.fn()}
          onRestoreClick={vi.fn()}
          onThemeChange={vi.fn()}
          macroToolbarProps={{
            editor: null,
            currentMacro: null,
            state: 'idle',
            actionCount: 0,
            onStartRecording: vi.fn(),
            onPauseRecording: vi.fn(),
            onResumeRecording: vi.fn(),
            onStopRecording: vi.fn(),
            onReplayCurrent: vi.fn(),
            onOpenLibrary: vi.fn(),
            onOpenScriptRunner: vi.fn(),
          }}
          onOpenCommandBar={vi.fn()}
          onOpenHelp={vi.fn()}
          onOpenAbout={vi.fn()}
          onOpenWelcome={vi.fn()}
          onCheckForUpdate={onCheckForUpdate}
          isCheckingUpdate={false}
        />
      );
    });

    const updateBtn = container.querySelector('[data-testid="ribbon-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(updateBtn).not.toBeNull();
    expect(updateBtn?.textContent).toContain('Check for Update');
    expect(updateBtn?.disabled).toBe(false);

    updateBtn?.click();
    expect(onCheckForUpdate).toHaveBeenCalledOnce();

    // Now re-render with isCheckingUpdate = true
    flushSync(() => {
      root.render(
        <RibbonToolbar
          activeTabId="help"
          onTabChange={vi.fn()}
          onAddTab={vi.fn()}
          onAddTemplate={vi.fn()}
          onOpenNewFileDialog={vi.fn()}
          onOpenFile={vi.fn()}
          onSaveFile={vi.fn()}
          onCloseTab={vi.fn()}
          finishMenuAction={vi.fn()}
          pendingMenuActionRef={{ current: null }}
          showSearchDrawer={false}
          onToggleSearchDrawer={vi.fn()}
          onFind={vi.fn()}
          onReplace={vi.fn()}
          showDiffDialog={false}
          onOpenDiffDialog={vi.fn()}
          splitActive={false}
          splitDirection="horizontal"
          onSplit={vi.fn()}
          wordWrap={true}
          onToggleWrap={vi.fn()}
          showWorkspaceSidebar={false}
          onToggleWorkspaceSidebar={vi.fn()}
          showOutlinePanel={false}
          onToggleOutlinePanel={vi.fn()}
          showExportDialog={false}
          onOpenExportDialog={vi.fn()}
          onEnterZenMode={vi.fn()}
          currentLanguage="plaintext"
          onLanguageChange={vi.fn()}
          currentFontSize={14}
          onFontSizeChange={vi.fn()}
          onCreateBackup={vi.fn()}
          onRestoreClick={vi.fn()}
          onThemeChange={vi.fn()}
          macroToolbarProps={{
            editor: null,
            currentMacro: null,
            state: 'idle',
            actionCount: 0,
            onStartRecording: vi.fn(),
            onPauseRecording: vi.fn(),
            onResumeRecording: vi.fn(),
            onStopRecording: vi.fn(),
            onReplayCurrent: vi.fn(),
            onOpenLibrary: vi.fn(),
            onOpenScriptRunner: vi.fn(),
          }}
          onOpenCommandBar={vi.fn()}
          onOpenHelp={vi.fn()}
          onOpenAbout={vi.fn()}
          onOpenWelcome={vi.fn()}
          onCheckForUpdate={onCheckForUpdate}
          isCheckingUpdate={true}
        />
      );
    });

    const updatingBtn = container.querySelector('[data-testid="ribbon-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(updatingBtn?.textContent).toContain('Checking...');
    expect(updatingBtn?.disabled).toBe(true);

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });
});
