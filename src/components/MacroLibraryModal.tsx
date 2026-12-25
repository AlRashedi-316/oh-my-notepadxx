/**
 * Oh My NotepadXX — Macro Library Modal (Milestone 4)
 *
 * Browsing, searching, tag filtering, importing/exporting, and managing saved
 * macros in the dedicated IndexedDB `notepadxx_macros` database.
 *
 * Invariants:
 * - Axiom 3 & 5: Radix UI pointer event safeguards, explicit type="button",
 *   onCloseAutoFocus prevention with editor focus restoration.
 */

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  type FormEvent,
  type ChangeEvent,
} from 'react';
import type * as monacoType from 'monaco-editor';
import type { Macro } from '../lib/macro';
import {
  macroStorage,
  type MacroRecord,
  type SaveMacroInput,
} from '../lib/macro-storage';
import { macroBundle } from '../lib/macro-bundle';
import { executeMacroWithRepeat } from '../lib/macro-playback';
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
import { Badge } from './ui/badge';
import {
  Search,
  Plus,
  Download,
  Upload,
  Play,
  Copy,
  Trash2,
  X,
  FileCode,
  Keyboard,
  Clock,
  Layers,
} from 'lucide-react';

export interface MacroLibraryModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editor: monacoType.editor.IStandaloneCodeEditor | null;
  currentMacro?: Macro | null;
  onRunMacro?: (macro: MacroRecord) => Promise<void>;
}

