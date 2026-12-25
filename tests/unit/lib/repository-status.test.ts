import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { importWorkspaceSources, type DirectoryWorkspace, type WorkspaceSourceFile } from '@/lib/directory-workspace';
import { importRepositoryArchive } from '@/lib/repository-archive';
import gitEngine from 'isomorphic-git';
import { computeRepositoryStatus as computeProductionRepositoryStatus } from '@/lib/repository-status';

const computeRepositoryStatus = (workspace: DirectoryWorkspace) => computeProductionRepositoryStatus(workspace, gitEngine);

// Genuine local Git fixtures. Git executable and pinned package resolution are test prerequisites.
const ownedFixtures: string[] = [];
afterEach(() => { for (const directory of ownedFixtures.splice(0)) rmSync(directory, { recursive: true, force: true }); });
function fixture(): { directory: string; git: (...args: string[]) => string; put: (path: string, text: string) => void } {
  const directory = mkdtempSync(join(process.env.REPOSITORY_FIXTURE_ROOT ?? tmpdir(), 'notepad-git-'));
  ownedFixtures.push(directory);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (path: string, text: string) => writeFileSync(join(directory, path), text);
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Local fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  git('config', 'index.version', '2');
  return { directory, git, put };
}
function fixtureSources(directory: string): WorkspaceSourceFile[] {
  const result: WorkspaceSourceFile[] = [];
  function visit(prefix: string) {
    for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(path);
      else {
        const bytes = new Uint8Array(readFileSync(join(directory, path)));
        result.push({ path, size: bytes.length, read: async () => bytes });
      }
    }
  }
  visit('');
  return result;
}
async function importFixture(directory: string): Promise<DirectoryWorkspace> {
  return importWorkspaceSources('fixture', 'native', fixtureSources(directory));
}
function normalizedPorcelain(text: string): string[] {
  return text.split('\n').filter(Boolean).sort();
}

