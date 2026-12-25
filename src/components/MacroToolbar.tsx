/**
 * Oh My NotepadXX — Macro Toolbar Controls (Milestone 4)
 *
 * Provides toolbar controls for macro recording, pause/resume, stop,
 * instant replay, chunked repeat execution, library browsing, and script runner.
 *
 * Invariants:
 * - Axiom 3 & 5: Radix UI pointer event safeguards, explicit type="button",
 *   onCloseAutoFocus prevention with editor focus restoration.
 */

import { useState, useEffect } from 'react';
import type * as monacoType from 'monaco-editor';
import type { Macro } from '../lib/macro';
import type { MacroUIState } from '../lib/macro-recorder';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from './ui/popover';
import {
  Circle,
  Pause,
  Square,
  Play,
  Repeat,
  FolderOpen,
  Code2,
} from 'lucide-react';

export interface MacroToolbarProps {
  editor: monacoType.editor.IStandaloneCodeEditor | null;
  state: MacroUIState;
  currentMacro: Macro | null;
  actionCount?: number;
  onStartRecording: () => void;
  onPauseRecording: () => void;
  onResumeRecording: () => void;
  onStopRecording: () => void;
  onReplayCurrent: (repeatCount?: number) => Promise<void>;
  onOpenLibrary: () => void;
  onOpenScriptRunner: () => void;
  disabled?: boolean;
}

