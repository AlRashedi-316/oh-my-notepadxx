import { detectLanguage } from './languages';

export const DIRECTORY_LIMITS = {
  maxEntries: 5000, maxDepth: 64, maxFileBytes: 16 * 1024 * 1024,
  maxTotalBytes: 128 * 1024 * 1024, maxTextBytes: 2 * 1024 * 1024, concurrency: 4,
};
export type DirectoryLimits = typeof DIRECTORY_LIMITS;
export interface WorkspaceFile {
  path: string;
  size: number;
  bytes?: Uint8Array;
  text?: string;
  language: string;
  state: 'text' | 'binary' | 'too-large' | 'unreadable';
}
export interface WorkspaceDiagnostic { path: string; message: string }
export interface DirectoryWorkspace {
  id: string;
  name: string;
  source: 'native' | 'directory-input' | 'files' | 'zip';
  /** Only complete enumeration can prove an absent tracked file was deleted. */
  coverage: 'complete' | 'selection' | 'incomplete';
  directories: string[];
  files: WorkspaceFile[];
  diagnostics: WorkspaceDiagnostic[];
}
export interface DirectoryHandle {
  kind: 'directory'; name: string;
  values(): AsyncIterable<DirectoryHandle | { kind: 'file'; name: string; getFile(): Promise<File> }>;
}
export interface ImportOptions {
  signal?: AbortSignal;
  limits?: Partial<DirectoryLimits>;
  onProgress?: (read: number, total: number) => void;
}
export interface WorkspaceSourceFile { path: string; size: number; read(): Promise<Uint8Array> }

export function validateWorkspacePath(path: string): string {
  if (!path || path.length > 4096 || path.includes('\\') || Array.from(path).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) || path.startsWith('/') || /^[a-z]:/i.test(path)) {
    throw new Error(`Unsafe relative path: ${path}`);
  }
  const parts = path.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.length > 255) || parts.length > DIRECTORY_LIMITS.maxDepth) {
    throw new Error(`Unsafe relative path: ${path}`);
  }
  return path;
}

export function importLimits(options: ImportOptions = {}): DirectoryLimits {
  const limits = { ...DIRECTORY_LIMITS, ...options.limits };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > DIRECTORY_LIMITS[key as keyof DirectoryLimits]) {
      throw new Error(`Invalid import limit: ${key}`);
    }
  }
  return limits;
}

export function checkImportAbort(signal?: AbortSignal): void {
  signal?.throwIfAborted();
}

export function workspaceFile(path: string, bytes: Uint8Array, maxTextBytes = DIRECTORY_LIMITS.maxTextBytes): WorkspaceFile {
  const file: WorkspaceFile = { path, bytes, size: bytes.length, language: detectLanguage(path.split('/').at(-1)!) ?? 'plaintext', state: 'binary' };
  // Retain original bytes (including BOM/CRLF) independently of editable text.
  if (bytes.includes(0)) return file;
  if (bytes.length > maxTextBytes) return { ...file, state: 'too-large' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    for (const char of text) {
      const code = char.charCodeAt(0);
      if (code > 0 && code < 32 && ![9, 10, 12, 13].includes(code)) return file;
    }
    return { ...file, state: 'text', text };
  } catch { return file; }
}

function validateWorkspaceEntries(sources: ReadonlyArray<{ path: string }>, directories: readonly string[], limits: DirectoryLimits): void {
  if (sources.length + directories.length > limits.maxEntries) throw new Error('Too many directory entries');
  const paths = new Set<string>();
  for (const entry of [...sources.map(file => file.path), ...directories]) {
    validateWorkspacePath(entry);
    if (paths.has(entry)) throw new Error(`Duplicate path: ${entry}`);
    paths.add(entry);
  }
  const filePaths = new Set(sources.map(file => file.path));
  for (const path of paths) {
    const parts = path.split('/');
    if (parts.length > limits.maxDepth) throw new Error(`Path too deep: ${path}`);
    for (let i = 1; i < parts.length; i++) {
      if (filePaths.has(parts.slice(0, i).join('/'))) throw new Error(`File/directory collision: ${path}`);
    }
  }
}

