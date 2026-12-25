import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { importRepositoryArchive } from '@/lib/repository-archive';

describe('production bounded fflate ZIP import', () => {
  it('preserves dotfiles, binary Git bytes, empty directories and strips a wrapper', async () => {
    const archive = zipSync({
      'repo/': new Uint8Array(), 'repo/empty/': new Uint8Array(),
      'repo/.git/HEAD': strToU8('ref: refs/heads/main\n'),
      'repo/.git/index': new Uint8Array([0, 1, 255]),
      'repo/a/main.ts': strToU8('const α = 1;'), 'repo/b/main.ts': strToU8('const β = 2;'),
    });
    const workspace = await importRepositoryArchive(archive);
    expect(workspace.name).toBe('repo');
    expect(workspace.coverage).toBe('complete');
    expect(workspace.directories).toEqual(['empty']);
    expect(workspace.files.map(file => file.path)).toEqual(['.git/HEAD', '.git/index', 'a/main.ts', 'b/main.ts']);
    expect(workspace.files[1].bytes).toEqual(new Uint8Array([0, 1, 255]));
  });
  it.each(['../evil', '/absolute', 'C:/drive', 'a\\b', 'a/../evil'])('rejects hostile archive path %s', async name => {
    await expect(importRepositoryArchive(zipSync({ [name]: strToU8('x') }))).rejects.toThrow();
  });
  it('rejects duplicate names before decoding', async () => {
    const archive = zipSync({ 'a.txt': strToU8('a'), 'b.txt': strToU8('b') }, { level: 0 });
    // Equal-length rename in both local and central headers creates a genuine duplicate ZIP.
    for (let i = 0; i < archive.length - 5; i++) {
      if (new TextDecoder().decode(archive.subarray(i, i + 5)) === 'b.txt') archive.set(strToU8('a.txt'), i);
    }
    await expect(importRepositoryArchive(archive)).rejects.toThrow('Duplicate');
  });
  it('rejects expansion bombs and total/file limits before allocating payloads', async () => {
    const bomb = zipSync({ 'bomb.txt': new Uint8Array(2 * 1024 * 1024).fill(65) }, { level: 9 });
    await expect(importRepositoryArchive(bomb)).rejects.toThrow('expansion');
    await expect(importRepositoryArchive(zipSync({ 'x': strToU8('abcd') }), 'x', { limits: { maxFileBytes: 3 } })).rejects.toThrow('expansion');
  });
  it('allows highly compressible 10 KB and 50 KB text files without triggering bomb error', async () => {
    const text10k = 'A'.repeat(10 * 1024);
    const archive10k = zipSync({ 'repeat10k.txt': strToU8(text10k) }, { level: 9 });
    const ws10k = await importRepositoryArchive(archive10k);
    expect(ws10k.files).toHaveLength(1);
    expect(ws10k.files[0].path).toBe('repeat10k.txt');
    expect(ws10k.files[0].size).toBe(10 * 1024);

    const text50k = 'B'.repeat(50 * 1024);
    const archive50k = zipSync({ 'repeat50k.txt': strToU8(text50k) }, { level: 9 });
    const ws50k = await importRepositoryArchive(archive50k);
    expect(ws50k.files).toHaveLength(1);
    expect(ws50k.files[0].path).toBe('repeat50k.txt');
    expect(ws50k.files[0].size).toBe(50 * 1024);
  });
  it('rejects a true expansion bomb (>1MB with >200x ratio)', async () => {
    const trueBomb = zipSync({ 'huge-bomb.txt': new Uint8Array(2 * 1024 * 1024).fill(65) }, { level: 9 });
    await expect(importRepositoryArchive(trueBomb)).rejects.toThrow('ZIP expansion limit exceeded');
  });
  it('rejects actual expansion even when both headers falsely declare a small payload', async () => {
    const bomb = zipSync({ 'x': new Uint8Array(100000).fill(65) }, { level: 9 });
    const view = new DataView(bomb.buffer);
    view.setUint32(22, 128, true);
    for (let i = 0; i < bomb.length - 46; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 24, 128, true);
    await expect(importRepositoryArchive(bomb)).rejects.toThrow('expansion');
  });
  it('rejects truncation, CRC corruption, local/central ambiguity, and symlinks', async () => {
    const archive = zipSync({ 'x.txt': strToU8('hello') }, { level: 0 });
    await expect(importRepositoryArchive(archive.subarray(0, archive.length - 5))).rejects.toThrow();
    const corrupt = archive.slice();
    corrupt[35] ^= 1;
    await expect(importRepositoryArchive(corrupt)).rejects.toThrow('CRC');
    const ambiguous = archive.slice();
    ambiguous[30] = 121;
    await expect(importRepositoryArchive(ambiguous)).rejects.toThrow('disagree');
    const symlink = archive.slice();
    const view = new DataView(symlink.buffer);
    for (let i = 0; i < symlink.length - 46; i++) if (view.getUint32(i, true) === 0x02014b50) view.setUint32(i + 38, 0o120777 << 16, true);
    await expect(importRepositoryArchive(symlink)).rejects.toThrow('symlinks');
  });
  it('aborts before decoding or publishing', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(importRepositoryArchive(zipSync({ 'a': strToU8('a') }), 'x', { signal: controller.signal })).rejects.toThrow();
  });
  it('does not strip .git from a metadata-only repository archive', async () => {
    const workspace = await importRepositoryArchive(zipSync({ '.git/HEAD': strToU8('ref: refs/heads/main\n') }));
    expect(workspace.files[0].path).toBe('.git/HEAD');
  });

  it('recognizes directory via POSIX mode bit 0o40000 even without trailing slash', async () => {
    const archive = zipSync({ 'repo/': new Uint8Array(), 'repo/folder': new Uint8Array() }, { level: 0 });
    const view = new DataView(archive.buffer);
    for (let i = 0; i < archive.length - 46; i++) {
      if (view.getUint32(i, true) === 0x02014b50) {
        const nameLen = view.getUint16(i + 28, true);
        const nameBytes = archive.subarray(i + 46, i + 46 + nameLen);
        const name = new TextDecoder().decode(nameBytes);
        if (name === 'repo/folder') {
          view.setUint32(i + 38, 0o40755 << 16, true);
        }
      }
    }
    const workspace = await importRepositoryArchive(archive);
    expect(workspace.directories).toContain('folder');
  });
});
