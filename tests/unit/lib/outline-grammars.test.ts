/// <reference types="node" />
import { describe, expect, it, vi } from 'vitest';

// Node fixtures use actual local WASM bytes. Browser/Vite emits these same assets through ?url.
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

import { Language, Parser } from 'web-tree-sitter';
import * as offlineManager from '@/lib/offline-manager';
import {
  OutlineGrammarDiagnosticError,
  cppOutline,
  getParser,
  goOutline,
  javaOutline,
  pythonOutline,
  resetOutlineGrammarsForTesting,
  rustOutline,
} from '@/lib/outline-grammars';

describe('real Python Tree-sitter grammar', () => {
  it('parses decorated/async/nested declarations, Unicode and errors without comment/string inventions', async () => {
    const content = '# def fake():\ntext="class Fake:"\n@decorator\nclass Café:\n    async def méthode(self):\n        def inner():\n            return "🐍"\n        return inner()\n\ndef broken(:\n    pass\n';
    const result = await pythonOutline(content);
    expect(result.nodes.map((node) => node.name)).toEqual(['Café', 'broken']);
    expect(result.nodes[0].children[0].name).toBe('méthode');
    expect(result.nodes[0].children[0].start).toEqual({ line: 5, column: 15 });
    expect(result.nodes[0].children[0].children[0].name).toBe('inner');
    expect(result.message).toContain('Syntax errors');
    expect((await pythonOutline('text="def fake():"\n# class Fake:\n')).nodes).toEqual([]);
  });
  it('keeps Unicode source navigation in UTF-16 columns rather than UTF-8 bytes', async () => {
    const content = 'if "🐍":\n    def méthode():\n        pass\n';
    const result = await pythonOutline(content);
    expect(result.nodes[0].start).toEqual({ line: 2, column: 9 });
  });
  it('handles large input and parser reuse after replacement without stale declarations', async () => {
    const source = Array.from({ length: 10000 }, (_, index) => `def f_${index}():\n    return ${index}\n`).join('');
    const result = await pythonOutline(source);
    expect(result.nodes).toHaveLength(10000);
    expect(result.nodes[9999].name).toBe('f_9999');
    const replaced = await pythonOutline('def new_file():\n    pass\n');
    expect(replaced.nodes.map((node) => node.name)).toEqual(['new_file']);
  });
});

describe('real Go Tree-sitter grammar', () => {
  it('extracts functions, methods, structs, and interfaces', async () => {
    const content = `package main

type Config struct {
    Host string
}

type Reader interface {
    Read() []byte
}

func NewConfig() *Config {
    return &Config{}
}

func (c *Config) GetHost() string {
    return c.Host
}
`;
    const result = await goOutline(content);
    expect(result.status).toBe('ready');
    expect(result.label).toContain('Go syntax');
    expect(result.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Config', kind: 'struct' },
      { name: 'Reader', kind: 'interface' },
      { name: 'NewConfig', kind: 'function' },
      { name: 'GetHost', kind: 'method' },
    ]);
  });
});

describe('real Rust Tree-sitter grammar', () => {
  it('extracts functions, structs, enums, traits, and impl blocks', async () => {
    const content = `
struct Point {
    x: i32,
    y: i32,
}

enum State {
    Running,
    Stopped,
}

trait Action {
    fn execute(&self);
}

impl Action for Point {
    fn execute(&self) {}
}

fn calculate() -> i32 {
    42
}
`;
    const result = await rustOutline(content);
    expect(result.status).toBe('ready');
    expect(result.label).toContain('Rust syntax');
    expect(result.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Point', kind: 'struct' },
      { name: 'State', kind: 'enum' },
      { name: 'Action', kind: 'trait' },
      { name: 'impl Action for Point', kind: 'impl' },
      { name: 'calculate', kind: 'function' },
    ]);
    // Inside impl, nested method
    const implNode = result.nodes.find((n) => n.name.startsWith('impl'));
    expect(implNode?.children.map((c) => c.name)).toEqual(['execute']);
  });
});

describe('real C++ Tree-sitter grammar', () => {
  it('extracts namespaces, classes, structs, and functions', async () => {
    const content = `
namespace Engine {
    class Renderer {
    public:
        void render() {}
    };

    struct Vertex {
        float x, y, z;
    };
}

int main() {
    return 0;
}
`;
    const result = await cppOutline(content);
    expect(result.status).toBe('ready');
    expect(result.label).toContain('C++ syntax');
    expect(result.nodes.map((n) => n.name)).toEqual(['Engine', 'main']);
    const engineNs = result.nodes[0];
    expect(engineNs.children.map((c) => ({ name: c.name, kind: c.kind }))).toEqual([
      { name: 'Renderer', kind: 'class' },
      { name: 'Vertex', kind: 'struct' },
    ]);
  });
});

