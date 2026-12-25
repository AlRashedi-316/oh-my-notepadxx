import type * as monacoType from 'monaco-editor';
import { loader } from '@monaco-editor/react';

let monacoInstance: typeof monacoType | null = null;
let monacoInitPromise: Promise<typeof monacoType> | null = null;
const monacoReadyListeners = new Set<(monaco: typeof monacoType) => void>();

/**
 * Returns true if the full Monaco editor module has finished initializing.
 */
export function isMonacoReady(): boolean {
  if (monacoInstance !== null) return true;
  if (typeof window !== 'undefined' && (window as unknown as { monaco?: typeof monacoType }).monaco) {
    return true;
  }
  return false;
}

/**
 * Subscribes to Monaco editor initialization.
 * If Monaco is already ready, the callback is invoked synchronously.
 * Returns an unsubscribe cleanup function.
 */
export function onMonacoReady(listener: (monaco: typeof monacoType) => void): () => void {
  if (monacoInstance) {
    try {
      listener(monacoInstance);
    } catch (err) {
      console.warn('Error in onMonacoReady callback:', err);
    }
    return () => {};
  }
  monacoReadyListeners.add(listener);
  return () => {
    monacoReadyListeners.delete(listener);
  };
}

/**
 * On-demand initialization of Monaco Editor and local Web Workers.
 * Ensures Monaco is not bundled as a synchronous blocking script in index.html.
 */
export async function initMonaco(): Promise<typeof monacoType> {
  if (monacoInstance) return monacoInstance;
  if (!monacoInitPromise) {
    monacoInitPromise = (async () => {
      const [
        monacoModule,
        ,
        { default: EditorWorker },
        { default: JsonWorker },
        { default: CssWorker },
        { default: HtmlWorker },
        { default: TsWorker },
        { errorHandler },
      ] = await Promise.all([
        import('monaco-editor'),
        import('monaco-editor/min/vs/editor/editor.main.css'),
        import('monaco-editor/esm/vs/editor/editor.worker?worker'),
        import('monaco-editor/esm/vs/language/json/json.worker?worker'),
        import('monaco-editor/esm/vs/language/css/css.worker?worker'),
        import('monaco-editor/esm/vs/language/html/html.worker?worker'),
        import('monaco-editor/esm/vs/language/typescript/ts.worker?worker'),
        import('monaco-editor/esm/vs/base/common/errors.js'),
      ]);

      // Configure Monaco worker environment for Vite without external CDN
      self.MonacoEnvironment = {
        getWorker(_: unknown, label: string) {
          if (label === 'json') {
            return new JsonWorker();
          }
          if (label === 'css' || label === 'scss' || label === 'less') {
            return new CssWorker();
          }
          if (label === 'html' || label === 'handlebars' || label === 'razor') {
            return new HtmlWorker();
          }
          if (label === 'typescript' || label === 'javascript') {
            return new TsWorker();
          }
          return new EditorWorker();
        },
      };

      // Configure @monaco-editor/react to use the locally bundled monaco instance
      loader.config({ monaco: monacoModule });

      const tsLang = (monacoModule.languages as unknown as {
        typescript?: {
          typescriptDefaults?: { setCompilerOptions?: (opts: Record<string, unknown>) => void };
          javascriptDefaults?: { setCompilerOptions?: (opts: Record<string, unknown>) => void };
          JsxEmit?: { ReactJSX?: number; Preserve?: number };
          ScriptTarget?: { Latest?: number; ESNext?: number };
        };
      })?.typescript;
      if (tsLang?.JsxEmit && tsLang?.ScriptTarget) {
        const jsxEmit = tsLang.JsxEmit.ReactJSX ?? tsLang.JsxEmit.Preserve;
        const target = tsLang.ScriptTarget.Latest ?? tsLang.ScriptTarget.ESNext;
        tsLang.typescriptDefaults?.setCompilerOptions?.({
          jsx: jsxEmit,
          allowNonTsExtensions: true,
          target,
        });
        tsLang.javascriptDefaults?.setCompilerOptions?.({
          jsx: jsxEmit,
          allowJs: true,
          allowNonTsExtensions: true,
          target,
        });
      }

      // Guard against asynchronous callbacks from disposed Monaco editor/dialog instances throwing unhandled errors
      const originalUnexpectedErrorHandler = errorHandler.unexpectedErrorHandler;
      errorHandler.unexpectedErrorHandler = function (error: unknown) {
        if (
          error instanceof Error &&
          (error.message === 'Canceled' || error.name === 'Canceled' || error.message?.includes('InstantiationService has been disposed'))
        ) {
          console.warn('Suppressed Monaco disposed or canceled service callback:', error.message);
          return;
        }
        // In Firefox, raw DOM events or event-like objects can be passed to Monaco's error handler
        if (typeof Event !== 'undefined' && error instanceof Event) {
          console.warn('Suppressed unhandled DOM Event in Monaco unexpectedErrorHandler:', error.type);
          return;
        }
        originalUnexpectedErrorHandler(error);
      };

      if (typeof window !== 'undefined') {
        (window as unknown as { monaco: typeof monacoType }).monaco = monacoModule;
      }

      monacoInstance = monacoModule;

      // Notify all registered readiness listeners
      for (const listener of monacoReadyListeners) {
        try {
          listener(monacoModule);
        } catch (err) {
          console.warn('Error in onMonacoReady callback:', err);
        }
      }
      monacoReadyListeners.clear();

      return monacoModule;
    })();
  }
  return monacoInitPromise;
}

