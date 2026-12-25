/// <reference types="node" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createOutlineController, jsonOutline, markdownOutline, navigationTreeOutline, outlineMode, sourcePositions } from '@/lib/outline';
import type { OutlineNode, OutlineRequest, OutlineResult, OutlineWorkerRequest, OutlineWorkerResponse } from '@/lib/outline';

const request: OutlineRequest = { fileId: 1, fileName: 'example.tsx', language: 'typescript', content: 'const Café = () => <div />;' };
const node: OutlineNode = { name: 'Café', kind: 'function', start: { line: 1, column: 7 }, end: { line: 1, column: 26 }, children: [] };
afterEach(() => vi.useRealTimers());

describe('explicit grammar contract and positions', () => {
  it('selects JSX/TSX without inferring support from arbitrary filenames', () => {
    expect(outlineMode('typescript', 'Component.TSX')).toBe('tsx');
    expect(outlineMode('javascript', 'Component.jsx')).toBe('jsx');
    expect(outlineMode('typescript', 'Component.ts')).toBe('typescript');
    expect(outlineMode('python', 'script.py')).toBe('python');
    expect(outlineMode('rust', 'lib.rs')).toBe('rust');
    expect(outlineMode('go', 'main.go')).toBe('go');
    expect(outlineMode('cpp', 'main.cpp')).toBe('cpp');
    expect(outlineMode('java', 'App.java')).toBe('java');
    expect(outlineMode('ruby', 'fake.ts')).toBe('unsupported');
    expect(outlineMode('plaintext', 'fake.py')).toBe('unsupported');
  });
  it('uses one-based UTF-16 positions with CRLF and Unicode', () => {
    const source = '🐍 Café\r\n  méthode';
    expect(sourcePositions(source)(source.indexOf('méthode'))).toEqual({ line: 2, column: 3 });
    expect(sourcePositions(source)(2)).toEqual({ line: 1, column: 3 });
  });
  it('converts actual navigation shape, name spans and nested declarations', () => {
    const source = '// Fake\nclass Café { method() {} }';
    const result = navigationTreeOutline({ childItems: [{ text: 'Café', kind: 'class', spans: [{ start: 8, length: 26 }], nameSpan: { start: 14, length: 4 }, childItems: [{ text: 'method', kind: 'method', spans: [{ start: 21, length: 11 }], nameSpan: { start: 21, length: 6 } }] }] }, source);
    expect(result[0].start).toEqual({ line: 2, column: 7 });
    expect(result[0].children[0].name).toBe('method');
    expect(navigationTreeOutline(undefined, source)).toEqual([]);
    expect(navigationTreeOutline({ childItems: [{ spans: [{ start: -1, length: 4 }] }] }, source)).toEqual([]);
  });
  it('uses the shipped Monaco 0.54 worker and embedded TS 5.4.5 for real JSX/TSX/error fixtures', async () => {
    const path = createRequire(import.meta.url).resolve('monaco-editor/esm/vs/language/typescript/ts.worker.js');
    // Execute the shipped worker in a browser-like VM, not the dev TypeScript compiler.
    // Only its transport import/export is removed; its public worker implementation is intact.
    const source = readFileSync(path, 'utf8')
      .replace('import * as worker from "../../editor/editor.worker.start.js";', 'const worker = { start() {} };')
      .replace(/\nexport \{[\s\S]*?\n\};/, '');
    type Mirror = { uri: { toString: () => string }; version: number; getValue: () => string };
    const context: { self: object; proof?: { version: string; Worker: new (context: { getMirrorModels: () => Mirror[] }, options: object) => { getNavigationTree: (uri: string) => Promise<unknown> } } } = { self: {} };
    runInNewContext(source + '\nglobalThis.proof = { Worker: TypeScriptWorker, version: typescriptServices_exports.typescript.version };', context);
    expect(context.proof!.version).toBe('5.4.5');
    for (const [extension, content] of [
      ['tsx', 'export class Café { method() { return <span>🐍</span>; } }\nconst View = () => <div/>;\n// function Fake() {}\nconst text="class Fake {}";'],
      ['jsx', 'export function View() { const inner = () => <div/>; return inner(); }'],
      ['ts', 'class Outer { method() { function inner() {} } }\nfunction broken( {'],
    ]) {
      const uri = `file:///__outline_fixture.${extension}`;
      const worker = new context.proof!.Worker({ getMirrorModels: () => [{ uri: { toString: () => uri }, version: 1, getValue: () => content }] }, { compilerOptions: { allowJs: true, jsx: 1 }, extraLibs: {} });
      const nodes = navigationTreeOutline(await worker.getNavigationTree(uri), content);
      const flatten = (items: OutlineNode[]): string[] => items.flatMap((item) => [item.name, ...flatten(item.children)]);
      const names = flatten(nodes);
      expect(names).not.toContain('Fake');
      expect(names).toContain(extension === 'tsx' ? 'Café' : extension === 'jsx' ? 'View' : 'Outer');
      expect(names).toContain(extension === 'tsx' ? 'method' : 'inner');
    }
  });
});

