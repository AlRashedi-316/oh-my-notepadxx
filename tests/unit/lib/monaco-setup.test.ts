import { describe, it, expect, vi } from 'vitest';

vi.mock('monaco-editor', () => ({}));
vi.mock('monaco-editor/min/vs/editor/editor.main.css', () => ({}));
vi.mock('@monaco-editor/react', () => ({ loader: { config: vi.fn() } }));
vi.mock('monaco-editor/esm/vs/base/common/errors.js', () => ({
  errorHandler: {
    unexpectedErrorHandler: vi.fn(),
  },
}));
vi.mock('monaco-editor/esm/vs/editor/editor.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/esm/vs/language/json/json.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/esm/vs/language/css/css.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/esm/vs/language/html/html.worker?worker', () => ({ default: class {} }));
vi.mock('monaco-editor/esm/vs/language/typescript/ts.worker?worker', () => ({ default: class {} }));

describe('monaco-setup error & unhandledrejection handlers', () => {
  it('registers handlers and suppresses only genuine Canceled errors or DOM events', async () => {
    // Provide self and window mocks in Node test environment
    const listeners: Record<string, ((event: unknown) => void)[]> = {};
    const mockWindow = {
      addEventListener: (type: string, cb: (event: unknown) => void) => {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(cb);
      },
      dispatchEvent: (event: { type: string; [key: string]: unknown }) => {
        const cbs = listeners[event.type] || [];
        for (const cb of cbs) {
          cb(event);
        }
        return true;
      },
    };

    const originalSelf = globalThis.self;
    const originalWindow = globalThis.window;
    // @ts-expect-error Mocking global self/window for Node test runner
    globalThis.self = globalThis;
    // @ts-expect-error Mocking global self/window for Node test runner
    globalThis.window = mockWindow;

    try {
      // Import monaco-setup which registers the listeners on window
      await import('@/lib/monaco-setup');

      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      // 1. Genuine 'Canceled' string reason
      let defaultPrevented = false;
      const canceledStringEvent = {
        type: 'unhandledrejection',
        reason: 'Canceled',
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(canceledStringEvent);
      expect(defaultPrevented).toBe(true);

      // 2. Error with name 'Canceled'
      defaultPrevented = false;
      const canceledNamedError = new Error('Operation aborted');
      canceledNamedError.name = 'Canceled';
      const errorNamedEvent = {
        type: 'unhandledrejection',
        reason: canceledNamedError,
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(errorNamedEvent);
      expect(defaultPrevented).toBe(true);

      // 3. Error with message 'Canceled'
      defaultPrevented = false;
      const canceledMsgError = new Error('Canceled');
      const errorMsgEvent = {
        type: 'unhandledrejection',
        reason: canceledMsgError,
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(errorMsgEvent);
      expect(defaultPrevented).toBe(true);

      // 4. DOM Event instance
      defaultPrevented = false;
      class MockEvent {
        type = 'click';
      }
      // @ts-expect-error Mocking Event
      globalThis.Event = MockEvent;
      const domEvent = new MockEvent();
      const domRejectionEvent = {
        type: 'unhandledrejection',
        reason: domEvent,
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(domRejectionEvent);
      expect(defaultPrevented).toBe(true);

      // 5. Arbitrary object without message or stack must NOT be suppressed (narrowed suppression)
      defaultPrevented = false;
      const arbitraryObj = { foo: 'bar', code: 123 };
      const arbitraryEvent = {
        type: 'unhandledrejection',
        reason: arbitraryObj,
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(arbitraryEvent);
      expect(defaultPrevented).toBe(false);

      // 6. Genuine runtime error must NOT be suppressed
      defaultPrevented = false;
      const runtimeError = new TypeError('Cannot read properties of undefined');
      const runtimeEvent = {
        type: 'unhandledrejection',
        reason: runtimeError,
        preventDefault: () => { defaultPrevented = true; },
      };
      mockWindow.dispatchEvent(runtimeEvent);
      expect(defaultPrevented).toBe(false);

      consoleWarnSpy.mockRestore();
    } finally {
      globalThis.self = originalSelf;
      globalThis.window = originalWindow;
    }
  });

  it('provides safe synchronous proxy stubs for createDiffEditor, tokenize, and languages.typescript', async () => {
    const { monaco, isMonacoReady } = await import('@/lib/monaco-setup');

    // Proxy must not throw before init
    expect(monaco.editor).toBeDefined();
    expect(typeof monaco.editor.createDiffEditor).toBe('function');
    expect(typeof monaco.editor.tokenize).toBe('function');
    expect(monaco.languages).toBeDefined();
    expect(monaco.languages.typescript).toBeDefined();

    // Verify tokenize safe fallback returns array
    const tokens = monaco.editor.tokenize('const a = 1;', 'typescript');
    expect(Array.isArray(tokens)).toBe(true);

    // Verify createDiffEditor safe fallback returns minimal editor object
    const diffEd = monaco.editor.createDiffEditor(null as never);
    expect(diffEd).toBeDefined();
    expect(typeof diffEd.dispose).toBe('function');
    expect(typeof diffEd.setModel).toBe('function');
    expect(typeof diffEd.getOriginalEditor).toBe('function');
    expect(typeof diffEd.getModifiedEditor).toBe('function');

    // Verify languages.typescript safe fallbacks
    expect(typeof monaco.languages.typescript.getTypeScriptWorker).toBe('function');
    expect(typeof monaco.languages.typescript.getJavaScriptWorker).toBe('function');
    const workerFactory = await monaco.languages.typescript.getTypeScriptWorker();
    const worker = await workerFactory();
    expect(await worker.getNavigationTree('file:///test.ts')).toBeNull();

    // isMonacoReady returns a boolean
    expect(typeof isMonacoReady()).toBe('boolean');
  });
});
