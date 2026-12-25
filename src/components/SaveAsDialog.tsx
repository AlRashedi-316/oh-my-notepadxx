/**
 * Oh My NotepadXX — Accessible "Save As" & Download Dialog
 */

import React, { useState, useEffect, useRef, useId, useCallback } from 'react';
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
import {
  type SaveAsFormat,
  SAVE_AS_FORMATS,
  validateSaveAsFilename,
  syncFilenameExtension,
  replaceExtension,
  type SaveFileResult,
} from '../lib/save-as';
import { getExtension } from '../lib/languages';

export interface SaveAsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tabId: number | null;
  currentName: string;
  currentLanguage?: string;
  onSave: (
    filename: string,
    format: SaveAsFormat
  ) => Promise<SaveFileResult | void> | SaveFileResult | void;
}

export function SaveAsDialog({
  open,
  onOpenChange,
  tabId,
  currentName,
  currentLanguage = 'plaintext',
  onSave,
}: SaveAsDialogProps) {
  const defaultExt = getExtension(currentLanguage) || 'txt';
  const initialName = currentName.includes('.') ? currentName : replaceExtension(currentName, defaultExt);
  const [filename, setFilename] = useState(initialName);
  const [format, setFormat] = useState<SaveAsFormat>('current');
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  const [prevCurrentName, setPrevCurrentName] = useState(currentName);

  const inputRef = useRef<HTMLInputElement>(null);
  const filenameInputId = useId();
  const formatSelectId = useId();
  const errorId = useId();

  // Synchronize state when dialog opens or target changes
  if (open !== prevOpen || currentName !== prevCurrentName) {
    setPrevOpen(open);
    setPrevCurrentName(currentName);
    if (open && (!prevOpen || currentName !== prevCurrentName)) {
      const nextInitial = currentName.includes('.') ? currentName : replaceExtension(currentName, defaultExt);
      setFilename(nextInitial);
      setFormat('current');
      setError(null);
      setIsSaving(false);
    }
  }

  const resetPointerEvents = useCallback(() => {
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
  }, []);

  useEffect(() => {
    if (open) {
      const timer = setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          // Select stem only for convenient typing
          const dot = inputRef.current.value.lastIndexOf('.');
          if (dot > 0) {
            inputRef.current.setSelectionRange(0, dot);
          } else {
            inputRef.current.select();
          }
        }
      }, 0);
      return () => clearTimeout(timer);
    } else {
      resetPointerEvents();
    }
  }, [open, resetPointerEvents]);

  useEffect(() => {
    return () => {
      resetPointerEvents();
    };
  }, [resetPointerEvents]);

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

  const handleFilenameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = e.target.value;
    setFilename(nextVal);
    const res = validateSaveAsFilename(nextVal);
    setError(res.error);
  };

  const handleFormatChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const nextFormat = e.target.value as SaveAsFormat;
    setFormat(nextFormat);
    const updated = syncFilenameExtension(filename, nextFormat, defaultExt);
    setFilename(updated);
    const res = validateSaveAsFilename(updated);
    setError(res.error);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    if (e) {
      e.preventDefault();
    }
    if (tabId === null || isSaving) return;

    const trimmed = filename.trim();
    const res = validateSaveAsFilename(trimmed);
    if (!res.valid) {
      setError(res.error);
      return;
    }

    setIsSaving(true);
    try {
      const result = await onSave(trimmed, format);
      if (result && result.canceled) {
        // User canceled OS file picker, keep dialog open
        setIsSaving(false);
        return;
      }
      resetPointerEvents();
      onOpenChange(false);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save file.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="sm:max-w-[28.75rem]"
        data-testid="save-as-dialog"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          resetPointerEvents();
        }}
      >
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Save As</DialogTitle>
            <DialogDescription>
              Choose a filename and format to save or download this file.
            </DialogDescription>
          </DialogHeader>

          <div className="py-4 space-y-3.5">
            {/* Filename Input */}
            <div className="space-y-1.5">
              <Label htmlFor={filenameInputId} className="text-xs font-medium">
                Filename
              </Label>
              <Input
                ref={inputRef}
                id={filenameInputId}
                value={filename}
                onChange={handleFilenameChange}
                autoFocus
                aria-invalid={Boolean(error)}
                aria-describedby={error ? errorId : undefined}
                data-testid="save-as-filename-input"
                className="text-xs h-9"
              />
              {error && (
                <p
                  id={errorId}
                  role="alert"
                  className="text-xs text-destructive"
                  data-testid="save-as-error"
                >
                  {error}
                </p>
              )}
            </div>

            {/* Format Selector */}
            <div className="space-y-1.5">
              <Label htmlFor={formatSelectId} className="text-xs font-medium">
                Format
              </Label>
              <select
                id={formatSelectId}
                value={format}
                onChange={handleFormatChange}
                data-testid="save-as-format-select"
                className="w-full h-9 px-2 text-xs rounded-md border border-input bg-background text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              >
                {SAVE_AS_FORMATS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              disabled={isSaving}
              data-testid="save-as-cancel-btn"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSaving || Boolean(error)}
              data-testid="save-as-submit-btn"
            >
              {isSaving ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
