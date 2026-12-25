// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { SaveAsDialog } from '@/components/SaveAsDialog';
import { SAVE_AS_FORMATS } from '@/lib/save-as';

describe('SaveAsDialog Component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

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

  function setSelectValue(select: HTMLSelectElement, value: string) {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('renders dialog prefilled with currentName and default format when open', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="my-notes.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const dialog = document.querySelector('[data-testid="save-as-dialog"]');
    expect(dialog).not.toBeNull();

    const input = document.querySelector('[data-testid="save-as-filename-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('my-notes.txt');

    const select = document.querySelector('[data-testid="save-as-format-select"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.value).toBe('current');
  });

  it('contains all 8 supported format options', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="example.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const select = document.querySelector('[data-testid="save-as-format-select"]') as HTMLSelectElement;
    expect(select.options.length).toBe(8);

    const values = Array.from(select.options).map((opt) => opt.value);
    expect(values).toEqual(SAVE_AS_FORMATS.map((f) => f.id));
  });

  it('dynamically synchronizes filename extension when format changes', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="example.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const input = document.querySelector('[data-testid="save-as-filename-input"]') as HTMLInputElement;
    const select = document.querySelector('[data-testid="save-as-format-select"]') as HTMLSelectElement;

    // Switch to Markdown
    flushSync(() => {
      setSelectValue(select, 'markdown');
    });
    expect(input.value).toBe('example.md');

    // Switch to JSON
    flushSync(() => {
      setSelectValue(select, 'json');
    });
    expect(input.value).toBe('example.json');

    // Switch to Excalidraw Whiteboard
    flushSync(() => {
      setSelectValue(select, 'excalidraw');
    });
    expect(input.value).toBe('example.excalidraw');

    // Switch to HTML
    flushSync(() => {
      setSelectValue(select, 'html');
    });
    expect(input.value).toBe('example.html');

    // Switch to Mermaid
    flushSync(() => {
      setSelectValue(select, 'mermaid');
    });
    expect(input.value).toBe('example.mmd');

    // Switch to PDF
    flushSync(() => {
      setSelectValue(select, 'pdf');
    });
    expect(input.value).toBe('example.pdf');

    // Switch to Plain Text
    flushSync(() => {
      setSelectValue(select, 'plaintext');
    });
    expect(input.value).toBe('example.txt');

    // Switch back to Current / Default
    flushSync(() => {
      setSelectValue(select, 'current');
    });
    expect(input.value).toBe('example.txt');
  });

  it('shows live validation error on empty filename and disables save button', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="example.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const input = document.querySelector('[data-testid="save-as-filename-input"]') as HTMLInputElement;
    const submitBtn = document.querySelector('[data-testid="save-as-submit-btn"]') as HTMLButtonElement;

    // Clear input
    flushSync(() => {
      setInputValue(input, '   ');
    });

    const error = document.querySelector('[data-testid="save-as-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toBe('Filename cannot be empty.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(submitBtn.disabled).toBe(true);
  });

  it('shows live validation error on illegal characters (< > : " | ? *)', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="example.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const input = document.querySelector('[data-testid="save-as-filename-input"]') as HTMLInputElement;

    flushSync(() => {
      setInputValue(input, 'invalid:filename.txt');
    });

    const error = document.querySelector('[data-testid="save-as-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent).toBe('Filename cannot contain illegal characters (< > : " | ? *).');
  });

  it('submits form on Enter and triggers onSave with trimmed filename and format', async () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn().mockResolvedValue({ success: true, filename: 'custom_report.md' });

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="Untitled-1"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const input = document.querySelector('[data-testid="save-as-filename-input"]') as HTMLInputElement;
    const select = document.querySelector('[data-testid="save-as-format-select"]') as HTMLSelectElement;
    const form = document.querySelector('form');

    // Switch to Markdown and enter custom name
    flushSync(() => {
      setSelectValue(select, 'markdown');
    });
    flushSync(() => {
      setInputValue(input, '  custom_report.md  ');
    });

    await flushSync(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(onSave).toHaveBeenCalledWith('custom_report.md', 'markdown');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('keeps dialog open and resets saving state when user cancels OS picker', async () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn().mockResolvedValue({ success: false, canceled: true, filename: 'report.txt' });

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="report.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const form = document.querySelector('form');

    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 50));

    expect(onSave).toHaveBeenCalledWith('report.txt', 'current');
    // Dialog should NOT be closed because user canceled the OS picker
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    const submitBtn = document.querySelector('[data-testid="save-as-submit-btn"]') as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(false);
  });

  it('closes dialog and resets pointer events when Cancel button is clicked', () => {
    const onOpenChange = vi.fn();
    const onSave = vi.fn();

    document.body.style.pointerEvents = 'none';

    flushSync(() => {
      root.render(
        <SaveAsDialog
          open={true}
          onOpenChange={onOpenChange}
          tabId={1}
          currentName="report.txt"
          currentLanguage="plaintext"
          onSave={onSave}
        />
      );
    });

    const cancelBtn = document.querySelector('[data-testid="save-as-cancel-btn"]') as HTMLButtonElement;
    flushSync(() => {
      cancelBtn.click();
    });

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(document.body.style.pointerEvents).toBe('');
  });
});
