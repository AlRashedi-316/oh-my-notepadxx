import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw, Copy, Download, Wrench } from 'lucide-react';
import { Button } from './ui/button';
import { classifyAssetLoadError, type AssetLoadClassification } from '../lib/preload-helper';
import { repairOfflineAssetsAndReload } from '../lib/offline-manager';

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  fallbackMessage?: string;
  onReset?: () => void;
  showExportBuffer?: boolean;
  getBufferContent?: () => string;
  className?: string;
}

export interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  copied: boolean;
  isRepairing: boolean;
  repairError: string | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    copied: false,
    isRepairing: false,
    repairError: null,
  };

  private copyTimeout: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error, repairError: null };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Caught unhandled render error:', error, errorInfo);
  }

  override componentWillUnmount(): void {
    if (this.copyTimeout) {
      clearTimeout(this.copyTimeout);
    }
  }

  reset = (): void => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null, copied: false, isRepairing: false, repairError: null });
  };

  handleReload = (): void => {
    if (typeof window !== 'undefined' && window.location) {
      window.location.reload();
    }
  };

  handleRepairCache = async (): Promise<void> => {
    this.setState({ isRepairing: true, repairError: null });
    try {
      await repairOfflineAssetsAndReload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || 'Cache repair failed.');
      this.setState({ repairError: msg });
    } finally {
      this.setState({ isRepairing: false });
    }
  };

  private getBufferText = (): string => {
    if (typeof this.props.getBufferContent === 'function') {
      try {
        return this.props.getBufferContent() ?? '';
      } catch {
        return '';
      }
    }
    return '';
  };

  handleCopyBuffer = async (): Promise<void> => {
    const text = this.getBufferText();
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else if (typeof document !== 'undefined') {
        const textArea = document.createElement('textarea');
        textArea.value = text;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand?.('copy');
        document.body.removeChild(textArea);
      }
      this.setState({ copied: true });
      if (this.copyTimeout) clearTimeout(this.copyTimeout);
      this.copyTimeout = setTimeout(() => {
        this.setState({ copied: false });
      }, 2000);
    } catch (err) {
      console.warn('[ErrorBoundary] Failed to copy buffer to clipboard:', err);
    }
  };

  handleExportBuffer = (): void => {
    const text = this.getBufferText();
    if (typeof document === 'undefined') return;
    try {
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = 'emergency-buffer-backup.txt';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
    } catch (err) {
      console.warn('[ErrorBoundary] Failed to download buffer backup:', err);
    }
  };

  private getDiagnosticHint(classification: AssetLoadClassification): string | null {
    switch (classification) {
      case 'corrupted':
        return 'Cached offline assets appear corrupted or outdated. Repair the cache and reload to restore.';
      case 'incompatible':
        return 'Cached offline assets are incompatible with this version of the application. Repair the cache and reload to update.';
      case 'download-failed':
        return 'Failed to download required assets over the network. Check your connection and retry the download or reload.';
      case 'not-installed':
        return 'This feature requires offline assets that are not yet cached. Reconnect to the internet or install the package in Offline Cache Manager.';
      case 'init-failed':
        return 'Component initialization failed. Try again or reload the application.';
      default:
        return null;
    }
  }

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const title = this.props.fallbackTitle || 'Something went wrong';
    const message = this.props.fallbackMessage || 'An unexpected rendering error occurred.';
    const classification = this.state.error ? classifyAssetLoadError(this.state.error) : 'unknown';
    const diagnosticHint = this.getDiagnosticHint(classification);
    const showRepairButton = classification === 'corrupted' || classification === 'incompatible';
    const resetLabel =
      classification === 'not-installed'
        ? 'Retry / Reconnect'
        : classification === 'download-failed'
          ? 'Retry Download / Reload'
          : 'Try again';

    return (
      <div
        role="alert"
        aria-live="assertive"
        data-testid="error-boundary-fallback"
        data-classification={classification}
        className={`flex flex-col items-center justify-center min-h-[16rem] h-full w-full p-6 text-center bg-card text-card-foreground border border-border/80 rounded-lg shadow-sm ${this.props.className || ''}`}
      >
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive mb-4">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground mb-1" data-testid="error-boundary-title">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground max-w-md mb-4" data-testid="error-boundary-message">
          {message}
        </p>
        {diagnosticHint && (
          <p
            data-testid="error-boundary-diagnostic"
            className="text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded px-3 py-2 max-w-md w-full mb-4"
          >
            {diagnosticHint}
          </p>
        )}
        {this.state.repairError && (
          <p
            role="status"
            data-testid="error-boundary-repair-error"
            className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded px-3 py-2 max-w-md w-full mb-4"
          >
            Cache repair failed: {this.state.repairError}
          </p>
        )}
        {this.state.error?.message && (
          <pre
            data-testid="error-boundary-details"
            className="text-xs font-mono bg-muted/60 border border-border/60 text-foreground/80 p-3 rounded max-w-md w-full overflow-x-auto text-left mb-6 whitespace-pre-wrap break-words"
          >
            {this.state.error.message}
          </pre>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2">
          {showRepairButton && (
            <Button
              type="button"
              variant="default"
              disabled={this.state.isRepairing}
              onClick={this.handleRepairCache}
              className="gap-2 min-h-[2.75rem] min-w-[2.75rem]"
              data-testid="error-boundary-repair-btn"
              aria-label="Repair Cache & Reload"
            >
              <Wrench className="h-4 w-4" aria-hidden="true" />
              <span>{this.state.isRepairing ? 'Repairing...' : 'Repair Cache & Reload'}</span>
            </Button>
          )}
          <Button
            type="button"
            variant={showRepairButton ? 'outline' : 'default'}
            onClick={this.reset}
            className="gap-2 min-h-[2.75rem] min-w-[2.75rem]"
            data-testid="error-boundary-reset-btn"
            aria-label={resetLabel}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>{resetLabel}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={this.handleReload}
            className="gap-2 min-h-[2.75rem] min-w-[2.75rem]"
            data-testid="error-boundary-reload-btn"
            aria-label="Reload page"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Reload page</span>
          </Button>
          {this.props.showExportBuffer && (
            <>
              <Button
                type="button"
                variant="outline"
                onClick={this.handleCopyBuffer}
                className="gap-2 min-h-[2.75rem] min-w-[2.75rem]"
                data-testid="error-boundary-copy-btn"
                aria-label="Copy buffer"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>{this.state.copied ? 'Buffer Copied!' : 'Copy buffer'}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={this.handleExportBuffer}
                className="gap-2 min-h-[2.75rem] min-w-[2.75rem]"
                data-testid="error-boundary-export-btn"
                aria-label="Export buffer"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Export buffer</span>
              </Button>
            </>
          )}
        </div>
      </div>
    );
  }
}

export default ErrorBoundary;