describe('actual isomorphic-git HEAD/index/worktree status against local git', { timeout: 30000 }, () => {
  it.each([false, true])('matches staged, unstaged, both, untracked, deleted and ignored (packed=%s)', async packed => {
    const { directory, git, put } = fixture();
    for (const name of ['staged.txt', 'unstaged.txt', 'both.txt', 'deleted.txt', 'staged-delete.txt', 'same.txt']) put(name, 'original\n');
    put('.gitignore', 'ignored.txt\ncache/\n');
    git('add', '.');
    git('commit', '-m', 'fixture baseline');
    if (packed) {
      git('gc', '--prune=now');
      expect(readdirSync(join(directory, '.git/objects/pack')).some(name => name.endsWith('.pack'))).toBe(true);
    }
    put('staged.txt', 'staged\n');
    git('add', 'staged.txt');
    put('unstaged.txt', 'unstaged\n');
    put('both.txt', 'staged version\n');
    git('add', 'both.txt');
    put('both.txt', 'worktree version\n');
    put('added.txt', 'new staged\n');
    git('add', 'added.txt');
    put('untracked.txt', 'untracked\n');
    put('ignored.txt', 'ignored\n');
    writeFileSync(join(directory, '.git/info/exclude'), 'local-excluded.txt\n');
    put('local-excluded.txt', 'ignored by repository metadata\n');
    mkdirSync(join(directory, 'cache'));
    put('cache/nested.txt', 'ignored nested\n');
    rmSync(join(directory, 'deleted.txt'));
    git('rm', 'staged-delete.txt');
    const expected = normalizedPorcelain(git('status', '--porcelain=v1', '--untracked-files=all', '--ignored', '--no-renames'));
    const workspace = await importFixture(directory);
    const originalIndex = workspace.files.find(file => file.path === '.git/index')!.bytes!.slice();
    const status = await computeRepositoryStatus(workspace);
    expect(status.state, status.diagnostics.join('\n')).toBe('ready');
    expect(status.branch).toBe('main');
    expect(status.head).toBe(git('rev-parse', 'HEAD').trim());
    const actual = status.changes.map(change => `${change.code} ${change.path}`).sort();
    expect(actual).toEqual(expected);
    expect(workspace.files.find(file => file.path === '.git/index')!.bytes).toEqual(originalIndex);
    if (process.env.REPOSITORY_FIXTURE_REPORT_DIR) {
      writeFileSync(join(process.env.REPOSITORY_FIXTURE_REPORT_DIR, `fixture-${packed ? 'packed' : 'loose'}.json`), JSON.stringify({
        gitVersion: git('--version').trim(), library: 'isomorphic-git 1.43.1',
        command: 'git status --porcelain=v1 --untracked-files=all --ignored --no-renames',
        packed, branch: status.branch, head: status.head,
        expectedPorcelain: expected, actualPorcelain: actual, indexBytesUnchanged: true,
      }, null, 2));
    }
    expect(status.changes.find(change => change.path === 'both.txt')?.code).toBe('MM');
    // Editable text can change independently without touching repository byte status.
    workspace.files.find(file => file.path === 'same.txt')!.text = 'editor-only edit';
    expect((await computeRepositoryStatus(workspace)).changes).toEqual(status.changes);
    if (packed) {
      const zipped = zipSync(Object.fromEntries(workspace.files.map(file => [`repo/${file.path}`, file.bytes!])));
      const importedZip = await importRepositoryArchive(zipped);
      const zipStatus = await computeRepositoryStatus(importedZip);
      expect(zipStatus.changes).toEqual(status.changes);
    }
  }, 30000);

  it('handles unborn branches, detached HEAD and recreated staged deletions', async () => {
    const { directory, git, put } = fixture();
    put('new.txt', 'staged before first commit\n');
    git('add', 'new.txt');
    let status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state, status.diagnostics.join('\n')).toBe('ready');
    expect(status.head).toBeUndefined();
    expect(status.changes.map(change => `${change.code} ${change.path}`)).toEqual(normalizedPorcelain(git('status', '--porcelain=v1', '--untracked-files=all', '--no-renames')));
    git('commit', '-m', 'initial');
    git('checkout', '--detach');
    git('rm', 'new.txt');
    put('new.txt', 'recreated\n');
    status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('ready');
    expect(status.branch).toBeUndefined();
    expect(status.changes.map(change => `${change.code} ${change.path}`).sort()).toEqual(normalizedPorcelain(git('status', '--porcelain=v1', '--untracked-files=all', '--no-renames')));
  });

  it('never treats omitted bytes or nonauthoritative selections as deletions', async () => {
    const { directory, git, put } = fixture();
    put('tracked.txt', 'tracked');
    git('add', '.'); git('commit', '-m', 'baseline');
    const workspace = await importFixture(directory);
    workspace.coverage = 'selection';
    workspace.files = workspace.files.filter(file => file.path !== 'tracked.txt');
    const status = await computeRepositoryStatus(workspace);
    expect(status.state).toBe('incomplete');
    expect(status.changes).toEqual([]);
  });
  it('hashes bytes even when Git index stat cache is all zero', async () => {
    const { directory, git, put } = fixture();
    put('file.txt', 'original nonempty content\n');
    git('add', '.'); git('commit', '-m', 'baseline');
    git('read-tree', '--empty');
    git('read-tree', 'HEAD');
    put('file.txt', '');
    const status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state, status.diagnostics.join('\n')).toBe('ready');
    expect(status.changes.map(change => `${change.code} ${change.path}`).sort()).toEqual(normalizedPorcelain(git('status', '--porcelain=v1', '--no-renames')));
    expect(status.changes[0].code).toBe(' M');
  });

  it('reports missing metadata and linked worktrees without invented status', async () => {
    const workspace = await importWorkspaceSources('plain', 'zip', []);
    expect((await computeRepositoryStatus(workspace)).state).toBe('unavailable');
    workspace.files = [{ path: '.git', bytes: new TextEncoder().encode('gitdir: elsewhere'), size: 17, language: 'plaintext', state: 'text' }];
    expect((await computeRepositoryStatus(workspace)).state).toBe('unsupported');
  });
  it('fails closed on oversized HEAD branch metadata and bounds diagnostics', async () => {
    const { directory } = fixture();
    writeFileSync(join(directory, '.git/HEAD'), `ref: refs/heads/${'x'.repeat(5000)}\n`);
    const status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('unsupported');
    expect(status.branch).toBeUndefined();
    expect(status.changes).toEqual([]);
    expect(status.diagnostics[0].length).toBeLessThan(2400);
  });
  it('bounds hidden index paths using a genuine Git-generated index rather than rendering unbounded deletions', async () => {
    const { directory, git, put } = fixture();
    put('seed.txt', 'seed\n');
    const oid = git('hash-object', '-w', 'seed.txt').trim();
    const indexInfo = Array.from({ length: 5001 }, (_, index) => `100644 ${oid}\tentry-${index}.txt\n`).join('');
    execFileSync('git', ['update-index', '--index-info'], { cwd: directory, input: indexInfo, stdio: ['pipe', 'pipe', 'pipe'] });
    const workspace = await importFixture(directory);
    expect(workspace.files.length).toBeLessThan(5000);
    const status = await computeRepositoryStatus(workspace);
    expect(status.state).toBe('unsupported');
    expect(status.changes).toEqual([]);
    expect(status.diagnostics.join(' ')).toContain('traversal exceeds');
  });

  it('rejects unsupported index v4 through the actual library', async () => {
    const { directory, git, put } = fixture();
    put('file.txt', 'x');
    git('add', '.'); git('commit', '-m', 'baseline');
    git('update-index', '--index-version=4');
    const status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('unsupported');
    expect(status.diagnostics.join(' ')).toContain('Unsupported dircache version: 4');
    expect(status.changes).toEqual([]);
  });

  it('reports custom attributes and unavailable excludes as unsupported, not false changes', async () => {
    const { directory, git, put } = fixture();
    put('file.txt', 'x'); git('add', '.'); git('commit', '-m', 'baseline');
    put('.gitattributes', '*.txt filter=custom\n');
    let status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('unsupported');
    expect(status.changes).toEqual([]);
    rmSync(join(directory, '.gitattributes'));
    git('config', 'core.excludesfile', '/outside/import/excludes');
    status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('unsupported');
    expect(status.changes).toEqual([]);
  });

  it('rejects conflicted indexes rather than fabricating staged markers', async () => {
    const { directory, git, put } = fixture();
    put('conflict.txt', 'base\n'); git('add', '.'); git('commit', '-m', 'base');
    git('checkout', '-b', 'other');
    put('conflict.txt', 'other\n'); git('add', '.'); git('commit', '-m', 'other');
    git('checkout', 'main');
    put('conflict.txt', 'main\n'); git('add', '.'); git('commit', '-m', 'main');
    expect(() => git('merge', 'other')).toThrow();
    // Even without merge markers, detect real conflict stages using the pinned library parser.
    rmSync(join(directory, '.git/MERGE_HEAD'));
    const status = await computeRepositoryStatus(await importFixture(directory));
    expect(status.state).toBe('unsupported');
    expect(status.changes).toEqual([]);
  });
});
