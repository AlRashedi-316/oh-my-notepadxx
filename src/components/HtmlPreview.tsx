/**
 * Oh My NotepadXX — HTML Live Preview component.
 * Renders HTML markup inside a sandboxed iframe with isolated execution.
 */

import React, { useEffect, useRef, useMemo, useState } from 'react';
import { buildHtmlPreviewDocument } from '../lib/preview-policy';
import { cn } from '../lib/utils';
import type { Theme } from './EditorPane';

export interface HtmlPreviewProps {
  content: string;
  theme: Theme;
  className?: string;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
  onMountContainer?: (container: HTMLDivElement | null) => void;
  onNavigate?: (href: string) => void;
}

export function HtmlPreview({
  content,
  theme,
  className = '',
  onScroll,
  onMountContainer,
  onNavigate,
}: HtmlPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const scrollSpacerRef = useRef<HTMLDivElement>(null);
  const [trustedContent, setTrustedContent] = useState(false);
  const [debouncedContent, setDebouncedContent] = useState(content);

  const reloadGenerationRef = useRef(0);
  const isReloadingRef = useRef(false);

  const onNavigateRef = useRef(onNavigate);
  useEffect(() => {
    onNavigateRef.current = onNavigate;
  }, [onNavigate]);

  const onScrollRef = useRef(onScroll);
  useEffect(() => {
    onScrollRef.current = onScroll;
  }, [onScroll]);

  // Debounce previewDoc calculation when content changes (150ms debounce)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedContent(content);
    }, 150);
    return () => clearTimeout(timer);
  }, [content]);

  useEffect(() => {
    reloadGenerationRef.current += 1;
    isReloadingRef.current = true;
  }, [debouncedContent, trustedContent]);

  const isSettingProxyScrollRef = useRef(false);

  useEffect(() => {
    onMountContainer?.(containerRef.current);
    const proxy = containerRef.current;
    if (proxy) {
      const onNativeScroll = () => {
        if (isSettingProxyScrollRef.current) return;
        const maximum = proxy.scrollHeight - proxy.clientHeight;
        iframeRef.current?.contentWindow?.postMessage({
          type: 'notepadxx-preview-set-scroll',
          ratio: maximum > 0 ? proxy.scrollTop / maximum : 0,
          generation: reloadGenerationRef.current,
        }, '*');
      };
      proxy.addEventListener('scroll', onNativeScroll, { passive: true });
      return () => {
        proxy.removeEventListener('scroll', onNativeScroll);
        onMountContainer?.(null);
      };
    }
    return () => {
      onMountContainer?.(null);
    };
  }, [onMountContainer]);

  useEffect(() => {
    const receiveMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.data?.type === 'notepadxx-preview-scroll') {
        if (typeof event.data.generation === 'number' && event.data.generation !== reloadGenerationRef.current) {
          return;
        }
        const { scrollTop, scrollHeight, clientHeight } = event.data;
        if (![scrollTop, scrollHeight, clientHeight].every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 10_000_000)) return;
        const proxy = containerRef.current;
        if (!proxy || !scrollSpacerRef.current) return;
        proxy.style.height = `${Math.max(1, clientHeight) / 16}rem`;
        scrollSpacerRef.current.style.height = `${Math.max(clientHeight, scrollHeight) / 16}rem`;

        // If newly reloaded, ignore initial scrollTop: 0 jumping if proxy was already scrolled
        if (isReloadingRef.current) {
          isReloadingRef.current = false;
          if (scrollTop === 0 && proxy.scrollTop > 0) {
            const maximum = Math.max(0, scrollHeight - clientHeight);
            if (maximum > 0) {
              iframeRef.current?.contentWindow?.postMessage({
                type: 'notepadxx-preview-set-scroll',
                ratio: proxy.scrollTop / maximum,
                generation: reloadGenerationRef.current,
              }, '*');
            }
            return;
          }
        }

        if (proxy.scrollTop !== scrollTop) {
          isSettingProxyScrollRef.current = true;
          proxy.scrollTop = scrollTop;
          queueMicrotask(() => {
            isSettingProxyScrollRef.current = false;
          });
        }

        if (!isReloadingRef.current && scrollTop > 0) {
          onScrollRef.current?.({ currentTarget: proxy } as React.UIEvent<HTMLDivElement>);
        }
      } else if (event.data?.type === 'notepadxx-preview-navigate') {
        if (typeof event.data.href === 'string') {
          onNavigateRef.current?.(event.data.href);
        }
      }
    };
    window.addEventListener('message', receiveMessage);
    return () => window.removeEventListener('message', receiveMessage);
  }, []);

  const handleProxyScroll = (event: React.UIEvent<HTMLDivElement>) => {
    if (isSettingProxyScrollRef.current) return;
    const proxy = event.currentTarget;
    const maximum = proxy.scrollHeight - proxy.clientHeight;
    iframeRef.current?.contentWindow?.postMessage({
      type: 'notepadxx-preview-set-scroll',
      ratio: maximum > 0 ? proxy.scrollTop / maximum : 0,
      generation: reloadGenerationRef.current,
    }, '*');
  };

  // Determine effective theme
  const isDark = useMemo(() => {
    if (typeof window === 'undefined') return false;
    if (theme === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return theme === 'dark';
  }, [theme]);

  // Check if content contains relative assets (e.g. href="CSS/..." or src="Images/...")
  const hasRelativeAssets = useMemo(() => {
    return /(?:href|src)\s*=\s*["'](?!(?:https?:|\/\/|data:|#|mailto:|javascript:))[^"']+/i.test(debouncedContent);
  }, [debouncedContent]);

  // Build document with basic styling fallback if empty
  const previewDoc = useMemo(() => {
    if (!debouncedContent.trim()) {
      return buildHtmlPreviewDocument(`<!DOCTYPE html>
<html>
<head>
  <style>
    body {
      font-family: system-ui, -apple-system, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 24rem;
      margin: 0;
      color: ${isDark ? '#a1a1aa' : '#71717a'};
      background: ${isDark ? '#09090b' : '#ffffff'};
    }
  </style>
</head>
<body>
  <p>Empty HTML document — start typing markup to preview.</p>
</body>
</html>`, { allowExternalResources: trustedContent, allowScripts: trustedContent });
    }
    return buildHtmlPreviewDocument(debouncedContent, { allowExternalResources: trustedContent, allowScripts: trustedContent });
  }, [debouncedContent, isDark, trustedContent]);

  return (
    <div
      data-testid="html-preview"
      className={`h-full w-full overflow-hidden bg-background relative flex flex-col ${className}`}
    >
      <div className="px-3 py-2 text-xs border-b space-y-1.5 shrink-0 bg-muted/20">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="trusted-html-toggle" className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              id="trusted-html-toggle"
              aria-label="Trust this HTML: enable scripts and external resources"
              checked={trustedContent}
              onChange={(e) => setTrustedContent(e.target.checked)}
              className="rounded border-input text-primary focus:ring-ring"
            />
            <span className="font-medium">Interactive Mode (Scripts & External Resources)</span>
          </label>
          <span
            className={cn(
              "px-1.5 py-0.5 rounded text-[0.625rem] font-medium",
              trustedContent
                ? "bg-amber-500/10 text-amber-500 border border-amber-500/20"
                : "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
            )}
          >
            {trustedContent ? 'Interactive Mode' : 'Safe Mode'}
          </span>
        </div>
        <p role="status" className="text-muted-foreground text-[0.6875rem] leading-relaxed">
          {trustedContent
            ? 'Interactive preview: JavaScript execution and external web resources are active inside an isolated sandbox. Note: WebRTC operates outside Content Security Policy controls.'
            : 'Safe static preview: Scripts and online resources are blocked for security. HTML markup and inline styles render safely. The browser repairs malformed HTML.'}
        </p>
        {hasRelativeAssets && (
          <p className="text-[0.6875rem] text-muted-foreground/90 bg-muted/40 px-2 py-1 rounded border border-border/50">
            💡 Note on local files: Browsers cannot load disk-relative files (like CSS/ or Images/) from your hard drive without a web server. Use inline styles or base64 images for full offline preview.
          </p>
        )}
      </div>
      <iframe
        key={String(trustedContent)}
        ref={iframeRef}
        title="HTML Live Preview"
        sandbox="allow-scripts allow-modals allow-popups"
        referrerPolicy="no-referrer"
        srcDoc={previewDoc}
        className="w-full flex-1 min-h-0 border-0 bg-white dark:bg-zinc-950"
      />
      {/* Preserve the existing real-div scroll contract without exposing iframe DOM. */}
      <div data-testid="html-preview-scroll-proxy" ref={containerRef} onScroll={handleProxyScroll}
        aria-hidden="true" className="absolute top-0 left-0 w-[0.0625rem] opacity-0 pointer-events-none overflow-y-scroll" style={{ height: '0.0625rem' }}>
        <div ref={scrollSpacerRef} style={{ height: '0.0625rem' }} />
      </div>
    </div>
  );
}
