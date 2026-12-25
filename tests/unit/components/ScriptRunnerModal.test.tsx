/**
 * Oh My NotepadXX — ScriptRunnerModal Unit Test Suite
 *
 * Verifies:
 * - Modal rendering and structure (Presets, Custom Script, configuration inputs).
 * - Sandboxed transformation execution and diff calculation.
 * - Confirmation card rendering with delta statistics (lines, chars, added, removed).
 * - Diff lines preview with styled additions (+) and removals (-).
 * - Instant Undo mechanism restoring previous editor model content.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { ScriptRunnerModal, type ScriptRunnerModalProps } from '@/components/ScriptRunnerModal';
import type { WorkerScriptReply } from '@/lib/transformation-worker-client';

// Mock worker client
let mockExecuteReply: WorkerScriptReply = {
  requestId: 1,
  success: true,
  executionTimeMs: 14,
  lineCount: 3,
  logs: [{ level: 'info', message: 'Sort completed' }],
  resultText: 'apple\nbanana\ncherry',
};

const mockClient = {
  execute: vi.fn(async () => mockExecuteReply),
  cancel: vi.fn(),
  isBusy: vi.fn().mockReturnValue(false),
  getGeneration: vi.fn().mockReturnValue(1),
};

vi.mock('@/lib/transformation-worker-client', () => ({
  createTransformationWorkerClient: () => mockClient,
}));

interface TestElementProps {
  'data-testid'?: string;
  onClick?: () => void | Promise<void>;
  children?: React.ReactNode;
  [key: string]: unknown;
}

// Recursive helpers for traversing React virtual DOM trees in node test runner
function findByTestId(
  node: React.ReactNode,
  testId: string
): React.ReactElement<TestElementProps> | null {
  if (!React.isValidElement(node)) return null;

  const props = node.props as TestElementProps;
  if (props['data-testid'] === testId) {
    return node as React.ReactElement<TestElementProps>;
  }

  const children = React.Children.toArray(props.children);
  for (const child of children) {
    const found = findByTestId(child, testId);
    if (found) return found;
  }

  return null;
}

function getTextContent(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(getTextContent).join('');
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    return getTextContent(props.children);
  }
  return '';
}

describe('ScriptRunnerModal Component', () => {
  let prevH: unknown;
  let stateSlots: unknown[] = [];
  let hookIndex = 0;

  function renderHarness(props: ScriptRunnerModalProps) {
    hookIndex = 0;
    return ScriptRunnerModal(props);
  }

  beforeEach(() => {
    stateSlots = [];
    hookIndex = 0;

    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

    if (internals) {
      prevH = internals.H;
      internals.H = {
        useState: (initial: unknown) => {
          const slot = hookIndex++;
          if (stateSlots.length <= slot) {
            stateSlots.push(typeof initial === 'function' ? (initial as () => unknown)() : initial);
          }
          const setter = (nextVal: unknown) => {
            stateSlots[slot] =
              typeof nextVal === 'function'
                ? (nextVal as (prev: unknown) => unknown)(stateSlots[slot])
                : nextVal;
          };
          return [stateSlots[slot], setter];
        },
        useRef: (init: unknown) => {
          const slot = hookIndex++;
          if (stateSlots.length <= slot) {
            stateSlots.push({ current: init });
          }
          return stateSlots[slot] as { current: unknown };
        },
        useEffect: () => {},
      };
    }

    mockExecuteReply = {
      requestId: 1,
      success: true,
      executionTimeMs: 14,
      lineCount: 3,
      logs: [{ level: 'info', message: 'Sort completed' }],
      resultText: 'apple\nbanana\ncherry',
    };
    mockClient.execute.mockClear();
    mockClient.cancel.mockClear();
  });

  afterEach(() => {
    const internals = (React as unknown as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown };
    }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

    if (internals && prevH !== undefined) {
      internals.H = prevH;
    }
  });

  function createMockEditor(initialContent: string) {
    let content = initialContent;
    const model = {
      getValue: vi.fn(() => content),
      setValue: vi.fn((val: string) => {
        content = val;
      }),
      getFullModelRange: vi.fn(() => ({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: content.split('\n').length,
        endColumn: 100,
      })),
    };

    const editor = {
      getModel: vi.fn(() => model),
      pushUndoStop: vi.fn(),
      executeEdits: vi.fn((_source: string, edits: Array<{ text: string }>) => {
        if (edits.length > 0) {
          content = edits[0].text;
          model.setValue(edits[0].text);
        }
      }),
      focus: vi.fn(),
    };

    return { editor: editor as unknown as Parameters<typeof ScriptRunnerModal>[0]['editor'], model };
  }

  it('renders modal with presets, timeout input, run button, and initial status', () => {
    const { editor } = createMockEditor('line1\nline2');
    const tree = renderHarness({
      open: true,
      onOpenChange: vi.fn(),
      editor,
    });

    const builtinTab = findByTestId(tree, 'script-tab-builtin');
    const customTab = findByTestId(tree, 'script-tab-custom');
    const builtinSelect = findByTestId(tree, 'script-builtin-select');
    const timeoutInput = findByTestId(tree, 'script-timeout-input');
    const runBtn = findByTestId(tree, 'script-run-btn');
    const status = findByTestId(tree, 'script-status');

    expect(builtinTab).toBeTruthy();
    expect(customTab).toBeTruthy();
    expect(builtinSelect).toBeTruthy();
    expect(timeoutInput).toBeTruthy();
    expect(runBtn).toBeTruthy();
    expect(status).toBeTruthy();
    expect(getTextContent(status)).toContain('Ready to transform active editor buffer');
  });

  it('computes diff and renders confirmation card when transformation runs', async () => {
    const initialText = 'cherry\napple\nbanana';
    const transformedText = 'apple\nbanana\ncherry';
    const { editor, model } = createMockEditor(initialText);

    mockExecuteReply = {
      requestId: 1,
      success: true,
      executionTimeMs: 18,
      lineCount: 3,
      logs: [{ level: 'info', message: 'Sorted 3 lines' }],
      resultText: transformedText,
    };

    const props: ScriptRunnerModalProps = {
      open: true,
      onOpenChange: vi.fn(),
      editor,
    };

    // 1. Initial render
    const initialTree = renderHarness(props);
    const runBtn = findByTestId(initialTree, 'script-run-btn');
    expect(runBtn).toBeTruthy();

    // 2. Click Run Transformation
    await runBtn?.props.onClick?.();

    expect(mockClient.execute).toHaveBeenCalledTimes(1);
    expect(editor?.executeEdits).toHaveBeenCalledWith(
      'script-runner',
      expect.arrayContaining([
        expect.objectContaining({
          text: transformedText,
        }),
      ])
    );
    expect(model.getValue()).toBe(transformedText);

    // 3. Render after execution completed
    const afterRunTree = renderHarness(props);

    // Confirmation Card should be rendered
    const status = findByTestId(afterRunTree, 'script-status');
    expect(status).toBeTruthy();
    const statusText = getTextContent(status);
    expect(statusText).toContain('Transformation Applied Successfully');
    expect(statusText).toContain('Success');
    expect(statusText).toContain('Completed in 18ms');

    // Diff summary stats
    const diffSummary = findByTestId(afterRunTree, 'script-diff-summary');
    expect(diffSummary).toBeTruthy();
    const summaryText = getTextContent(diffSummary);
    expect(summaryText).toContain('Lines:');
    expect(summaryText).toContain('Chars:');
    expect(summaryText).toContain('added');
    expect(summaryText).toContain('removed');

    // Diff lines preview
    const diffLines = findByTestId(afterRunTree, 'script-diff-lines');
    expect(diffLines).toBeTruthy();
    const diffLinesText = getTextContent(diffLines);
    expect(diffLinesText).toContain('cherry');

    // Undo button
    const undoBtn = findByTestId(afterRunTree, 'script-undo-btn');
    expect(undoBtn).toBeTruthy();
  });

  it('handles identical transformation output without undo button', async () => {
    const unchangedText = 'unchanged line 1\nunchanged line 2';
    const { editor } = createMockEditor(unchangedText);

    mockExecuteReply = {
      requestId: 2,
      success: true,
      executionTimeMs: 8,
      lineCount: 2,
      logs: [],
      resultText: unchangedText,
    };

    const props: ScriptRunnerModalProps = {
      open: true,
      onOpenChange: vi.fn(),
      editor,
    };

    const tree = renderHarness(props);
    const runBtn = findByTestId(tree, 'script-run-btn');
    await runBtn?.props.onClick?.();

    const afterRunTree = renderHarness(props);
    const status = findByTestId(afterRunTree, 'script-status');
    expect(status).toBeTruthy();
    expect(getTextContent(status)).toContain('Transformation Completed (No Changes)');

    // Undo button should NOT be present when identical
    const undoBtn = findByTestId(afterRunTree, 'script-undo-btn');
    expect(undoBtn).toBeNull();
  });

  it('undo button reverts editor model content to original text and updates status', async () => {
    const originalText = 'alpha\nbeta\ngamma';
    const modifiedText = 'ALPHA\nBETA\nGAMMA';
    const { editor, model } = createMockEditor(originalText);

    mockExecuteReply = {
      requestId: 3,
      success: true,
      executionTimeMs: 12,
      lineCount: 3,
      logs: [{ level: 'info', message: 'Uppercased buffer' }],
      resultText: modifiedText,
    };

    const props: ScriptRunnerModalProps = {
      open: true,
      onOpenChange: vi.fn(),
      editor,
    };

    // 1. Initial run
    const tree = renderHarness(props);
    const runBtn = findByTestId(tree, 'script-run-btn');
    await runBtn?.props.onClick?.();

    expect(model.getValue()).toBe(modifiedText);

    // 2. Render confirmation card and find Undo button
    const afterRunTree = renderHarness(props);
    const undoBtn = findByTestId(afterRunTree, 'script-undo-btn');
    expect(undoBtn).toBeTruthy();

    // 3. Click Undo button
    undoBtn?.props.onClick?.();

    // Editor content must be restored to original text
    expect(editor?.executeEdits).toHaveBeenCalledWith(
      'script-runner-undo',
      expect.arrayContaining([
        expect.objectContaining({
          text: originalText,
        }),
      ])
    );
    expect(model.getValue()).toBe(originalText);

    // 4. Render after undo
    const afterUndoTree = renderHarness(props);

    // Status indicates reverted
    const status = findByTestId(afterUndoTree, 'script-status');
    expect(status).toBeTruthy();
    expect(getTextContent(status)).toContain('Transformation undone');

    // Undo button is removed
    const undoBtnAfter = findByTestId(afterUndoTree, 'script-undo-btn');
    expect(undoBtnAfter).toBeNull();
  });
});
