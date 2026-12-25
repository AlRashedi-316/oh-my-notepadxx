import { validateWorkspacePath, type DirectoryWorkspace, type WorkspaceFile } from './directory-workspace';

/** Only raw paths/bytes and enumeration coverage belong in the Git worker message. */
export type RepositorySnapshot = Pick<DirectoryWorkspace, 'coverage' | 'directories'> & {
  files: Array<Pick<WorkspaceFile, 'path' | 'bytes'>>;
};

function fsError(code: string, path: string): Error & { code: string } {
  return Object.assign(new Error(`${code}: ${path}`), { code });
}

/** Exact promise FS surface used by isomorphic-git 1.43.1. Never touches disk. */
export function createRepositoryFs(workspace: Pick<RepositorySnapshot, 'files' | 'directories'>) {
  const files = new Map<string, Uint8Array>();
  const directories = new Map<string, Set<string>>([['/workspace', new Set()]]);
  function addParents(relative: string): void {
    const parts = relative.split('/');
    let parent = '/workspace';
    for (let i = 0; i < parts.length; i++) {
      directories.get(parent)!.add(parts[i]);
      parent += `/${parts[i]}`;
      if (i < parts.length - 1 && !directories.has(parent)) directories.set(parent, new Set());
    }
  }
  for (const path of workspace.directories) {
    validateWorkspacePath(path);
    addParents(path);
    if (!directories.has(`/workspace/${path}`)) directories.set(`/workspace/${path}`, new Set());
  }
  for (const file of workspace.files) {
    validateWorkspacePath(file.path);
    if (!file.bytes) throw new Error(`Repository bytes unavailable: ${file.path}`);
    if (files.has(`/workspace/${file.path}`)) throw new Error(`Duplicate repository path: ${file.path}`);
    addParents(file.path);
    files.set(`/workspace/${file.path}`, file.bytes);
  }
  for (const path of files.keys()) if (directories.has(path)) throw new Error(`File/directory collision: ${path}`);
  function pathOf(path: string): string {
    if (path === '/workspace' || path === '/workspace/' || path === '/workspace/.' || path === '.') return '/workspace';
    const relative = path.startsWith('/workspace/') ? path.slice(11) : path;
    validateWorkspacePath(relative);
    return `/workspace/${relative}`;
  }
  async function stat(path: string) {
    const key = pathOf(path);
    const bytes = files.get(key);
    const directory = directories.has(key);
    if (!bytes && !directory) throw fsError('ENOENT', path);
    // Synthetic metadata deliberately cannot hit Git's cached stat fast path.
    return {
      type: directory ? 'dir' : 'file', mode: directory ? 0o40755 : 0o100644,
      size: bytes?.length ?? 0, dev: 0, ino: 0, uid: 0, gid: 0,
      // Negative seconds cannot equal index uint32 timestamps in pinned normalizeStats.
      mtimeMs: -1000, ctimeMs: -1000, mtime: new Date(-1000), ctime: new Date(-1000),
      isDirectory: () => directory, isFile: () => !directory, isSymbolicLink: () => false,
    };
  }
  async function readonly(path: string): Promise<never> { throw fsError('EROFS', path); }
  return { promises: {
    async readFile(path: string, options?: string | { encoding?: string }) {
      const key = pathOf(path);
      const bytes = files.get(key);
      if (!bytes) throw fsError(directories.has(key) ? 'EISDIR' : 'ENOENT', path);
      const encoding = typeof options === 'string' ? options : options?.encoding;
      if (encoding && encoding !== 'utf8' && encoding !== 'utf-8') throw new Error(`Unsupported FS encoding: ${encoding}`);
      return encoding ? new TextDecoder().decode(bytes) : bytes.slice();
    },
    async readdir(path: string) {
      const key = pathOf(path);
      const children = directories.get(key);
      if (!children) throw fsError(files.has(key) ? 'ENOTDIR' : 'ENOENT', path);
      return [...children].sort();
    },
    stat, lstat: stat,
    async readlink(path: string): Promise<never> { throw fsError('EINVAL', path); },
    writeFile: readonly, mkdir: readonly, rmdir: readonly, unlink: readonly, symlink: readonly,
  } };
}
