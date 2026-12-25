import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from './ui/dialog';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import {
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  WifiOff,
  Download,
  Sparkles,
} from 'lucide-react';
import { APP_VERSION } from '../lib/version';
import type { UpdateCheckResult, UpdateCheckStatus } from '../lib/update-checker';

export interface AboutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCheckForUpdate: () => void;
  isCheckingUpdate: boolean;
  updateStatus?: UpdateCheckStatus;
  updateCheckResult?: UpdateCheckResult | null;
  onApplyUpdate?: () => void;
  onOpenPatchNotes?: () => void;
  currentVersion?: string;
}

export function AboutModal({
  open,
  onOpenChange,
  onCheckForUpdate,
  isCheckingUpdate,
  updateStatus = 'idle',
  updateCheckResult,
  onApplyUpdate,
  onOpenPatchNotes,
  currentVersion = APP_VERSION,
}: AboutModalProps) {
  const isFailed = updateStatus === 'error' || updateStatus === 'offline';
  const isAvailable = updateStatus === 'update-available';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="about-dialog">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <img
              src="/logo.webp"
              alt="Oh My NotepadXX"
              className="h-10 w-10 shrink-0 rounded-lg shadow-sm object-cover"
              onError={(e) => {
                const target = e.currentTarget;
                if (!target.src.endsWith('/logo.png')) {
                  target.src = '/logo.png';
                }
              }}
            />
            <div>
              <div className="flex items-center gap-2">
                <DialogTitle>About Oh My NotepadXX</DialogTitle>
                <Badge
                  variant="secondary"
                  data-testid="badge-app-version"
                  className="font-mono text-xs font-semibold px-1.5 py-0"
                >
                  v{currentVersion}
                </Badge>
              </div>
              <DialogDescription>
                Personal high-productivity web-based code editor
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Real-time Update Status Indicator */}
        {updateStatus !== 'idle' && (
          <div
            data-testid="about-update-status"
            className={`rounded-md p-2.5 text-xs flex items-center justify-between gap-2 border ${
              updateStatus === 'up-to-date'
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                : updateStatus === 'update-available'
                ? 'bg-blue-500/10 border-blue-500/20 text-blue-700 dark:text-blue-300'
                : updateStatus === 'offline'
                ? 'bg-amber-500/10 border-amber-500/20 text-amber-700 dark:text-amber-300'
                : updateStatus === 'error'
                ? 'bg-destructive/10 border-destructive/20 text-destructive'
                : 'bg-muted/50 border-border text-muted-foreground'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {updateStatus === 'checking' && (
                <RefreshCw className="h-4 w-4 shrink-0 animate-spin text-primary" />
              )}
              {updateStatus === 'up-to-date' && (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              )}
              {updateStatus === 'update-available' && (
                <Download className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
              )}
              {updateStatus === 'offline' && (
                <WifiOff className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              )}
              {updateStatus === 'error' && (
                <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
              )}
              <span className="truncate">
                {updateStatus === 'checking' && 'Checking for updates...'}
                {updateStatus === 'up-to-date' &&
                  (updateCheckResult?.message || `Oh My NotepadXX is up to date (v${currentVersion}).`)}
                {updateStatus === 'update-available' &&
                  (updateCheckResult?.message ||
                    `Version v${updateCheckResult?.version ?? 'new'} is available!`)}
                {updateStatus === 'offline' &&
                  (updateCheckResult?.message ||
                    'You are currently offline. Update check requires an internet connection.')}
                {updateStatus === 'error' &&
                  (updateCheckResult?.message || 'Unable to contact update server.')}
              </span>
            </div>

            {isAvailable && onApplyUpdate && (
              <Button
                type="button"
                size="sm"
                variant="default"
                className="h-7 px-2.5 text-xs shrink-0"
                onClick={onApplyUpdate}
                data-testid="about-apply-update-btn"
              >
                Update Now
              </Button>
            )}
          </div>
        )}

        <div className="space-y-3 text-sm">
          <p className="font-semibold text-primary">
            Oh My NotepadXX — Dual-Pane Split Editor Variant
          </p>
          <p>
            Created and maintained by{' '}
            <a
              href="https://alrashedi.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline font-semibold"
            >
              Ali AlRashedi
            </a>{' '}
            (2026). Features of <strong>Oh My NotepadXX</strong> include:
          </p>
          <ul className="list-disc pl-5 space-y-1 text-xs text-muted-foreground">
            <li>Dual-pane split editing (horizontal and vertical orientation)</li>
            <li>Per-pane independent word wrap and scroll</li>
            <li>15 language starter templates and language-aware file creation</li>
            <li>Open local file and unsaved changes tracking (●)</li>
            <li>Command bar with complete manual pages (/help, man)</li>
            <li>Bundled Monaco web workers with 100% offline support</li>
          </ul>
          <p>
            Derived from the upstream <strong>NotepadXX</strong> baseline by{' '}
            <strong>Ali Almahdi</strong> (
            <a
              href="https://ali.ac"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              ali.ac
            </a>
            ). Upstream repository:{' '}
            <a
              href="https://github.com/almahdi/notepadxx"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              github.com/almahdi/notepadxx
            </a>
            .
          </p>
          <p className="text-xs pt-1">
            Project Repository:{' '}
            <a
              href="https://github.com/AlRashedi-316/oh-my-notepadxx"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              github.com/AlRashedi-316/oh-my-notepadxx
            </a>
          </p>
          <p className="text-xs">
            Official Website:{' '}
            <a
              href="https://ohnotepadocs.alrashedi.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              ohnotepadocs.alrashedi.cc
            </a>
          </p>
          <div className="border-t border-border/50 pt-2 space-y-1 text-xs text-muted-foreground">
            <p data-testid="about-copyright">
              Copyright &copy; 2026 <strong>Ali AlRashedi</strong> (Oh My NotepadXX) &amp; <strong>Ali Almahdi</strong> (original NotepadXX base).
            </p>
            <p>
              Released under the{' '}
              <a
                href="https://github.com/AlRashedi-316/oh-my-notepadxx/blob/main/LICENSE"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline font-medium"
                data-testid="about-license-link"
              >
                MIT License
              </a>
              . See{' '}
              <a
                href="https://github.com/AlRashedi-316/oh-my-notepadxx/blob/main/NOTICE.md"
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary underline font-medium"
                data-testid="about-notice-link"
              >
                NOTICE.md
              </a>{' '}
              for full attribution and legal details.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onCheckForUpdate}
              disabled={isCheckingUpdate}
              title={isFailed ? 'Retry checking for application updates' : 'Check for application updates'}
              data-testid="about-check-for-update-btn"
            >
              <RefreshCw
                size={14}
                className={`mr-1.5 ${isCheckingUpdate ? 'animate-spin text-primary' : 'text-primary'}`}
              />
              <span>
                {isCheckingUpdate ? 'Checking...' : isFailed ? 'Retry Check' : 'Check for Updates'}
              </span>
            </Button>
            {onOpenPatchNotes && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  onOpenChange(false);
                  onOpenPatchNotes();
                }}
                data-testid="about-whats-new-btn"
              >
                <Sparkles className="h-3.5 w-3.5 mr-1.5 text-primary" />
                <span>What&apos;s New</span>
              </Button>
            )}
          </div>
          <Button onClick={() => onOpenChange(false)}>Close</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
