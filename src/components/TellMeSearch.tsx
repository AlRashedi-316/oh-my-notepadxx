/**
 * Oh My NotepadXX — Office-style "Tell me what you want to do" inline search box.
 *
 * A real text input living in the ribbon's top strip: click (or press Alt+Q) and type immediately.
 * Matching actions appear in a dropdown below; Enter / click runs the highlighted one.
 * Zero `px`: all sizing uses Tailwind scale or rem.
 */

import React, { useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { parseCommand, type ParsedCommand } from '../lib/commands';
import {
  buildTellMeItems,
  searchTellMe,
  type TellMeAction,
  type TellMeItem,
} from '../lib/tell-me';

export interface TellMeSearchProps {
  tabs?: Array<{ id: number; name: string }>;
  fontSize?: number;
  onExecuteCommand?: (cmd: ParsedCommand) => void;
  onFocusTab?: (tabId: number) => void;
  onFontSizeChange?: (size: number) => void;
  onThemeChange?: (theme: 'light' | 'dark' | 'system') => void;
  /** Receives the input element so Alt+Q can focus it. */
  inputRef?: React.RefObject<HTMLInputElement | null>;
}

export function TellMeSearch({
  tabs,
  fontSize,
  onExecuteCommand,
  onFocusTab,
  onFontSizeChange,
  onThemeChange,
  inputRef,
}: TellMeSearchProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const localRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const items = useMemo(() => (open ? buildTellMeItems({ tabs, fontSize }) : []), [open, tabs, fontSize]);
  const results = useMemo(() => (open ? searchTellMe(items, query) : []), [items, query, open]);

  // Expose the input element to the parent (Alt+Q focuses it).
  useImperativeHandle(inputRef, () => localRef.current as HTMLInputElement, []);

  // Close when clicking anywhere outside the search box.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const reset = () => {
    setQuery('');
    setOpen(false);
    setActive(0);
    localRef.current?.blur();
  };

  const run = (action: TellMeAction) => {
    reset(); // release focus first so any dialog opened by the action owns focus
    switch (action.type) {
      case 'command':
        onExecuteCommand?.(parseCommand(action.command));
        break;
      case 'topic':
        onExecuteCommand?.({ kind: 'help', topic: action.topicId });
        break;
      case 'tab':
        onFocusTab?.(action.tabId);
        break;
      case 'font':
        onFontSizeChange?.(action.size);
        break;
      case 'theme':
        onThemeChange?.(action.theme);
        break;
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // Keep typing away from global shortcut handlers and Radix typeahead.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked: TellMeItem | undefined = results[active];
      if (picked) {
        run(picked.action);
      } else if (query.trim()) {
        // Free-form CLI such as "/split right" or "man panes".
        const parsed = parseCommand(query);
        if (parsed.kind !== 'unknown') {
          reset();
          onExecuteCommand?.(parsed);
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (open && (query || results.length)) {
        setOpen(false);
        setQuery('');
      } else {
        localRef.current?.blur();
      }
    }
  };

  let lastGroup = '';
  return (
    <div ref={rootRef} className="relative w-full" data-testid="global-tell-me-search-bar">
      <div className="flex w-full items-center gap-2 h-6 sm:h-7 px-2.5 sm:px-3 bg-background/90 hover:bg-background focus-within:bg-background border border-input/70 hover:border-input focus-within:border-ring focus-within:ring-1 focus-within:ring-ring rounded-md shadow-2xs text-xs transition-all">
        <Search className="h-3.5 w-3.5 text-primary/70 shrink-0" aria-hidden="true" />
        <input
          ref={localRef}
          type="text"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results[active] ? `${listId}-${results[active].id}` : undefined}
          aria-label="Tell me what you want to do"
          data-testid="global-tell-me-input"
          title="Tell me what you want to do (Alt+Q)"
          placeholder="Tell me what you want to do..."
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[0.6875rem] sm:text-xs text-foreground outline-hidden placeholder:text-muted-foreground"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQuery('');
              setActive(0);
              localRef.current?.focus();
            }}
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        ) : (
          <kbd className="hidden md:inline-flex items-center h-4 px-1 text-[0.625rem] font-mono bg-muted text-muted-foreground rounded border border-border/60 shrink-0">
            Alt+Q
          </kbd>
        )}
      </div>

      {open && (
        <div
          id={listId}
          role="listbox"
          data-testid="global-tell-me-results"
          className="absolute left-0 right-0 top-full mt-1 z-50 max-h-96 overflow-y-auto rounded-md border bg-popover text-popover-foreground shadow-md py-1"
        >
          {results.length === 0 ? (
            <div className="px-3 py-4 text-center text-xs text-muted-foreground">
              No matches for &ldquo;{query}&rdquo;
            </div>
          ) : (
            results.map((item, idx) => {
              const header = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              return (
                <React.Fragment key={item.id}>
                  {header && (
                    <div className="px-3 pt-1.5 pb-0.5 text-[0.625rem] font-semibold uppercase tracking-wider text-muted-foreground">
                      {header}
                    </div>
                  )}
                  <div
                    id={`${listId}-${item.id}`}
                    role="option"
                    aria-selected={idx === active}
                    data-testid={`tell-me-result-${item.id}`}
                    // mousedown (not click) + preventDefault keeps focus in the input
                    onMouseDown={(e) => {
                      e.preventDefault();
                      run(item.action);
                    }}
                    onMouseEnter={() => setActive(idx)}
                    className={`flex items-center justify-between gap-3 px-3 py-1.5 text-xs cursor-pointer ${
                      idx === active ? 'bg-accent text-accent-foreground' : ''
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.hint && (
                      <span className="shrink-0 font-mono text-[0.625rem] text-muted-foreground">{item.hint}</span>
                    )}
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
