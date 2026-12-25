/**
 * Oh My NotepadXX — First-Time Welcome & Onboarding Modal (Sprint 5 - F24)
 * Highlights core capabilities, essential shortcuts, and persists user dismissal preference.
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
import { Checkbox } from './ui/checkbox';
import {
  FolderOpen,
  FileDown,
  Eye,
  Columns2,
  Sparkles,
  BookOpen,
  ArrowRight,
  Globe,
} from 'lucide-react';

import { WELCOME_DISMISSED_KEY } from '../lib/constants';

export interface WelcomeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenHelp: () => void;
}

export function WelcomeModal({ open, onOpenChange, onOpenHelp }: WelcomeModalProps) {
  const [dontShowAgain, setDontShowAgain] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem(WELCOME_DISMISSED_KEY) === 'true';
      } catch {
        return false;
      }
    }
    return false;
  });

  useEffect(() => {
    if (open && typeof window !== 'undefined') {
      try {
        const isDismissed = localStorage.getItem(WELCOME_DISMISSED_KEY) === 'true';
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setDontShowAgain(isDismissed);
      } catch {
        // Safe storage fallback
      }
    }
  }, [open]);

  const handleCheckboxChange = (checked: boolean) => {
    setDontShowAgain(checked);
    if (typeof window !== 'undefined') {
      try {
        if (checked) {
          localStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
        } else {
          localStorage.removeItem(WELCOME_DISMISSED_KEY);
        }
      } catch {
        // Safe storage quota fallback
      }
    }
  };

  const handleDismiss = () => {
    if (typeof window !== 'undefined') {
      try {
        if (dontShowAgain) {
          localStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
        }
      } catch {
        // Safe storage quota fallback
      }
    }
    // Axiom 3 Pointer Event Safeguard
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
    onOpenChange(false);
  };

  const handleOpenHelpAction = () => {
    handleDismiss();
    onOpenHelp();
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
        data-testid="welcome-modal"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
            document.body.style.pointerEvents = '';
          }
        }}
      >
        <DialogHeader className="space-y-1.5 border-b pb-4">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <DialogTitle className="text-xl font-bold tracking-tight">
                Welcome to Oh My NotepadXX
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                High-productivity, offline-first personal code editor with dual panes &amp; zero CDN dependencies.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* Feature Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 py-4">
          <div className="flex items-start gap-3 p-3 rounded-lg border bg-muted/20">
            <FolderOpen className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold">Workspace Directory &amp; ZIP Import / Clear</div>
              <div className="text-[0.6875rem] text-muted-foreground leading-normal">
                Open local directory trees or repository ZIPs with zero upload. Clear and close workspaces at any time with confirmation.
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-lg border bg-muted/20">
            <FileDown className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold">Direct Binary PDF &amp; HTML Export</div>
              <div className="text-[0.6875rem] text-muted-foreground leading-normal">
                Direct headless binary PDF generation and self-contained syntax-highlighted HTML exports rendered completely client-side.
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-lg border bg-muted/20">
            <Eye className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold">Mermaid Diagrams &amp; Offline Excalidraw Whiteboard</div>
              <div className="text-[0.6875rem] text-muted-foreground leading-normal">
                Live Mermaid previews, in-document inline whiteboard editing, standalone .excalidraw tabs, 2-point dynamic arrow binding, and export to Mermaid code.
              </div>
            </div>
          </div>

          <div className="flex items-start gap-3 p-3 rounded-lg border bg-muted/20">
            <Columns2 className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-xs font-semibold">Multi-Document &amp; Split-Pane Workspace</div>
              <div className="text-[0.6875rem] text-muted-foreground leading-normal">
                Full dual-pane split workspace with side-by-side editing, live markdown sync preview, independent tab management, and productivity keyboard shortcuts.
              </div>
            </div>
          </div>
        </div>

        {/* Quick Shortcuts Bar */}
        <div className="bg-muted/40 rounded-md p-2.5 border text-xs">
          <div className="font-semibold text-[0.6875rem] uppercase tracking-wider text-muted-foreground mb-1.5">
            Essential Shortcuts
          </div>
          <div className="flex flex-wrap gap-2 text-[0.6875rem]">
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>Alt+N</kbd> New Tab</span>
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>Ctrl+O</kbd> Open</span>
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>Ctrl+S</kbd> Save</span>
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>Ctrl+\</kbd> Split Right</span>
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>/whiteboard</kbd> Canvas</span>
            <span className="flex items-center gap-1 font-mono bg-background px-1.5 py-0.5 rounded border"><kbd>F1</kbd> Commands</span>
          </div>
        </div>

        {/* Footer Actions */}
        <DialogFooter className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-3 border-t">
          <div className="flex items-center space-x-3">
            <div className="flex items-center space-x-2">
              <Checkbox
                id="dont-show-welcome"
                checked={dontShowAgain}
                onCheckedChange={(checked) => handleCheckboxChange(Boolean(checked))}
                data-testid="welcome-dismiss-checkbox"
              />
              <label
                htmlFor="dont-show-welcome"
                className="text-xs text-muted-foreground cursor-pointer select-none"
              >
                Don't show this again
              </label>
            </div>
            <span className="text-muted-foreground/40 text-xs hidden sm:inline">·</span>
            <a
              href="https://ohnotepadocs.alrashedi.cc"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-xs text-muted-foreground hover:text-foreground transition-colors"
              title="Official Website & Guides (ohnotepadocs.alrashedi.cc)"
            >
              <Globe className="h-3.5 w-3.5 mr-1" />
              Website & Guides
            </a>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenHelpAction}
              data-testid="welcome-open-help-btn"
              className="text-xs h-8"
            >
              <BookOpen className="h-3.5 w-3.5 mr-1.5" />
              Open Manual / Help
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleDismiss}
              data-testid="welcome-get-started-btn"
              className="text-xs h-8"
            >
              Get Started
              <ArrowRight className="h-3.5 w-3.5 ml-1.5" />
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
