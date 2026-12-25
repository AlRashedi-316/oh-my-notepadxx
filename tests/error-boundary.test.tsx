// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ErrorBoundary } from '../src/components/ErrorBoundary';

function ProblemChild({ shouldThrow, message }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) {
    throw new Error(message || 'Simulated rendering error');
  }
  return <div data-testid="child-content">Normal Content</div>;
}

describe('ErrorBoundary Component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot> | null = null;
  let originalConsoleError: typeof console.error;

  beforeEach(() => {
    originalConsoleError = console.error;
    console.error = vi.fn(); // Suppress React's error boundary error logs during tests
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    console.error = originalConsoleError;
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

  it('renders children when no error occurs', () => {
    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ProblemChild shouldThrow={false} />
        </ErrorBoundary>
      );
    });

    const child = container.querySelector('[data-testid="child-content"]');
    expect(child).not.toBeNull();
    expect(child?.textContent).toBe('Normal Content');

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback).toBeNull();
  });

  it('catches render errors and renders the fallback UI', () => {
    flushSync(() => {
      root?.render(
        <ErrorBoundary
          fallbackTitle="Diff Comparison Error"
          fallbackMessage="Unable to render diff comparison view."
        >
          <ProblemChild shouldThrow={true} message="Test explosion occurred" />
        </ErrorBoundary>
      );
    });

    const child = container.querySelector('[data-testid="child-content"]');
    expect(child).toBeNull();

    const fallback = container.querySelector('[data-testid="error-boundary-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.getAttribute('role')).toBe('alert');

    const title = container.querySelector('[data-testid="error-boundary-title"]');
    expect(title?.textContent).toBe('Diff Comparison Error');

    const message = container.querySelector('[data-testid="error-boundary-message"]');
    expect(message?.textContent).toBe('Unable to render diff comparison view.');

    const details = container.querySelector('[data-testid="error-boundary-details"]');
    expect(details?.textContent).toBe('Test explosion occurred');

    const resetBtn = container.querySelector('[data-testid="error-boundary-reset-btn"]');
    expect(resetBtn).not.toBeNull();

    const reloadBtn = container.querySelector('[data-testid="error-boundary-reload-btn"]');
    expect(reloadBtn).not.toBeNull();
  });

  it('clicking reset / try again triggers onReset and clears error state', () => {
    const onReset = vi.fn();

    function ParentWrapper() {
      const [shouldThrow, setShouldThrow] = useState(true);

      return (
        <div>
          <button
            type="button"
            data-testid="fix-error-btn"
            onClick={() => setShouldThrow(false)}
          >
            Fix Error
          </button>
          <ErrorBoundary
            onReset={() => {
              onReset();
              setShouldThrow(false);
            }}
          >
            <ProblemChild shouldThrow={shouldThrow} message="Crashing on purpose" />
          </ErrorBoundary>
        </div>
      );
    }

    flushSync(() => {
      root?.render(<ParentWrapper />);
    });

    expect(container.querySelector('[data-testid="error-boundary-fallback"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="child-content"]')).toBeNull();

    const resetBtn = container.querySelector('[data-testid="error-boundary-reset-btn"]') as HTMLButtonElement;
    expect(resetBtn).not.toBeNull();

    flushSync(() => {
      resetBtn.click();
    });

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="child-content"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="error-boundary-fallback"]')).toBeNull();
  });

  it('emergency export triggers copy and download when buffer provided', async () => {
    const mockClipboardWriteText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {
        writeText: mockClipboardWriteText,
      },
    });

    const mockCreateObjectURL = vi.fn().mockReturnValue('blob:http://localhost/emergency-id');
    const mockRevokeObjectURL = vi.fn();
    globalThis.URL.createObjectURL = mockCreateObjectURL;
    globalThis.URL.revokeObjectURL = mockRevokeObjectURL;

    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const emergencyContent = '# Unsaved User Notes\nImportant content that must not be lost!';

    flushSync(() => {
      root?.render(
        <ErrorBoundary
          showExportBuffer={true}
          getBufferContent={() => emergencyContent}
        >
          <ProblemChild shouldThrow={true} />
        </ErrorBoundary>
      );
    });

    const copyBtn = container.querySelector('[data-testid="error-boundary-copy-btn"]') as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();

    const exportBtn = container.querySelector('[data-testid="error-boundary-export-btn"]') as HTMLButtonElement;
    expect(exportBtn).not.toBeNull();

    // Test Copy
    flushSync(() => {
      copyBtn.click();
    });

    expect(mockClipboardWriteText).toHaveBeenCalledWith(emergencyContent);

    // Test Download / Export
    flushSync(() => {
      exportBtn.click();
    });

    expect(mockCreateObjectURL).toHaveBeenCalled();
    const createdBlob = mockCreateObjectURL.mock.calls[0][0] as Blob;
    expect(createdBlob).toBeInstanceOf(Blob);
    expect(anchorClickSpy).toHaveBeenCalled();
    expect(mockRevokeObjectURL).toHaveBeenCalledWith('blob:http://localhost/emergency-id');
  });

  it('reload page button calls window.location.reload', () => {
    const reloadMock = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { reload: reloadMock },
      writable: true,
      configurable: true,
    });

    flushSync(() => {
      root?.render(
        <ErrorBoundary>
          <ProblemChild shouldThrow={true} />
        </ErrorBoundary>
      );
    });

    const reloadBtn = container.querySelector('[data-testid="error-boundary-reload-btn"]') as HTMLButtonElement;
    expect(reloadBtn).not.toBeNull();

    reloadBtn.click();
    expect(reloadMock).toHaveBeenCalledTimes(1);
  });
});