export async function importWorkspaceSources(
  name: string, source: DirectoryWorkspace['source'], sources: WorkspaceSourceFile[],
  directories: string[] = [], options: ImportOptions = {},
  coverage: DirectoryWorkspace['coverage'] = 'complete', diagnostics: WorkspaceDiagnostic[] = [],
): Promise<DirectoryWorkspace> {
  const limits = importLimits(options);
  validateWorkspaceEntries(sources, directories, limits);
  const sorted = [...sources].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const files: WorkspaceFile[] = new Array(sorted.length);
  const accepted = new Set<string>();
  let reserved = 0;
  for (const file of sorted) {
    if (!Number.isSafeInteger(file.size) || file.size < 0) throw new Error(`Invalid size: ${file.path}`);
    if (file.size <= limits.maxFileBytes && reserved + file.size <= limits.maxTotalBytes) {
      reserved += file.size;
      accepted.add(file.path);
    }
  }
  let cursor = 0;
  let completed = 0;
  await Promise.all(Array.from({ length: Math.min(limits.concurrency, sorted.length) }, async () => {
    while (cursor < sorted.length) {
      checkImportAbort(options.signal);
      const index = cursor++;
      const file = sorted[index];
      try {
        if (!accepted.has(file.path)) throw new Error(`File or total byte limit exceeded (${limits.maxFileBytes} bytes/file, ${limits.maxTotalBytes} total); bytes not imported`);
        const bytes = await file.read();
        checkImportAbort(options.signal);
        if (bytes.length !== file.size) throw new Error('File changed while reading; reimport required');
        files[index] = workspaceFile(file.path, bytes, limits.maxTextBytes);
      } catch (error) {
        checkImportAbort(options.signal);
        files[index] = { path: file.path, size: file.size, language: 'plaintext', state: accepted.has(file.path) ? 'unreadable' : 'too-large' };
        diagnostics.push({ path: file.path, message: error instanceof Error ? error.message : String(error) });
      }
      options.onProgress?.(++completed, sorted.length);
      // Yield to browser input/paint even when sources are already in memory.
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }));
  return {
    id: crypto.randomUUID(), name, source, coverage: diagnostics.length ? 'incomplete' : coverage,
    directories: [...directories].sort(), files, diagnostics: [...diagnostics].sort((a, b) => a.path.localeCompare(b.path)),
  };
}

export async function importDirectoryHandle(handle: DirectoryHandle, options: ImportOptions = {}): Promise<DirectoryWorkspace> {
  const limits = importLimits(options);
  const sources: WorkspaceSourceFile[] = [];
  const directories: string[] = [];
  const diagnostics: WorkspaceDiagnostic[] = [];
  let count = 0;
  async function visit(folder: DirectoryHandle, prefix: string, depth: number): Promise<void> {
    if (depth > limits.maxDepth) { diagnostics.push({ path: prefix, message: 'Directory depth limit exceeded' }); return; }
    try {
      for await (const entry of folder.values()) {
        checkImportAbort(options.signal);
        if (++count > limits.maxEntries) throw new Error('Directory entry limit exceeded');
        const path = validateWorkspacePath(prefix ? `${prefix}/${entry.name}` : entry.name);
        if (entry.kind === 'directory') {
          directories.push(path);
          await visit(entry, path, depth + 1);
        } else {
          try {
            const file = await entry.getFile();
            sources.push({ path, size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()) });
          } catch (error) {
            diagnostics.push({ path, message: `Cannot access file: ${String(error)}` });
          }
        }
      }
    } catch (error) {
      checkImportAbort(options.signal);
      diagnostics.push({ path: prefix, message: `Incomplete directory: ${String(error)}` });
    }
  }
  await visit(handle, '', 0);
  return importWorkspaceSources(handle.name, 'native', sources, directories, options, 'complete', diagnostics);
}

/** File inputs cannot prove omitted dotfiles, empty folders, or deletions. Prefer ZIP for Git. */
export async function importDirectoryFiles(files: Iterable<File>, options: ImportOptions = {}): Promise<DirectoryWorkspace> {
  const list = Array.from(files);
  const isDirectory = list.some(file => Boolean(file.webkitRelativePath));
  const roots = new Set(list.map(file => (file.webkitRelativePath || '').split('/')[0]).filter(Boolean));
  if (isDirectory && (roots.size !== 1 || list.some(file => !file.webkitRelativePath))) throw new Error('Select one directory at a time');
  const sources = list.map(file => ({
    path: isDirectory ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name,
    size: file.size, read: async () => new Uint8Array(await file.arrayBuffer()),
  }));
  return importWorkspaceSources(isDirectory ? [...roots][0] : 'Selected files', isDirectory ? 'directory-input' : 'files', sources, [], options, 'selection');
}

