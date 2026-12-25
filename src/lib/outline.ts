/** Isolated outlines. No workspace models, saved baselines or pane state are mutated. */
import type { AssetDiagnosticState } from './offline-manager';
import type { AssetLoadClassification } from './preload-helper';

export interface OutlinePosition {
  line: number;
  column: number;
}

export interface OutlineNode {
  name: string;
  kind: string;
  start: OutlinePosition;
  end: OutlinePosition;
  children: OutlineNode[];
}

export interface OutlineRequest {
  fileId: number | string;
  fileName: string;
  language: string;
  content: string;
}

export interface OutlineResult {
  status: 'ready' | 'unsupported' | 'error';
  label: string;
  nodes: OutlineNode[];
  message?: string;
  diagnosticState?: AssetDiagnosticState | AssetLoadClassification;
  diagnosticReason?: string;
}

export type OutlineMode = 'javascript' | 'typescript' | 'jsx' | 'tsx' | 'python' | 'go' | 'rust' | 'cpp' | 'java' | 'markdown' | 'json' | 'unsupported';

export function outlineMode(language: string, fileName: string): OutlineMode {
  const lang = language.toLowerCase();
  if (lang === 'javascript' || lang === 'jsx') return /\.jsx$/i.test(fileName) || lang === 'jsx' ? 'jsx' : 'javascript';
  if (lang === 'typescript' || lang === 'tsx') return /\.tsx$/i.test(fileName) || lang === 'tsx' ? 'tsx' : 'typescript';
  if (lang === 'python' || lang === 'markdown' || lang === 'json') return lang;
  if (lang === 'go' || lang === 'golang' || /\.go$/i.test(fileName)) return 'go';
  if (lang === 'rust' || lang === 'rs' || /\.rs$/i.test(fileName)) return 'rust';
  if (lang === 'cpp' || lang === 'c++' || /\.cpp$|\.cc$|\.cxx$|\.hpp$|\.h$/i.test(fileName)) return 'cpp';
  if (lang === 'java' || /\.java$/i.test(fileName)) return 'java';
  return 'unsupported';
}

export function outlineLabel(mode: OutlineMode): string {
  if (mode === 'markdown') return 'Markdown headings · structural (not AST)';
  if (mode === 'json') return 'JSON structure · structural (not AST)';
  if (mode === 'python') return 'Python syntax · Tree-sitter AST';
  if (mode === 'go') return 'Go syntax · Tree-sitter AST';
  if (mode === 'rust') return 'Rust syntax · Tree-sitter AST';
  if (mode === 'cpp') return 'C++ syntax · Tree-sitter AST';
  if (mode === 'java') return 'Java syntax · Tree-sitter AST';
  if (mode === 'unsupported') return 'Outline unavailable';
  return `${mode.toUpperCase()} syntax · Monaco AST (TypeScript 5.4.5)`;
}

export function sourcePositions(content: string): (offset: number) => OutlinePosition {
  const starts = [0];
  for (let i = 0; i < content.length; i++) if (content[i] === '\n') starts.push(i + 1);
  return (offset) => {
    const bounded = Math.max(0, Math.min(content.length, offset));
    let low = 0;
    let high = starts.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid] <= bounded) low = mid;
      else high = mid;
    }
    return { line: low + 1, column: bounded - starts[low] + 1 };
  };
}

/** Monaco exposes NavigationTree as any: validate it rather than importing dev TS types. */
export function navigationTreeOutline(tree: unknown, content: string): OutlineNode[] {
  const position = sourcePositions(content);
  const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
  const span = (value: unknown): value is { start: number; length: number } => record(value)
    && Number.isSafeInteger(value.start) && Number.isSafeInteger(value.length)
    && (value.start as number) >= 0 && (value.length as number) >= 0;
  const convert = (value: unknown): OutlineNode[] => {
    if (!record(value)) return [];
    const children = Array.isArray(value.childItems) ? value.childItems.flatMap(convert) : [];
    const spans = Array.isArray(value.spans) ? value.spans.filter(span) : [];
    if (typeof value.text !== 'string' || typeof value.kind !== 'string' || spans.length === 0) return children;
    const start = span(value.nameSpan) ? value.nameSpan.start : spans[0].start;
    const end = Math.max(...spans.map((item) => item.start + item.length));
    return [{ name: value.text, kind: value.kind, start: position(start), end: position(end), children }];
  };
  return record(tree) && Array.isArray(tree.childItems) ? tree.childItems.flatMap(convert) : [];
}