if (typeof window !== 'undefined') {
  // Guard against unhandled Monaco cancellation errors or DOM events
  window.addEventListener('error', (event) => {
    if (
      event.message === 'Canceled' ||
      event.error?.message === 'Canceled' ||
      event.error?.name === 'Canceled'
    ) {
      console.warn('Suppressed benign Monaco cancellation error:', event.message);
      event.preventDefault();
    }
  });

  // Guard against unhandled promise rejections wrapping DOM Events or Monaco cancellation
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    if (
      reason === 'Canceled' ||
      reason?.name === 'Canceled' ||
      (reason instanceof Error && reason.message === 'Canceled') ||
      (typeof Event !== 'undefined' && reason instanceof Event)
    ) {
      console.warn('Suppressed unhandled promise rejection with DOM Event or Canceled:', event.reason);
      event.preventDefault();
    }
  });
}

/**
 * Proxy export for backward compatibility with synchronous access patterns.
 * Delegates to the loaded Monaco instance if available, or returns safe fallbacks.
 */
export const monaco: typeof monacoType = new Proxy({} as typeof monacoType, {
  get(_target, prop) {
    const target = monacoInstance || (typeof window !== 'undefined' ? (window as unknown as { monaco?: typeof monacoType }).monaco : null);
    if (target) {
      const val = (target as Record<string | symbol, unknown>)[prop];
      return val;
    }
    if (prop === 'editor') {
      return {
        getModel: () => null,
        createModel: () => null,
        setModelLanguage: () => {},
        colorizeElement: async () => {},
        tokenize: () => [],
        createDiffEditor: () => ({
          setModel: () => {},
          dispose: () => {},
          getOriginalEditor: () => ({
            getValue: () => '',
            setValue: () => {},
            dispose: () => {},
          }),
          getModifiedEditor: () => ({
            getValue: () => '',
            setValue: () => {},
            dispose: () => {},
          }),
          layout: () => {},
          focus: () => {},
        }),
      };
    }
    if (prop === 'languages') {
      const emptyWorkerFactory = async () => async () => ({
        getNavigationTree: async () => null,
      });
      const tsDefaults = {
        setCompilerOptions: () => {},
        setDiagnosticsOptions: () => {},
        addExtraLib: () => ({ dispose: () => {} }),
      };
      return {
        typescript: {
          getTypeScriptWorker: emptyWorkerFactory,
          getJavaScriptWorker: emptyWorkerFactory,
          typescriptDefaults: tsDefaults,
          javascriptDefaults: tsDefaults,
        },
      };
    }
    if (prop === 'Uri') {
      return {
        parse: (uri: string) => ({ toString: () => uri }),
      };
    }
    if (prop === 'KeyCode') {
      return {
        Enter: 3,
      };
    }
    if (prop === 'Range') {
      return class Range {
        startLineNumber: number;
        startColumn: number;
        endLineNumber: number;
        endColumn: number;
        constructor(
          startLineNumber: number,
          startColumn: number,
          endLineNumber: number,
          endColumn: number
        ) {
          this.startLineNumber = startLineNumber;
          this.startColumn = startColumn;
          this.endLineNumber = endLineNumber;
          this.endColumn = endColumn;
        }
      };
    }
    return undefined;
  },
});
