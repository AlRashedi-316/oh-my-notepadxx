// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

vi.mock('@monaco-editor/react', () => ({
  loader: { init: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('@/lib/monaco-setup', () => ({
  monaco: {
    Uri: { parse: (s: string) => s },
    editor: { createModel: vi.fn(() => ({ dispose: vi.fn() })) },
    languages: { typescript: {} },
  },
}));

import { OutlinePanel } from '@/components/OutlinePanel';
import * as offlineManager from '@/lib/offline-manager';

class MockOutlineWorker {
  static instances: MockOutlineWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();

  constructor() {
    MockOutlineWorker.instances.push(this);
  }

  emitResult(generation: number, result: Record<string, unknown>) {
    this.onmessage?.({ data: { generation, result } } as MessageEvent);
  }
}

describe('OutlinePanel offline guards & diagnostic recovery', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalWorker = globalThis.Worker;
  const originalNavigator = globalThis.navigator;

  const setOnline = (onLine: boolean) => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { ...(originalNavigator || {}), onLine },
    });
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    MockOutlineWorker.instances = [];
    vi.stubGlobal('Worker', MockOutlineWorker as unknown as typeof Worker);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    setOnline(true);
  });

  afterEach(() => {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    globalThis.Worker = originalWorker;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
  });

  it('shows Install Syntax Highlighters alert when offline and group is not-installed without invoking worker', async () => {
    setOnline(false);
    const onOpenOfflineCache = vi.fn();
    vi.spyOn(offlineManager, 'inspectAssetGroup').mockResolvedValue({
      id: 'syntax-highlighters',
      state: 'not-installed',
      installedCount: 0,
      corruptedCount: 0,
      missingUrls: ['/assets/tree-sitter-python.wasm'],
      corruptedUrls: [],
      reason: 'Syntax Highlighters are not cached for offline use.',
    });

    flushSync(() => {
      root.render(
        <OutlinePanel
          fileId={1}
          fileName="app.py"
          language="python"
          content="def hello():\n  pass"
          onNavigate={vi.fn()}
          onOpenOfflineCache={onOpenOfflineCache}
        />
      );
    });

    await vi.waitFor(() => {
      const alert = document.querySelector('[data-testid="outline-diagnostic-alert"]');
      expect(alert).not.toBeNull();
      expect(alert?.getAttribute('role')).toBe('alert');
      expect(alert?.textContent).toContain('Syntax Highlighters unavailable offline');
    });

    expect(MockOutlineWorker.instances).toHaveLength(0);

    const installBtn = document.querySelector('[data-testid="outline-install-assets-btn"]') as HTMLButtonElement;
    expect(installBtn.textContent).toContain('Install Syntax Highlighters');
    installBtn.click();
    expect(onOpenOfflineCache).toHaveBeenCalledTimes(1);
  });

  it('surfaces Repair Cache & Retry when cached WASM grammar is corrupted and repairs before retrying', async () => {
    const inspectSpy = vi
      .spyOn(offlineManager, 'inspectAssetGroup')
      .mockResolvedValueOnce({
        id: 'syntax-highlighters',
        state: 'corrupted',
        installedCount: 0,
        corruptedCount: 1,
        missingUrls: [],
        corruptedUrls: ['/assets/tree-sitter-python.wasm'],
        reason: 'Invalid WASM magic header detected.',
      })
      .mockResolvedValue({
        id: 'syntax-highlighters',
        state: 'installed',
        installedCount: 1,
        corruptedCount: 0,
        missingUrls: [],
        corruptedUrls: [],
      });
    const repairSpy = vi.spyOn(offlineManager, 'repairOfflineAssets').mockResolvedValue({
      purgedEntries: 1,
      deletedCaches: [],
    });

    flushSync(() => {
      root.render(
        <OutlinePanel
          fileId={2}
          fileName="app.py"
          language="python"
          content="def run():\n  pass"
          onNavigate={vi.fn()}
        />
      );
    });

    await vi.waitFor(() => {
      const alert = document.querySelector('[data-testid="outline-diagnostic-alert"]');
      expect(alert?.textContent).toContain('Syntax Highlighters cache corrupted');
      expect(alert?.textContent).toContain('Invalid WASM magic header detected.');
    });

    const repairBtn = document.querySelector('[data-testid="outline-repair-retry-btn"]') as HTMLButtonElement;
    expect(repairBtn.textContent).toContain('Repair Cache & Retry');
    repairBtn.click();

    await vi.waitFor(() => {
      expect(repairSpy).toHaveBeenCalledTimes(1);
      expect(inspectSpy).toHaveBeenCalledTimes(2);
    });
  });

  it('calls markAssetStateError with init-failed when worker reports WASM init failure', async () => {
    vi.spyOn(offlineManager, 'inspectAssetGroup').mockResolvedValue({
      id: 'syntax-highlighters',
      state: 'installed',
      installedCount: 1,
      corruptedCount: 0,
      missingUrls: [],
      corruptedUrls: [],
    });
    const markSpy = vi.spyOn(offlineManager, 'markAssetStateError');

    flushSync(() => {
      root.render(
        <OutlinePanel
          fileId={3}
          fileName="main.rs"
          language="rust"
          content="fn main() {}"
          onNavigate={vi.fn()}
        />
      );
    });

    await vi.waitFor(() => {
      expect(MockOutlineWorker.instances[0]?.postMessage).toHaveBeenCalledTimes(1);
    });

    const worker = MockOutlineWorker.instances[0];
    const sentGen = worker.postMessage.mock.calls[0][0].generation as number;
    worker.emitResult(sentGen, {
      status: 'error',
      label: 'Rust syntax',
      nodes: [],
      message: 'WebAssembly.compile(): CompileError',
      diagnosticState: 'init-failed',
      diagnosticReason: 'WebAssembly.compile(): CompileError',
    });

    await vi.waitFor(() => {
      expect(markSpy).toHaveBeenCalledWith(
        'syntax-highlighters',
        'init-failed',
        'WebAssembly.compile(): CompileError'
      );
      const alert = document.querySelector('[data-testid="outline-diagnostic-alert"]');
      expect(alert?.textContent).toContain('Syntax Highlighters initialization failed');
    });
  });
});
