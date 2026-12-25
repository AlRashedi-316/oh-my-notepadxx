import { useEffect, useImperativeHandle, useState, type Ref } from 'react';
import { GitBranch } from 'lucide-react';
import type { LocalRepositoryStatus } from '../lib/repository-status';
import { createRepositoryStatusClient } from '../lib/repository-status-client';
import type { DirectoryWorkspace } from '../lib/directory-workspace';

export interface RepositoryStatusProps {
  workspace: DirectoryWorkspace | null;
  onOpenPath?: (workspaceId: string, relativePath: string) => void | Promise<void>;
  className?: string;
  paused?: boolean;
  /** Synchronous termination for the App owner's persistence-before-update gate. */
  ref?: Ref<{ stop(): void }>;
}

export function RepositoryStatus({ workspace, onOpenPath, className = '', paused = false, ref }: RepositoryStatusProps) {
  const [client] = useState(createRepositoryStatusClient);
  useImperativeHandle(ref, () => ({ stop: () => client.stop() }), [client]);
  const [computed, setComputed] = useState<{ workspace: DirectoryWorkspace; retry: number; status: LocalRepositoryStatus; failed?: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const [showIgnored, setShowIgnored] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    if (paused || !workspace) client.stop('Repository status paused; worker terminated');
    else void client.compute(workspace).then(status => {
      if (current) setComputed({ workspace, retry, status });
    }).catch(error => {
      if (current) setComputed({ workspace, retry, status: { state: 'unavailable', changes: [], diagnostics: [String(error)] }, failed: true });
    });
    return () => { current = false; };
  }, [workspace, paused, client, retry]);
  useEffect(() => () => client.stop(), [client]);
  const status = computed?.workspace === workspace && computed?.retry === retry ? computed?.status : undefined;
  const visible = status?.changes.filter(change => showIgnored || !change.ignored) ?? [];
  const openablePaths = new Set(workspace?.files.filter(file => file.state === 'text').map(file => file.path));
  return <section className={`space-y-3 p-3 text-sm ${className}`} aria-label="Local repository status">
    <h2 className="flex items-center gap-2 font-semibold"><GitBranch className="size-4" aria-hidden="true" />Local Git snapshot</h2>
    {paused ? <p role="status">Repository status paused; worker stopped.</p> : !workspace ? <p>Import a complete repository including .git to inspect status.</p> : !status ? <p role="status">Computing imported Git status…</p> : <>
      <p role="status">{status.state === 'ready' ? `${status.branch ?? 'Detached HEAD'} · ${status.head?.slice(0, 12) ?? 'Unborn branch'}` : `Status ${status.state}`}</p>
      <ul className="space-y-1 text-xs text-muted-foreground">{status.diagnostics.map(message => <li key={message}>{message}</li>)}</ul>
      {computed?.failed && <button type="button" className="text-primary underline" onClick={() => { client.stop(); setRetry(value => value + 1); }}>Retry snapshot status</button>}
      {status.state === 'ready' && <>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={showIgnored} onChange={event => setShowIgnored(event.target.checked)} />Show ignored files</label>
        {visible.length === 0 ? <p>No imported content changes.</p> : <table className="w-full text-left">
          <thead><tr><th>Path</th><th>Staged</th><th>Unstaged / other</th></tr></thead>
          <tbody>{visible.map(change => <tr key={`${change.path}:${change.code}`}>
            <td className="break-all py-1">{onOpenPath && openablePaths.has(change.path) ? <button type="button" className="text-primary underline" onClick={() => {
              void Promise.resolve().then(() => onOpenPath(workspace.id, change.path)).catch(error => setError(String(error)));
            }}>{change.path}</button> : change.path}</td>
            <td>{change.staged ?? '—'}</td><td>{change.ignored ? 'ignored' : change.untracked ? 'untracked' : change.unstaged ?? '—'}</td>
          </tr>)}</tbody>
        </table>}
      </>}
    </>}
    {error && <p role="alert">Could not open file: {error}</p>}
    <p className="text-xs text-muted-foreground">No clone, fetch, push, credentials, staging, or original-file writes.</p>
  </section>;
}