export function MacroLibraryModal({
  open,
  onOpenChange,
  editor,
  currentMacro,
  onRunMacro,
}: MacroLibraryModalProps) {
  const [macros, setMacros] = useState<MacroRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // New Macro Form State
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newTags, setNewTags] = useState('');
  const [newType, setNewType] = useState<'keystroke' | 'script'>('keystroke');
  const [newScriptCode, setNewScriptCode] = useState('');

  // Status & Error
  const [alertMessage, setAlertMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadMacros = useCallback(async () => {
    try {
      const all = await macroStorage.getAllMacros();
      setMacros(all);
    } catch (err) {
      console.warn('Failed to load macros from IndexedDB:', err);
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMacros();
      setAlertMessage(null);
      setSuccessMessage(null);
    } else {
      // Ensure body pointer events are never left trapped
      if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
    }
  }, [open, loadMacros]);

  // Cleanup safeguard on unmount
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
    };
  }, []);

  // Filter macros based on search query and selected tag
  const filteredMacros = macros.filter((macro) => {
    if (selectedTag) {
      const hasTag = macro.tags.some((t) => t.toLowerCase() === selectedTag.toLowerCase());
      if (!hasTag) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const matchName = macro.name.toLowerCase().includes(q);
      const matchDesc = macro.description ? macro.description.toLowerCase().includes(q) : false;
      const matchTag = macro.tags.some((t) => t.toLowerCase().includes(q));
      if (!matchName && !matchDesc && !matchTag) return false;
    }

    return true;
  });

  // Extract all unique tags
  const allTags = Array.from(
    new Set(macros.flatMap((m) => m.tags.map((t) => t.toLowerCase())))
  ).filter(Boolean);

  const handleSaveNewMacro = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const trimmedName = newName.trim();
    if (!trimmedName) {
      setAlertMessage('Please enter a macro name.');
      return;
    }

    const tagArray = newTags
      .split(',')
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);

    try {
      const payload: SaveMacroInput = {
        name: trimmedName,
        description: newDescription.trim() || undefined,
        tags: tagArray,
        type: newType,
        actions:
          newType === 'keystroke'
            ? currentMacro && currentMacro.type === 'keystroke'
              ? currentMacro.actions
              : []
            : undefined,
        scriptCode: newType === 'script' ? newScriptCode || 'buffer.trimLines();' : undefined,
      };

      await macroStorage.saveMacro(payload);
      await loadMacros();

      setIsCreating(false);
      setNewName('');
      setNewDescription('');
      setNewTags('');
      setNewScriptCode('');
      setAlertMessage(null);
      setSuccessMessage('Macro saved successfully');
      setTimeout(() => setSuccessMessage(null), 3000);
    } catch (err) {
      setAlertMessage(`Failed to save macro: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleRun = async (macro: MacroRecord) => {
    if (!editor) return;
    try {
      if (onRunMacro) {
        await onRunMacro(macro);
      } else if (macro.type === 'keystroke') {
        const result = await executeMacroWithRepeat(editor, {
          id: macro.id,
          name: macro.name,
          type: 'keystroke',
          actions: macro.actions,
          createdAt: macro.createdAt,
          updatedAt: macro.updatedAt,
        });
        if (result && !result.success) {
          throw new Error(result.error || 'Keystroke macro replay failed');
        }
      }
      onOpenChange(false);
    } catch (err) {
      setAlertMessage(`Replay failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDuplicate = async (macro: MacroRecord) => {
    try {
      await macroStorage.duplicateMacro(macro.id);
      await loadMacros();
      setSuccessMessage('Macro duplicated successfully');
      setTimeout(() => setSuccessMessage(null), 2500);
    } catch (err) {
      setAlertMessage(`Duplicate failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDelete = async (macro: MacroRecord) => {
    try {
      await macroStorage.deleteMacro(macro.id);
      await loadMacros();
      setSuccessMessage('Macro deleted successfully');
      setTimeout(() => setSuccessMessage(null), 2500);
    } catch (err) {
      setAlertMessage(`Delete failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExportBundle = () => {
    try {
      const jsonContent = macroBundle.exportMacroBundle(macros);
      const blob = new Blob([jsonContent], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `notepadxx-macros-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSuccessMessage('Macro bundle exported successfully');
      setTimeout(() => setSuccessMessage(null), 2500);
    } catch (err) {
      setAlertMessage(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();

      // Check for valid JSON syntax first
      try {
        JSON.parse(text);
      } catch (parseError) {
        setAlertMessage(`Invalid or malformed JSON syntax: ${(parseError as Error).message}`);
        return;
      }

      const result = macroBundle.importMacroBundle(text, {
        conflictStrategy: 'rename',
        existingMacros: macros,
      });

      if (!result.valid || result.macros.length === 0) {
        const errorDetail = result.errors?.join(', ') || 'Bundle contains invalid macros.';
        setAlertMessage(`Invalid macro bundle: ${errorDetail}`);
        return;
      }

      for (const m of result.macros) {
        await macroStorage.saveMacro(m);
      }

      await loadMacros();
      setAlertMessage(null);
      setSuccessMessage(`Successfully imported ${result.macros.length} macro(s).`);
      setTimeout(() => setSuccessMessage(null), 3000);
    } catch (err) {
      setAlertMessage(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleClose = () => {
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-[46.875rem] max-h-[min(42rem,calc(100%-2rem))] flex flex-col p-6 overflow-hidden"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          editor?.focus();
          if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
            document.body.style.pointerEvents = '';
          }
        }}
      >
        <DialogHeader className="shrink-0 space-y-1">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-lg font-bold">Macro Library</DialogTitle>
            <div className="flex items-center gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                data-testid="macro-import-file-input"
                onChange={handleImportFile}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                data-testid="macro-import-bundle-btn"
                title="Import JSON Bundle"
                className="h-8 text-xs"
              >
                <Upload className="h-3.5 w-3.5 mr-1" />
                Import
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportBundle}
                data-testid="macro-export-bundle-btn"
                title="Export JSON Bundle"
                className="h-8 text-xs"
              >
                <Download className="h-3.5 w-3.5 mr-1" />
                Export
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setIsCreating((v) => !v);
                  if (!isCreating && currentMacro) {
                    setNewName(currentMacro.name || 'Recorded Macro');
                  }
                }}
                data-testid="macro-create-new-btn"
                className="h-8 text-xs font-medium"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                {isCreating ? 'Cancel' : 'Create / Save'}
              </Button>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Browse, replay, and manage persistent keystroke macros and batch transformation scripts.
          </DialogDescription>
        </DialogHeader>

        {/* Alerts & Notifications */}
        {alertMessage && (
          <div
            role="alert"
            className="shrink-0 p-2 text-xs text-destructive bg-destructive/10 rounded-md border border-destructive/20 flex items-center justify-between"
          >
            <span>{alertMessage}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setAlertMessage(null)}
              className="h-5 w-5 text-destructive"
            >
              <X className="h-3 w-3" />
            </Button>
          </div>
        )}

        {successMessage && (
          <div
            role="status"
            className="shrink-0 p-2 text-xs text-emerald-600 bg-emerald-500/10 rounded-md border border-emerald-500/20"
          >
            {successMessage}
          </div>
        )}

        {/* Create / Save Form */}
        {isCreating && (
          <form
            onSubmit={handleSaveNewMacro}
            className="shrink-0 p-3 bg-muted/40 rounded-lg border space-y-3"
          >
            <div className="flex items-center justify-between border-b pb-1.5">
              <span className="text-xs font-semibold">Save New Macro</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant={newType === 'keystroke' ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() => setNewType('keystroke')}
                  className="h-6 text-[0.6875rem] px-2"
                >
                  <Keyboard className="h-3 w-3 mr-1" />
                  Keystroke
                </Button>
                <Button
                  type="button"
                  variant={newType === 'script' ? 'secondary' : 'ghost'}
                  size="sm"
                  onClick={() => setNewType('script')}
                  className="h-6 text-[0.6875rem] px-2"
                >
                  <FileCode className="h-3 w-3 mr-1" />
                  Script
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="macro-name" className="text-xs font-medium">
                  Name *
                </Label>
                <Input
                  id="macro-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g., Format Table Columns"
                  data-testid="macro-name-input"
                  className="h-8 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="macro-tags" className="text-xs font-medium">
                  Tags (comma-separated)
                </Label>
                <Input
                  id="macro-tags"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="e.g. formatting, markdown, table"
                  data-testid="macro-tags-input"
                  className="h-8 text-xs"
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label htmlFor="macro-description" className="text-xs font-medium">
                Description
              </Label>
              <Input
                id="macro-description"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                placeholder="Optional purpose and notes..."
                data-testid="macro-description-input"
                className="h-8 text-xs"
              />
            </div>

            {newType === 'script' && (
              <div className="space-y-1">
                <Label htmlFor="macro-script-code" className="text-xs font-medium">
                  Script Code
                </Label>
                <textarea
                  id="macro-script-code"
                  value={newScriptCode}
                  onChange={(e) => setNewScriptCode(e.target.value)}
                  placeholder="buffer.trimLines();"
                  className="w-full h-16 p-2 text-xs font-mono bg-background rounded-md border resize-none"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsCreating(false)}
                className="h-7 text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                data-testid="macro-save-btn"
                className="h-7 text-xs font-medium"
              >
                Save to Library
              </Button>
            </div>
          </form>
        )}

        {/* Search & Tag Filter Bar */}
        <div className="shrink-0 space-y-2 pt-1">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search macros by name, tag, or description..."
              data-testid="macro-search-input"
              className="h-8 pl-8 text-xs"
            />
            {searchQuery && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setSearchQuery('')}
                className="absolute right-1 top-1 h-6 w-6 text-muted-foreground"
              >
                <X className="h-3 w-3" />
              </Button>
            )}
          </div>

          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 max-h-14 overflow-y-auto py-0.5">
              <span className="text-[0.6875rem] text-muted-foreground mr-1">Tags:</span>
              <Button
                type="button"
                variant={selectedTag === null ? 'secondary' : 'outline'}
                size="sm"
                onClick={() => setSelectedTag(null)}
                className="h-5 px-2 text-[0.625rem] rounded-full"
              >
                All
              </Button>
              {allTags.map((tag) => (
                <Button
                  type="button"
                  key={tag}
                  variant={selectedTag === tag ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                  className="h-5 px-2 text-[0.625rem] rounded-full"
                >
                  #{tag}
                </Button>
              ))}
            </div>
          )}
        </div>

        {/* Macro List */}
        <div className="flex-1 overflow-y-auto space-y-2 py-2 pr-1">
          {filteredMacros.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground space-y-2">
              <Layers className="h-8 w-8 mx-auto opacity-40" />
              <p className="text-sm">No macros found.</p>
              <p className="text-xs">
                {macros.length === 0
                  ? 'Record a macro, create one, or populate offline starter templates.'
                  : 'Try clearing your search query or tag filter.'}
              </p>
              {macros.length === 0 && (
                <div className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      await macroStorage.ensureStarterMacros();
                      await loadMacros();
                    }}
                    data-testid="load-starter-macros-btn"
                    className="text-xs min-h-[2.25rem]"
                  >
                    Load Offline Starter Templates
                  </Button>
                </div>
              )}
            </div>
          ) : (
            filteredMacros.map((macro) => {
              const isScript = macro.type === 'script';
              const actionCount = isScript ? 0 : macro.actions?.length ?? 0;
              const dateStr = new Date(macro.updatedAt || macro.createdAt).toLocaleDateString();

              return (
                <div
                  key={macro.id}
                  className="p-3 bg-card border rounded-lg hover:border-primary/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  data-testid={`macro-item-${macro.id}`}
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-xs text-foreground truncate">
                        {macro.name}
                      </span>
                      <Badge
                        variant={isScript ? 'secondary' : 'outline'}
                        className="text-[0.625rem] px-1.5 py-0 h-4"
                      >
                        {isScript ? (
                          <>
                            <FileCode className="h-2.5 w-2.5 mr-0.5 text-sky-500" />
                            script
                          </>
                        ) : (
                          <>
                            <Keyboard className="h-2.5 w-2.5 mr-0.5 text-emerald-500" />
                            keystroke
                          </>
                        )}
                      </Badge>
                      <span className="text-[0.625rem] text-muted-foreground flex items-center gap-0.5">
                        <Clock className="h-2.5 w-2.5" />
                        {dateStr}
                      </span>
                    </div>

                    {macro.description && (
                      <p className="text-xs text-muted-foreground line-clamp-1">
                        {macro.description}
                      </p>
                    )}

                    <div className="flex items-center gap-1 flex-wrap pt-0.5">
                      <span className="text-[0.625rem] text-muted-foreground mr-1">
                        {isScript
                          ? `${macro.scriptCode?.slice(0, 40) ?? 'Custom script'}...`
                          : `${actionCount} action${actionCount === 1 ? '' : 's'}`}
                      </span>

                      {macro.tags.map((tag) => (
                        <span
                          key={tag}
                          className="inline-block px-1.5 py-0 bg-muted text-muted-foreground rounded text-[0.625rem]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleRun(macro)}
                      data-testid={`macro-run-${macro.id}`}
                      title="Run macro on active editor"
                      className="h-7 text-xs font-medium"
                    >
                      <Play className="h-3 w-3 mr-1 fill-current" />
                      Run
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleDuplicate(macro)}
                      data-testid={`macro-duplicate-${macro.id}`}
                      title="Duplicate macro"
                      className="h-7 w-7"
                    >
                      <Copy className="h-3 w-3" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon-sm"
                      onClick={() => handleDelete(macro)}
                      data-testid={`macro-delete-${macro.id}`}
                      title="Delete macro"
                      className="h-7 w-7 text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <DialogFooter className="shrink-0 flex items-center justify-between border-t pt-3">
          <div className="text-[0.6875rem] text-muted-foreground">
            {macros.length} macro{macros.length === 1 ? '' : 's'} stored in IndexedDB
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            data-testid="macro-library-close-btn"
            className="h-8 text-xs"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
