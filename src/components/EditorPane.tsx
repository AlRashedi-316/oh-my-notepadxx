/**
 * Oh My NotepadXX — EditorPane component with per-file Monaco model keying.
 */

import { useEffect, useLayoutEffect, useRef, useState, useCallback, lazy, Suspense } from 'react';
import type * as monacoType from 'monaco-editor';
import { initMonaco, monaco, isMonacoReady } from '../lib/monaco-setup';
import Editor from '@monaco-editor/react';
import type { PaneId } from '../lib/panes';
import { isHtmlDocument, isMarkdownDocument, isMermaidDocument, isPreviewableDocument } from '../lib/document-kind';
import { downloadFileName, languageLabel } from '../lib/languages';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { WhiteboardSkeleton, EditorSkeleton, DialogSkeleton, MarkdownPreviewSkeleton } from './ui/skeletons';
import {
  ArrowLeftRight,
  X,
  WrapText,
  Eye,
  FileCode,
  Columns2,
  Download,
  Image as ImageIcon,
  PenTool,
  Maximize2,
  FileCode2,
  Copy,
  Check,
  Code2,
  Loader2,
  ChevronDown,
  FileText,
  Printer,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
const MarkdownPreview = lazy(() =>
  import('./MarkdownPreview').then((m) => ({ default: m.MarkdownPreview }))
);
const HtmlPreview = lazy(() =>
  import('./HtmlPreview').then((m) => ({ default: m.HtmlPreview }))
);
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

const ExcalidrawWhiteboard = lazy(() =>
  import('./ExcalidrawWhiteboard').then((m) => ({ default: m.ExcalidrawWhiteboard }))
);

const WhiteboardModal = lazy(() =>
  import('./WhiteboardModal').then((m) => ({ default: m.WhiteboardModal }))
);

export type Theme = 'dark' | 'light' | 'system';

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

import { isInsideMarkdownCodeFence } from './editor-pane-helpers';

export interface PendingCursorJump {
  fileId: number;
  line: number;
  column: number;
  length: number;
}

export interface EditorPaneProps {
  paneId: PaneId;
  fileId: number;
  tabName: string;
  language: string;
  content: string;
  isDirty: boolean;
  wrap: boolean;
  isFocused: boolean;
  isSplit: boolean;
  fontSize: number;
  theme: Theme;
  workspaceGeneration?: number;
  readOnly?: boolean;
  previewMode?: boolean;
  whiteboardMode?: boolean;
  onTogglePreview?: () => void;
  onToggleWhiteboard?: () => void;
  onPreviewToSide?: () => void;
  onFocus: () => void;
  onChangeContent: (value: string | undefined) => void;
  onToggleWrap: () => void;
  onSwapPanes: () => void;
  onClosePane: () => void;
  onMountEditor: (paneId: PaneId, editor: monacoType.editor.IStandaloneCodeEditor) => void;
  onUnmountEditor: (paneId: PaneId) => void;
  onMountPreview?: (paneId: PaneId, container: HTMLDivElement | null) => void;
  onEditorScrollRatio?: (paneId: PaneId, ratio: number) => void;
  onPreviewScrollRatio?: (paneId: PaneId, ratio: number) => void;
  pendingCursorJump?: PendingCursorJump | null;
  onClearPendingCursorJump?: () => void;
  onSyncCursorToLine?: (paneId: PaneId, line: number) => void;
  isPrimaryExportPane?: boolean;
  onNavigate?: (href: string) => void;
  externalSyncVersion?: number;
  onWhiteboardApiReady?: (fileId: number, api: ExcalidrawImperativeAPI | null) => void;
}

export function EditorPane({
  paneId,
  fileId,
  tabName,
  language,
  content,
  isDirty,
  wrap,
  isFocused,
  isSplit,
  fontSize,
  theme,
  workspaceGeneration = 0,
  readOnly = false,
  previewMode = false,
  whiteboardMode,
  isPrimaryExportPane = true,
  onTogglePreview,
  onToggleWhiteboard,
  onPreviewToSide,
  onFocus,
  onChangeContent,
  onToggleWrap,
  onSwapPanes,
  onClosePane,
  onMountEditor,
  onUnmountEditor,
  onMountPreview,
  onEditorScrollRatio,
  onPreviewScrollRatio,
  pendingCursorJump,
  onClearPendingCursorJump,
  onSyncCursorToLine,
  onNavigate,
  externalSyncVersion,
  onWhiteboardApiReady,
}: EditorPaneProps) {
  const [isMonacoReadyState, setIsMonacoReadyState] = useState(() => {
    return typeof isMonacoReady === 'function' ? isMonacoReady() : false;
  });

  useEffect(() => {
    let active = true;
    if (typeof isMonacoReady === 'function' && isMonacoReady()) {
      setIsMonacoReadyState(true);
      return;
    }
    void initMonaco().then(() => {
      if (active) {
        setIsMonacoReadyState(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const [internalWhiteboardMode, setInternalWhiteboardMode] = useState(false);
  const isWhiteboardActive = whiteboardMode ?? internalWhiteboardMode;
  const [showWhiteboardModal, setShowWhiteboardModal] = useState(false);
  const [whiteboardApi, setWhiteboardApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [whiteboardCopied, setWhiteboardCopied] = useState(false);
  const [isWhiteboardCopying, setIsWhiteboardCopying] = useState(false);

  const toggleWhiteboard = useCallback(() => {
    if (onToggleWhiteboard) {
      onToggleWhiteboard();
    } else {
      setInternalWhiteboardMode((prev) => !prev);
    }
  }, [onToggleWhiteboard]);

  const handleOpenWhiteboard = useCallback(() => {
    if (onToggleWhiteboard) {
      onToggleWhiteboard();
    } else {
      setInternalWhiteboardMode(true);
    }
  }, [onToggleWhiteboard]);

  const editorInstanceRef = useRef<monacoType.editor.IStandaloneCodeEditor | null>(null);
  const contentRef = useRef(content);
  const subscriptionsRef = useRef<monacoType.IDisposable[]>([]);
  const callbacksRef = useRef({ onFocus, onEditorScrollRatio, onMountEditor, onClearPendingCursorJump, pendingCursorJump, fileId, language, tabName, isFocused });
  useLayoutEffect(() => { callbacksRef.current = { onFocus, onEditorScrollRatio, onMountEditor, onClearPendingCursorJump, pendingCursorJump, fileId, language, tabName, isFocused }; });
  const activeLocalScrollRef = useRef<{
    activeSource: 'editor' | 'preview' | null;
    timer: ReturnType<typeof setTimeout> | null;
  }>({
    activeSource: null,
    timer: null,
  });

  const handlePreviewScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (activeLocalScrollRef.current.activeSource === 'editor') return;

    activeLocalScrollRef.current.activeSource = 'preview';
    if (activeLocalScrollRef.current.timer) clearTimeout(activeLocalScrollRef.current.timer);
    activeLocalScrollRef.current.timer = setTimeout(() => {
      activeLocalScrollRef.current.activeSource = null;
    }, 100);

    const el = e.currentTarget;
    const maxScroll = el.scrollHeight - el.clientHeight;
    const ratio = maxScroll > 0 ? el.scrollTop / maxScroll : 0;
    onPreviewScrollRatio?.(paneId, ratio);
  };

  const isMarkdown = isMarkdownDocument(tabName, language);
  const isHtml = isHtmlDocument(tabName, language);
  const isMermaid = isMermaidDocument(tabName, language);
  const isExcalidraw = tabName.toLowerCase().endsWith('.excalidraw');

  const showWhiteboard = isExcalidraw || isWhiteboardActive || (previewMode && isMermaid);
  const hasMermaid = isMermaid || content.includes('mermaid');
  const isPreviewable = isPreviewableDocument(tabName, language) || isExcalidraw;
  const canExportMermaid = previewMode && !isHtml && hasMermaid && !showWhiteboard;

  const onWhiteboardApiReadyRef = useRef(onWhiteboardApiReady);
  useLayoutEffect(() => {
    onWhiteboardApiReadyRef.current = onWhiteboardApiReady;
  }, [onWhiteboardApiReady]);

  useEffect(() => {
    if (!showWhiteboard || showWhiteboardModal) {
      setWhiteboardApi(null);
    }
  }, [showWhiteboard, showWhiteboardModal]);

  useEffect(() => {
    if (!showWhiteboard || showWhiteboardModal || !whiteboardApi) {
      return;
    }
    onWhiteboardApiReadyRef.current?.(fileId, whiteboardApi);
    return () => {
      onWhiteboardApiReadyRef.current?.(fileId, null);
    };
  }, [fileId, showWhiteboard, showWhiteboardModal, whiteboardApi]);

  const [mermaidExportCode, setMermaidExportCode] = useState<string | null>(null);
  const [mermaidExportCopied, setMermaidExportCopied] = useState(false);

  const paneRootRef = useRef<HTMLDivElement>(null);

  const handleExportMermaid = async (format: 'svg' | 'png') => {
    const root = paneRootRef.current;
    const svgEl =
      root?.querySelector('.mermaid-viewport svg') ||
      root?.querySelector('[data-testid="mermaid-viewport"] svg') ||
      root?.querySelector('svg[id^="mermaid-svg-"]') ||
      root?.querySelector('.mermaid-container svg:not(.mermaid-toolbar svg)');
    if (!svgEl || !(svgEl instanceof SVGElement)) {
      console.warn('No Mermaid diagram SVG element found in preview to export');
      return;
    }
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'diagram';
    const isDark = getEffectiveTheme(theme) === 'dark';
    const { exportMermaidSvg, exportMermaidPng } = await import('../lib/mermaid-export');
    if (format === 'svg') {
      exportMermaidSvg(svgEl, `${cleanName}.svg`, isDark);
    } else {
      await exportMermaidPng(svgEl, `${cleanName}.png`, isDark);
    }
  };

  const handleDownloadSourceFile = useCallback(() => {
    const cleanName = downloadFileName(tabName || (isMarkdown ? 'document.md' : 'document.txt'), language);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = cleanName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [content, tabName, isMarkdown, language]);

  const handleDownloadRenderedHtml = useCallback(async () => {
    const { buildExportDocument, exportHtmlFilename, captureMarkdownExportSnapshot } = await import('../lib/export');
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'document';
    const source = { id: String(fileId), name: tabName, content, language };
    const allowExternal = Boolean(
      paneRootRef.current?.querySelector<HTMLInputElement>('[data-testid="markdown-preview"] input[type="checkbox"]')?.checked
    );
    let renderedMarkdown;
    if (paneRootRef.current && isMarkdown) {
      try {
        renderedMarkdown = captureMarkdownExportSnapshot(content, paneRootRef.current);
      } catch (e) {
        console.warn('Could not capture markdown export snapshot:', e);
      }
    }
    const htmlDoc = buildExportDocument(source, { allowExternalResources: allowExternal, renderedMarkdown });
    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportHtmlFilename(cleanName);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, [fileId, tabName, content, language, isMarkdown]);

  const handleDownloadPdf = useCallback(async () => {
    const { downloadPdf } = await import('../lib/pdf');
    const source = { id: String(fileId), name: tabName, content, language };
    await downloadPdf(source, { previewContainer: paneRootRef.current });
  }, [fileId, tabName, content, language]);

  const handlePrintPdf = useCallback(async () => {
    if (isMarkdown && paneRootRef.current) {
      const { buildExportDocument, captureMarkdownExportSnapshot, printRenderedDocument } = await import('../lib/export');
      const allowExternal = Boolean(
        paneRootRef.current.querySelector<HTMLInputElement>('[data-testid="markdown-preview"] input[type="checkbox"]')?.checked
      );
      let renderedMarkdown;
      try {
        renderedMarkdown = captureMarkdownExportSnapshot(content, paneRootRef.current);
      } catch (e) {
        console.warn('Could not capture markdown export snapshot for printing:', e);
      }
      const source = { id: String(fileId), name: tabName, content, language };
      const htmlDoc = buildExportDocument(source, { allowExternalResources: allowExternal, renderedMarkdown });
      printRenderedDocument(htmlDoc);
    } else {
      const { downloadPdf } = await import('../lib/pdf');
      const source = { id: String(fileId), name: tabName, content, language };
      await downloadPdf(source, { previewContainer: paneRootRef.current });
    }
  }, [fileId, tabName, content, language, isMarkdown]);

  const handleExportDocumentPng = useCallback(async () => {
    if (!paneRootRef.current) return;
    const { exportDocumentAsPng } = await import('../lib/export');
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'document';
    const isDark = getEffectiveTheme(theme) === 'dark';
    await exportDocumentAsPng(paneRootRef.current, `${cleanName}.png`, isDark);
  }, [tabName, theme]);

  const handleExportDocumentSvg = useCallback(async () => {
    if (!paneRootRef.current) return;
    const { exportDocumentAsSvg } = await import('../lib/export');
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'document';
    const isDark = getEffectiveTheme(theme) === 'dark';
    exportDocumentAsSvg(paneRootRef.current, `${cleanName}.svg`, isDark);
  }, [tabName, theme]);

  const handleExportWhiteboardPng = useCallback(async () => {
    if (!whiteboardApi) return;
    const { downloadWhiteboardPng } = await import('../lib/mermaid-excalidraw');
    const elements = whiteboardApi.getSceneElements();
    const files = whiteboardApi.getFiles();
    const isDark = getEffectiveTheme(theme) === 'dark';
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'whiteboard';
    await downloadWhiteboardPng(elements, files, `${cleanName}.png`, isDark);
  }, [whiteboardApi, theme, tabName]);

  const handleExportWhiteboardSvg = useCallback(async () => {
    if (!whiteboardApi) return;
    const { downloadWhiteboardSvg } = await import('../lib/mermaid-excalidraw');
    const elements = whiteboardApi.getSceneElements();
    const files = whiteboardApi.getFiles();
    const isDark = getEffectiveTheme(theme) === 'dark';
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'whiteboard';
    await downloadWhiteboardSvg(elements, files, `${cleanName}.svg`, isDark);
  }, [whiteboardApi, theme, tabName]);

  const handleExportWhiteboardJson = useCallback(async () => {
    if (!whiteboardApi) return;
    const { downloadWhiteboardJson } = await import('../lib/mermaid-excalidraw');
    const elements = whiteboardApi.getSceneElements();
    const files = whiteboardApi.getFiles();
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'whiteboard';
    downloadWhiteboardJson(elements, files, `${cleanName}.excalidraw`);
  }, [whiteboardApi, tabName]);

  const handleCopyWhiteboard = useCallback(async () => {
    if (!whiteboardApi || isWhiteboardCopying) return;
    setIsWhiteboardCopying(true);
    try {
      const elements = whiteboardApi.getSceneElements();
      const files = whiteboardApi.getFiles();
      const isDark = getEffectiveTheme(theme) === 'dark';
      const { copyWhiteboardToClipboard } = await import('../lib/mermaid-excalidraw');
      const success = await copyWhiteboardToClipboard(elements, files, isDark);
      if (success) {
        setWhiteboardCopied(true);
        setTimeout(() => setWhiteboardCopied(false), 2000);
      }
    } finally {
      setIsWhiteboardCopying(false);
    }
  }, [whiteboardApi, isWhiteboardCopying, theme]);

  const handleExportMermaidCode = useCallback(async () => {
    if (!whiteboardApi) return;
    const { exportWhiteboardToMermaid } = await import('../lib/mermaid-excalidraw');
    const elements = whiteboardApi.getSceneElements();
    const code = exportWhiteboardToMermaid(elements);
    setMermaidExportCode(code);
    setMermaidExportCopied(false);
  }, [whiteboardApi]);

  const handleCopyMermaidExport = useCallback(async () => {
    if (!mermaidExportCode) return;
    try {
      await navigator.clipboard.writeText(mermaidExportCode);
      setMermaidExportCopied(true);
      setTimeout(() => setMermaidExportCopied(false), 2000);
    } catch {
      // fallback
    }
  }, [mermaidExportCode]);

  const handleSaveMermaidExportFile = useCallback(async () => {
    if (!mermaidExportCode) return;
    const { downloadMermaidMmd } = await import('../lib/mermaid-excalidraw');
    const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'diagram';
    downloadMermaidMmd(mermaidExportCode, `${cleanName}.mmd`);
  }, [mermaidExportCode, tabName]);

  useLayoutEffect(() => {
    contentRef.current = content;
  }, [content]);

  useLayoutEffect(() => {
    const localScroll = activeLocalScrollRef.current;
    if (previewMode || showWhiteboard) {
      subscriptionsRef.current.forEach((subscription) => subscription.dispose());
      subscriptionsRef.current = [];
      editorInstanceRef.current = null;
      onUnmountEditor(paneId);
    }
    return () => {
      subscriptionsRef.current.forEach((subscription) => subscription.dispose());
      subscriptionsRef.current = [];
      editorInstanceRef.current = null;
      if (localScroll.timer) clearTimeout(localScroll.timer);
      onUnmountEditor(paneId);
    };
  }, [paneId, previewMode, showWhiteboard, workspaceGeneration, onUnmountEditor]);

  // Ensure active model is valid, not disposed, and properly bound
  useEffect(() => {
    if (previewMode || showWhiteboard || !editorInstanceRef.current) return;
    try {
      const uri = monaco.Uri.parse(`file:///${fileId}`);
      let model = monaco.editor.getModel(uri);
      if (!model || model.isDisposed()) {
        model = monaco.editor.createModel(contentRef.current, language, uri);
      }
      if (model.getLanguageId() !== language) {
        monaco.editor.setModelLanguage(model, language);
      }
      if (editorInstanceRef.current.getModel() !== model) {
        editorInstanceRef.current.setModel(model);
      }
      if (isFocused) {
        editorInstanceRef.current.focus();
      }
    } catch (err) {
      console.warn('Failed to sync model for fileId:', fileId, err);
    }
   }, [fileId, language, isFocused, previewMode, showWhiteboard, workspaceGeneration]);

  // Multi-window sync: update existing Monaco model buffer when external content changes arrive
  useEffect(() => {
    if (previewMode || showWhiteboard) return;
    if (!isFocused && !isDirty) {
      try {
        const uri = monaco.Uri.parse(`file:///${fileId}`);
        const model = monaco.editor.getModel(uri);
        if (model && !model.isDisposed()) {
          if (model.getValue() !== content) {
            model.setValue(content);
          }
        }
      } catch (err) {
        console.warn('Failed to sync external content for fileId:', fileId, err);
      }
    }
  }, [content, fileId, isFocused, isDirty, previewMode, showWhiteboard]);

  // Focus Monaco editor when pane is focused
  useEffect(() => {
    if (isFocused && editorInstanceRef.current) {
      editorInstanceRef.current.focus();
    }
  }, [isFocused]);

  // Handle pending cursor jumps (from search match selection)
  useEffect(() => {
    if (!editorInstanceRef.current || !pendingCursorJump) return;
    if (pendingCursorJump.fileId === fileId) {
      const ed = editorInstanceRef.current;
      ed.focus();
      const range = new monaco.Range(
        pendingCursorJump.line,
        pendingCursorJump.column,
        pendingCursorJump.line,
        pendingCursorJump.column + pendingCursorJump.length
      );
      ed.setSelection(range);
      ed.revealPositionInCenter({
        lineNumber: pendingCursorJump.line,
        column: pendingCursorJump.column,
      });
      onClearPendingCursorJump?.();
    }
  }, [fileId, pendingCursorJump, onClearPendingCursorJump]);

  const handlePaneClick = () => {
    onFocus();
    editorInstanceRef.current?.focus();
  };

  return (
    <div
      ref={paneRootRef}
      data-testid={`editor-pane-${paneId}`}
      className={`flex flex-col h-full w-full overflow-hidden bg-background ${
        isFocused ? 'ring-1 ring-primary/80' : ''
      }`}
      onClick={handlePaneClick}
    >
      {/* Slim Header */}
      <div
        className={`flex items-center justify-between px-3 py-1 text-xs border-b select-none transition-colors ${
          isFocused ? 'bg-muted/70 text-foreground font-medium' : 'bg-muted/30 text-muted-foreground'
        }`}
      >
        <div className="flex items-center gap-2 overflow-hidden">
          <span className="truncate max-w-[12.5rem]" title={tabName}>
            {tabName}
          </span>
          {isDirty && (
            <span
              className="text-amber-500 font-bold text-sm leading-none"
              title="Unsaved changes since last download"
              data-testid={`pane-${paneId}-dirty`}
            >
              ●
            </span>
          )}
          <Badge variant="outline" className="text-[0.625rem] px-1.5 py-0 h-4">
            {languageLabel(language)}
          </Badge>
        </div>

        <div className="flex items-center gap-1">
          {previewMode && !isHtml && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  title="Download Diagram & Document Options"
                  className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                  data-testid={isPrimaryExportPane ? "export-download-menu-btn" : `pane-${paneId}-export-download-menu-btn`}
                >
                  <Download className="h-3 w-3" />
                  <span>Download</span>
                  <ChevronDown className="h-2.5 w-2.5 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 text-xs">
                {canExportMermaid && (
                  <>
                    <DropdownMenuLabel className="text-[0.625rem] text-muted-foreground uppercase font-semibold px-2 py-1">
                      Mermaid Diagram
                    </DropdownMenuLabel>
                    <DropdownMenuItem
                      onClick={() => void handleExportMermaid('png')}
                      className="gap-2 cursor-pointer text-xs"
                      data-testid={isPrimaryExportPane ? "export-mermaid-png-btn" : `pane-${paneId}-export-mermaid-png-btn`}
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-blue-500" />
                      <span>Diagram Image (.png)</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleExportMermaid('svg')}
                      className="gap-2 cursor-pointer text-xs"
                      data-testid={isPrimaryExportPane ? "export-mermaid-svg-btn" : `pane-${paneId}-export-mermaid-svg-btn`}
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-500" />
                      <span>Diagram Vector (.svg)</span>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                  </>
                )}

                <DropdownMenuLabel className="text-[0.625rem] text-muted-foreground uppercase font-semibold px-2 py-1">
                  Whole Document
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={handleDownloadSourceFile}
                  className="gap-2 cursor-pointer text-xs"
                  data-testid={`pane-${paneId}-download-md-btn`}
                >
                  <FileText className="h-3.5 w-3.5 text-indigo-500" />
                  <span>{isMarkdown ? 'Markdown Document (.md)' : 'Source File'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => void handleDownloadRenderedHtml()}
                  className="gap-2 cursor-pointer text-xs"
                  data-testid={`pane-${paneId}-download-html-btn`}
                >
                  <FileCode className="h-3.5 w-3.5 text-amber-500" />
                  <span>Rendered HTML (.html)</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => void handleDownloadPdf()}
                  className="gap-2 cursor-pointer text-xs"
                  data-testid={`pane-${paneId}-download-pdf-btn`}
                >
                  <FileText className="h-3.5 w-3.5 text-red-500" />
                  <span>PDF Document (.pdf)</span>
                </DropdownMenuItem>
                {isMarkdown && (
                  <DropdownMenuItem
                    onClick={() => void handlePrintPdf()}
                    className="gap-2 cursor-pointer text-xs"
                    data-testid={`pane-${paneId}-print-pdf-btn`}
                  >
                    <Printer className="h-3.5 w-3.5 text-rose-500" />
                    <span>Print / Save as PDF</span>
                  </DropdownMenuItem>
                )}
                {isMarkdown && (
                  <>
                    <DropdownMenuItem
                      onClick={() => void handleExportDocumentPng()}
                      className="gap-2 cursor-pointer text-xs"
                      data-testid={`pane-${paneId}-download-doc-png-btn`}
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-blue-500" />
                      <span>Rendered Document Image (.png)</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => void handleExportDocumentSvg()}
                      className="gap-2 cursor-pointer text-xs"
                      data-testid={`pane-${paneId}-download-doc-svg-btn`}
                    >
                      <Download className="h-3.5 w-3.5 text-emerald-500" />
                      <span>Rendered Document Vector (.svg)</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {showWhiteboard && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportWhiteboardPng();
                }}
                title="Download Whiteboard as PNG"
                className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                data-testid={`pane-${paneId}-export-whiteboard-png-btn`}
              >
                <ImageIcon className="h-3 w-3" />
                <span className="hidden sm:inline">PNG</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportWhiteboardSvg();
                }}
                title="Download Whiteboard as SVG"
                className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                data-testid={`pane-${paneId}-export-whiteboard-svg-btn`}
              >
                <Download className="h-3 w-3" />
                <span className="hidden sm:inline">SVG</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportWhiteboardJson();
                }}
                title="Download Whiteboard as Excalidraw JSON"
                className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                data-testid={`pane-${paneId}-export-whiteboard-json-btn`}
              >
                <FileCode2 className="h-3 w-3" />
                <span className="hidden sm:inline">Excalidraw</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  handleCopyWhiteboard();
                }}
                title="Copy Whiteboard PNG to Clipboard"
                className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                data-testid={`pane-${paneId}-copy-whiteboard-btn`}
              >
                {isWhiteboardCopying ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : whiteboardCopied ? (
                  <Check className="h-3 w-3 text-emerald-500" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                <span className="hidden sm:inline">
                  {isWhiteboardCopying ? 'Copying…' : whiteboardCopied ? 'Copied' : 'Copy'}
                </span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={(e) => {
                  e.stopPropagation();
                  handleExportMermaidCode();
                }}
                title="Export Whiteboard as Mermaid Code"
                className="h-6 px-1.5 text-[0.6875rem] gap-1 shrink-0 font-normal"
                data-testid={`pane-${paneId}-export-mermaid-code-btn`}
              >
                <Code2 className="h-3 w-3" />
                <span className="hidden sm:inline">Mermaid</span>
              </Button>
            </>
          )}

          {(hasMermaid || showWhiteboard) && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleWhiteboard();
                }}
                title={
                  showWhiteboard
                    ? 'Switch to Source / Preview'
                    : 'Offline Excalidraw Whiteboard (Convert Mermaid to editable diagram)'
                }
                className={`h-6 w-6 ${
                  showWhiteboard ? 'bg-accent text-accent-foreground font-semibold' : ''
                }`}
                data-testid={`pane-${paneId}-whiteboard-btn`}
                data-whiteboard-active={showWhiteboard ? 'true' : 'false'}
              >
                <PenTool className="h-3.5 w-3.5" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowWhiteboardModal(true);
                }}
                title="Fullscreen Excalidraw Whiteboard Modal"
                className="h-6 w-6"
                data-testid={`pane-${paneId}-whiteboard-modal-btn`}
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          {(isPreviewable || previewMode) && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isWhiteboardActive) {
                    setInternalWhiteboardMode(false);
                  }
                  onTogglePreview?.();
                }}
                title={
                  previewMode
                    ? 'Switch to Source Editor (Ctrl+Shift+V)'
                    : isHtml
                    ? 'HTML Live Preview (Ctrl+Shift+V)'
                    : isMermaid
                    ? 'Mermaid Diagram Live Preview (Ctrl+Shift+V)'
                    : 'Markdown Live Preview (Ctrl+Shift+V)'
                }
                className={`h-6 w-6 ${
                  previewMode && !isWhiteboardActive ? 'bg-accent text-accent-foreground font-semibold' : ''
                }`}
                data-testid={`pane-${paneId}-preview-btn`}
                data-preview-active={previewMode && !isWhiteboardActive ? 'true' : 'false'}
              >
                {previewMode && !isWhiteboardActive ? (
                  <FileCode className="h-3.5 w-3.5" />
                ) : (
                  <Eye className="h-3.5 w-3.5" />
                )}
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreviewToSide?.();
                }}
                title="Open Preview to the Side (Side-by-Side Split)"
                className="h-6 w-6"
                data-testid={`pane-${paneId}-preview-side-btn`}
              >
                <Columns2 className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWrap();
            }}
            title={`Toggle word wrap (Alt+Z) — currently ${wrap ? 'ON' : 'OFF'}`}
            className={`h-6 w-6 ${wrap ? 'bg-accent text-accent-foreground font-semibold' : ''}`}
            data-testid={`pane-${paneId}-wrap-btn`}
            data-wrap-active={wrap ? 'true' : 'false'}
          >
            <WrapText className="h-3.5 w-3.5" />
          </Button>

          {isSplit && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onSwapPanes();
                }}
                title="Swap panes (Alt+Shift+S)"
                className="h-6 w-6"
                data-testid={`pane-${paneId}-swap-btn`}
              >
                <ArrowLeftRight className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={(e) => {
                  e.stopPropagation();
                  onClosePane();
                }}
                title="Close split pane (Alt+Shift+W)"
                className="h-6 w-6 hover:text-destructive"
                data-testid={`pane-${paneId}-close-btn`}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Editor Area, Live Markdown Preview, or Offline Whiteboard */}
      <div className="flex-1 min-h-0 w-full relative flex flex-col">
        {showWhiteboard && !showWhiteboardModal ? (
          <div className="w-full h-full min-h-0 flex-1 relative flex flex-col">
            <Suspense fallback={<WhiteboardSkeleton />}>
              <ExcalidrawWhiteboard
                fileId={fileId}
                content={content}
                isMermaid={isMermaid}
                isStandalone={isExcalidraw}
                theme={theme}
                tabName={tabName}
                externalSyncVersion={externalSyncVersion}
                className="w-full h-full min-h-0 flex-1"
                onApiReady={(api) => setWhiteboardApi(api)}
                onExpandFullscreen={() => setShowWhiteboardModal(true)}
                onChangeContent={onChangeContent}
              />
            </Suspense>
          </div>
        ) : previewMode ? (
          isHtml ? (
            <Suspense fallback={<MarkdownPreviewSkeleton />}>
              <HtmlPreview
                key={`${workspaceGeneration}:${fileId}:html`}
                content={content}
                theme={theme}
                onMountContainer={(container) => onMountPreview?.(paneId, container)}
                onScroll={handlePreviewScroll}
                onNavigate={onNavigate}
              />
            </Suspense>
          ) : (
            <Suspense fallback={<MarkdownPreviewSkeleton />}>
              <MarkdownPreview
                key={`${workspaceGeneration}:${fileId}:markdown`}
                fileId={fileId}
                content={content}
                theme={theme}
                onMountContainer={(container) => onMountPreview?.(paneId, container)}
                onScroll={handlePreviewScroll}
                onSyncCursorToLine={(line) => onSyncCursorToLine?.(paneId, line)}
                onEditInWhiteboard={handleOpenWhiteboard}
              />
            </Suspense>
          )
        ) : !isMonacoReadyState ? (
          <EditorSkeleton />
        ) : (
          <Editor
            key={workspaceGeneration}
            height="100%"
            path={`file:///${fileId}`}
            language={language}
            defaultValue={content}
            onChange={onChangeContent}
            theme={getMonacoTheme(theme)}
            loading={<EditorSkeleton />}
            keepCurrentModel={true}
            options={{
              fontSize,
              wordWrap: wrap ? 'on' : 'off',
              automaticLayout: true,
              minimap: { enabled: true },
              scrollBeyondLastLine: false,
              readOnly,
              domReadOnly: readOnly,
              cursorBlinking: 'blink',
              mouseWheelZoom: true,
              wordBasedSuggestions: 'currentDocument',
              quickSuggestions: {
                other: 'on',
                comments: 'on',
                strings: 'on',
              },
              suggestOnTriggerCharacters: true,
              acceptSuggestionOnEnter: 'on',
              tabCompletion: 'on',
              wordBasedSuggestionsOnlySameLanguage: false,
              find: {
                addExtraSpaceOnTop: false,
                autoFindInSelection: 'multiline',
                seedSearchStringFromSelection: 'always',
              },

              // [Sprint 4 - F21] Enhanced typing automation
              autoClosingBrackets: 'always',
              autoClosingQuotes: 'always',
              autoClosingDelete: 'always',
              autoClosingOvertype: 'always',
              autoSurround: 'languageDefined',
              bracketPairColorization: { enabled: true },
              matchBrackets: 'always',
              formatOnType: true,
              formatOnPaste: true,
            }}
            onMount={(editor) => {
              const latest = callbacksRef.current;
              editorInstanceRef.current = editor;
              const uri = monaco.Uri.parse(`file:///${latest.fileId}`);
              const model = monaco.editor.getModel(uri) || monaco.editor.createModel(contentRef.current, latest.language, uri);
              if (model.getLanguageId() !== latest.language) {
                monaco.editor.setModelLanguage(model, latest.language);
              }
              if (editor.getModel() !== model) editor.setModel(model);
              latest.onMountEditor(paneId, editor);

              // [Sprint 4 - F21] Offline HTML/XML tag auto-closer
              const VOID_HTML_TAGS = new Set([
                'area', 'base', 'br', 'col', 'embed', 'hr', 'img',
                'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
              ]);
              let isAutoClosingTag = false;
              const contentSub = editor.onDidChangeModelContent((event) => {
                if (isAutoClosingTag) return;
                if (event.changes.length !== 1) return;

                const change = event.changes[0];
                if (change.text !== '>' || change.rangeLength > 0) return;

                const currentLang = (callbacksRef.current.language || '').toLowerCase();
                const isHtmlOrXml = currentLang === 'html' || currentLang === 'xml' || currentLang === 'markdown';
                if (!isHtmlOrXml) return;

                const activeModel = editor.getModel();
                const position = editor.getPosition();
                if (!activeModel || !position) return;

                const lineContent = activeModel.getLineContent(position.lineNumber);
                const textUpToCursor = lineContent.slice(0, Math.max(0, position.column - 2));

                if (currentLang === 'markdown' && isInsideMarkdownCodeFence(activeModel, position.lineNumber)) {
                  return;
                }

                // Match unclosed opening tag, e.g. <div class="box"> or <h1>
                const tagMatch = textUpToCursor.match(/<([a-zA-Z0-9:-]+)(?:\s+[^>]*)?$/);
                if (!tagMatch) return;

                const tagName = tagMatch[1];
                const tagLower = tagName.toLowerCase();

                // Self-closing check (<br/>) or void element check (<img>)
                if (textUpToCursor.trimEnd().endsWith('/') || VOID_HTML_TAGS.has(tagLower)) {
                  return;
                }

                // Prevent duplicate insertion if closing tag already follows
                const textAfterCursor = activeModel.getValueInRange({
                  startLineNumber: position.lineNumber,
                  startColumn: position.column,
                  endLineNumber: position.lineNumber,
                  endColumn: position.column + tagName.length + 3,
                });

                const expectedClosing = `</${tagName}>`;
                if (textAfterCursor.startsWith(expectedClosing)) {
                  return;
                }

                // Insert closing tag and reposition cursor between tags
                isAutoClosingTag = true;
                editor.executeEdits('auto-close-tag', [
                  {
                    range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
                    text: expectedClosing,
                    forceMoveMarkers: false,
                  },
                ]);
                editor.setPosition(position);
                isAutoClosingTag = false;
              });

              // [Sprint 4 - F19] Markdown bullet and list continuation on Enter
              editor.addCommand(
                monaco.KeyCode.Enter,
                () => {
                  const activeModel = editor.getModel();
                  const position = editor.getPosition();
                  if (!activeModel || !position) return;

                  const currentLang = (activeModel.getLanguageId() || '').toLowerCase();
                  const currentTabName = callbacksRef.current.tabName || '';
                  const isMdOrTxt =
                    currentLang === 'markdown' ||
                    currentLang === 'plaintext' ||
                    /\.(md|markdown|mdown|txt)$/i.test(currentTabName);

                  if (!isMdOrTxt) {
                    editor.trigger('keyboard', 'type', { text: '\n' });
                    return;
                  }

                  if (isInsideMarkdownCodeFence(activeModel, position.lineNumber)) {
                    editor.trigger('keyboard', 'type', { text: '\n' });
                    return;
                  }

                  const lineContent = activeModel.getLineContent(position.lineNumber);
                  const textBeforeCursor = lineContent.slice(0, position.column - 1);

                  // 1. Empty bullet exit: if the line contains only indentation and marker, clear it
                  const emptyBulletRegex = /^(\s*)([*+-]|\d+\.)(\s+\[[ xX]\])?\s*$/;
                  if (emptyBulletRegex.test(lineContent)) {
                    editor.executeEdits('markdown-list-exit', [
                      {
                        range: new monaco.Range(position.lineNumber, 1, position.lineNumber, lineContent.length + 1),
                        text: '',
                        forceMoveMarkers: true,
                      },
                    ]);
                    return;
                  }

                  // 2. Active list item continuation
                  const listRegex = /^(\s*)([*+-]|\d+\.)(\s+\[[ xX]\]\s+|\s+)(.*)$/;
                  const match = textBeforeCursor.match(listRegex);

                  if (match) {
                    const indent = match[1];
                    const marker = match[2];
                    const taskBox = match[3];

                    let nextMarker = marker;
                    if (/^\d+\.$/.test(marker)) {
                      const num = parseInt(marker, 10);
                      nextMarker = `${num + 1}.`;
                    }

                    // Checkbox continuation always resets to unchecked [ ]
                    const nextBullet = /\[[ xX]\]/.test(taskBox)
                      ? `${indent}${nextMarker} [ ] `
                      : `${indent}${nextMarker} `;

                    const insertion = `\n${nextBullet}`;
                    editor.executeEdits('markdown-list-continuation', [
                      {
                        range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
                        text: insertion,
                        forceMoveMarkers: true,
                      },
                    ]);

                    editor.setPosition({
                      lineNumber: position.lineNumber + 1,
                      column: nextBullet.length + 1,
                    });
                  } else {
                    editor.trigger('keyboard', 'type', { text: '\n' });
                  }
                },
                'editorTextFocus && !suggestWidgetVisible'
              );

              subscriptionsRef.current.forEach((subscription) => subscription.dispose());
              subscriptionsRef.current = [
                contentSub,
                editor.onDidFocusEditorText(() => {
                  callbacksRef.current.onFocus();
                }),
                editor.onMouseDown(() => {
                  callbacksRef.current.onFocus();
                }),
                editor.onDidScrollChange(() => {
                  if (activeLocalScrollRef.current.activeSource === 'preview') return;

                  activeLocalScrollRef.current.activeSource = 'editor';
                  if (activeLocalScrollRef.current.timer) clearTimeout(activeLocalScrollRef.current.timer);
                  activeLocalScrollRef.current.timer = setTimeout(() => {
                    activeLocalScrollRef.current.activeSource = null;
                  }, 100);

                  const maxScroll = editor.getScrollHeight() - editor.getLayoutInfo().height;
                  const ratio = maxScroll > 0 ? editor.getScrollTop() / maxScroll : 0;
                  callbacksRef.current.onEditorScrollRatio?.(paneId, ratio);
                }),
              ];
              const jump = latest.pendingCursorJump;
              if (jump && jump.fileId === latest.fileId) {
                const range = new monaco.Range(
                  jump.line,
                  jump.column,
                  jump.line,
                  jump.column + jump.length
                );
                editor.setSelection(range);
                editor.revealPositionInCenter({
                  lineNumber: jump.line,
                  column: jump.column,
                });
                latest.onClearPendingCursorJump?.();
              }
              if (latest.isFocused) {
                editor.focus();
              }
            }}
          />
        )}
      </div>

      {showWhiteboardModal && (
        <Suspense fallback={<DialogSkeleton />}>
          <WhiteboardModal
            open={showWhiteboardModal}
            onOpenChange={setShowWhiteboardModal}
            fileId={fileId}
            content={content}
            isMermaid={isMermaid}
            isStandalone={isExcalidraw}
            theme={theme}
            tabName={tabName}
            onChangeContent={onChangeContent}
          />
        </Suspense>
      )}

      {/* Export as Mermaid Code Dialog */}
      {mermaidExportCode !== null && (
        <div
          data-testid="export-mermaid-dialog"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => setMermaidExportCode(null)}
        >
          <div
            className="w-full max-w-lg bg-background border rounded-lg shadow-xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-semibold text-sm">Export as Mermaid Code</h3>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="h-6 w-6"
                onClick={() => setMermaidExportCode(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <textarea
              readOnly
              value={mermaidExportCode}
              className="w-full h-[15rem] font-mono text-xs p-2.5 rounded border bg-muted/30 focus:outline-none resize-none select-all"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopyMermaidExport}
                className="text-xs gap-1.5"
                data-testid="copy-mermaid-code-btn"
              >
                {mermaidExportCopied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span>{mermaidExportCopied ? 'Copied!' : 'Copy to Clipboard'}</span>
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={handleSaveMermaidExportFile}
                className="text-xs gap-1.5"
                data-testid="save-mermaid-file-btn"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Save as .mmd File</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
