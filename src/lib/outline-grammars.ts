/** Pins required at sequential integration: web-tree-sitter 0.27.0 and @vscode/tree-sitter-wasm 0.3.1 (both MIT).
 * Locally bundled WASM grammars for Python, Go, Rust, C++, and Java.
 */
import { Parser, Language } from 'web-tree-sitter';
import type { Node as SyntaxNode } from 'web-tree-sitter';
import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url';
import pythonUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm?url';
import goUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm?url';
import rustUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm?url';
import cppUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm?url';
import javaUrl from '@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm?url';

import type { OutlineNode, OutlineResult } from './outline';
import { outlineLabel, sourcePositions } from './outline';
import { getAssetStateError, getCachedAssetResponse } from './offline-manager';
import { classifyAssetLoadError, type AssetLoadClassification } from './preload-helper';

export type SupportedAstLanguage = 'python' | 'go' | 'rust' | 'cpp' | 'java';

const WASM_MAGIC_BYTES = [0x00, 0x61, 0x73, 0x6d] as const;

export function hasWasmMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return WASM_MAGIC_BYTES.every((byte, idx) => bytes[idx] === byte);
}

export class OutlineGrammarDiagnosticError extends Error {
  readonly classification: AssetLoadClassification;

  constructor(classification: AssetLoadClassification, message: string) {
    super(message);
    this.name = 'OutlineGrammarDiagnosticError';
    this.classification = classification;
  }
}

export function classifyOutlineGrammarError(
  error: unknown,
  isOffline = typeof navigator !== 'undefined' && navigator.onLine === false
): AssetLoadClassification {
  if (error instanceof OutlineGrammarDiagnosticError) {
    return error.classification;
  }
  const classified = classifyAssetLoadError(error, isOffline);
  if (classified !== 'unknown') {
    return classified;
  }
  return isOffline ? 'not-installed' : 'init-failed';
}

const grammarUrls: Record<SupportedAstLanguage, string> = {
  python: pythonUrl,
  go: goUrl,
  rust: rustUrl,
  cpp: cppUrl,
  java: javaUrl,
};

const parserCache = new Map<SupportedAstLanguage, Promise<Parser>>();
let runtimeInitPromise: Promise<void> | undefined;

export function resetOutlineGrammarsForTesting(): void {
  runtimeInitPromise = undefined;
  parserCache.clear();
}

async function ensureRuntimeInitialized(): Promise<void> {
  if (!runtimeInitPromise) {
    runtimeInitPromise = (async () => {
      const cachedRuntime = await getCachedAssetResponse(runtimeUrl, 'syntax-highlighters');
      if (cachedRuntime) {
        const bytes = new Uint8Array(await cachedRuntime.clone().arrayBuffer());
        if (!hasWasmMagicBytes(bytes)) {
          throw new OutlineGrammarDiagnosticError(
            'corrupted',
            'Tree-sitter runtime WASM in offline cache is corrupted (invalid WASM magic header).'
          );
        }
      } else {
        const priorError = getAssetStateError('syntax-highlighters');
        if (priorError?.state === 'corrupted' || priorError?.state === 'incompatible') {
          throw new OutlineGrammarDiagnosticError(
            priorError.state,
            priorError.reason
          );
        }
      }
      await Parser.init({ locateFile: () => runtimeUrl });
    })().catch((error: unknown) => {
      // Reset so subsequent attempts can retry runtime initialization cleanly.
      runtimeInitPromise = undefined;
      if (error instanceof OutlineGrammarDiagnosticError) {
        throw error;
      }
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const classification = classifyOutlineGrammarError(error, isOffline);
      const message = error instanceof Error ? error.message : String(error);
      throw new OutlineGrammarDiagnosticError(classification, message);
    });
  }
  return runtimeInitPromise;
}

export async function getParser(lang: SupportedAstLanguage): Promise<Parser> {
  let promise = parserCache.get(lang);
  if (!promise) {
    promise = (async () => {
      await ensureRuntimeInitialized();
      const wasmUrl = grammarUrls[lang];
      let language: Language;
      try {
        const cached = await getCachedAssetResponse(wasmUrl, 'syntax-highlighters');
        if (cached) {
          const bytes = new Uint8Array(await cached.arrayBuffer());
          if (!hasWasmMagicBytes(bytes)) {
            throw new OutlineGrammarDiagnosticError(
              'corrupted',
              `Cached ${lang} grammar WASM is corrupted (invalid WASM magic header).`
            );
          }
          language = await Language.load(bytes);
        } else {
          const priorError = getAssetStateError('syntax-highlighters');
          if (priorError?.state === 'corrupted' || priorError?.state === 'incompatible') {
            throw new OutlineGrammarDiagnosticError(priorError.state, priorError.reason);
          }
          language = await Language.load(wasmUrl);
        }
      } catch (loadErr: unknown) {
        if (loadErr instanceof OutlineGrammarDiagnosticError) {
          throw loadErr;
        }
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const classification = classifyOutlineGrammarError(loadErr, isOffline);
        if (classification === 'not-installed' || (isOffline && classification === 'download-failed')) {
          throw new OutlineGrammarDiagnosticError(
            'not-installed',
            `Cannot load ${lang} grammar offline: package is not cached. Please cache the Syntax Highlighters package in the Offline Cache Manager.`
          );
        }
        const message = loadErr instanceof Error ? loadErr.message : `Failed to load ${lang} grammar.`;
        throw new OutlineGrammarDiagnosticError(classification, message);
      }
      const parser = new Parser();
      parser.setLanguage(language);
      return parser;
    })().catch((error: unknown) => {
      parserCache.delete(lang);
      throw error;
    });
    parserCache.set(lang, promise);
  }
  return promise;
}

