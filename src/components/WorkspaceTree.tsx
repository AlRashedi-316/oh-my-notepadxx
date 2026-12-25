import { useEffect, useRef, useState } from 'react';
import { FileText, FolderOpen, Archive, X, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import {
  buildWorkspaceTree, importDirectoryFiles, importDirectoryHandle,
  type DirectoryHandle, type DirectoryWorkspace, type WorkspaceFile, type WorkspaceTreeNode,
} from '../lib/directory-workspace';
import { importRepositoryArchive } from '../lib/repository-archive';

export interface WorkspaceTreeProps {
  workspace: DirectoryWorkspace | null;
  /** Commit snapshot to latest App state atomically; reject stale workspace generations. */
  onImport: (workspace: DirectoryWorkspace) => void | Promise<void>;
  /** Identity is (workspace.id, file.path), never basename. Import-only, not disk Save. */
  onOpen: (file: WorkspaceFile, workspace: DirectoryWorkspace) => void | Promise<void>;
  /** Clear and close the active workspace snapshot and its associated tabs. */
  onClear?: () => void | Promise<void>;
  className?: string;
}

export function WorkspaceTree({ workspace, onImport, onOpen, onClear, className = '' }: WorkspaceTreeProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [showMetadata, setShowMetadata] = useState(false);
  const directoryInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const activeImport = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; activeImport.current?.abort(); };
  }, []);
  const directorySupported = typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');

  async function runImport(read: (signal: AbortSignal) => Promise<DirectoryWorkspace>): Promise<void> {
    activeImport.current?.abort();
    const controller = new AbortController();
    activeImport.current = controller;
    setBusy(true);
    setMessage('Reading imported snapshot…');
    try {
      const snapshot = await read(controller.signal);
      controller.signal.throwIfAborted();
      await onImport(snapshot);
      if (mounted.current && !controller.signal.aborted) setMessage(`Imported ${snapshot.files.length} files. ${snapshot.coverage === 'complete' ? 'Complete enumeration.' : 'Partial selection; repository deletions cannot be inferred.'}`);
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) setMessage(error instanceof DOMException && error.name === 'AbortError' ? 'Selection cancelled.' : `Import failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (mounted.current && activeImport.current === controller) {
        setBusy(false);
        activeImport.current = null;
      }
    }
  }
  function chooseFolder(): void {
    const picker = (window as Window & { showDirectoryPicker?: () => Promise<DirectoryHandle> }).showDirectoryPicker;
    if (picker) void runImport(async signal => importDirectoryHandle(await picker.call(window), { signal }));
    else if (directorySupported) directoryInput.current?.click();
    else fileInput.current?.click();
  }
  async function open(file: WorkspaceFile): Promise<void> {
    if (!workspace || file.state !== 'text') return;
    try { await onOpen(file, workspace); }
    catch (error) { if (mounted.current) setMessage(`Cannot open ${file.path}: ${String(error)}`); }
  }
  function node(item: WorkspaceTreeNode) {
    return <li key={item.path}>
      {item.children ? <details open={item.path.split('/').length === 1}>
        <summary className="cursor-pointer py-1 break-all">{item.name}/</summary>
        <ul className="pl-4">{item.children.map(node)}{item.children.length === 0 && <li className="text-muted-foreground">No imported children</li>}</ul>
      </details> : <button type="button" className="flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-accent disabled:opacity-60" disabled={item.file?.state !== 'text'} onClick={() => void open(item.file!)} title={item.path}>
        <FileText className="size-3 shrink-0" aria-hidden="true" />
        <span className="break-all">{item.name}</span>
        {item.file?.state !== 'text' && <span className="text-xs text-muted-foreground">({item.file?.state})</span>}
      </button>}
    </li>;
  }
  return <section className={`space-y-3 p-3 text-sm ${className}`} aria-label="Directory workspace">
    <h2 className="font-semibold">Directory workspace</h2>
    <p className="text-xs text-muted-foreground">Import-only snapshot. Save downloads a copy; original files are never changed.</p>
    <p className="text-xs text-muted-foreground">Limits: 5,000 entries, 16 MiB per file, 128 MiB total; editing up to 2 MiB UTF-8 text. ZIP: 64 MiB compressed, 200× expansion. Binary/large retained bytes remain separate from notes.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={chooseFolder}><FolderOpen aria-hidden="true" />Open folder</Button>
      {directorySupported && <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => directoryInput.current?.click()}>Folder fallback</Button>}
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => fileInput.current?.click()}>Select files</Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => zipInput.current?.click()}><Archive aria-hidden="true" />Import ZIP</Button>
      {busy && <Button type="button" size="sm" variant="ghost" onClick={() => { activeImport.current?.abort(); setMessage('Import cancelled.'); }}><X aria-hidden="true" />Cancel</Button>}
    </div>
    <input hidden type="file" multiple ref={directoryInput} aria-label="Import directory fallback" {...{ webkitdirectory: '' }} onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      if (files.length) void runImport(signal => importDirectoryFiles(files, { signal }));
    }} />
    <input hidden type="file" multiple ref={fileInput} aria-label="Import selected files" onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      if (files.length) void runImport(signal => importDirectoryFiles(files, { signal }));
    }} />
    <input hidden type="file" accept=".zip,application/zip" ref={zipInput} aria-label="Import repository ZIP" onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = '';
      if (file) void runImport(signal => importRepositoryArchive(file, file.name, { signal }));
    }} />
    <p role="status" aria-live="polite">{message}</p>
    {workspace && <>
      <div className="flex items-center justify-between gap-2 border-b pb-2">
        <div>
          <h3 className="font-medium text-sm truncate" title={workspace.name}>{workspace.name}</h3>
          <span className="text-[0.6875rem] text-muted-foreground">{workspace.files.length} files imported</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-destructive hover:text-destructive hover:bg-destructive/10 gap-1 shrink-0"
          onClick={() => { void onClear?.(); }}
          data-testid="clear-workspace-btn"
          title="Close and clear workspace"
        >
          <Trash2 className="size-3.5" />
          <span>Close</span>
        </Button>
      </div>
      <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={showMetadata} onChange={event => setShowMetadata(event.target.checked)} />Show .git metadata (read-only snapshot)</label>
      <ul aria-label="Imported files">{buildWorkspaceTree(workspace, showMetadata).map(node)}</ul>
      {workspace.files.length === 0 && <p>No files imported.</p>}
      {workspace.diagnostics.length > 0 && <details><summary>{workspace.diagnostics.length} import diagnostics</summary><ul>{workspace.diagnostics.map((item, index) => <li key={`${item.path}:${index}`} className="break-all">{item.path || workspace.name}: {item.message}</li>)}</ul></details>}
    </>}
  </section>;
}
