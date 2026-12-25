// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { RenameTabDialog } from '@/components/RenameTabDialog';
import type { Tab } from '@/hooks/useTabOperations';

describe('RenameTabDialog Component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const defaultTabs: Tab[] = [
    { id: 1, name: 'main.ts', content: '', language: 'typescript' },
    { id: 2, name: 'utils.ts', content: '', language: 'typescript' },
  ];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    document.body.style.pointerEvents = '';
  });

  function setInputValue(input: HTMLInputElement, value: string) {
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    nativeSetter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('renders dialog prefilled with currentName when open', () => {
    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const dialog = document.querySelector('[data-testid="rename-tab-dialog"]');
    expect(dialog).not.toBeNull();

    const input = document.querySelector('[data-testid="rename-tab-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('main.ts');
  });

  it('shows live validation error on invalid input change', () => {
    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const input = document.querySelector('[data-testid="rename-tab-input"]') as HTMLInputElement;

    // Type empty string
    flushSync(() => {
      setInputValue(input, '   ');
    });

    let error = document.querySelector('[data-testid="rename-tab-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toBe('Filename cannot be empty.');

    // Type illegal character
    flushSync(() => {
      setInputValue(input, 'bad:name.ts');
    });

    error = document.querySelector('[data-testid="rename-tab-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toContain('illegal characters');

    // Type duplicate name
    flushSync(() => {
      setInputValue(input, 'utils.ts');
    });

    error = document.querySelector('[data-testid="rename-tab-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toBe('A tab with this name already exists.');
  });

  it('submits on Enter key when input is valid', () => {
    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const input = document.querySelector('[data-testid="rename-tab-input"]') as HTMLInputElement;
    const form = document.querySelector('form');

    flushSync(() => {
      setInputValue(input, 'renamed.ts');
    });

    flushSync(() => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(onRename).toHaveBeenCalledWith(1, 'renamed.ts');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not submit when input is invalid on submit attempt', () => {
    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const input = document.querySelector('[data-testid="rename-tab-input"]') as HTMLInputElement;
    const form = document.querySelector('form');

    flushSync(() => {
      setInputValue(input, 'invalid/path.ts');
    });

    flushSync(() => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(onRename).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();

    const error = document.querySelector('[data-testid="rename-tab-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toContain('path separators');
  });

  it('closes without changes on Cancel button click', () => {
    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const cancelBtn = document.querySelector('[data-testid="rename-tab-cancel-btn"]') as HTMLButtonElement;
    expect(cancelBtn).not.toBeNull();

    flushSync(() => {
      cancelBtn.click();
    });

    expect(onRename).not.toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('resets pointerEvents on close and unmount', () => {
    document.body.style.pointerEvents = 'none';

    const onOpenChange = vi.fn();
    const onRename = vi.fn();

    flushSync(() => {
      root.render(
        <RenameTabDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="main.ts"
          existingTabs={defaultTabs}
          onRename={onRename}
        />
      );
    });

    const cancelBtn = document.querySelector('[data-testid="rename-tab-cancel-btn"]') as HTMLButtonElement;

    document.body.style.pointerEvents = 'none';
    flushSync(() => {
      cancelBtn.click();
    });

    expect(document.body.style.pointerEvents).toBe('');
  });
});
