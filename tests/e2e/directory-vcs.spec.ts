import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { importWorkspaceSources, serializeDirectoryWorkspace, type WorkspaceSourceFile } from '../../src/lib/directory-workspace';
import type { LocalRepositoryStatus } from '../../src/lib/repository-status';

// Run only with an independently built temp prototype, never the shared App/dist/4173.
// DIRECTORY_VCS_PROTOTYPE_DIR supplies index.html, prototype.js and its built dist.
interface Heartbeat { ticks: number; maximumGap: number; duration: number }
declare global {
  interface Window {
    repoPrototype: {
      records: Array<{ url: string; terminated: boolean }>;
      load(): Promise<string>; compute(): Promise<LocalRepositoryStatus>;
      edit(): void; fresh(): void; stop(): void;
      stress(): { entries: number; bytes: number };
      beginHeartbeat(): void; heartbeat(): Heartbeat;
      byteIntegrity(): boolean;
    };
  }
}
let server: Server;
let origin: string;
let fixtureDirectory: string;
let prototypeDirectory: string;
let expected: string[];
let expectedHead: string;
let serialized: string;

test.beforeAll(async () => {
  const prototype = process.env.DIRECTORY_VCS_PROTOTYPE_DIR || resolve('dist-vcs-prototype');
  if (!prototype || !existsSync(join(prototype, 'dist/index.html'))) {
    test.skip(true, 'Requires isolated DIRECTORY_VCS_PROTOTYPE_DIR fixture');
    return;
  }
  prototypeDirectory = prototype;
  fixtureDirectory = mkdtempSync(join(prototype, 'browser-git-fixture-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: fixtureDirectory, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const put = (path: string, text: string) => writeFileSync(join(fixtureDirectory, path), text);
  // Commits/staging are confined to this owned external test fixture.
  git('init', '--initial-branch=main');
  git('config', 'user.name', 'Local browser fixture'); git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false'); git('config', 'index.version', '2');
  for (const name of ['staged.txt', 'unstaged.txt', 'both.txt', 'deleted.txt', 'staged-delete.txt']) put(name, 'original\n');
  put('.gitignore', 'ignored.txt\n');
  writeFileSync(join(fixtureDirectory, 'large.bin'), randomBytes(4 * 1024 * 1024));
  git('add', '.'); git('commit', '-m', 'browser baseline'); git('gc', '--prune=now');
  expect(readdirSync(join(fixtureDirectory, '.git/objects/pack')).some(name => name.endsWith('.pack'))).toBe(true);
  expectedHead = git('rev-parse', 'HEAD').trim();
  put('staged.txt', 'staged\n'); git('add', 'staged.txt');
  put('unstaged.txt', 'unstaged\n');
  put('both.txt', 'staged version\n'); git('add', 'both.txt'); put('both.txt', 'worktree version\n');
  put('added.txt', 'added\n'); git('add', 'added.txt');
  put('untracked.txt', 'untracked\n'); put('ignored.txt', 'ignored\n');
  rmSync(join(fixtureDirectory, 'deleted.txt')); git('rm', 'staged-delete.txt');
  expected = git('status', '--porcelain=v1', '--untracked-files=all', '--ignored', '--no-renames').split('\n').filter(Boolean).sort();
  const sources: WorkspaceSourceFile[] = [];
  const directories: string[] = [];
  function visit(prefix: string) {
    for (const entry of readdirSync(join(fixtureDirectory, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { directories.push(path); visit(path); }
      else {
        const bytes = new Uint8Array(readFileSync(join(fixtureDirectory, path)));
        sources.push({ path, size: bytes.length, read: async () => bytes });
      }
    }
  }
  visit('');
  serialized = serializeDirectoryWorkspace(await importWorkspaceSources('Browser packed fixture', 'native', sources, directories));
  const root = resolve(prototype, 'dist');
  server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (pathname === '/fixture.json') { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(serialized); return; }
    let path: string;
    try { path = resolve(root, `.${decodeURIComponent(pathname === '/' ? '/index.html' : pathname)}`); }
    catch { response.writeHead(400); response.end(); return; }
    if (!path.startsWith(`${root}${sep}`) || !existsSync(path)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'text/html', 'Cache-Control': 'no-store' });
    response.end(readFileSync(path));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Isolated test server did not bind');
  origin = `http://127.0.0.1:${address.port}`;
});
test.afterAll(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  if (fixtureDirectory) rmSync(fixtureDirectory, { recursive: true, force: true });
});

test('actual locally bundled worker matches packed Git and does not re-clone on ordinary text changes', async ({ page }) => {
  const errors: string[] = [];
  const outbound: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (!request.url().startsWith(origin) && !request.url().startsWith('data:')) outbound.push(request.url()); });
  await page.goto(origin);
  await page.waitForFunction(() => Boolean(window.repoPrototype));
  await page.evaluate(() => window.repoPrototype.load());
  const status = await page.evaluate(() => window.repoPrototype.compute());
  expect(status.state, status.diagnostics.join('\n')).toBe('ready');
  expect(status.head).toBe(expectedHead);
  expect(status.changes.map(change => `${change.code} ${change.path}`).sort()).toEqual(expected);
  const cached = await page.evaluate(async () => {
    for (let index = 0; index < 10; index++) { window.repoPrototype.edit(); await window.repoPrototype.compute(); }
    return window.repoPrototype.records;
  });
  expect(cached).toHaveLength(1);
  expect(cached[0].terminated).toBe(true);
  expect(await page.evaluate(() => window.repoPrototype.byteIntegrity())).toBe(true);
  expect(await page.evaluate(() => 'Buffer' in window)).toBe(false);
  expect(errors).toEqual([]); expect(outbound).toEqual([]);
  writeFileSync(join(prototypeDirectory, 'browser-packed-proof.json'), JSON.stringify({ browser: page.context().browser()?.version(), expected, actual: status.changes, workerRecords: cached, errors, outbound }, null, 2));
});

