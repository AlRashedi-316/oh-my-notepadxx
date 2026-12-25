import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default async function globalSetup() {
  const root = resolve(import.meta.dirname, '../../..');

  // 1. Ensure primary production build (dist) exists
  const v1Dir = resolve(root, process.env.PWA_V1_DIR || 'dist');
  const v1Sw = resolve(v1Dir, 'sw.js');
  if (!existsSync(v1Sw)) {
    execFileSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit' });
  }

  // 2. Ensure secondary production build (dist-pwa-v2) exists and has a distinct sw.js
  const v2Dir = resolve(root, process.env.PWA_V2_DIR || 'dist-pwa-v2');
  const v2Sw = resolve(v2Dir, 'sw.js');
  if (!existsSync(v2Sw) || readFileSync(v1Sw, 'utf8') === readFileSync(v2Sw, 'utf8')) {
    execFileSync('npx', ['vite', 'build', '--outDir', v2Dir], { cwd: root, stdio: 'inherit' });
  }

  // 3. Ensure isolated directory-vcs prototype build (dist-vcs-prototype/dist) exists
  const vcsDir = resolve(root, process.env.DIRECTORY_VCS_PROTOTYPE_DIR || 'dist-vcs-prototype');
  const vcsDistIndex = resolve(vcsDir, 'dist/index.html');
  if (!existsSync(vcsDistIndex)) {
    mkdirSync(vcsDir, { recursive: true });
    writeFileSync(
      resolve(vcsDir, 'index.html'),
      `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Directory VCS Prototype</title>
  </head>
  <body>
    <button type="button" onclick="this.textContent='clicked'">UI response</button>
    <script type="module" src="./prototype.ts"></script>
  </body>
</html>
`,
    );
    writeFileSync(
      resolve(vcsDir, 'prototype.ts'),
      `import { restoreDirectoryWorkspace, type DirectoryWorkspace, type WorkspaceFile } from '../src/lib/directory-workspace';
import { createRepositoryStatusClient } from '../src/lib/repository-status-client';

const records: Array<{ url: string; terminated: boolean }> = [];
const NativeWorker = window.Worker;

class TrackedWorker extends NativeWorker {
  readonly #record: { url: string; terminated: boolean };
  constructor(scriptURL: string | URL, options?: WorkerOptions) {
    super(scriptURL, options);
    this.#record = { url: String(scriptURL), terminated: false };
    records.push(this.#record);
  }
  override terminate(): void {
    this.#record.terminated = true;
    super.terminate();
  }
}

window.Worker = TrackedWorker as typeof Worker;

const client = createRepositoryStatusClient();
let workspace: DirectoryWorkspace | undefined;
let baselineSizes = new Map<string, number>();
let hbTimer: ReturnType<typeof setInterval> | undefined;
let hbStart = 0;
let hbLast = 0;
let hbTicks = 0;
let hbMaxGap = 0;

window.repoPrototype = {
  records,
  async load() {
    records.length = 0;
    const response = await fetch('/fixture.json');
    const json = await response.text();
    workspace = await restoreDirectoryWorkspace(json);
    baselineSizes = new Map(workspace.files.map(file => [file.path, file.size]));
    return workspace.id;
  },
  async compute() {
    if (!workspace) throw new Error('Workspace not loaded');
    return client.compute(workspace);
  },
  edit() {
    if (!workspace) throw new Error('Workspace not loaded');
    workspace = {
      ...workspace,
      files: workspace.files.map(file =>
        file.state === 'text' ? { ...file, text: (file.text ?? '') + '\\n# edited' } : file,
      ),
    };
  },
  fresh() {
    if (!workspace) throw new Error('Workspace not loaded');
    workspace = { ...workspace, id: crypto.randomUUID() };
  },
  stop() {
    client.stop();
  },
  stress() {
    if (!workspace) throw new Error('Workspace not loaded');
    records.length = 0;
    const files: WorkspaceFile[] = [...workspace.files];
    const directories = [...workspace.directories];
    const targetEntries = 5000;
    const needed = targetEntries - (files.length + directories.length);
    const largeChunk = new Uint8Array(8 * 1024 * 1024);
    largeChunk.fill(65);
    const smallChunk = new Uint8Array([120, 10]);
    for (let i = 0; i < needed; i++) {
      const bytes = i < 13 ? largeChunk.slice() : smallChunk.slice();
      files.push({
        path: \`stress-file-\${String(i).padStart(4, '0')}.bin\`,
        size: bytes.byteLength,
        bytes,
        language: 'plaintext',
        state: 'binary',
      });
    }
    workspace = {
      ...workspace,
      id: crypto.randomUUID(),
      files,
    };
    const totalBytes = workspace.files.reduce((sum, file) => sum + (file.bytes?.byteLength ?? 0), 0);
    return {
      entries: workspace.files.length + workspace.directories.length,
      bytes: totalBytes,
    };
  },
  beginHeartbeat() {
    if (hbTimer) clearInterval(hbTimer);
    hbStart = performance.now();
    hbLast = hbStart;
    hbTicks = 0;
    hbMaxGap = 0;
    hbTimer = setInterval(() => {
      const now = performance.now();
      const gap = now - hbLast;
      if (gap > hbMaxGap) hbMaxGap = gap;
      hbLast = now;
      hbTicks++;
    }, 10);
  },
  heartbeat() {
    if (hbTimer) {
      clearInterval(hbTimer);
      hbTimer = undefined;
    }
    const now = performance.now();
    const gap = now - hbLast;
    if (gap > hbMaxGap) hbMaxGap = gap;
    return {
      ticks: hbTicks,
      maximumGap: hbMaxGap,
      duration: now - hbStart,
    };
  },
  byteIntegrity() {
    if (!workspace) return false;
    return workspace.files.every(
      file =>
        file.bytes instanceof Uint8Array &&
        file.bytes.byteLength === file.size &&
        baselineSizes.get(file.path) === file.bytes.byteLength,
    );
  },
};
`,
    );
    writeFileSync(
      resolve(vcsDir, 'vite.config.mjs'),
      `import { defineConfig } from 'vite';
import path from 'node:path';
import { createRequire } from 'node:module';

const root = ${JSON.stringify(root)};
const rootRequire = createRequire(path.resolve(root, 'package.json'));
const gitRequire = createRequire(rootRequire.resolve('isomorphic-git'));
const streamRequire = createRequire(gitRequire.resolve('readable-stream'));
const browserBuffer = streamRequire.resolve('buffer/');

export default defineConfig({
  root: ${JSON.stringify(vcsDir)},
  build: {
    outDir: ${JSON.stringify(resolve(vcsDir, 'dist'))},
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      '@': path.resolve(root, 'src'),
      buffer: browserBuffer,
    },
  },
});
`,
    );
    execFileSync('npx', ['vite', 'build', '-c', resolve(vcsDir, 'vite.config.mjs')], {
      cwd: root,
      stdio: 'inherit',
    });
  }
}
