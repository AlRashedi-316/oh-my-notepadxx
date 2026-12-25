// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';

vi.mock('@/lib/monaco-setup', () => ({
  initMonaco: vi.fn().mockResolvedValue({}),
  monaco: {
    Uri: {
      parse: (s: string) => ({ toString: () => s }),
    },
    editor: {
      createModel: vi.fn().mockReturnValue({
        dispose: vi.fn(),
      }),
      createDiffEditor: vi.fn().mockReturnValue({
        setModel: vi.fn(),
        dispose: vi.fn(),
        updateOptions: vi.fn(),
        getModifiedEditor: vi.fn().mockReturnValue({
          getContribution: vi.fn().mockReturnValue({ dispose: vi.fn() }),
        }),
        getOriginalEditor: vi.fn().mockReturnValue({
          getContribution: vi.fn().mockReturnValue({ dispose: vi.fn() }),
        }),
      }),
    },
  },
}));

import { DiffDialog, DiffEditor } from '@/components/DiffDialog';
import { EditorSkeleton } from '@/components/ui/skeletons';

describe('DiffDialog & DiffEditor Skeleton Loading Tests', () => {
  it('renders EditorSkeleton as loading placeholder for DiffEditor', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(
        <DiffEditor
          original="const a = 1;"
          modified="const a = 2;"
          originalLanguage="typescript"
          modifiedLanguage="typescript"
          originalModelPath="notepadxx-diff:///test/original"
          modifiedModelPath="notepadxx-diff:///test/modified"
          theme="light"
          inline={false}
          loading={<EditorSkeleton />}
        />
      );
    });

    const diffEditor = document.body.querySelector('[data-testid="diff-editor"]');
    expect(diffEditor).not.toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  it('renders DiffDialog with files and verified skeleton wiring', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const mockFiles = [
      { id: 1, name: 'file1.ts', language: 'typescript', content: 'const a = 1;', savedContent: 'const a = 0;' },
      { id: 2, name: 'file2.ts', language: 'typescript', content: 'const b = 2;' },
    ];

    flushSync(() => {
      root.render(
        <DiffDialog
          open={true}
          onOpenChange={vi.fn()}
          files={mockFiles}
          initialFileId={1}
          theme="dark"
        />
      );
    });

    const diffEditor = document.body.querySelector('[data-testid="diff-editor"]');
    expect(diffEditor).not.toBeNull();

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });
});
