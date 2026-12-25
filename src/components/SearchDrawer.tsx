/**
 * Oh My NotepadXX — Multi-File Search Drawer component.
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Search,
  X,
  ChevronRight,
  ChevronDown,
  FileCode,
  RotateCcw,
  AlertCircle,
  CaseSensitive,
  WholeWord,
  Regex,
} from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/badge';
import {
  type SearchMatch,
  type SearchOptions,
  type SearchableFile,
} from '../lib/search';
import { useSearchWorker } from '../hooks/useSearchWorker';

export interface SearchDrawerProps {
  open: boolean;
  onClose: () => void;
  files: SearchableFile[];
  onSelectMatch: (match: SearchMatch, options?: { focusEditor?: boolean }) => void;
  initialQuery?: string;
}

export function SearchDrawer({
  open,
  onClose,
  files,
  onSelectMatch,
  initialQuery = '',
}: SearchDrawerProps) {
  const [query, setQuery] = useState(initialQuery);
  const [prevInitialQuery, setPrevInitialQuery] = useState(initialQuery);
  const [includePattern, setIncludePattern] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [matchWholeWord, setMatchWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [collapsedFiles, setCollapsedFiles] = useState<Record<number, boolean>>({});
  const [selectedMatchIndex, setSelectedMatchIndex] = useState<number>(-1);

  const queryInputRef = useRef<HTMLInputElement>(null);

  const [prevQuery, setPrevQuery] = useState(query);
  if (query !== prevQuery) {
    setPrevQuery(query);
    setCollapsedFiles({});
  }

  // Sync initial query when prop changes (React recommended pattern)
  if (initialQuery !== prevInitialQuery) {
    setPrevInitialQuery(initialQuery);
    setQuery(initialQuery);
  }

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => {
        queryInputRef.current?.focus();
        queryInputRef.current?.select();
      }, 50);
    }
  }, [open]);

  const searchOptions: SearchOptions = useMemo(
    () => ({
      matchCase,
      matchWholeWord,
      useRegex,
      includePattern,
    }),
    [matchCase, matchWholeWord, useRegex, includePattern]
  );

  const { result: searchResult, error: searchError, pending: searching, unavailable } =
    useSearchWorker(open, files, query, searchOptions);

  // Flattened list of matches for keyboard traversal
  const allMatches = useMemo(() => {
    if (!searchResult) return [];
    const list: SearchMatch[] = [];
    for (const fileRes of searchResult.results) {
      if (!collapsedFiles[fileRes.fileId]) {
        list.push(...fileRes.matches);
      }
    }
    return list;
  }, [searchResult, collapsedFiles]);

  const safeSelectedMatchIndex =
    allMatches.length === 0
      ? -1
      : selectedMatchIndex < 0 || selectedMatchIndex >= allMatches.length
      ? 0
      : selectedMatchIndex;

  const matchIndexMap = useMemo(() => {
    const map = new Map<SearchMatch, number>();
    allMatches.forEach((m, idx) => map.set(m, idx));
    return map;
  }, [allMatches]);

  const toggleFileCollapse = (fileId: number) => {
    setCollapsedFiles((prev) => ({
      ...prev,
      [fileId]: !prev[fileId],
    }));
  };

  const expandAll = () => setCollapsedFiles({});
  const collapseAll = () => {
    if (!searchResult) return;
    const next: Record<number, boolean> = {};
    for (const r of searchResult.results) {
      next[r.fileId] = true;
    }
    setCollapsedFiles(next);
  };

  const handleNextMatch = useCallback((options?: { focusEditor?: boolean }) => {
    if (allMatches.length === 0) return;
    const nextIdx = (safeSelectedMatchIndex + 1) % allMatches.length;
    setSelectedMatchIndex(nextIdx);
    onSelectMatch(allMatches[nextIdx], options);
  }, [allMatches, safeSelectedMatchIndex, onSelectMatch]);

  const handlePrevMatch = useCallback((options?: { focusEditor?: boolean }) => {
    if (allMatches.length === 0) return;
    const prevIdx = (safeSelectedMatchIndex - 1 + allMatches.length) % allMatches.length;
    setSelectedMatchIndex(prevIdx);
    onSelectMatch(allMatches[prevIdx], options);
  }, [allMatches, safeSelectedMatchIndex, onSelectMatch]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }

    if (e.altKey && (e.key === 'c' || e.key === 'C')) {
      e.preventDefault();
      setMatchCase((prev) => !prev);
      return;
    }

    if (e.altKey && (e.key === 'w' || e.key === 'W')) {
      e.preventDefault();
      setMatchWholeWord((prev) => !prev);
      return;
    }

    if (e.altKey && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
      if (!unavailable || useRegex) setUseRegex((prev) => !prev);
      return;
    }

    if (e.key === 'F3') {
      e.preventDefault();
      if (e.shiftKey) {
        handlePrevMatch({ focusEditor: false });
      } else {
        handleNextMatch({ focusEditor: false });
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      if (allMatches.length > 0) {
        e.preventDefault();
        const nextIdx = safeSelectedMatchIndex < allMatches.length - 1 ? safeSelectedMatchIndex + 1 : 0;
        setSelectedMatchIndex(nextIdx);
        onSelectMatch(allMatches[nextIdx], { focusEditor: false });
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      if (allMatches.length > 0) {
        e.preventDefault();
        const prevIdx = safeSelectedMatchIndex > 0 ? safeSelectedMatchIndex - 1 : allMatches.length - 1;
        setSelectedMatchIndex(prevIdx);
        onSelectMatch(allMatches[prevIdx], { focusEditor: false });
      }
      return;
    }

    if (e.key === 'Enter') {
      if (safeSelectedMatchIndex >= 0 && safeSelectedMatchIndex < allMatches.length) {
        e.preventDefault();
        onSelectMatch(allMatches[safeSelectedMatchIndex]);
      }
    }
  };

  if (!open) return null;

  return (
    <div
      data-testid="search-drawer"
      className="h-full w-full flex flex-col bg-sidebar/50 border-r border-border select-none text-xs overflow-hidden"
      onKeyDown={handleKeyDown}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-muted/40">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Search className="h-4 w-4 text-primary" />
          <span>Search in Files</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            title="Close Search (Escape)"
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            data-testid="search-close-btn"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Query & Filter Form */}
      <div className="p-2.5 space-y-2 border-b border-border bg-background">
        <div className="relative flex items-center">
          <Input
            ref={queryInputRef}
            data-testid="search-query-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search query..."
            className="h-7 text-xs pr-7 pl-2"
          />
          {query && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setQuery('');
                queryInputRef.current?.focus();
              }}
              title="Clear search query"
              className="absolute right-1 h-5 w-5 text-muted-foreground hover:text-foreground"
              data-testid="search-clear-btn"
            >
              <X className="h-3 w-3" />
            </Button>
          )}
        </div>

        {/* Toggles */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant={matchCase ? 'secondary' : 'ghost'}
              size="icon-sm"
              onClick={() => setMatchCase((v) => !v)}
              title="Match Case (Alt+C)"
              data-testid="search-toggle-case"
              className={`h-6 w-6 ${
                matchCase ? 'bg-accent text-accent-foreground border border-primary/40' : 'text-muted-foreground'
              }`}
            >
              <CaseSensitive className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant={matchWholeWord ? 'secondary' : 'ghost'}
              size="icon-sm"
              onClick={() => setMatchWholeWord((v) => !v)}
              title="Match Whole Word (Alt+W)"
              data-testid="search-toggle-word"
              className={`h-6 w-6 ${
                matchWholeWord ? 'bg-accent text-accent-foreground border border-primary/40' : 'text-muted-foreground'
              }`}
            >
              <WholeWord className="size-3.5" />
            </Button>

            <Button
              type="button"
              variant={useRegex ? 'secondary' : 'ghost'}
              size="icon-sm"
              onClick={() => setUseRegex((v) => !v)}
              title="Use Regular Expression (Alt+R)"
              data-testid="search-toggle-regex"
              disabled={unavailable && !useRegex}
              className={`h-6 w-6 ${
                useRegex ? 'bg-accent text-accent-foreground border border-primary/40' : 'text-muted-foreground'
              }`}
            >
              <Regex className="size-3.5" />
            </Button>
          </div>

          {(matchCase || matchWholeWord || useRegex || includePattern) && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => {
                setMatchCase(false);
                setMatchWholeWord(false);
                setUseRegex(false);
                setIncludePattern('');
              }}
              title="Reset search filters"
              className="h-6 w-6 text-muted-foreground hover:text-foreground"
              data-testid="search-reset-filters-btn"
            >
              <RotateCcw className="h-3 w-3" />
            </Button>
          )}
        </div>

        {/* File filter input */}
        <div>
          <Input
            data-testid="search-include-input"
            value={includePattern}
            onChange={(e) => setIncludePattern(e.target.value)}
            placeholder="Files to include (e.g., *.ts, *.md)"
            className="h-6 text-[0.6875rem] font-mono px-2"
          />
        </div>
      </div>

      {/* Status Bar */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-border bg-muted/20 text-[0.6875rem] text-muted-foreground">
        {searchError ? (
          <div
            data-testid="search-error-badge"
            role="alert"
            className="flex items-center gap-1 text-destructive font-medium"
          >
            <AlertCircle className="h-3.5 w-3.5" />
            <span className="truncate" title={searchError}>
              {searchError}
            </span>
          </div>
        ) : searching ? (
          <span data-testid="search-pending-badge" role="status">Searching…</span>
        ) : searchResult ? (
          <>
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span data-testid="search-count-badge">
                {searchResult.totalMatches === 0
                  ? 'No results found'
                  : `${searchResult.totalMatches} ${
                      searchResult.totalMatches === 1 ? 'match' : 'matches'
                    } across ${searchResult.fileCount} ${
                      searchResult.fileCount === 1 ? 'file' : 'files'
                    }`}
              </span>
              {searchResult.truncated && (
                <Badge
                  variant="outline"
                  data-testid="search-truncated-badge"
                  className="text-[0.625rem] px-1.5 py-0 h-4 border-amber-500/50 text-amber-600 dark:text-amber-400 font-normal shrink-0"
                >
                  (truncated at {searchResult.totalMatches.toLocaleString()} matches)
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[0.625rem] text-muted-foreground/70">
                {searchResult.executionTimeMs}ms
              </span>
              {searchResult.totalMatches > 0 && (
                <div className="flex items-center gap-1">
                  <button
                    onClick={expandAll}
                    className="hover:underline text-[0.625rem] text-primary"
                    title="Expand all file groups"
                  >
                    Expand
                  </button>
                  <span>·</span>
                  <button
                    onClick={collapseAll}
                    className="hover:underline text-[0.625rem] text-primary"
                    title="Collapse all file groups"
                  >
                    Collapse
                  </button>
                </div>
              )}
            </div>
          </>
        ) : (
          <span>Type to search across open files</span>
        )}
      </div>

      {/* Results Tree */}
      <div
        data-testid="search-results-list"
        className="flex-1 overflow-y-auto overflow-x-hidden p-1 space-y-1"
      >
        {searchResult && searchResult.results.length > 0 ? (
          searchResult.results.map((fileRes) => {
            const isCollapsed = Boolean(collapsedFiles[fileRes.fileId]);
            return (
              <div key={fileRes.fileId} className="rounded border border-border/40 overflow-hidden">
                {/* File Header */}
                <div
                  onClick={() => toggleFileCollapse(fileRes.fileId)}
                  className="flex items-center justify-between px-2 py-1 bg-muted/40 hover:bg-muted/70 cursor-pointer font-medium text-foreground transition-colors"
                  data-testid={`search-file-group-${fileRes.fileId}`}
                >
                  <div className="flex items-center gap-1.5 overflow-hidden">
                    {isCollapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <FileCode className="h-3.5 w-3.5 shrink-0 text-primary" />
                    <span className="truncate text-xs font-mono" title={fileRes.fileName}>
                      {fileRes.fileName}
                    </span>
                  </div>
                  <Badge variant="secondary" className="text-[0.625rem] px-1.5 py-0 h-4 shrink-0">
                    {fileRes.matches.length}
                  </Badge>
                </div>

                {/* Match Items */}
                {!isCollapsed && (
                  <div className="divide-y divide-border/20 bg-background/50">
                    {fileRes.matches.map((match, mIdx) => {
                      const matchGlobalIdx = matchIndexMap.get(match) ?? -1;
                      const isSelected = matchGlobalIdx === safeSelectedMatchIndex;

                      return (
                        <div
                          key={`${match.fileId}-${match.line}-${match.column}-${mIdx}`}
                          data-testid={`search-match-${match.fileId}-${match.line}-${match.column}`}
                          onClick={() => {
                            if (matchGlobalIdx >= 0) {
                              setSelectedMatchIndex(matchGlobalIdx);
                            }
                            onSelectMatch(match);
                          }}
                          className={`px-2 py-1 cursor-pointer font-mono text-[0.6875rem] leading-tight transition-colors flex items-start gap-1.5 ${
                            isSelected
                              ? 'bg-accent text-accent-foreground font-medium'
                              : 'hover:bg-muted/50 text-foreground'
                          }`}
                        >
                          <span className="text-[0.625rem] text-muted-foreground shrink-0 select-none pt-0.5">
                            {match.line}:{match.column}
                          </span>
                          <span className="truncate block">
                            {match.previewBefore}
                            <mark className="bg-amber-500/30 text-foreground font-semibold rounded-xs px-0.5">
                              {match.matchText}
                            </mark>
                            {match.previewAfter}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        ) : query.trim() && searchResult && searchResult.totalMatches === 0 && !searchResult.error ? (
          <div className="py-8 text-center text-muted-foreground text-xs">
            No matches found for "{query}"
          </div>
        ) : null}
      </div>
    </div>
  );
}
