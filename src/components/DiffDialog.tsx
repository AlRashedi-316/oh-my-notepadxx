import { useId, useLayoutEffect, useRef, useState } from 'react';
import { monaco } from '../lib/monaco-setup';
import { resolveDiffComparison } from '../lib/diff';
import type { DiffFile, DiffTarget } from '../lib/diff';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { EditorSkeleton } from './ui/skeletons';
import { ErrorBoundary } from './ErrorBoundary';

export interface DiffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  files: readonly DiffFile[];
  initialFileId: number;
  /** Pass the resolved application theme; no theme or workspace writes occur here. */
  theme: 'light' | 'dark';
}

/** Mount a fresh session on every open; selectors never affect the pane layout. */
export function DiffDialog(props: DiffDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <DiffSession {...props} />}
    </Dialog>
  );
}

function DiffSession({ files, initialFileId, theme, onOpenChange }: DiffDialogProps) {
  const sessionId = useId();
  const [fileId, setFileId] = useState(initialFileId);
  const [target, setTarget] = useState<DiffTarget>({ kind: 'saved' });
  const [inline, setInline] = useState(false);
  const comparison = resolveDiffComparison(files, fileId, target);
  const comparisonId = `${sessionId}/${fileId}/${target.kind === 'saved' ? 'saved' : target.fileId}`;
  const selectClass = 'h-9 rounded-md border bg-background px-2 text-sm';

  return (
    <DialogContent className="sm:max-w-[75rem]">
      <DialogHeader>
        <DialogTitle>Compare files</DialogTitle>
        <DialogDescription>Read-only comparison. Closing leaves your files, saved baselines, and panes unchanged.</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor={`${sessionId}-file`}>Current file</Label>
        <select id={`${sessionId}-file`} className={selectClass} value={fileId} onChange={(event) => setFileId(Number(event.target.value))}>
          {files.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
        </select>
        <Label htmlFor={`${sessionId}-target`}>Compare against</Label>
        <select id={`${sessionId}-target`} className={selectClass} value={target.kind === 'saved' ? 'saved' : String(target.fileId)} onChange={(event) => setTarget(event.target.value === 'saved' ? { kind: 'saved' } : { kind: 'file', fileId: Number(event.target.value) })}>
          <option value="saved">Saved baseline</option>
          {files.map((file) => <option key={file.id} value={file.id}>{file.name}</option>)}
        </select>
        <label htmlFor={`${sessionId}-inline`} className="flex items-center gap-2 text-sm"><input id={`${sessionId}-inline`} type="checkbox" checked={inline} onChange={(event) => setInline(event.target.checked)} />Inline diff</label>
      </div>
      <ErrorBoundary fallbackTitle="Diff Comparison Error" fallbackMessage="Unable to render diff comparison view.">
        {comparison.available ? (
          <>
            <p className="text-xs text-muted-foreground" role="status">{comparison.originalLabel} → {comparison.modifiedLabel}{comparison.identical ? ' — Identical content' : ''}</p>
            <DiffEditor
              key={comparisonId}
              original={comparison.original}
              modified={comparison.modified}
              originalLanguage={comparison.originalLanguage}
              modifiedLanguage={comparison.modifiedLanguage}
              originalModelPath={`notepadxx-diff:///${encodeURIComponent(comparisonId)}/original`}
              modifiedModelPath={`notepadxx-diff:///${encodeURIComponent(comparisonId)}/modified`}
              theme={theme}
              inline={inline}
              loading={<EditorSkeleton />}
            />
          </>
        ) : <p className="py-8 text-sm text-muted-foreground" role="status">{comparison.reason}</p>}
      </ErrorBoundary>
      <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button></DialogFooter>
    </DialogContent>
  );
}

let nextDiffMount = 0;

interface ReadOnlyDiffProps {
  original: string;
  modified: string;
  originalLanguage: string;
  modifiedLanguage: string;
  originalModelPath: string;
  modifiedModelPath: string;
  theme: 'light' | 'dark';
  inline: boolean;
  loading?: React.ReactNode;
}

/** Own the native DiffEditor synchronously, avoiding the wrapper's passive model
 * disposal ordering. Each effect mount (including StrictMode replay) gets fresh
 * URIs. Cleanup captures these models, not a URI lookup or deferred callback.
 */
function DiffEditor({ original, modified, originalLanguage, modifiedLanguage, originalModelPath, modifiedModelPath, theme, inline, loading }: ReadOnlyDiffProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<ReturnType<typeof monaco.editor.createDiffEditor> | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);

  const inlineRef = useRef(inline);
  inlineRef.current = inline;

  useLayoutEffect(() => {
    editorRef.current?.updateOptions({ renderSideBySide: !inline });
  }, [inline]);

  useLayoutEffect(() => {
    if (!containerRef.current) return;
    const mount = ++nextDiffMount;
    const left = monaco.editor.createModel(original, originalLanguage, monaco.Uri.parse(`${originalModelPath}/${mount}`));
    let right: ReturnType<typeof monaco.editor.createModel> | undefined;
    let editor: ReturnType<typeof monaco.editor.createDiffEditor> | undefined;
    const dispose = () => {
      try {
        editor?.getModifiedEditor()?.getContribution('editor.contrib.suggestController')?.dispose();
        editor?.getOriginalEditor()?.getContribution('editor.contrib.suggestController')?.dispose();
      } catch { /* ignore */ }
      editor?.setModel(null);
      editor?.dispose();
      editorRef.current = null;
      left.dispose();
      right?.dispose();
      setIsLoaded(false);
    };
    try {
      right = monaco.editor.createModel(modified, modifiedLanguage, monaco.Uri.parse(`${modifiedModelPath}/${mount}`));
      editor = monaco.editor.createDiffEditor(containerRef.current, {
        theme: theme === 'dark' ? 'vs-dark' : 'vs',
        readOnly: true, originalEditable: false, domReadOnly: true,
        renderSideBySide: !inlineRef.current, automaticLayout: true, ignoreTrimWhitespace: false,
        minimap: { enabled: false }, scrollBeyondLastLine: false,
        quickSuggestions: false,
        find: {
          addExtraSpaceOnTop: false,
          autoFindInSelection: 'multiline',
          seedSearchStringFromSelection: 'always',
        },
      });
      editor.setModel({ original: left, modified: right });
      editorRef.current = editor;
      setIsLoaded(true);
      return dispose;
    } catch (error) { dispose(); throw error; }
  }, [original, modified, originalLanguage, modifiedLanguage, originalModelPath, modifiedModelPath, theme]);

  return (
    <div className="relative h-[32rem]">
      {!isLoaded && loading ? (
        <div className="absolute inset-0 z-10">{loading}</div>
      ) : null}
      <div ref={containerRef} data-testid="diff-editor" className="h-full w-full" />
    </div>
  );
}

const ReadOnlyDiff = DiffEditor;
export { DiffEditor, ReadOnlyDiff };