/** Native heading structure only; fenced code and HTML comments cannot invent headings. */
export function markdownOutline(content: string): OutlineNode[] {
  const nodes: OutlineNode[] = [];
  const stack: { level: number; node: OutlineNode }[] = [];
  const lines = content.split(/\r?\n/);
  let fence: { character: string; length: number } | undefined;
  let comment = false;
  let previous: { text: string; line: number } | undefined;
  for (let index = 0; index < lines.length; index++) {
    let text = lines[index];
    if (fence) {
      const closing = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text);
      if (closing && closing[1][0] === fence.character && closing[1].length >= fence.length) fence = undefined;
      previous = undefined;
      continue;
    }
    // Strip only comment spans, retaining headings outside a closed comment.
    let visible = '';
    while (text.length) {
      const marker = text.indexOf(comment ? '-->' : '<!--');
      if (marker < 0) { if (!comment) visible += text; break; }
      if (!comment) visible += text.slice(0, marker);
      text = text.slice(marker + (comment ? 3 : 4));
      comment = !comment;
    }
    text = visible;
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text);
    if (delimiter) { fence = { character: delimiter[1][0], length: delimiter[1].length }; previous = undefined; continue; }
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?)|[ \t]*)$/.exec(text);
    const setext = previous && /^ {0,3}(=+|-+)[ \t]*$/.exec(text);
    const level = atx ? atx[1].length : setext ? (setext[1][0] === '=' ? 1 : 2) : 0;
    if (level) {
      const line = atx ? index + 1 : previous!.line;
      const name = atx ? (atx[2] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim() : previous!.text.trim();
      const node: OutlineNode = { name: name || '(empty heading)', kind: `heading ${level}`, start: { line, column: 1 }, end: { line: index + 1, column: lines[index].length + 1 }, children: [] };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      (stack.length ? stack[stack.length - 1].node.children : nodes).push(node);
      stack.push({ level, node });
      previous = undefined;
    } else {
      // shortcut: heading outline only (no full Markdown AST parser; no list/setext block inference), upgrade if users require full block-level AST token outline
      previous = text.trim() && !/^ {4}|^\t|^ {0,3}(?:>|[-+*] |\d+[.)] )/.test(text) ? { text, line: index + 1 } : undefined;
    }
  }
  return nodes;
}

/** JSON.parse validates syntax; this token walk retains exact key positions and duplicate keys. */
export function jsonOutline(content: string): OutlineNode[] {
  JSON.parse(content);
  const position = sourcePositions(content);
  let index = 0;
  const whitespace = () => { while (/\s/.test(content[index] ?? '') && index < content.length) index++; };
  const string = () => {
    const start = index++;
    while (index < content.length) {
      if (content[index++] === '\\') index++;
      else if (content[index - 1] === '"') break;
    }
    return JSON.parse(content.slice(start, index)) as string;
  };
  const value = (name: string, start: number, depth: number): OutlineNode => {
    if (depth > 128) throw new Error('JSON outline nesting exceeds 128 levels.');
    whitespace();
    const token = content[index];
    const kind = token === '{' ? 'object' : token === '[' ? 'array' : token === '"' ? 'string' : content.startsWith('null', index) ? 'null' : /[tf]/.test(token) ? 'boolean' : 'number';
    const children: OutlineNode[] = [];
    if (token === '{' || token === '[') {
      index++;
      whitespace();
      let item = 0;
      while (content[index] !== (token === '{' ? '}' : ']')) {
        const childStart = index;
        let childName = `[${item++}]`;
        if (token === '{') { childName = string(); whitespace(); index++; }
        children.push(value(childName, childStart, depth + 1));
        whitespace();
        if (content[index] !== ',') break;
        index++;
        whitespace();
      }
      index++;
    } else if (token === '"') string();
    else { while (index < content.length && !/[\s,}\]]/.test(content[index])) index++; }
    return { name, kind, start: position(start), end: position(index), children };
  };
  whitespace();
  const root = value('(root)', index, 0);
  return root.kind === 'object' || root.kind === 'array' ? root.children : [root];
}

