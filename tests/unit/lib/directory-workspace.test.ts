import { describe, expect, it } from 'vitest';
import {
  buildWorkspaceTree, importDirectoryFiles, importDirectoryHandle, importWorkspaceSources,
  restoreDirectoryWorkspace, serializeDirectoryWorkspace, validateWorkspacePath, workspaceFile,
  type DirectoryHandle,
} from '@/lib/directory-workspace';

const bytes = (text: string) => new TextEncoder().encode(text);
const source = (path: string, text = path) => ({ path, size: bytes(text).length, read: async () => bytes(text) });

describe('directory workspace production import', () => {
  it('preserves relative identity, original BOM/CRLF bytes, languages, and empty folders', async () => {
    const original = bytes('\ufeffhello\r\n');
    const workspace = await importWorkspaceSources('repo', 'native', [source('b/main.ts'), source('a/main.ts'), { path: 'bom.txt', size: original.length, read: async () => original }], ['empty']);
    expect(workspace.coverage).toBe('complete');
    expect(workspace.files.map(file => file.path)).toEqual(['a/main.ts', 'b/main.ts', 'bom.txt']);
    expect(workspace.files[0].language).toBe('typescript');
    expect(workspace.files[2].text).toBe('hello\r\n');
    expect(workspace.files[2].bytes).toEqual(original);
    expect(buildWorkspaceTree(workspace).map(node => node.name)).toEqual(['a', 'b', 'empty', 'bom.txt']);
  });
  it.each(['../x', '/x', 'C:/x', 'a\\x', 'a//x', './x', 'a/../x', 'a\u0000x'])('rejects unsafe paths: %s', path => {
    expect(() => validateWorkspacePath(path)).toThrow();
  });
  it('rejects duplicate paths and file/directory collisions', async () => {
    await expect(importWorkspaceSources('x', 'files', [source('same'), source('same')])).rejects.toThrow('Duplicate');
    await expect(importWorkspaceSources('x', 'files', [source('a'), source('a/b')])).rejects.toThrow('collision');
  });
  it('bounds reading concurrency and reports incomplete oversized, failed, changed files', async () => {
    let active = 0;
    let maximum = 0;
    const sources = Array.from({ length: 8 }, (_, i) => ({ path: `${i}.txt`, size: 1, read: async () => {
      maximum = Math.max(maximum, ++active);
      await new Promise(resolve => setTimeout(resolve, 2));
      active--;
      return bytes('x');
    } }));
    const workspace = await importWorkspaceSources('x', 'native', [
      ...sources,
      { path: 'large', size: 100, read: async () => { throw new Error('must not read'); } },
      { path: 'failed', size: 1, read: async () => { throw new Error('permission denied'); } },
      { path: 'changed', size: 1, read: async () => bytes('xx') },
    ], [], { limits: { concurrency: 2, maxFileBytes: 50 } });
    expect(maximum).toBe(2);
    expect(workspace.coverage).toBe('incomplete');
    expect(workspace.diagnostics).toHaveLength(3);
    expect(workspace.files.find(file => file.path === 'large')?.bytes).toBeUndefined();
  });
  it('retains binary bytes and large text without making them editable', () => {
    expect(workspaceFile('image', new Uint8Array([0, 255])).state).toBe('binary');
    expect(workspaceFile('invalid', new Uint8Array([255])).state).toBe('binary');
    const file = workspaceFile('large.txt', bytes('abc'), 2);
    expect(file.state).toBe('too-large');
    expect(file.bytes).toEqual(bytes('abc'));
    expect(file.text).toBeUndefined();
  });
  it('aborts without publishing a snapshot', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(importWorkspaceSources('x', 'files', [source('x')], [], { signal: controller.signal })).rejects.toThrow();
  });
  it('native enumeration preserves empty folders and reports permission failures', async () => {
    const folder: DirectoryHandle = { name: 'root', kind: 'directory', async *values() {
      yield { kind: 'directory', name: 'empty', values: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => ({ done: true, value: undefined }) }) }) };
      yield { kind: 'file', name: 'ok.txt', getFile: async () => new File(['ok'], 'ok.txt') };
      yield { kind: 'directory', name: 'denied', values: () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw new Error('permission denied'); } }) }) };
    } };
    const workspace = await importDirectoryHandle(folder);
    expect(workspace.directories).toEqual(['denied', 'empty']);
    expect(workspace.files[0].text).toBe('ok');
    expect(workspace.coverage).toBe('incomplete');
  });
  it('folder and multifile fallback remain nonauthoritative selections', async () => {
    const file = new File(['x'], 'same.txt');
    Object.defineProperty(file, 'webkitRelativePath', { value: 'root/nested/same.txt' });
    const workspace = await importDirectoryFiles([file]);
    expect(workspace.name).toBe('root');
    expect(workspace.files[0].path).toBe('nested/same.txt');
    expect(workspace.coverage).toBe('selection');
    const plain = new File(['x'], 'plain.txt');
    Object.defineProperty(plain, 'webkitRelativePath', { value: '' });
    expect((await importDirectoryFiles([plain])).source).toBe('files');
  });
  it('JSON backup roundtrip preserves snapshot bytes, identity, coverage, and empty folders', async () => {
    const workspace = await importWorkspaceSources('repo', 'zip', [source('.git/HEAD', 'ref: refs/heads/main\n'), source('a.txt', 'α\r\n')], ['empty']);
    const restored = await restoreDirectoryWorkspace(serializeDirectoryWorkspace(workspace));
    expect(restored).toEqual(workspace);
    expect(buildWorkspaceTree(restored).map(node => node.name)).toEqual(['empty', 'a.txt']);
  });
  it('rejects malformed backups without accepting forged complete byte coverage', async () => {
    await expect(restoreDirectoryWorkspace('{"files":[]}')).rejects.toThrow('Invalid');
    const workspace = await importWorkspaceSources('repo', 'zip', [source('a.txt')]);
    const value = JSON.parse(serializeDirectoryWorkspace(workspace));
    delete value.files[0].bytes;
    await expect(restoreDirectoryWorkspace(JSON.stringify(value))).rejects.toThrow('Missing original bytes');
    expect((await restoreDirectoryWorkspace(JSON.stringify(value), { strict: false })).coverage).toBe('incomplete');
  });
  it.each(['@@@=', 'eA', 'e===', 'eB==', 'eA==\n'])('strict restore rejects corrupt/noncanonical base64 %s before replacement', async bytes => {
    const workspace = await importWorkspaceSources('repo', 'zip', [source('a.txt', 'x')]);
    const value = JSON.parse(serializeDirectoryWorkspace(workspace));
    value.files[0].bytes = bytes;
    let replaced = false;
    await expect(restoreDirectoryWorkspace(JSON.stringify(value)).then(() => { replaced = true; })).rejects.toThrow();
    expect(replaced).toBe(false);
  });
  it('strict restore retains legitimate unreadable/oversized imports and diagnostics', async () => {
    const workspace = await importWorkspaceSources('repo', 'native', [
      { path: 'denied', size: 1, read: async () => { throw new Error('denied'); } },
      { path: 'oversized', size: 17 * 1024 * 1024, read: async () => { throw new Error('must not read'); } },
    ]);
    expect(workspace.coverage).toBe('incomplete');
    expect(await restoreDirectoryWorkspace(serializeDirectoryWorkspace(workspace))).toEqual(workspace);
  });
  it('strict restore rejects forged sizes, duplicate paths, and contradictory completeness', async () => {
    const workspace = await importWorkspaceSources('repo', 'zip', [source('a.txt', 'x')]);
    const value = JSON.parse(serializeDirectoryWorkspace(workspace));
    value.files[0].size = 2;
    await expect(restoreDirectoryWorkspace(JSON.stringify(value))).rejects.toThrow('size');
    value.files[0].size = 1;
    value.files.push({ ...value.files[0] });
    await expect(restoreDirectoryWorkspace(JSON.stringify(value))).rejects.toThrow('Duplicate');
    value.files.pop();
    value.diagnostics.push({ path: 'denied', message: 'inaccessible directory' });
    await expect(restoreDirectoryWorkspace(JSON.stringify(value))).rejects.toThrow('coverage');
  });
});
