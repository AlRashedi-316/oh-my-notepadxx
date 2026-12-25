/**
 * Oh My NotepadXX — Markdown Live Preview component.
 * Renders sanitized GFM markdown with Monaco syntax highlighting for code blocks.
 */

import React, { useCallback, useMemo, useEffect, useRef, useState, forwardRef } from 'react';
import { AlertTriangle, Download, RefreshCw, Wrench } from 'lucide-react';
import { monaco, isMonacoReady, onMonacoReady } from '../lib/monaco-setup';
import { renderMarkdown } from '../lib/markdown';
import { normalizeLanguageId } from '../lib/languages';
import { fnv1a } from '../lib/hash';
import {
  inspectAssetGroup,
  markAssetStateError,
  repairOfflineAssets,
  type AssetDiagnosticState,
} from '../lib/offline-manager';
import { classifyAssetLoadError } from '../lib/preload-helper';
import {
  assertMermaidImagePolicy,
  clearCompletedMarkdownPreviewSnapshot,
  prepareMermaidSource,
  publishCompletedMarkdownPreviewSnapshot,
  sanitizeMermaidSvg,
} from '../lib/preview-policy';
import { ErrorBoundary } from './ErrorBoundary';
import type { Theme } from './EditorPane';

type DiagramAlertState = {
  state: Exclude<AssetDiagnosticState, 'installed'>;
  reason: string;
};

// Mermaid configuration is global: serialize initialization + render across panes.
let mermaidRenderQueue: Promise<void> = Promise.resolve();

export interface MarkdownPreviewProps {
  content: string;
  theme: Theme;
  fileId?: number;
  className?: string;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
  onMountContainer?: (container: HTMLDivElement | null) => void;
  onSyncCursorToLine?: (line: number) => void;
  onEditInWhiteboard?: () => void;
  onOpenOfflineCache?: () => void;
}

function getEffectiveTheme(theme: Theme): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'light';
  if (theme === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return theme;
}

function getMonacoTheme(theme: Theme): string {
  const effective = getEffectiveTheme(theme);
  return effective === 'dark' ? 'vs-dark' : 'vs';
}