export interface OutlineWorkerRequest { generation: number; mode: 'python' | 'go' | 'rust' | 'cpp' | 'java' | 'markdown' | 'json'; content: string }
export interface OutlineWorkerResponse { generation: number; result: OutlineResult }

interface WorkerPort {
  postMessage(message: OutlineWorkerRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<OutlineWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export interface OutlineDependencies {
  worker?: () => WorkerPort;
  syntax?: (request: OutlineRequest, mode: OutlineMode, isCurrent: () => boolean) => Promise<OutlineNode[]>;
  debounceMs?: number;
}

/** One controller per mounted panel. Every edit invalidates pending/in-flight output immediately. */
export function createOutlineController(onResult: (request: OutlineRequest, result: OutlineResult) => void, dependencies: OutlineDependencies = {}) {
  let generation = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let worker: WorkerPort | undefined;
  let busy = false;
  const stopWorker = () => { worker?.terminate(); worker = undefined; busy = false; };
  return {
    update(request: OutlineRequest) {
      if (disposed) return;
      const current = ++generation;
      clearTimeout(timer);
      // Terminate obsolete blocking parses rather than queueing behind a large old document.
      if (busy) stopWorker();
      const mode = outlineMode(request.language, request.fileName);
      const label = outlineLabel(mode);
      const isCurrent = () => !disposed && generation === current;
      const publish = (result: OutlineResult) => { if (isCurrent()) onResult(request, result); };
      if (mode === 'unsupported') {
        publish({ status: 'unsupported', label, nodes: [], message: `No syntax outline for ${request.language}. Supported AST: JavaScript/JSX, TypeScript/TSX, Python, Go, Rust, C++, Java. Structural: Markdown, JSON.` });
        return;
      }
      timer = setTimeout(() => {
        if (!isCurrent()) return;
        if (mode === 'python' || mode === 'go' || mode === 'rust' || mode === 'cpp' || mode === 'java' || mode === 'markdown' || mode === 'json') {
          try {
            if (!worker) {
              if (!dependencies.worker) throw new Error('No outline worker provider configured.');
              worker = dependencies.worker();
            }
            busy = true;
            worker.onmessage = (event) => {
              if (!isCurrent() || event.data.generation !== current) return;
              busy = false;
              publish(event.data.result);
            };
            worker.onerror = () => {
              if (isCurrent()) {
                stopWorker();
                const msg = 'Outline worker failed. Verify the locally bundled parser assets.';
                publish({
                  status: 'error',
                  label,
                  nodes: [],
                  message: msg,
                  diagnosticState: 'init-failed',
                  diagnosticReason: msg,
                });
              }
            };
            worker.postMessage({ generation: current, mode, content: request.content });
          } catch (error) {
            stopWorker();
            publish({ status: 'error', label, nodes: [], message: error instanceof Error ? error.message : 'Outline worker unavailable.' });
          }
        } else {
          const parse = dependencies.syntax ?? (async () => { throw new Error('No Monaco outline provider configured.'); });
          void parse(request, mode, isCurrent).then(
            (nodes) => publish({ status: 'ready', label, nodes }),
            (error: unknown) => publish({ status: 'error', label, nodes: [], message: error instanceof Error ? error.message : 'Monaco syntax outline failed.' }),
          );
        }
      }, dependencies.debounceMs ?? 180);
    },
    dispose() { disposed = true; generation++; clearTimeout(timer); stopWorker(); },
  };
}
