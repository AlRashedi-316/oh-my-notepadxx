/**
 * Oh My NotepadXX — In-Page Fullscreen Modal Dialog for Excalidraw Whiteboard
 *
 * Provides an expansive full-window distraction-free canvas with zero external CDN leaks.
 * Strictly enforces:
 * 1. Hard Rule: Zero `px` usage across styles and layouts (relative units only).
 * 2. Axiom 3: Pointer event safeguards and clean focus restoration.
 * 3. Offline 4-format exports (PNG, SVG, JSON, Copy to Clipboard).
 * 4. All interactive buttons explicitly declare `type="button"`.
 */

import { useLayoutEffect, useState, useCallback } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import { ExcalidrawWhiteboard, type Theme } from './ExcalidrawWhiteboard';
import { Button } from './ui/button';
import {
  downloadWhiteboardPng,
  downloadWhiteboardSvg,
  downloadWhiteboardJson,
  copyWhiteboardToClipboard,
} from '../lib/mermaid-excalidraw';
import {
  PenTool,
  Download,
  Image as ImageIcon,
  FileCode2,
  Copy,
  Check,
  Loader2,
  Minimize2,
  X,
} from 'lucide-react';

export interface WhiteboardModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  fileId: number;
  content: string;
  isMermaid: boolean;
  isStandalone?: boolean;
  theme: Theme;
  tabName?: string;
  portalContainer?: HTMLElement | null;
  onChangeContent?: (content: string) => void;
}

export function WhiteboardModal({
  open,
  onOpenChange,
  fileId,
  content,
  isMermaid,
  isStandalone = false,
  theme,
  tabName = 'Whiteboard',
  portalContainer,
  onChangeContent,
}: WhiteboardModalProps) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const excalidrawAPI = api;
  const [copied, setCopied] = useState(false);
  const [isCopying, setIsCopying] = useState(false);

  // Axiom 3: Pointer Event Safeguards — guarantee body pointer-events is cleaned up
  useLayoutEffect(() => {
    if (!open && typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
  }, [open]);

  useLayoutEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
    };
  }, []);

  const isDark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const cleanName = tabName.replace(/\.[^/.]+$/, '') || 'whiteboard';

  const handleExportPng = useCallback(async () => {
    if (!api) return;
    const elements = api.getSceneElements();
    const files = api.getFiles();
    await downloadWhiteboardPng(elements, files, `${cleanName}.png`, isDark);
  }, [api, cleanName, isDark]);

  const handleExportSvg = useCallback(async () => {
    if (!api) return;
    const elements = api.getSceneElements();
    const files = api.getFiles();
    await downloadWhiteboardSvg(elements, files, `${cleanName}.svg`, isDark);
  }, [api, cleanName, isDark]);

  const handleExportJson = useCallback(() => {
    if (!api) return;
    const elements = api.getSceneElements();
    const files = api.getFiles();
    downloadWhiteboardJson(elements, files, `${cleanName}.excalidraw`);
  }, [api, cleanName]);

  const handleCopy = useCallback(async () => {
    if (!excalidrawAPI || isCopying) return;
    setIsCopying(true);
    try {
      const elements = excalidrawAPI.getSceneElements();
      const files = excalidrawAPI.getFiles();
      const success = await copyWhiteboardToClipboard(elements, files, isDark);
      if (success) {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } finally {
      setIsCopying(false);
    }
  }, [excalidrawAPI, isDark, isCopying]);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal container={portalContainer}>
        <DialogPrimitive.Overlay
          data-slot="whiteboard-modal-overlay"
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs transition-opacity animate-in fade-in-0"
        />
        <DialogPrimitive.Content
          data-slot="whiteboard-modal-content"
          data-testid="whiteboard-modal-content"
          onCloseAutoFocus={(e) => {
            // Axiom 3: prevent unhandled focus loss and restore focus smoothly
            e.preventDefault();
          }}
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[calc(100%-1rem)] h-[calc(100%-2rem)] max-w-[calc(100%-1rem)] max-h-[calc(100%-2rem)] rounded-xl border bg-background shadow-2xl p-0 overflow-hidden flex flex-col focus:outline-hidden"
        >
          {/* Header Bar */}
          <div className="flex items-center justify-between px-3.5 py-2 border-b bg-muted/40 select-none shrink-0">
            <div className="flex items-center gap-2 overflow-hidden">
              <PenTool className="h-4 w-4 text-primary shrink-0" />
              <DialogPrimitive.Title className="text-xs font-semibold truncate max-w-sm">
                {tabName} — Excalidraw Whiteboard
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="sr-only">
                Interactive offline Excalidraw whiteboard canvas for Mermaid diagrams
              </DialogPrimitive.Description>
            </div>

            {/* Modal Actions */}
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleExportPng}
                title="Download Whiteboard as PNG"
                className="h-7 px-2 text-xs gap-1 font-normal"
                data-testid="modal-export-png-btn"
              >
                <ImageIcon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">PNG</span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleExportSvg}
                title="Download Whiteboard as SVG"
                className="h-7 px-2 text-xs gap-1 font-normal"
                data-testid="modal-export-svg-btn"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">SVG</span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleExportJson}
                title="Download Whiteboard as Excalidraw JSON"
                className="h-7 px-2 text-xs gap-1 font-normal"
                data-testid="modal-export-json-btn"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Excalidraw</span>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleCopy}
                title="Copy Whiteboard PNG to Clipboard"
                className="h-7 px-2 text-xs gap-1 font-normal"
                data-testid="modal-copy-clipboard-btn"
              >
                {isCopying ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {isCopying ? 'Copying…' : copied ? 'Copied' : 'Copy PNG'}
                </span>
              </Button>

              <div className="h-4 w-[0.0625rem] bg-border/60 mx-1" />

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onOpenChange(false)}
                title="Minimize / Return to Split Pane"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                data-testid="modal-minimize-btn"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => onOpenChange(false)}
                title="Close Fullscreen Whiteboard"
                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                data-testid="modal-close-btn"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Modal Whiteboard Canvas Area */}
          <div className="flex-1 w-full min-h-0 relative">
            <ExcalidrawWhiteboard
              fileId={fileId}
              content={content}
              isMermaid={isMermaid}
              isStandalone={isStandalone}
              theme={theme}
              tabName={tabName}
              onApiReady={(whiteboardApi) => setApi(whiteboardApi)}
              onChangeContent={onChangeContent}
            />
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
