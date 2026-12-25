import { describe, expect, it } from 'vitest';
import { importWorkspaceSources } from '@/lib/directory-workspace';
import { createRepositoryFs } from '@/lib/repository-fs';

describe('read-only repository Map FS', () => {
  it('implements real library read/stat/readdir without writes, escaping, or byte mutation', async () => {
    const bytes = new TextEncoder().encode('ref: refs/heads/main\n');
    const workspace = await importWorkspaceSources('x', 'zip', [{ path: '.git/HEAD', size: bytes.length, read: async () => bytes }], ['empty']);
    const fs = createRepositoryFs(workspace).promises;
    expect(await fs.readdir('/workspace')).toEqual(['.git', 'empty']);
    expect(await fs.readFile('/workspace/.git/HEAD', 'utf8')).toBe('ref: refs/heads/main\n');
    expect((await fs.stat('/workspace/empty')).isDirectory()).toBe(true);
    expect((await fs.lstat('/workspace/.git/HEAD')).size).toBe(bytes.length);
    const copy = await fs.readFile('/workspace/.git/HEAD') as Uint8Array;
    copy[0] = 0;
    expect(workspace.files[0].bytes?.[0]).toBe(114);
    await expect(fs.stat('/workspace/missing')).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.readdir('/workspace/.git/HEAD')).rejects.toMatchObject({ code: 'ENOTDIR' });
    await expect(fs.writeFile('/workspace/.git/index')).rejects.toMatchObject({ code: 'EROFS' });
    await expect(fs.readFile('/workspace/../secrets')).rejects.toThrow('Unsafe');
    await expect(fs.readFile('/etc/passwd')).rejects.toThrow('Unsafe');
  });
});