export const MarkdownPreview = forwardRef<HTMLDivElement, MarkdownPreviewProps>(
  function MarkdownPreview(
    { content, theme, className = '', onScroll, onMountContainer, onSyncCursorToLine, onEditInWhiteboard, onOpenOfflineCache }: MarkdownPreviewProps,
    forwardedRef
  ) {
    const internalRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    const generationRef = useRef(0);
    const highlightingRef = useRef<Promise<void>>(Promise.resolve());
    const highlightingErrorsRef = useRef<string[]>([]);
    const [allowExternalResources, setAllowExternalResources] = useState(false);
    const [variantModes, setVariantModes] = useState<Record<string, 'standard' | 'excalidraw'>>({});
    const [mermaidDiagnostic, setMermaidDiagnostic] = useState<DiagramAlertState | null>(null);
    const [isRepairingMermaid, setIsRepairingMermaid] = useState(false);
    const [mermaidRetryToken, setMermaidRetryToken] = useState(0);
    const onEditInWhiteboardRef = useRef(onEditInWhiteboard);

    const openOfflineCacheManager = useCallback(() => {
      if (onOpenOfflineCache) {
        onOpenOfflineCache();
        return;
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('notepadxx:open-offline-cache'));
      }
    }, [onOpenOfflineCache]);

    const handleRetryMermaid = useCallback(() => {
      setMermaidDiagnostic(null);
      setMermaidRetryToken((prev) => prev + 1);
    }, []);

    const handleRepairMermaid = useCallback(async () => {
      setIsRepairingMermaid(true);
      try {
        await repairOfflineAssets();
      } finally {
        setIsRepairingMermaid(false);
        setMermaidDiagnostic(null);
        setMermaidRetryToken((prev) => prev + 1);
      }
    }, []);

    useEffect(() => {
      onEditInWhiteboardRef.current = onEditInWhiteboard;
    }, [onEditInWhiteboard]);

    const setContainerRef = (el: HTMLDivElement | null) => {
      internalRef.current = el;
      if (typeof forwardedRef === 'function') {
        forwardedRef(el);
      } else if (forwardedRef) {
        (forwardedRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
      }
    };

    useEffect(() => {
      onMountContainer?.(internalRef.current);
      return () => {
        onMountContainer?.(null);
      };
    }, [onMountContainer]);

    const html = useMemo(() => {
      return renderMarkdown(content, { allowExternalResources, sourceLines: true });
    }, [content, allowExternalResources]);
    // React compares this prop by identity. A fresh object on an unrelated parent
    // render rewrites innerHTML, erasing completed diagrams without rerunning effects.
    const markup = useMemo(() => ({ __html: html }), [html]);

    const [monacoLoaded, setMonacoLoaded] = useState(() => {
      return typeof isMonacoReady === 'function' ? isMonacoReady() : false;
    });

    useEffect(() => {
      if (monacoLoaded) return;
      if (typeof onMonacoReady === 'function') {
        const unsubscribe = onMonacoReady(() => {
          setMonacoLoaded(true);
        });
        return unsubscribe;
      }
    }, [monacoLoaded]);

    // Colorize code blocks using Monaco editor's native syntax tokenizer
    useEffect(() => {
      if (!internalRef.current) return;
      const monacoTheme = getMonacoTheme(theme);
      let active = true;
      const highlighting: Promise<void>[] = [];
      const errors: string[] = [];
      highlightingErrorsRef.current = errors;

      const codeBlocks = internalRef.current.querySelectorAll<HTMLElement>('pre code');
      codeBlocks.forEach((el) => {
        // Skip mermaid diagrams from Monaco code block colorization
        if (el.classList.contains('language-mermaid')) return;
        try {
          const langMatch = el.className.match(/language-([a-zA-Z0-9_-]+)/);
          const rawLang = (langMatch ? langMatch[1] : (el.getAttribute('data-lang') || 'plaintext')).toLowerCase();
          const lang = normalizeLanguageId(rawLang);
          if (lang) {
            el.setAttribute('data-lang', lang);
          }
          // Colorize detached nodes: an obsolete asynchronous result cannot mutate a new document.
          const copy = el.cloneNode(true) as HTMLElement;
          highlighting.push(monaco.editor.colorizeElement(copy, { theme: monacoTheme, mimeType: lang }).then(() => {
            if (active && el.isConnected) el.innerHTML = copy.innerHTML;
          }).catch((err: unknown) => {
            errors.push(`Code highlighting: ${String(err)}`);
            console.warn('Monaco colorizeElement error:', err);
          }));
        } catch (err) {
          errors.push(`Code highlighting: ${String(err)}`);
          console.warn('Monaco colorizeElement error:', err);
        }
      });
      highlightingRef.current = Promise.all(highlighting).then(() => undefined);
      return () => { active = false; };
    }, [html, theme, allowExternalResources, monacoLoaded]);

    // Asynchronously render Mermaid diagrams with standard or Excalidraw variant
    useEffect(() => {
      if (!internalRef.current) return;
      const root = internalRef.current;
      const body = bodyRef.current;
      if (!body) return;
      clearCompletedMarkdownPreviewSnapshot(root);
      const generation = ++generationRef.current;
      const errors: string[] = [];
      const rendering: Promise<void>[] = [];
      const effectiveTheme = getEffectiveTheme(theme);

      const targetNodes = Array.from(
        internalRef.current.querySelectorAll<HTMLElement>(
          'pre code.language-mermaid, div.mermaid-container[data-diagram-code]'
        )
      );

      let isMounted = true;

      if (targetNodes.length === 0) {
        setMermaidDiagnostic(null);
      }

      const diagramInspectionPromise =
        targetNodes.length > 0
          ? inspectAssetGroup('diagram-engines').catch(() => null)
          : Promise.resolve(null);

      const codeOccurrences = new Map<string, number>();

      targetNodes.forEach((node, idx) => {
        let preEl: HTMLElement | null = null;
        let diagramCode = '';

        if (node.tagName.toLowerCase() === 'div') {
          preEl = node;
          diagramCode = node.getAttribute('data-diagram-code') || '';
        } else {
          preEl = node.parentElement;
          diagramCode = (node.textContent || '').trim();
        }

        if (!preEl || !diagramCode) return;

        const occurrence = codeOccurrences.get(diagramCode) ?? 0;
        codeOccurrences.set(diagramCode, occurrence + 1);
        const compoundKey = `${fnv1a(diagramCode)}:${occurrence}`;

        const isExcalidraw = variantModes[compoundKey] === 'excalidraw';
        const targetVariant = isExcalidraw ? 'excalidraw' : 'standard';

        if (node.tagName.toLowerCase() === 'div') {
          const currentVariant = node.getAttribute('data-diagram-variant');
          const currentTheme = node.getAttribute('data-diagram-theme');
          if (currentVariant === targetVariant && currentTheme === effectiveTheme) {
            node.setAttribute('data-block-index', String(idx));
            node.querySelector('.mermaid-viewport')?.setAttribute('data-block-index', String(idx));
            return;
          }
        }

        const id = `mermaid-svg-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;

        preEl.setAttribute('data-mermaid-processed', 'true');
        preEl.setAttribute('data-block-index', String(idx));
        const skeleton = document.createElement('div');
        skeleton.className =
          'mermaid-skeleton my-4 flex flex-col items-stretch overflow-hidden p-3 bg-muted/20 rounded-md border border-border/50 animate-pulse relative';
        skeleton.setAttribute('data-testid', 'diagram-skeleton');
        skeleton.setAttribute('data-block-index', String(idx));
        skeleton.setAttribute('data-diagram-key', compoundKey);
        skeleton.setAttribute('role', 'status');
        skeleton.setAttribute('aria-label', 'Loading diagram...');
        skeleton.innerHTML =
          '<div class="flex items-center justify-between pb-2 mb-2 border-b border-border/30"><div class="h-3 w-20 bg-muted rounded"></div><div class="h-5 w-24 bg-muted rounded"></div></div><div class="w-full h-32 flex items-center justify-center"><div class="h-4 w-32 bg-muted rounded"></div></div>';
        preEl.replaceWith(skeleton);

        mermaidRenderQueue = mermaidRenderQueue
          .then(async () => {
            if (!isMounted || !skeleton.isConnected) return;
            try {
              const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
              const diagnostic = await diagramInspectionPromise;
              if (!isMounted || !skeleton.isConnected) return;

              if (diagnostic) {
                if (diagnostic.state === 'corrupted' || diagnostic.state === 'incompatible') {
                  const reason = diagnostic.reason ?? 'Cached diagram engine assets failed integrity verification.';
                  setMermaidDiagnostic({ state: diagnostic.state, reason });
                  throw Object.assign(new Error(reason), { __assetState: diagnostic.state });
                }
                if (isOffline && diagnostic.state !== 'installed') {
                  const reason =
                    diagnostic.reason ??
                    'Diagram Engines are not cached for offline use. Install Diagram Engines in Offline Cache Manager.';
                  setMermaidDiagnostic({ state: diagnostic.state, reason });
                  throw Object.assign(new Error(reason), { __assetState: diagnostic.state });
                }
              }

              let finalSvg = '';

              if (isExcalidraw) {
                let renderExcalidrawSvg: typeof import('../lib/mermaid-excalidraw')['renderMermaidToExcalidrawSvg'];
                try {
                  ({ renderMermaidToExcalidrawSvg: renderExcalidrawSvg } = await import('../lib/mermaid-excalidraw'));
                } catch (importErr: unknown) {
                  if (!isMounted || !skeleton.isConnected) return;
                  const classified = classifyAssetLoadError(importErr, isOffline);
                  const state: Exclude<AssetDiagnosticState, 'installed'> =
                    classified === 'unknown' ? (isOffline ? 'not-installed' : 'download-failed') : classified;
                  const reason = importErr instanceof Error ? importErr.message : 'Failed to load Excalidraw diagram engine.';
                  if (state !== 'not-installed') {
                    markAssetStateError('diagram-engines', state, reason);
                  }
                  setMermaidDiagnostic({ state, reason });
                  throw Object.assign(new Error(reason), { __assetState: state });
                }
                finalSvg = await renderExcalidrawSvg(diagramCode, {
                  isDark: effectiveTheme === 'dark',
                });
              } else {
                let mermaid: typeof import('mermaid')['default'];
                try {
                  ({ default: mermaid } = await import('mermaid'));
                } catch (importErr: unknown) {
                  if (!isMounted || !skeleton.isConnected) return;
                  const classified = classifyAssetLoadError(importErr, isOffline);
                  const state: Exclude<AssetDiagnosticState, 'installed'> =
                    classified === 'unknown' ? (isOffline ? 'not-installed' : 'download-failed') : classified;
                  const reason = importErr instanceof Error ? importErr.message : 'Failed to load Mermaid diagram engine.';
                  if (state !== 'not-installed') {
                    markAssetStateError('diagram-engines', state, reason);
                  }
                  setMermaidDiagnostic({ state, reason });
                  throw Object.assign(new Error(reason), { __assetState: state });
                }
                const safeCode = prepareMermaidSource(diagramCode);
                const isDark = effectiveTheme === 'dark';
                mermaid.initialize({
                  startOnLoad: false,
                  theme: isDark ? 'dark' : 'default',
                  themeVariables: isDark
                    ? {
                        darkMode: true,
                        background: '#18181b',
                        primaryColor: '#27272a',
                        primaryTextColor: '#f4f4f5',
                        primaryBorderColor: '#52525b',
                        lineColor: '#a1a1aa',
                        secondaryColor: '#27272a',
                        tertiaryColor: '#18181b',
                        mainBkg: '#27272a',
                        nodeBorder: '#52525b',
                        nodeTextColor: '#f4f4f5',
                      }
                    : {
                        darkMode: false,
                        background: '#ffffff',
                        primaryColor: '#f4f4f5',
                        primaryTextColor: '#09090b',
                        primaryBorderColor: '#cbd5e1',
                        lineColor: '#64748b',
                        secondaryColor: '#e2e8f0',
                        tertiaryColor: '#f8fafc',
                        mainBkg: '#f8fafc',
                        nodeBorder: '#94a3b8',
                        nodeTextColor: '#0f172a',
                      },
                  securityLevel: 'strict',
                  htmlLabels: false,
                  flowchart: { htmlLabels: false },
                  suppressErrorRendering: true,
                  secure: [
                    'secure',
                    'securityLevel',
                    'startOnLoad',
                    'htmlLabels',
                    'flowchart',
                    'themeCSS',
                    'suppressErrorRendering',
                  ],
                });
                const diagram = await mermaid.mermaidAPI.getDiagramFromText(safeCode);
                const vertices = (
                  diagram.db as { getVertices?: () => Map<string, { img?: string }> }
                ).getVertices?.();
                if (vertices) assertMermaidImagePolicy(vertices.values(), { allowExternalResources });
                const { svg } = await mermaid.render(id, safeCode);
                if (!isMounted || !skeleton.isConnected) return;
                const cleanSvg = sanitizeMermaidSvg(svg, { allowExternalResources });
                if (!cleanSvg.includes('<svg')) throw new Error('SVG sanitizer unavailable.');
                finalSvg = cleanSvg;
              }

              if (!isMounted || !skeleton.isConnected) return;

              const container = document.createElement('div');
              container.className =
                'mermaid-container my-4 flex flex-col items-stretch overflow-hidden p-3 bg-muted/20 rounded-md border relative';
              container.setAttribute('data-testid', 'mermaid-diagram');
              container.setAttribute('data-block-index', String(idx));
              container.setAttribute('data-diagram-key', compoundKey);
              container.setAttribute('data-diagram-code', diagramCode);
              container.setAttribute('data-diagram-variant', isExcalidraw ? 'excalidraw' : 'standard');
              container.setAttribute('data-diagram-theme', effectiveTheme);

              // Header toolbar with Diagram label and variant toggle button
              const toolbar = document.createElement('div');
              toolbar.className =
                'mermaid-toolbar flex items-center justify-between pb-2 mb-2 border-b border-border/50 text-xs text-muted-foreground select-none';
              toolbar.setAttribute('data-testid', 'mermaid-toolbar');

              const titleSpan = document.createElement('span');
              titleSpan.className = 'font-semibold text-foreground/80';
              titleSpan.textContent = `Diagram #${idx + 1}`;
              toolbar.appendChild(titleSpan);

              const actionsDiv = document.createElement('div');
              actionsDiv.className = 'flex items-center gap-2';

              const toggleBtn = document.createElement('button');
              toggleBtn.type = 'button';
              toggleBtn.setAttribute('data-testid', 'diagram-variant-toggle');
              toggleBtn.setAttribute('data-block-index', String(idx));
              toggleBtn.setAttribute('data-diagram-key', compoundKey);
              toggleBtn.setAttribute('data-variant', isExcalidraw ? 'excalidraw' : 'standard');
              toggleBtn.setAttribute(
                'aria-label',
                isExcalidraw
                  ? 'Switch to standard Mermaid diagram'
                  : 'Switch to Excalidraw hand-drawn variant'
              );
              toggleBtn.title = isExcalidraw
                ? 'View standard technical diagram'
                : 'View hand-drawn sketch variant';
              toggleBtn.className = isExcalidraw
                ? 'flex items-center gap-1.5 px-2 py-1 text-xs font-medium bg-amber-500/15 hover:bg-amber-500/25 text-amber-600 dark:text-amber-400 border border-amber-500/30 rounded transition-colors'
                : 'flex items-center gap-1.5 px-2 py-1 text-xs font-medium bg-primary/10 hover:bg-primary/20 text-primary rounded transition-colors';

              const iconSvg = isExcalidraw
                ? '<svg xmlns="http://www.w3.org/2000/svg" width="0.875rem" height="0.875rem" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-3.5 w-3.5"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><line x1="3" y1="9" x2="21" y2="9"></line><line x1="9" y1="21" x2="9" y2="9"></line></svg>'
                : '<svg xmlns="http://www.w3.org/2000/svg" width="0.875rem" height="0.875rem" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-3.5 w-3.5"><path d="M12 19l7-7 3 3-7 7-3-3z"></path><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"></path><path d="M2 2l7.586 7.586"></path><circle cx="11" cy="11" r="2"></circle></svg>';
              const btnLabel = isExcalidraw ? 'Standard Mermaid' : 'Excalidraw Variant';
              toggleBtn.innerHTML = `${iconSvg}<span>${btnLabel}</span>`;

              toggleBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                setVariantModes((prev) => ({
                  ...prev,
                  [compoundKey]: isExcalidraw ? 'standard' : 'excalidraw',
                }));
              });

              const pngBtn = document.createElement('button');
              pngBtn.type = 'button';
              pngBtn.setAttribute('data-testid', `diagram-download-png-${idx}`);
              pngBtn.className =
                'flex items-center gap-1 px-1.5 py-1 text-xs font-medium bg-muted/60 hover:bg-accent text-foreground/80 hover:text-foreground rounded transition-colors';
              pngBtn.title = 'Download this diagram as PNG image';
              pngBtn.innerHTML =
                '<svg xmlns="http://www.w3.org/2000/svg" width="0.75rem" height="0.75rem" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-3 w-3"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg><span>PNG</span>';
              pngBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const svg = container.querySelector('.mermaid-viewport svg, [data-testid="mermaid-viewport"] svg') as SVGElement | null;
                if (svg) {
                  const isDark = effectiveTheme === 'dark';
                  void import('../lib/mermaid-export').then(({ exportMermaidPng }) => {
                    void exportMermaidPng(svg, `diagram-${idx + 1}.png`, isDark);
                  });
                }
              });

              const svgBtn = document.createElement('button');
              svgBtn.type = 'button';
              svgBtn.setAttribute('data-testid', `diagram-download-svg-${idx}`);
              svgBtn.className =
                'flex items-center gap-1 px-1.5 py-1 text-xs font-medium bg-muted/60 hover:bg-accent text-foreground/80 hover:text-foreground rounded transition-colors';
              svgBtn.title = 'Download this diagram as SVG vector';
              svgBtn.innerHTML =
                '<svg xmlns="http://www.w3.org/2000/svg" width="0.75rem" height="0.75rem" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="h-3 w-3"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg><span>SVG</span>';
              svgBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                const svg = container.querySelector('.mermaid-viewport svg, [data-testid="mermaid-viewport"] svg') as SVGElement | null;
                if (svg) {
                  const isDark = effectiveTheme === 'dark';
                  void import('../lib/mermaid-export').then(({ exportMermaidSvg }) => {
                    exportMermaidSvg(svg, `diagram-${idx + 1}.svg`, isDark);
                  });
                }
              });

              actionsDiv.appendChild(pngBtn);
              actionsDiv.appendChild(svgBtn);
              actionsDiv.appendChild(toggleBtn);
              toolbar.appendChild(actionsDiv);
              container.appendChild(toolbar);

              // Viewport container with horizontal scroll support and min-height
              const svgWrapper = document.createElement('div');
              svgWrapper.className =
                'mermaid-viewport w-full overflow-x-auto flex justify-center items-center py-2 select-none min-h-[6rem]';
              svgWrapper.setAttribute('data-testid', 'mermaid-viewport');
              svgWrapper.setAttribute('data-block-index', String(idx));
              svgWrapper.innerHTML = finalSvg;
              container.appendChild(svgWrapper);

              skeleton.replaceWith(container);
              setMermaidDiagnostic(null);
            } catch (err: unknown) {
              errors.push(`Mermaid rendering: ${(err as Error)?.message || String(err)}`);
              console.warn('Mermaid render error:', err);
              if (!isMounted || !skeleton.isConnected) return;
              const taggedState =
                typeof err === 'object' && err !== null && '__assetState' in err
                  ? (err as { __assetState?: unknown }).__assetState
                  : undefined;
              if (!taggedState) {
                const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
                const classified = classifyAssetLoadError(err, isOffline);
                if (classified !== 'unknown') {
                  const reason = err instanceof Error ? err.message : String(err);
                  if (classified !== 'not-installed') {
                    markAssetStateError('diagram-engines', classified, reason);
                  }
                  setMermaidDiagnostic({ state: classified, reason });
                }
              }
              skeleton.replaceWith(preEl);
              preEl.setAttribute('data-mermaid-error', 'true');
              preEl.setAttribute('data-block-index', String(idx));
              const errorBadge = document.createElement('div');
              errorBadge.className =
                'text-[0.6875rem] text-destructive bg-destructive/10 px-2 py-1 rounded mb-1 font-mono';
              errorBadge.textContent = `Mermaid rendering error: ${
                (err as Error)?.message || 'Invalid diagram definition'
              }`;
              preEl.prepend(errorBadge);
            } finally {
              // Mermaid normally removes these; also clean up on rejected/stale renders.
              document.getElementById(`d${id}`)?.remove();
              document.getElementById(`i${id}`)?.remove();
            }
          })
          .catch((err: unknown) => {
            errors.push(`Mermaid queue: ${String(err)}`);
            console.warn('Mermaid queue error:', err);
          });
        rendering.push(mermaidRenderQueue);
      });

      const highlightingErrors = highlightingErrorsRef.current;
      void Promise.all([highlightingRef.current, ...rendering]).then(() => {
        if (!isMounted || !body.isConnected || bodyRef.current !== body) return;
        publishCompletedMarkdownPreviewSnapshot(root, {
          content,
          theme,
          allowExternalResources,
          generation,
          html: body.innerHTML,
          errors: [...highlightingErrors, ...errors],
        });
      });

      return () => {
        isMounted = false;
        clearCompletedMarkdownPreviewSnapshot(root);
      };
    }, [content, html, theme, allowExternalResources, variantModes, mermaidRetryToken]);

    const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.mermaid-toolbar') || target.closest('.mermaid-viewport')) {
        e.stopPropagation();
        return;
      }
      if (target instanceof HTMLInputElement && target.type === 'checkbox') {
        // Toggle happens naturally in DOM without mutating file content (Axiom 2)
        e.stopPropagation();
        return;
      }
      const blockEl = target.closest<HTMLElement>('[data-source-line]');
      if (blockEl) {
        const lineStr = blockEl.getAttribute('data-source-line');
        const line = lineStr ? parseInt(lineStr, 10) : 0;
        if (line > 0) {
          onSyncCursorToLine?.(line);
        }
      }
    };

    return (
      <div
        data-testid="markdown-preview"
        ref={setContainerRef}
        onScroll={onScroll}
        onClick={handleClick}
        className={`flex-1 min-h-0 h-full w-full overflow-y-auto px-6 py-5 bg-background text-foreground text-sm select-text scroll-smooth ${className}`}
        style={{ contain: 'layout paint', isolation: 'isolate', flex: 1, minHeight: 0 }}
      >
        <ErrorBoundary
          fallbackTitle="Preview Error"
          fallbackMessage="Failed to render markdown preview."
          showExportBuffer={true}
          getBufferContent={() => content}
        >
          <div className="mb-4 text-xs border-b pb-2 space-y-1">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={allowExternalResources} onChange={(e) => setAllowExternalResources(e.target.checked)} />
              Allow external document resources
            </label>
            <p role="status">{allowExternalResources
              ? 'External images and links allowed for this document only; unavailable images may be offline. Disk-relative assets are not imported.'
              : 'External images and navigation blocked. Embedded images and diagram fragments remain available; disk-relative assets are not imported.'}</p>
          </div>
          {mermaidDiagnostic && (
            <div
              role="alert"
              data-testid="mermaid-diagnostic-alert"
              className="mb-4 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-foreground space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 text-destructive mt-0.5" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-medium">
                    {mermaidDiagnostic.state === 'not-installed'
                      ? 'Diagram Engines unavailable offline'
                      : mermaidDiagnostic.state === 'corrupted'
                        ? 'Diagram Engines cache corrupted'
                        : mermaidDiagnostic.state === 'incompatible'
                          ? 'Diagram Engines version mismatch'
                          : mermaidDiagnostic.state === 'download-failed'
                            ? 'Diagram Engines download failed'
                            : 'Diagram Engines initialization failed'}
                  </p>
                  <p className="text-muted-foreground">{mermaidDiagnostic.reason}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleRetryMermaid}
                  className="inline-flex items-center gap-1 rounded border border-border bg-background px-2.5 py-1.5 text-xs font-medium hover:bg-muted focus-visible:outline focus-visible:outline-2"
                  data-testid="mermaid-retry-btn"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </button>
                {mermaidDiagnostic.state !== 'not-installed' && (
                  <button
                    type="button"
                    disabled={isRepairingMermaid}
                    onClick={() => void handleRepairMermaid()}
                    className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50 focus-visible:outline focus-visible:outline-2"
                    data-testid="mermaid-repair-btn"
                  >
                    <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
                    {isRepairingMermaid ? 'Repairing…' : 'Repair Cache'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={openOfflineCacheManager}
                  className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2"
                  data-testid="mermaid-open-cache-btn"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Open Offline Cache Manager
                </button>
              </div>
            </div>
          )}
          <div
            ref={bodyRef}
            key={`${theme}:${allowExternalResources}:${html}:${mermaidRetryToken}`}
            className="markdown-body max-w-4xl mx-auto space-y-4 leading-relaxed"
            // Keep document-supplied utility classes inside the preview's own paint/stacking boundary.
            style={{ contain: 'layout paint', isolation: 'isolate' }}
            dangerouslySetInnerHTML={markup}
          />
        </ErrorBoundary>
      </div>
    );
  }
);