describe('honest structural outlines', () => {
  it('nests ATX/setext headings and excludes fences/comments/strings', () => {
    const source = '# Café\r\n## Child ##\r\n```python\r\n# Fake\r\n```\r\n<!--\r\n# Hidden\r\n-->\r\nNext 🐍\r\n=======\r\n    # Indented\r\n"# string"';
    const result = markdownOutline(source);
    expect(result.map((item) => item.name)).toEqual(['Café', 'Next 🐍']);
    expect(result[0].children.map((item) => item.name)).toEqual(['Child']);
    expect(result[1].start.line).toBe(9);
  });
  it('handles longer fences and rejects heading-like prose', () => {
    expect(markdownOutline('~~~\n# fake\n~~~~\n#real\n# Real')).toHaveLength(1);
    expect(markdownOutline('```html\n<!--\n```\n# Visible')[0].name).toBe('Visible');
  });
  it('validates JSON and navigates escaped/Unicode keys, arrays, duplicate keys', () => {
    const source = '{\n  "🐍": {"quote\\"": [true, null, "class Fake:"]},\n  "x": 1, "x": 2\n}';
    const result = jsonOutline(source);
    expect(result.map((item) => item.name)).toEqual(['🐍', 'x', 'x']);
    expect(result[0].start).toEqual({ line: 2, column: 3 });
    expect(result[0].children[0].name).toBe('quote"');
    expect(result[0].children[0].children.map((item) => item.kind)).toEqual(['boolean', 'null', 'string']);
    expect(() => jsonOutline('{"unfinished":')).toThrow();
  });
  it('does not silently truncate large input or overflow deeply nested JSON', () => {
    expect(jsonOutline(JSON.stringify(Array.from({ length: 10000 }, (_, i) => i)))).toHaveLength(10000);
    expect(() => jsonOutline('['.repeat(130) + '0' + ']'.repeat(130))).toThrow('128');
  });
});

describe('generation-safe controller', () => {
  it('debounces latest content and rejects obsolete Monaco output after rapid file switches', async () => {
    vi.useFakeTimers();
    const results: OutlineResult[] = [];
    let complete!: (nodes: OutlineNode[]) => void;
    const syntax = vi.fn(() => new Promise<OutlineNode[]>((resolve) => { complete = resolve; }));
    const controller = createOutlineController((_request, result) => results.push(result), { syntax });
    controller.update(request);
    controller.update({ ...request, content: 'latest' });
    await vi.advanceTimersByTimeAsync(180);
    expect(syntax).toHaveBeenCalledTimes(1);
    expect(syntax.mock.calls[0]).toBeDefined();
    controller.update({ ...request, fileId: 2, language: 'ruby' });
    complete([node]);
    await Promise.resolve();
    expect(results.map((result) => result.status)).toEqual(['unsupported']);
    controller.dispose();
  });
  it('terminates obsolete worker parsing, ignores wrong generations, and disposes', async () => {
    vi.useFakeTimers();
    const results: OutlineResult[] = [];
    const ports: { postMessage: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn>; onmessage: ((event: MessageEvent<OutlineWorkerResponse>) => void) | null; onerror: ((event: ErrorEvent) => void) | null }[] = [];
    const factory = () => { const port = { postMessage: vi.fn<(message: OutlineWorkerRequest) => void>(), terminate: vi.fn(), onmessage: null, onerror: null }; ports.push(port); return port; };
    const controller = createOutlineController((_request, result) => results.push(result), { worker: factory });
    controller.update({ ...request, language: 'python' });
    await vi.advanceTimersByTimeAsync(180);
    const oldHandler = ports[0].onmessage!;
    controller.update({ ...request, fileId: 2, language: 'python', content: 'def new(): pass' });
    expect(ports[0].terminate).toHaveBeenCalledOnce();
    oldHandler({ data: { generation: 1, result: { status: 'ready', label: 'old', nodes: [node] } } } as MessageEvent<OutlineWorkerResponse>);
    await vi.advanceTimersByTimeAsync(180);
    const respond = (generation: number) => ports[1].onmessage!({ data: { generation, result: { status: 'ready', label: 'new', nodes: [node] } } } as MessageEvent<OutlineWorkerResponse>);
    respond(1);
    expect(results).toHaveLength(0);
    respond(2);
    expect(results).toHaveLength(1);
    controller.dispose();
    expect(ports[1].terminate).toHaveBeenCalledOnce();
    respond(2);
    expect(results).toHaveLength(1);
  });
  it('cancels debounce on unmount and reports actual parser failures', async () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const syntax = vi.fn(async () => { throw new Error('real failure'); });
    const controller = createOutlineController(publish, { syntax });
    controller.update(request);
    await vi.advanceTimersByTimeAsync(180);
    expect(publish.mock.calls[0][1]).toMatchObject({ status: 'error', message: 'real failure' });
    controller.update(request);
    controller.dispose();
    await vi.advanceTimersByTimeAsync(180);
    expect(syntax).toHaveBeenCalledTimes(1);
  });
});
