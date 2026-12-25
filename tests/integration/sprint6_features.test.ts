/// <reference types="node" />
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';

// Node fixtures mock WASM imports using local filesystem paths
vi.mock('web-tree-sitter/web-tree-sitter.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('web-tree-sitter/web-tree-sitter.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-python.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-go.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-rust.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-cpp.wasm') };
});
vi.mock('@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm?url', async () => {
  const { createRequire } = await import('node:module');
  return { default: createRequire(import.meta.url).resolve('@vscode/tree-sitter-wasm/wasm/tree-sitter-java.wasm') };
});

import { exportPdfFilename, generatePdfBlob, layoutDocument, PdfBinaryWriter } from '../../src/lib/pdf';
import { cppOutline, getParser, goOutline, javaOutline, rustOutline } from '../../src/lib/outline-grammars';
import { outlineMode, outlineLabel } from '../../src/lib/outline';

describe('Sprint 6: Feature F27 — Direct Headless Binary PDF Generator', () => {
  it('generates valid %PDF-1.4 binary structure with header, xref table, and %%EOF trailer', async () => {
    const source = {
      name: 'Guide.md',
      language: 'markdown',
      content: '# Architecture Guide\n\nWelcome to Oh My NotepadXX!\n\n```typescript\nconst hello = "world";\n```\n',
    };

    const blob = await generatePdfBlob(source);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/pdf');

    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const text = new TextDecoder().decode(bytes);

    // Verify PDF-1.4 header
    expect(text.startsWith('%PDF-1.4')).toBe(true);

    // Verify Catalog, Pages, and Info dictionary
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('/Type /Pages');
    expect(text).toContain('/Type /Page');
    expect(text).toContain('/Producer (Oh My NotepadXX PDF Engine)');
    expect(text).toContain('/Creator (Oh My NotepadXX)');

    // Verify FlateDecode compression
    expect(text).toContain('/Filter /FlateDecode');

    // Verify Cross-Reference table and trailer
    expect(text).toContain('xref');
    expect(text).toContain('trailer');
    expect(text).toContain('startxref');
    expect(text.trim().endsWith('%%EOF')).toBe(true);
  });

  it('correctly creates multi-page layout and pagination for long documents', async () => {
    const source = {
      name: 'LargeDoc.md',
      language: 'markdown',
      content: Array.from({ length: 150 }, (_, i) => `Paragraph line ${i + 1} with some descriptive prose text.`).join('\n\n'),
    };

    const pages = layoutDocument(source);
    expect(pages.length).toBeGreaterThan(1);

    const writer = new PdfBinaryWriter();
    const pdfBytes = writer.serialize(pages, { title: 'Large Document' });
    const text = new TextDecoder().decode(pdfBytes);

    expect(text).toContain(`/Count ${pages.length}`);
  });

  it('sanitizes export filename properly', () => {
    expect(exportPdfFilename('notes/my document:test.md')).toBe('my document_test.pdf');
    expect(exportPdfFilename('readme.txt')).toBe('readme.pdf');
    expect(exportPdfFilename('already.pdf')).toBe('already.pdf');
  });

  it('generates /FlateDecode content streams compliant with RFC 1950 zlib format that decompress with node:zlib', async () => {
    const source = {
      name: 'SpecCompliance.md',
      language: 'markdown',
      content: '# ISO 32000-1 Compliant PDF\n\n• Bullet 1 with "smart quotes"\n• Bullet 2 with — em-dash\n\n```typescript\nconst code = 42;\n```',
    };
    const pages = layoutDocument(source);
    const writer = new PdfBinaryWriter();
    const pdfBytes = writer.serialize(pages, { title: 'Spec Compliance' });

    // Locate the stream between 'stream\n' and '\nendstream'
    const pdfString = Buffer.from(pdfBytes).toString('latin1');
    const streamMarker = 'stream\n';
    const endMarker = '\nendstream';
    const startIdx = pdfString.indexOf(streamMarker);
    expect(startIdx).toBeGreaterThan(0);
    const streamContentStart = startIdx + streamMarker.length;
    const endIdx = pdfString.indexOf(endMarker, streamContentStart);
    expect(endIdx).toBeGreaterThan(streamContentStart);

    const compressedSlice = pdfBytes.subarray(streamContentStart, endIdx);

    // node:zlib inflateSync validates RFC 1950 header (0x78) and Adler-32 checksum.
    // Raw DEFLATE throws Z_DATA_ERROR; zlibSync succeeds.
    const decompressed = zlib.inflateSync(Buffer.from(compressedSlice));
    const decompressedText = new TextDecoder().decode(decompressed);

    expect(decompressedText).toContain('ISO 32000-1 Compliant PDF');
    expect(decompressedText).toContain('Bullet 1');
    expect(decompressedText).toContain('const code = 42;');
  });
});