interface ExtractedSymbol {
  name: string;
  kind: string;
  startOffset: number;
  endOffset: number;
}

async function walkOutline(
  lang: SupportedAstLanguage,
  content: string,
  extractSymbol: (syntax: SyntaxNode) => ExtractedSymbol | null,
): Promise<OutlineResult> {
  const parser = await getParser(lang);
  parser.reset();
  const tree = parser.parse(content);
  if (!tree) throw new Error(`${lang} parser did not produce a syntax tree.`);
  const nodes: OutlineNode[] = [];
  const position = sourcePositions(content);
  const cursor = tree.walk();
  const parents: { depth: number; node: OutlineNode }[] = [];
  let depth = 0;
  try {
    // Iterative cursor traversal avoids call-stack overflow for large/deep/error-tolerant trees.
    while (true) {
      while (parents.length && parents[parents.length - 1].depth >= depth) parents.pop();
      const syntax = cursor.currentNode;
      const symbol = extractSymbol(syntax);
      if (symbol) {
        const node: OutlineNode = {
          name: symbol.name,
          kind: symbol.kind,
          start: position(symbol.startOffset),
          end: position(symbol.endOffset),
          children: [],
        };
        (parents.length ? parents[parents.length - 1].node.children : nodes).push(node);
        parents.push({ depth, node });
      }
      if (cursor.gotoFirstChild()) {
        depth++;
        continue;
      }
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) {
          return {
            status: 'ready',
            label: outlineLabel(lang),
            nodes,
            ...(tree.rootNode.hasError ? { message: 'Syntax errors detected; recovered declarations shown.' } : {}),
          };
        }
        depth--;
      }
    }
  } finally {
    cursor.delete();
    tree.delete();
  }
}

export async function pythonOutline(content: string): Promise<OutlineResult> {
  return walkOutline('python', content, (syntax) => {
    if (syntax.type === 'class_definition' || syntax.type === 'function_definition') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: syntax.type === 'class_definition' ? 'class' : 'function',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    return null;
  });
}

export async function goOutline(content: string): Promise<OutlineResult> {
  return walkOutline('go', content, (syntax) => {
    if (syntax.type === 'function_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'function',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'method_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'method',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'type_spec') {
      const name = syntax.childForFieldName('name');
      const typeNode = syntax.childForFieldName('type');
      if (name) {
        const kind = typeNode?.type === 'struct_type'
          ? 'struct'
          : typeNode?.type === 'interface_type'
            ? 'interface'
            : 'type';
        return {
          name: name.text,
          kind,
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    return null;
  });
}

export async function rustOutline(content: string): Promise<OutlineResult> {
  return walkOutline('rust', content, (syntax) => {
    if (syntax.type === 'function_item') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'function',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'struct_item') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'struct',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'enum_item') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'enum',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'trait_item') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'trait',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'impl_item') {
      const traitNode = syntax.childForFieldName('trait');
      const typeNode = syntax.childForFieldName('type');
      let name = 'impl';
      if (traitNode && typeNode) {
        name = `impl ${traitNode.text} for ${typeNode.text}`;
      } else if (typeNode) {
        name = `impl ${typeNode.text}`;
      }
      return {
        name,
        kind: 'impl',
        startOffset: (traitNode || typeNode || syntax).startIndex,
        endOffset: syntax.endIndex,
      };
    }
    return null;
  });
}

function extractCppDeclaratorName(declarator: SyntaxNode | null): SyntaxNode | null {
  let curr = declarator;
  while (curr) {
    if (
      curr.type === 'identifier' ||
      curr.type === 'field_identifier' ||
      curr.type === 'qualified_identifier' ||
      curr.type === 'destructor_name' ||
      curr.type === 'operator_name'
    ) {
      return curr;
    }
    const inner = curr.childForFieldName('declarator');
    if (inner) {
      curr = inner;
      continue;
    }
    for (let i = 0; i < curr.namedChildCount; i++) {
      const child = curr.namedChild(i);
      if (child && child.type !== 'parameter_list') {
        const found = extractCppDeclaratorName(child);
        if (found) return found;
      }
    }
    break;
  }
  return null;
}

export async function cppOutline(content: string): Promise<OutlineResult> {
  return walkOutline('cpp', content, (syntax) => {
    if (syntax.type === 'namespace_definition') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'namespace',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'class_specifier') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'class',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'struct_specifier') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'struct',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'function_definition') {
      const declarator = syntax.childForFieldName('declarator');
      const nameNode = extractCppDeclaratorName(declarator);
      if (nameNode) {
        return {
          name: nameNode.text,
          kind: 'function',
          startOffset: nameNode.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    return null;
  });
}

export async function javaOutline(content: string): Promise<OutlineResult> {
  return walkOutline('java', content, (syntax) => {
    if (syntax.type === 'class_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'class',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'interface_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'interface',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'enum_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'enum',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'method_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'method',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    if (syntax.type === 'constructor_declaration') {
      const name = syntax.childForFieldName('name');
      if (name) {
        return {
          name: name.text,
          kind: 'constructor',
          startOffset: name.startIndex,
          endOffset: syntax.endIndex,
        };
      }
    }
    return null;
  });
}