export interface WorkspaceTreeNode { path: string; name: string; children?: WorkspaceTreeNode[]; file?: WorkspaceFile }
export function buildWorkspaceTree(workspace: DirectoryWorkspace, includeGit = false): WorkspaceTreeNode[] {
  const root: WorkspaceTreeNode = { path: '', name: workspace.name, children: [] };
  const nodes = new Map([['', root]]);
  function directory(path: string): WorkspaceTreeNode {
    const existing = nodes.get(path);
    if (existing) return existing;
    const parts = path.split('/');
    const name = parts.pop()!;
    const node: WorkspaceTreeNode = { path, name, children: [] };
    directory(parts.join('/')).children!.push(node);
    nodes.set(path, node);
    return node;
  }
  for (const path of workspace.directories) if (includeGit || !path.split('/').includes('.git')) directory(path);
  for (const file of workspace.files) {
    if (!includeGit && file.path.split('/').includes('.git')) continue;
    const parts = file.path.split('/');
    const name = parts.pop()!;
    directory(parts.join('/')).children!.push({ path: file.path, name, file });
  }
  function sort(node: WorkspaceTreeNode): void {
    node.children?.sort((a, b) => Number(Boolean(b.children)) - Number(Boolean(a.children)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    node.children?.forEach(sort);
  }
  sort(root);
  return root.children!;
}

/** JSON-safe backup payload; App owner must store this separately from editable tabs. */
export function serializeDirectoryWorkspace(workspace: DirectoryWorkspace): string {
  return JSON.stringify({ ...workspace, files: workspace.files.map(file => {
    const bytes = file.bytes;
    let binary = '';
    if (bytes) for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { path: file.path, size: file.size, language: file.language, state: file.state, bytes: bytes ? btoa(binary) : undefined };
  }) });
}

/** Strict by default: await this BEFORE any atomic database/UI replacement. */
export async function restoreDirectoryWorkspace(json: string, options: { strict?: boolean } = {}): Promise<DirectoryWorkspace> {
  if (json.length > DIRECTORY_LIMITS.maxTotalBytes * 2) throw new Error('Workspace backup exceeds size limit');
  const value = JSON.parse(json) as Omit<DirectoryWorkspace, 'files'> & { files: Array<Omit<WorkspaceFile, 'bytes'> & { bytes?: string }> };
  if (!value || typeof value.id !== 'string' || value.id.length > 256 || typeof value.name !== 'string' || value.name.length > 2048 ||
      !['native', 'directory-input', 'files', 'zip'].includes(value.source) ||
      !['complete', 'selection', 'incomplete'].includes(value.coverage) || !Array.isArray(value.files) ||
      !Array.isArray(value.directories) || !value.directories.every(path => typeof path === 'string') ||
      !Array.isArray(value.diagnostics) || value.diagnostics.length > DIRECTORY_LIMITS.maxEntries + DIRECTORY_LIMITS.maxDepth ||
      !value.diagnostics.every(item => item && typeof item.path === 'string' && typeof item.message === 'string' && item.message.length <= 8192)) {
    throw new Error('Invalid workspace backup');
  }
  const diagnostics = [...value.diagnostics];
  for (const file of value.files) {
    if (!file || typeof file.path !== 'string' || !Number.isSafeInteger(file.size) || file.size < 0 ||
        typeof file.language !== 'string' || file.language.length > 128 || !['text', 'binary', 'too-large', 'unreadable'].includes(file.state) ||
        (file.bytes !== undefined && typeof file.bytes !== 'string')) throw new Error('Invalid workspace file');
  }
  validateWorkspaceEntries(value.files, value.directories, DIRECTORY_LIMITS);
  if (options.strict !== false) {
    if (value.coverage !== 'incomplete' && diagnostics.length) throw new Error('Inconsistent workspace coverage/diagnostics');
    for (const diagnostic of diagnostics) if (diagnostic.path) validateWorkspacePath(diagnostic.path);
    const files: WorkspaceFile[] = [];
    let total = 0;
    for (const file of value.files) {
      if (file.bytes === undefined) {
        if (value.coverage !== 'incomplete' || !['unreadable', 'too-large'].includes(file.state) || !diagnostics.some(item => item.path === file.path)) {
          throw new Error(`Missing original bytes without import-failure metadata: ${file.path}`);
        }
        files.push({ path: file.path, size: file.size, state: file.state, language: file.language });
      } else {
        total += file.size;
        if (file.size > DIRECTORY_LIMITS.maxFileBytes || total > DIRECTORY_LIMITS.maxTotalBytes) throw new Error('Workspace decoded byte limit exceeded');
        const encoded = file.bytes;
        const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
        if (encoded.length !== Math.ceil(file.size / 3) * 4 || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded) || encoded.slice(0, encoded.length - padding).includes('=')) {
          throw new Error(`Invalid base64/declared byte size: ${file.path}`);
        }
        let binary: string;
        try { binary = atob(encoded); } catch { throw new Error(`Invalid base64: ${file.path}`); }
        if (binary.length !== file.size || btoa(binary) !== encoded) throw new Error(`Noncanonical base64/byte size mismatch: ${file.path}`);
        const decoded = workspaceFile(file.path, Uint8Array.from(binary, character => character.charCodeAt(0)));
        if (file.state !== decoded.state && file.state !== 'too-large') throw new Error(`Inconsistent imported file state: ${file.path}`);
        files.push(file.state === 'too-large' ? { ...decoded, state: 'too-large', text: undefined } : decoded);
      }
      // Validation remains bounded/yielding; no replacement can occur until all files pass.
      if (files.length % DIRECTORY_LIMITS.concurrency === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    return { id: value.id, name: value.name, source: value.source, coverage: value.coverage, directories: [...value.directories], files, diagnostics };
  }
  const sources = value.files.map(file => {
    return { path: file.path, size: file.size, read: async () => {
      if (file.bytes === undefined) throw new Error('Original bytes unavailable in backup');
      return Uint8Array.from(atob(file.bytes), character => character.charCodeAt(0));
    } };
  });
  const restored = await importWorkspaceSources(value.name, value.source, sources, value.directories, {}, value.coverage, diagnostics);
  return { ...restored, id: value.id };
}
