/**
 * Oh My NotepadXX — In-app "What's New" (Patch Notes) Modal.
 * Plain-English highlights for returning users when the app updates.
 */

import { useState, useEffect } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Checkbox } from './ui/checkbox';
import {
  Sparkles,
  Eye,
  RefreshCw,
  Wand2,
  Undo2,
  BookOpen,
  Zap,
  Plug,
} from 'lucide-react';
import { LAST_SEEN_VERSION_KEY, PATCH_NOTES_MUTED_KEY } from '../lib/constants';
import { APP_VERSION } from '../lib/version';
import {
  CURRENT_PATCH_NOTES,
  EARLIER_HIGHLIGHTS,
  type PatchNotesIconId,
} from '../lib/patch-notes';

export interface PatchNotesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenHelp?: () => void;
  currentVersion?: string;
}

function HighlightIcon({ icon }: { icon: PatchNotesIconId }) {
  switch (icon) {
    case 'eye':
      return <Eye className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
    case 'refresh':
      return <RefreshCw className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
    case 'wand':
      return <Wand2 className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
    case 'undo':
      return <Undo2 className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
    case 'zap':
      return <Zap className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
    case 'plug':
      return <Plug className="h-5 w-5 text-primary shrink-0 mt-0.5" />;
  }
}

export function PatchNotesModal({
  open,
  onOpenChange,
  onOpenHelp,
  currentVersion = APP_VERSION,
}: PatchNotesModalProps) {
  const [muted, setMuted] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem(PATCH_NOTES_MUTED_KEY) === 'true';
      } catch {
        return false;
      }
    }
    return false;
  });

  useEffect(() => {
    if (open && typeof window !== 'undefined') {
      try {
        const isMuted = localStorage.getItem(PATCH_NOTES_MUTED_KEY) === 'true';
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setMuted(isMuted);
      } catch {
        // Safe storage fallback
      }
    }
  }, [open]);

  const handleMutedChange = (checked: boolean) => {
    setMuted(checked);
    if (typeof window !== 'undefined') {
      try {
        if (checked) {
          localStorage.setItem(PATCH_NOTES_MUTED_KEY, 'true');
        } else {
          localStorage.removeItem(PATCH_NOTES_MUTED_KEY);
        }
      } catch {
        // Safe storage quota fallback
      }
    }
  };

  const handleDismiss = () => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
      } catch {
        // Safe storage quota fallback
      }
    }
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
    onOpenChange(false);
  };

  const handleOpenHelpAction = () => {
    handleDismiss();
    onOpenHelp?.();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        if (!val) handleDismiss();
        else onOpenChange(val);
      }}
    >
      <DialogContent
        className="max-w-xl p-4 sm:p-6 sm:max-w-2xl select-none max-h-[min(42rem,calc(100%-2rem))] overflow-y-auto scroll-smooth overscroll-contain"
        data-testid="patch-notes-modal"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
            document.body.style.pointerEvents = '';
          }
        }}
      >
        <DialogHeader className="space-y-1.5 border-b pb-4">
          <div className="flex items-start gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
              <Sparkles className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-xl font-bold tracking-tight">
                  What&apos;s New in Oh My NotepadXX
                </DialogTitle>
                <Badge
                  variant="secondary"
                  data-testid="patch-notes-version-badge"
                  className="font-mono text-xs font-semibold px-2 py-0"
                >
                  v{currentVersion}
                </Badge>
                <span className="text-xs text-muted-foreground">
                  {CURRENT_PATCH_NOTES.releaseDate}
                </span>
              </div>
              <DialogDescription className="text-xs text-muted-foreground">
                {CURRENT_PATCH_NOTES.subtitle}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Highlight Cards (2x2) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-4">
          {CURRENT_PATCH_NOTES.highlights.map((item) => (
            <div
              key={item.id}
              className="flex items-start gap-3 p-3 rounded-lg border bg-muted/20"
            >
              <HighlightIcon icon={item.icon} />
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold">{item.title}</div>
                <div className="text-[0.6875rem] text-muted-foreground leading-normal">
                  {item.description}
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Earlier Highlights */}
        <details className="rounded-md border bg-muted/30 px-3 py-2 text-xs">
          <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">
            Earlier Highlights
          </summary>
          <ul className="mt-2 space-y-1.5 text-[0.6875rem] text-muted-foreground">
            {EARLIER_HIGHLIGHTS.map((entry) => (
              <li key={entry.version} className="flex items-baseline gap-2">
                <span className="font-mono font-semibold text-foreground shrink-0">
                  {entry.version}
                </span>
                <span>{entry.summary}</span>
              </li>
            ))}
          </ul>
        </details>

        {/* Footer Actions */}
        <DialogFooter className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t">
          <div className="flex items-center space-x-2">
            <Checkbox
              id="mute-patch-notes"
              checked={muted}
              onCheckedChange={(checked) => handleMutedChange(Boolean(checked))}
              data-testid="patch-notes-mute-checkbox"
            />
            <label
              htmlFor="mute-patch-notes"
              className="text-xs text-muted-foreground cursor-pointer select-none"
            >
              Don&apos;t show update notes automatically
            </label>
          </div>

          <div className="flex items-center gap-2">
            {onOpenHelp && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenHelpAction}
                data-testid="patch-notes-open-help-btn"
                className="text-xs h-8"
              >
                <BookOpen className="h-3.5 w-3.5 mr-1.5" />
                Open User Guide
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              onClick={handleDismiss}
              data-testid="patch-notes-close-btn"
              className="text-xs h-8"
            >
              Got It
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