describe('Sprint 6: Feature F28 — Multi-Language Tree-Sitter AST Outlines', () => {
  it('correctly maps outlineMode and outlineLabel for Go, Rust, C++, and Java', () => {
    expect(outlineMode('go', 'main.go')).toBe('go');
    expect(outlineMode('golang', 'pkg.go')).toBe('go');
    expect(outlineMode('rust', 'lib.rs')).toBe('rust');
    expect(outlineMode('rs', 'main.rs')).toBe('rust');
    expect(outlineMode('cpp', 'main.cpp')).toBe('cpp');
    expect(outlineMode('c++', 'util.hpp')).toBe('cpp');
    expect(outlineMode('java', 'App.java')).toBe('java');

    expect(outlineLabel('go')).toContain('Go syntax · Tree-sitter AST');
    expect(outlineLabel('rust')).toContain('Rust syntax · Tree-sitter AST');
    expect(outlineLabel('cpp')).toContain('C++ syntax · Tree-sitter AST');
    expect(outlineLabel('java')).toContain('Java syntax · Tree-sitter AST');
  });

  it('extracts Go functions, methods, and types', async () => {
    const code = `package main
type Server struct { port int }
type Handler interface { Serve() }
func Run() {}
func (s *Server) Close() {}
`;
    const res = await goOutline(code);
    expect(res.status).toBe('ready');
    expect(res.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Server', kind: 'struct' },
      { name: 'Handler', kind: 'interface' },
      { name: 'Run', kind: 'function' },
      { name: 'Close', kind: 'method' },
    ]);
  });

  it('extracts Rust items with nested implementations', async () => {
    const code = `
struct Engine {}
trait Runnable { fn run(&self); }
impl Runnable for Engine {
    fn run(&self) {}
}
fn boot() {}
`;
    const res = await rustOutline(code);
    expect(res.status).toBe('ready');
    expect(res.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Engine', kind: 'struct' },
      { name: 'Runnable', kind: 'trait' },
      { name: 'impl Runnable for Engine', kind: 'impl' },
      { name: 'boot', kind: 'function' },
    ]);
    const implNode = res.nodes.find((n) => n.kind === 'impl');
    expect(implNode?.children.map((c) => c.name)).toEqual(['run']);
  });

  it('extracts C++ namespaces, classes, structs, and functions', async () => {
    const code = `
namespace Graphics {
    class Canvas {
    public:
        void draw() {}
    };
    struct Color { int r, g, b; };
}
int compute() { return 1; }
`;
    const res = await cppOutline(code);
    expect(res.status).toBe('ready');
    expect(res.nodes.map((n) => n.name)).toEqual(['Graphics', 'compute']);
    expect(res.nodes[0].children.map((c) => ({ name: c.name, kind: c.kind }))).toEqual([
      { name: 'Canvas', kind: 'class' },
      { name: 'Color', kind: 'struct' },
    ]);
  });

  it('extracts Java classes, interfaces, enums, constructors, and methods', async () => {
    const code = `
public class Database {
    public Database() {}
    public void query() {}
}
public interface Connection {}
public enum Mode { READ, WRITE }
`;
    const res = await javaOutline(code);
    expect(res.status).toBe('ready');
    expect(res.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Database', kind: 'class' },
      { name: 'Connection', kind: 'interface' },
      { name: 'Mode', kind: 'enum' },
    ]);
    const dbClass = res.nodes[0];
    expect(dbClass.children.map((c) => ({ name: c.name, kind: c.kind }))).toEqual([
      { name: 'Database', kind: 'constructor' },
      { name: 'query', kind: 'method' },
    ]);
  });

  it('caches parser instances on subsequent calls to avoid redundant WASM loads', async () => {
    const p1 = await getParser('go');
    const p2 = await getParser('go');
    expect(p1).toBe(p2);

    const py1 = await getParser('python');
    const py2 = await getParser('python');
    expect(py1).toBe(py2);
  });
});
