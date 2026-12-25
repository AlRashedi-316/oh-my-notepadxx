/**
 * Oh My NotepadXX — Accessible Application Status Bar.
 * Displays cursor position, encoding, line endings, language,
 * and an accessible offline readiness button linking to OfflineCacheModal.
 */

import { Button } from './ui/button';
import type { OfflineCacheStatus } from '../lib/offline-manager';
import { CheckCircle2, Download, Loader2 } from 'lucide-react';
import { cn } from '../lib/utils';

export interface StatusBarProps {
  onOpenOfflineModal: () => void;
  offlineStatus: OfflineCacheStatus;
  line?: number;
  column?: number;
  encoding?: string;
  lineEnding?: string;
  language?: string;
  className?: string;
}

export function StatusBar({
  onOpenOfflineModal,
  offlineStatus,
  line = 1,
  column = 1,
  encoding = 'UTF-8',
  lineEnding = 'LF',
  language = 'Plain Text',
  className = '',
}: StatusBarProps) {
  const isReady = offlineStatus.optionalReady;
  const isDownloading = offlineStatus.isDownloading;

  return (
    <footer
      role="status"
      aria-label="Application status bar"
      data-testid="status-bar"
      className={cn(
        'h-6 px-3 flex items-center justify-between text-xs bg-muted/80 border-t border-border select-none text-muted-foreground shrink-0',
        className
      )}
    >
      {/* Left side: Offline status indicator button */}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onOpenOfflineModal}
          data-testid="status-bar-offline-btn"
          aria-label={`Offline storage status: ${isReady ? 'Ready' : isDownloading ? 'Downloading' : 'Partial'}. Click to manage offline cache.`}
          className="h-5 px-1.5 text-[0.6875rem] font-normal hover:bg-muted-foreground/10 flex items-center gap-1 text-foreground/80 focus-visible:ring-1"
        >
          {isDownloading ? (
            <>
              <Loader2 className="size-3 animate-spin text-primary" aria-hidden="true" />
              <span>Offline: Downloading...</span>
            </>
          ) : isReady ? (
            <>
              <CheckCircle2 className="size-3 text-emerald-600" aria-hidden="true" />
              <span>Offline: Ready</span>
            </>
          ) : (
            <>
              <Download className="size-3 text-amber-600" aria-hidden="true" />
              <span>Offline: Partial (Cache all)</span>
            </>
          )}
        </Button>
      </div>

      {/* Right side: Editor metrics & language info */}
      <div className="flex items-center gap-4 text-[0.6875rem] tabular-nums">
        <span data-testid="status-bar-cursor">
          Ln {line}, Col {column}
        </span>
        <span className="hidden sm:inline" data-testid="status-bar-encoding">
          {encoding}
        </span>
        <span className="hidden sm:inline" data-testid="status-bar-line-ending">
          {lineEnding}
        </span>
        <span className="font-medium text-foreground/90" data-testid="status-bar-language">
          {language}
        </span>
      </div>
    </footer>
  );
}
