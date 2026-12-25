/**
 * Oh My NotepadXX — Accessible Tab & File Rename Dialog
 */

import React, { useState, useEffect, useRef, useId } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import type { Tab } from '../hooks/useTabOperations';
import { validateTabRename } from '../lib/tab-rename';

export interface RenameTabDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tabId: number | null;
  currentName: string;
  existingTabs: Tab[];
  onRename: (tabId: number, newName: string) => void | Promise<void>;
}

export function RenameTabDialog({
  open,
  onOpenChange,
  tabId,
  currentName,
  existingTabs,
  onRename,
}: RenameTabDialogProps) {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState<string | null>(null);
  const [prevOpen, setPrevOpen] = useState(open);
  const [prevCurrentName, setPrevCurrentName] = useState(currentName);
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const errorId = useId();

  if (open !== prevOpen || currentName !== prevCurrentName) {
    setPrevOpen(open);
    setPrevCurrentName(currentName);
    if (open && (!prevOpen || currentName !== prevCurrentName)) {
      setName(currentName);
      setError(null);
    }
  }

  const resetPointerEvents = () => {
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
  };

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }, 0);
      return () => clearTimeout(timer);
    } else {
      resetPointerEvents();
    }
  }, [open]);

  useEffect(() => {
    return () => {
      resetPointerEvents();
    };
  }, []);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetPointerEvents();
    }
    onOpenChange(nextOpen);
  };

  const handleClose = () => {
    resetPointerEvents();
    onOpenChange(false);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setName(nextVal);
    if (tabId !== null) {
      const res = validateTabRename(nextVal, tabId, existingTabs);
      setError(res.error);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) {
      e.preventDefault();
    }
    if (tabId === null) return;

    const res = validateTabRename(name, tabId, existingTabs);
    if (!res.valid) {
      setError(res.error);
      return;
    }

    const trimmed = name.trim();
    resetPointerEvents();
    onOpenChange(false);
    await onRename(tabId, trimmed);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-[26.25rem]"
        data-testid="rename-tab-dialog"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          resetPointerEvents();
        }}
      >
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Rename Tab</DialogTitle>
            <DialogDescription>
              Enter a new filename for the active tab.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-2">
            <Label htmlFor={inputId} className="text-xs font-medium">
              Tab Name
            </Label>
            <Input
              ref={inputRef}
              id={inputId}
              value={name}
              onChange={handleChange}
              autoFocus
              aria-invalid={Boolean(error)}
              aria-describedby={error ? errorId : undefined}
              data-testid="rename-tab-input"
            />
            {error && (
              <p
                id={errorId}
                role="alert"
                className="text-xs text-destructive"
                data-testid="rename-tab-error"
              >
                {error}
              </p>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              data-testid="rename-tab-cancel-btn"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              data-testid="rename-tab-submit-btn"
            >
              Rename
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