test('5,000-entry / 100+ MiB status computation leaves the browser heartbeat and button usable', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin); await page.waitForFunction(() => Boolean(window.repoPrototype));
  await page.evaluate(() => window.repoPrototype.load());
  const size = await page.evaluate(() => window.repoPrototype.stress());
  expect(size.entries).toBe(5000); expect(size.bytes).toBeGreaterThan(100 * 1024 * 1024);
  const work = page.evaluate(async () => {
    window.repoPrototype.beginHeartbeat();
    const status = await window.repoPrototype.compute();
    return { status, heartbeat: window.repoPrototype.heartbeat(), workers: window.repoPrototype.records };
  });
  await page.getByRole('button', { name: 'UI response' }).click();
  await expect(page.getByRole('button', { name: 'clicked' })).toBeVisible();
  const proof = await work;
  expect(proof.status.state, proof.status.diagnostics.join('\n')).toBe('ready');
  expect(proof.heartbeat.ticks).toBeGreaterThan(5);
  expect(proof.heartbeat.maximumGap).toBeLessThan(500);
  expect(proof.workers).toHaveLength(1); expect(proof.workers[0].terminated).toBe(true);
  expect(errors).toEqual([]);
  writeFileSync(join(prototypeDirectory, 'browser-large-proof.json'), JSON.stringify({ size, heartbeat: proof.heartbeat, state: proof.status.state, changes: proof.status.changes.length, workers: proof.workers, errors }, null, 2));
});

test('real busy worker times out, is terminated, and the next packed-fixture request succeeds', async ({ page }) => {
  await page.goto(origin); await page.waitForFunction(() => Boolean(window.repoPrototype));
  await page.evaluate(() => window.repoPrototype.load());
  const workerPattern = '**/repository-status.worker-*.js';
  // Fault injection replaces only this dedicated worker's entry, not production status computation.
  await page.route(workerPattern, route => route.fulfill({ contentType: 'text/javascript', body: 'while (true) {}' }));
  const pending = page.evaluate(async () => {
    window.repoPrototype.beginHeartbeat();
    const error = await window.repoPrototype.compute().then(() => 'UNEXPECTED SUCCESS', error => String(error));
    return { error, heartbeat: window.repoPrototype.heartbeat(), workers: window.repoPrototype.records };
  });
  await page.getByRole('button', { name: 'UI response' }).click();
  const failure = await pending;
  expect(failure.error).toContain('exceeded 15s'); expect(failure.error).toContain('No status was computed');
  expect(failure.heartbeat.ticks).toBeGreaterThan(100);
  expect(failure.heartbeat.maximumGap).toBeLessThan(500);
  expect(failure.workers[0].terminated).toBe(true);
  await page.unroute(workerPattern);
  const recovered = await page.evaluate(async () => { window.repoPrototype.stop(); return window.repoPrototype.compute(); });
  expect(recovered.state, recovered.diagnostics.join('\n')).toBe('ready');
  expect(recovered.changes.map(change => `${change.code} ${change.path}`).sort()).toEqual(expected);
  const workers = await page.evaluate(() => window.repoPrototype.records);
  expect(workers).toHaveLength(2); expect(workers.every(worker => worker.terminated)).toBe(true);
  writeFileSync(join(prototypeDirectory, 'browser-timeout-proof.json'), JSON.stringify({ failure, recoveredState: recovered.state, recoveredPorcelain: recovered.changes.map(change => `${change.code} ${change.path}`).sort(), expected, workers }, null, 2));
});
