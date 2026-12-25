import type gitApi from 'isomorphic-git';
import { createRepositoryFs, type RepositorySnapshot } from './repository-fs';
import { DIRECTORY_LIMITS, validateWorkspacePath } from './directory-workspace';

export const MAX_REPOSITORY_PATH_CHARACTERS = 1024 * 1024;

export interface RepositoryChange {
  path: string;
  /** Git porcelain XY: HEAD→index, index→worktree. Not editor dirty state. */
  code: string;
  staged: 'added' | 'modified' | 'deleted' | null;
  unstaged: 'modified' | 'deleted' | null;
  untracked: boolean;
  ignored: boolean;
}
export interface LocalRepositoryStatus {
  state: 'ready' | 'unavailable' | 'incomplete' | 'unsupported';
  branch?: string;
  head?: string;
  changes: RepositoryChange[];
  diagnostics: string[];
}

/** No HTTP adapter, remote operations, writes, or editable-tab input. */
export async function computeRepositoryStatus(workspace: RepositorySnapshot, git: typeof gitApi): Promise<LocalRepositoryStatus> {
  const unavailable = (state: LocalRepositoryStatus['state'], message: string): LocalRepositoryStatus => ({ state, changes: [], diagnostics: [message] });
  if (workspace.coverage !== 'complete' || workspace.files.some(file => !file.bytes)) {
    return unavailable('incomplete', 'Repository status requires a complete snapshot. Omitted/unreadable files are not treated as deletions. Import a full ZIP including .git.');
  }
  const metadata = new Set(workspace.files.map(file => file.path));
  if (metadata.has('.git')) return unavailable('unsupported', 'Linked worktree/submodule .git pointers are unsupported; import a standalone repository.');
  if (!metadata.has('.git/HEAD')) return unavailable('unavailable', 'No .git/HEAD imported. Folder inputs may omit dotfiles; import a full repository ZIP (not git archive).');
  if (workspace.files.some(file => file.path.split('/').slice(1).includes('.git'))) return unavailable('unsupported', 'Nested repositories are unsupported; import each repository separately.');
  if (workspace.files.some(file => file.path.split('/').at(-1) === '.gitattributes')) return unavailable('unsupported', 'Git attributes/clean filters cannot be evaluated faithfully; content status is unavailable for this snapshot.');
  if (['.git/shallow', '.git/objects/info/alternates', '.git/info/sparse-checkout'].some(path => metadata.has(path))) {
    return unavailable('unsupported', 'Shallow, alternate-object, and sparse-checkout repositories are unsupported.');
  }
  try {
    const fs = createRepositoryFs(workspace);
    const args = { fs, dir: '/workspace', cache: {} };
    const objectFormat = await git.getConfig({ ...args, path: 'extensions.objectformat' });
    if (objectFormat && objectFormat !== 'sha1') throw new Error('Only standalone SHA-1 repositories are supported');
    if (await git.getConfig({ ...args, path: 'core.excludesfile' })) throw new Error('External core.excludesFile is unavailable in imported metadata');
    if (await git.getConfig({ ...args, path: 'core.autocrlf' }) === 'input') throw new Error('core.autocrlf=input is unsupported by this status engine');
    const branch = await git.currentBranch({ ...args, fullname: false });
    if (branch) validateWorkspacePath(branch);
    let head: string | undefined;
    try { head = await git.resolveRef({ ...args, ref: 'HEAD' }); }
    catch (error) {
      // Only a genuinely unborn branch is allowed to have no HEAD object.
      const refs = await git.listBranches(args);
      if (!branch || refs.includes(branch)) throw error;
    }
    const stagedModes = new Map<string, boolean>();
    let visitedPaths = 0;
    let visitedCharacters = 0;
    await git.walk({
      ...args, trees: head ? [git.TREE({ ref: 'HEAD' }), git.STAGE()] : [git.STAGE()],
      iterate: async (walk, children) => {
        const results = [];
        for (const child of children) results.push(await walk(child));
        return results;
      },
      map: async (path, entries) => {
        if (path === '.') return;
        if (++visitedPaths > DIRECTORY_LIMITS.maxEntries || (visitedCharacters += path.length) > MAX_REPOSITORY_PATH_CHARACTERS) {
          throw new Error('Git HEAD/index traversal exceeds 5,000 paths / 1,048,576 path characters; no partial status reported');
        }
        validateWorkspacePath(path);
        const modes = await Promise.all(entries.map(entry => entry?.mode()));
        if (modes.some(mode => mode === 0o120000 || mode === 0o160000)) throw new Error('Symlinks and submodule status are unsupported');
        if (modes.length === 2 && modes[0] && modes[1] && modes[0] !== modes[1]) stagedModes.set(path, true);
      },
    });
    // refresh:false is essential: status must never rewrite the imported index.
    // 1.43.1 statusMatrix collapses conflict stages. Its public `cache` retains the
    // library-parsed index; inspect that pinned shape rather than parsing index bytes
    // ourselves or inventing markers. Fail closed if the dependency shape changes.
    if (metadata.has('.git/index')) {
      const symbol = Object.getOwnPropertySymbols(args.cache).find(key => key.description === 'IndexCache');
      const parsed = symbol ? (args.cache as Record<symbol, { map: Map<string, { unmergedPaths: string[] }> }>)[symbol]?.map?.get('/workspace/.git/index') : undefined;
      if (!parsed || !Array.isArray(parsed.unmergedPaths)) throw new Error('Unsupported library index-cache shape; requires isomorphic-git 1.43.1');
      if (parsed.unmergedPaths.length) throw new Error('Unmerged index stages are unsupported');
    }
    const rows = await git.statusMatrix({ ...args, ignored: true, refresh: false, filter: path => !path.split('/').includes('.git') });
    if (rows.length > DIRECTORY_LIMITS.maxEntries) throw new Error('Combined HEAD/index/worktree exceeds 5,000 status paths; no partial status reported');
    const changes: RepositoryChange[] = [];
    for (const [path, h, w, s] of rows) {
      validateWorkspacePath(path);
      if (h === 0 && s === 0) {
        if (!w) continue;
        const ignored = await git.isIgnored({ ...args, filepath: path });
        changes.push({ path, code: ignored ? '!!' : '??', staged: null, unstaged: null, untracked: !ignored, ignored });
        continue;
      }
      const staged = h === s && !stagedModes.has(path) ? null : s === 0 ? 'deleted' : h === 0 ? 'added' : 'modified';
      const unstaged = w === s ? null : w === 0 ? 'deleted' : 'modified';
      if (!staged && !unstaged) continue;
      const mark = (change: string | null) => change === 'added' ? 'A' : change === 'deleted' ? 'D' : change === 'modified' ? 'M' : ' ';
      // A staged deletion with a recreated worktree file is a deletion plus an untracked file.
      changes.push({ path, code: `${mark(staged)}${s === 0 ? ' ' : mark(unstaged)}`, staged, unstaged: s === 0 ? null : unstaged, untracked: false, ignored: false });
      if (s === 0 && w !== 0) changes.push({ path, code: '??', staged: null, unstaged: null, untracked: true, ignored: false });
    }
    if (changes.length > DIRECTORY_LIMITS.maxEntries || changes.reduce((sum, change) => sum + change.path.length, 0) > MAX_REPOSITORY_PATH_CHARACTERS) {
      throw new Error('Git status output exceeds 5,000 entries / 1,048,576 path characters; no partial status reported');
    }
    return {
      state: 'ready', branch: branch ?? undefined, head, changes,
      diagnostics: [
        'Read-only imported-byte snapshot; reimport to refresh. Editor changes are not repository changes.',
        'Content status only: filesystem executable-bit changes are unavailable. Renames appear as add/delete; global Git excludes and custom clean filters are not applied.',
      ],
    };
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 2048);
    return unavailable('unsupported', `Git metadata could not be evaluated: ${reason}. Index v2 and standalone SHA-1 repositories are supported; conflicts/other index formats are not.`);
  }
}
