/**
 * Oh My NotepadXX — Capture-phase keyboard shortcut listener hook.
 */

import { useEffect, useLayoutEffect, useRef } from 'react';
import { SHORTCUTS, matchesShortcut, isTypingInputOutsideEditor } from '../lib/shortcuts';

export type QuickSlashAction = 'search' | 'commandBar' | 'disabled';

export interface ShortcutHandlers {
  onSave?: () => void;
  onSaveAs?: () => void;
  onOpen?: () => void;
  onNewTab?: () => void;
  onNewFile?: () => void;
  onTemplates?: () => void;
  onCloseTab?: () => void;
  onRename?: () => void;
  onNextTab?: () => void;
  onPrevTab?: () => void;
  onSplitRight?: () => void;
  onSplitDown?: () => void;
  onFocusPane1?: () => void;
  onFocusPane2?: () => void;
  onSwapPanes?: () => void;
  onCloseSplit?: () => void;
  onToggleWrap?: () => void;
  onZenMode?: () => void;
  onCommandBar?: () => void;
  /** Alt+Q: focus the inline "Tell me" search box (falls back to the command bar). */
  onTellMe?: () => void;
  onScriptRunner?: () => void;
  onSearch?: () => void;
  onMarkdownPreview?: () => void;
  onDiff?: () => void;
  onExport?: () => void;
  onWorkspace?: () => void;
  onOutline?: () => void;
  onMacroReplay?: () => void;
  onFormatDocument?: () => void;
  quickSlashAction?: QuickSlashAction;
  disabled?: boolean;
}

export function useShortcuts(handlers: ShortcutHandlers): void {
  const handlersRef = useRef(handlers);
  const pendingChordRef = useRef<{ chord: string; timestamp: number } | null>(null);
  useLayoutEffect(() => { handlersRef.current = handlers; });

  useEffect(() => {
    function handleBlur() {
      pendingChordRef.current = null;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (handlersRef.current.disabled || event.isComposing) return;
      // Ignore international keyboard AltGraph combinations
      if (event.getModifierState && event.getModifierState('AltGraph')) {
        return;
      }

      const target = event.target as HTMLElement | null;
      const isInput = isTypingInputOutsideEditor(target);

      const ctrlOrMeta = event.ctrlKey || event.metaKey;
      if (
        !isInput &&
        event.altKey &&
        event.shiftKey &&
        !ctrlOrMeta &&
        (event.key.toLowerCase() === 'f' || event.code === 'KeyF') &&
        handlersRef.current.onFormatDocument
      ) {
        event.preventDefault();
        event.stopPropagation();
        handlersRef.current.onFormatDocument();
        return;
      }

      // Two-stage chord matching (e.g. Ctrl+K Z for Zen mode)
      const now = Date.now();
      if (pendingChordRef.current && now - pendingChordRef.current.timestamp > 2000) {
        pendingChordRef.current = null;
      }

      if (pendingChordRef.current?.chord === 'ctrl+k') {
        if (!isInput && (event.key === 'z' || event.key === 'Z') && !event.ctrlKey && !event.metaKey && !event.altKey) {
          pendingChordRef.current = null;
          event.preventDefault();
          event.stopPropagation();
          handlersRef.current.onZenMode?.();
          return;
        } else if (event.key !== 'Control' && event.key !== 'Shift' && event.key !== 'Alt') {
          pendingChordRef.current = null;
        }
      }

      if ((event.ctrlKey || event.metaKey) && (event.key === 'k' || event.key === 'K') && !event.altKey && !event.shiftKey) {
        if (!isInput) {
          pendingChordRef.current = { chord: 'ctrl+k', timestamp: now };
          return;
        }
      }

      // Feedback #6: Configurable '/' quick search shortcut
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const isInputOrEditor =
          isInput ||
          Boolean(target?.closest('.monaco-editor')) ||
          Boolean(target?.closest('[role="textbox"]'));

        const slashAction = handlersRef.current.quickSlashAction ?? 'search';
        if (!isInputOrEditor && slashAction !== 'disabled') {
          event.preventDefault();
          event.stopPropagation();
          if (slashAction === 'commandBar') {
            handlersRef.current.onCommandBar?.();
          } else {
            handlersRef.current.onSearch?.();
          }
          return;
        }
      }

      for (const shortcut of SHORTCUTS) {
        if (shortcut.owner !== 'app') continue;

        if (matchesShortcut(event, shortcut.keys)) {
          // If inside a text input and the shortcut is neither commandBar nor search, ignore the shortcut
          // so typing in inputs is not hijacked
          if (isInput && shortcut.id !== 'commandBar' && shortcut.id !== 'tellMeSearch' && shortcut.id !== 'search') {
            continue;
          }

          let handler: (() => void) | undefined;
          const currentHandlers = handlersRef.current;
          switch (shortcut.id) {
            case 'save':
              handler = currentHandlers.onSave;
              break;
            case 'saveAs':
              handler = currentHandlers.onSaveAs;
              break;
            case 'open':
              handler = currentHandlers.onOpen;
              break;
            case 'newTab':
              handler = currentHandlers.onNewTab;
              break;
            case 'newFile':
              handler = currentHandlers.onNewFile;
              break;
            case 'templates':
              handler = currentHandlers.onTemplates;
              break;
            case 'closeTab':
              handler = currentHandlers.onCloseTab;
              break;
            case 'renameTab':
              handler = currentHandlers.onRename;
              break;
            case 'nextTab':
              handler = currentHandlers.onNextTab;
              break;
            case 'prevTab':
              handler = currentHandlers.onPrevTab;
              break;
            case 'splitRight':
              handler = currentHandlers.onSplitRight;
              break;
            case 'splitDown':
              handler = currentHandlers.onSplitDown;
              break;
            case 'focusPane1':
              handler = currentHandlers.onFocusPane1;
              break;
            case 'focusPane2':
              handler = currentHandlers.onFocusPane2;
              break;
            case 'swapPanes':
              handler = currentHandlers.onSwapPanes;
              break;
            case 'closeSplit':
              handler = currentHandlers.onCloseSplit;
              break;
            case 'toggleWrap':
              handler = currentHandlers.onToggleWrap;
              break;
            case 'zenMode':
              handler = currentHandlers.onZenMode;
              break;
            case 'commandBar':
              handler = currentHandlers.onCommandBar;
              break;
            case 'tellMeSearch':
              handler = currentHandlers.onTellMe ?? currentHandlers.onCommandBar;
              break;
            case 'scriptRunner':
              handler = currentHandlers.onScriptRunner;
              break;
            case 'search':
              handler = currentHandlers.onSearch;
              break;
            case 'markdownPreview':
              handler = currentHandlers.onMarkdownPreview;
              break;
            case 'diff':
              handler = currentHandlers.onDiff;
              break;
            case 'export':
              handler = currentHandlers.onExport;
              break;
            case 'workspace':
              handler = currentHandlers.onWorkspace;
              break;
            case 'outline':
              handler = currentHandlers.onOutline;
              break;
            case 'macroReplay':
              handler = currentHandlers.onMacroReplay;
              break;
            case 'formatDocument':
              handler = currentHandlers.onFormatDocument;
              break;
          }

          if (handler) {
            event.preventDefault();
            event.stopPropagation();
            handler();
            return;
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('blur', handleBlur);
    };
  }, []);
}