describe('real Java Tree-sitter grammar', () => {
  it('extracts classes, interfaces, enums, methods, and constructors', async () => {
    const content = `
public class Server {
    public Server() {}
    public void start() {}
}

public interface Service {
    void handle();
}

public enum Status {
    ONLINE,
    OFFLINE
}
`;
    const result = await javaOutline(content);
    expect(result.status).toBe('ready');
    expect(result.label).toContain('Java syntax');
    expect(result.nodes.map((n) => ({ name: n.name, kind: n.kind }))).toEqual([
      { name: 'Server', kind: 'class' },
      { name: 'Service', kind: 'interface' },
      { name: 'Status', kind: 'enum' },
    ]);
    const serverClass = result.nodes[0];
    expect(serverClass.children.map((c) => ({ name: c.name, kind: c.kind }))).toEqual([
      { name: 'Server', kind: 'constructor' },
      { name: 'start', kind: 'method' },
    ]);
  });
});

describe('outline grammar runtime reset and offline error classification', () => {
  const originalNavigator = globalThis.navigator;

  const setNavigatorOnline = (onLine: boolean) => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { ...(originalNavigator || {}), onLine },
    });
  };

  const restoreNavigator = () => {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
  };

  it('resets runtimeInitPromise on Parser.init failure so subsequent retries succeed', async () => {
    resetOutlineGrammarsForTesting();
    const origInit = Parser.init.bind(Parser);
    try {
      const initSpy = vi
        .spyOn(Parser, 'init')
        .mockRejectedValueOnce(new WebAssembly.CompileError('wasm compile error'))
        .mockImplementationOnce(origInit);

      await expect(getParser('python')).rejects.toMatchObject({
        name: 'OutlineGrammarDiagnosticError',
        classification: 'init-failed',
      });
      expect(initSpy).toHaveBeenCalledTimes(1);

      const parser = await getParser('python');
      expect(parser).toBeInstanceOf(Parser);
      expect(initSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      resetOutlineGrammarsForTesting();
    }
  });

  it('does not misdiagnose corrupted WASM magic bytes offline as not-installed', async () => {
    resetOutlineGrammarsForTesting();
    setNavigatorOnline(false);
    try {
      vi.spyOn(Parser, 'init').mockResolvedValue(undefined);
      const htmlBytes = new TextEncoder().encode('<!DOCTYPE html><html></html>');
      vi.spyOn(offlineManager, 'getCachedAssetResponse').mockImplementation(async (url) => {
        if (url.includes('python')) {
          return new Response(htmlBytes, { status: 200, headers: { 'Content-Type': 'application/wasm' } });
        }
        return null;
      });

      await expect(getParser('python')).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof OutlineGrammarDiagnosticError &&
          err.classification === 'corrupted' &&
          /magic header/i.test(err.message)
      );
    } finally {
      vi.restoreAllMocks();
      restoreNavigator();
      resetOutlineGrammarsForTesting();
    }
  });

  it('classifies CompileError offline as init-failed and cache miss offline as not-installed', async () => {
    resetOutlineGrammarsForTesting();
    setNavigatorOnline(false);
    try {
      vi.spyOn(Parser, 'init').mockResolvedValue(undefined);
      vi.spyOn(offlineManager, 'getCachedAssetResponse').mockResolvedValue(null);
      vi.spyOn(offlineManager, 'getAssetStateError').mockReturnValue(undefined);

      vi.spyOn(Language, 'load').mockRejectedValueOnce(
        new WebAssembly.CompileError('WebAssembly.compile(): invalid module')
      );
      await expect(getParser('go')).rejects.toMatchObject({
        name: 'OutlineGrammarDiagnosticError',
        classification: 'init-failed',
      });

      resetOutlineGrammarsForTesting();
      vi.spyOn(Language, 'load').mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(getParser('go')).rejects.toMatchObject({
        name: 'OutlineGrammarDiagnosticError',
        classification: 'not-installed',
      });
    } finally {
      vi.restoreAllMocks();
      restoreNavigator();
      resetOutlineGrammarsForTesting();
    }
  });
});