export function MacroToolbar({
  editor,
  state,
  currentMacro,
  actionCount = 0,
  onStartRecording,
  onPauseRecording,
  onResumeRecording,
  onStopRecording,
  onReplayCurrent,
  onOpenLibrary,
  onOpenScriptRunner,
  disabled = false,
}: MacroToolbarProps) {
  const [repeatPopoverOpen, setRepeatPopoverOpen] = useState(false);
  const [repeatCount, setRepeatCount] = useState<number>(25);

  const isRecording = state === 'recording';
  const isPaused = state === 'paused';
  const isReplaying = state === 'replaying';
  const isIdle = state === 'idle';

  // Ensure body pointer events are never left trapped
  useEffect(() => {
    if (!repeatPopoverOpen && typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
  }, [repeatPopoverOpen]);

  const handleRecordClick = () => {
    if (disabled || isReplaying) return;
    if (isIdle) {
      onStartRecording();
    } else if (isRecording) {
      onStopRecording();
    } else if (isPaused) {
      onResumeRecording();
    }
    editor?.focus();
  };

  const handlePauseClick = () => {
    if (disabled || isIdle || isReplaying) return;
    if (isRecording) {
      onPauseRecording();
    } else if (isPaused) {
      onResumeRecording();
    }
    editor?.focus();
  };

  const handleStopClick = () => {
    if (disabled || isIdle || isReplaying) return;
    onStopRecording();
    editor?.focus();
  };

  const handlePlayClick = () => {
    if (disabled || !currentMacro || !isIdle) return;
    void onReplayCurrent(1);
    editor?.focus();
  };

  const handleRunRepeat = () => {
    if (disabled || !currentMacro || !isIdle) return;
    const count = Math.max(1, Math.min(10000, Number(repeatCount) || 1));
    setRepeatPopoverOpen(false);
    void onReplayCurrent(count);
  };

  return (
    <div
      className="flex flex-wrap items-center gap-1 select-none min-w-0 max-w-full"
      role="toolbar"
      aria-label="Macro Controls"
      data-testid="macro-toolbar"
    >
      {/* 1. Record Button (Toggle) */}
      <Button
        type="button"
        variant={isRecording ? 'destructive' : isPaused ? 'secondary' : 'outline'}
        size="sm"
        onClick={handleRecordClick}
        data-testid="macro-record-btn"
        disabled={disabled || isReplaying}
        data-recording={isRecording ? 'true' : 'false'}
        data-paused={isPaused ? 'true' : 'false'}
        title={
          isRecording
            ? `Recording Macro (${actionCount} actions recorded) — Click to stop`
            : isPaused
            ? `Macro Paused (${actionCount} actions) — Click to resume`
            : 'Record Macro'
        }
        className="h-8 px-1.5 text-xs font-medium"
      >
        {isRecording ? (
          <span className="relative flex h-2 w-2 mr-1.5" aria-hidden="true">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
          </span>
        ) : isPaused ? (
          <span
            className="inline-flex rounded-full h-2 w-2 bg-amber-500 mr-1.5"
            aria-hidden="true"
          />
        ) : (
          <Circle className="h-3 w-3 mr-1 fill-red-500 text-red-500" />
        )}
        <span>{isRecording ? 'Recording' : isPaused ? 'Paused' : 'Record'}</span>
      </Button>

      {/* 2. Pause Button */}
      <Button
        type="button"
        variant={isPaused ? 'default' : 'outline'}
        size="sm"
        onClick={handlePauseClick}
        data-testid="macro-pause-btn"
        disabled={disabled || isIdle || isReplaying}
        title={isPaused ? 'Resume Recording' : 'Pause Recording'}
        className="h-8 px-1.5 text-xs"
      >
        <Pause className="h-3.5 w-3.5" />
        <span className="sr-only">{isPaused ? 'Resume' : 'Pause'}</span>
      </Button>

      {/* 3. Stop Button */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handleStopClick}
        data-testid="macro-stop-btn"
        disabled={disabled || isIdle || isReplaying}
        title="Stop Recording"
        className="h-8 px-1.5 text-xs"
      >
        <Square className="h-3.5 w-3.5" />
        <span className="sr-only">Stop</span>
      </Button>

      {/* 4. Play (Replay) Button */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={handlePlayClick}
        data-testid="macro-play-btn"
        disabled={disabled || !currentMacro || !isIdle}
        title="Replay Macro (F4 / Ctrl+Shift+R)"
        className="h-8 px-1.5 text-xs"
      >
        <Play className="h-3.5 w-3.5 sm:mr-1 text-emerald-500 fill-emerald-500" />
        <span className="hidden sm:inline">Play</span>
      </Button>

      {/* 5. Repeat Count Popover */}
      <Popover open={repeatPopoverOpen} onOpenChange={setRepeatPopoverOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant={repeatPopoverOpen ? 'secondary' : 'outline'}
            size="sm"
            data-testid="macro-repeat-btn"
            disabled={disabled || !currentMacro || !isIdle}
            title="Repeat Macro (Multiple Iterations)"
            className="h-8 px-1.5 text-xs"
          >
            <Repeat className="h-3.5 w-3.5" />
            <span className="sr-only">Repeat Macro</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          sideOffset={4}
          className="w-56 p-3 space-y-3"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            editor?.focus();
            if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
              document.body.style.pointerEvents = '';
            }
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="macro-repeat-count" className="text-xs font-semibold">
              Repeat Count
            </Label>
            <p className="text-[0.6875rem] text-muted-foreground">
              Replay recorded macro multiple times (1–10,000).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Input
              id="macro-repeat-count"
              type="number"
              min={1}
              max={10000}
              value={repeatCount}
              onChange={(e) => setRepeatCount(Math.max(1, Math.min(10000, Number(e.target.value) || 1)))}
              data-testid="macro-repeat-count-input"
              className="h-8 text-xs font-mono"
            />
            <Button
              type="button"
              size="sm"
              onClick={handleRunRepeat}
              data-testid="macro-repeat-run-btn"
              className="h-8 text-xs font-medium"
            >
              Run
            </Button>
          </div>
        </PopoverContent>
      </Popover>

      <div className="h-4 w-[0.0625rem] bg-border mx-0.5" />

      {/* 6. Macro Library Modal Button */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onOpenLibrary}
        data-testid="macro-library-btn"
        disabled={disabled || !isIdle}
        title="Macro Library (Saved Macros & Bundles)"
        className="h-8 px-1.5 text-xs"
      >
        <FolderOpen className="h-3.5 w-3.5 md:mr-1 text-primary" />
        <span className="hidden md:inline">Macros</span>
      </Button>

      {/* 7. Script Runner Modal Button */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onOpenScriptRunner}
        data-testid="script-runner-btn"
        disabled={disabled || !isIdle}
        title="Script Runner (Sandboxed Web Worker Transforms)"
        className="h-8 px-1.5 text-xs"
      >
        <Code2 className="h-3.5 w-3.5 md:mr-1 text-sky-500" />
        <span className="hidden md:inline">Scripts</span>
      </Button>
    </div>
  );
}
