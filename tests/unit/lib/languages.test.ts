import { describe, it, expect } from 'vitest';
import {
  LANGUAGES,
  extensionOf,
  hasExtension,
  detectLanguage,
  getLanguage,
  languageLabel,
  getExtension,
  downloadFileName,
  normalizeLanguageId,
  detectLanguageFromContent,
  SUPPORTED_EXTENSIONS,
  FILE_PICKER_ACCEPT_ATTRIBUTE,
} from '@/lib/languages';

describe('languages lib', () => {
  it('contains 20 languages including C#', () => {
    expect(LANGUAGES.length).toBe(20);
    const csharp = LANGUAGES.find((l) => l.id === 'csharp');
    expect(csharp).toBeDefined();
    expect(csharp?.label).toBe('C#');
    expect(csharp?.defaultExtension).toBe('cs');
  });

  it('correctly extracts extensions from filenames', () => {
    expect(extensionOf('test.py')).toBe('py');
    expect(extensionOf('nested.dir/app.component.ts')).toBe('ts');
    expect(extensionOf('Makefile')).toBe('');
    expect(extensionOf('.env')).toBe('');
    expect(extensionOf('trailing.')).toBe('');
    expect(extensionOf('   ')).toBe('');
  });

  it('hasExtension works as expected', () => {
    expect(hasExtension('script.js')).toBe(true);
    expect(hasExtension('Untitled-1')).toBe(false);
    expect(hasExtension('.gitignore')).toBe(false);
  });

  it('detects language from file extensions', () => {
    expect(detectLanguage('index.html')).toBe('html');
    expect(detectLanguage('style.css')).toBe('css');
    expect(detectLanguage('server.ts')).toBe('typescript');
    expect(detectLanguage('app.jsx')).toBe('javascript');
    expect(detectLanguage('main.py')).toBe('python');
    expect(detectLanguage('query.sql')).toBe('sql');
    expect(detectLanguage('Program.cs')).toBe('csharp');
    expect(detectLanguage('main.rs')).toBe('rust');
    expect(detectLanguage('unknown.xyz123')).toBeUndefined();
  });

  it('retrieves language info and labels', () => {
    expect(getLanguage('python')?.label).toBe('Python');
    expect(languageLabel('python')).toBe('Python');
    expect(languageLabel('unknown-id')).toBe('unknown-id');
  });

  it('returns default extensions for languages', () => {
    expect(getExtension('typescript')).toBe('ts');
    expect(getExtension('csharp')).toBe('cs');
    expect(getExtension('nonexistent')).toBe('txt');
  });

  it('generates appropriate download filenames', () => {
    // If filename has an extension, keep it as-is (do not double extension)
    expect(downloadFileName('index.html', 'html')).toBe('index.html');
    expect(downloadFileName('script.min.js', 'javascript')).toBe('script.min.js');

    // If filename has no extension, append default extension for language
    expect(downloadFileName('Untitled-1', 'python')).toBe('Untitled-1.py');
    expect(downloadFileName('MyDoc', 'markdown')).toBe('MyDoc.md');
    expect(downloadFileName('', 'rust')).toBe('Untitled.rs');
  });

  it('normalizes language aliases and extensions to Monaco language IDs', () => {
    expect(normalizeLanguageId('js')).toBe('javascript');
    expect(normalizeLanguageId('ts')).toBe('typescript');
    expect(normalizeLanguageId('py')).toBe('python');
    expect(normalizeLanguageId('sh')).toBe('shell');
    expect(normalizeLanguageId('bash')).toBe('shell');
    expect(normalizeLanguageId('cs')).toBe('csharp');
    expect(normalizeLanguageId('csharp')).toBe('csharp');
    expect(normalizeLanguageId('unknown_lang')).toBe('unknown_lang');
  });

  it('exports SUPPORTED_EXTENSIONS containing all registered extensions', () => {
    expect(SUPPORTED_EXTENSIONS).toBeDefined();
    expect(SUPPORTED_EXTENSIONS).toContain('.txt');
    expect(SUPPORTED_EXTENSIONS).toContain('.js');
    expect(SUPPORTED_EXTENSIONS).toContain('.ts');
    expect(SUPPORTED_EXTENSIONS).toContain('.py');
    expect(SUPPORTED_EXTENSIONS).toContain('.md');
    expect(SUPPORTED_EXTENSIONS).toContain('.cs');
    expect(SUPPORTED_EXTENSIONS).toContain('.mmd');
    expect(SUPPORTED_EXTENSIONS).toContain('.mermaid');
    expect(FILE_PICKER_ACCEPT_ATTRIBUTE).toContain('text/*');
  });

  it('detectLanguageFromContent distinguishes YAML from Markdown with frontmatter', () => {
    // Pure YAML
    const yamlDoc = `---\ntitle: Config\nversion: 1.0\nenabled: true\n`;
    expect(detectLanguageFromContent(yamlDoc)).toBe('yaml');

    // Markdown with frontmatter and heading
    const mdDoc = `---\ntitle: Documentation\nauthor: Alice\n---\n# Getting Started\n\nWelcome to our guide.`;
    expect(detectLanguageFromContent(mdDoc)).toBe('markdown');

    // Markdown with frontmatter and list / task list
    const mdListDoc = `---\ntags: [guide, help]\n---\n- [X] Completed item\n- [ ] Pending item`;
    expect(detectLanguageFromContent(mdListDoc)).toBe('markdown');

    // Markdown with frontmatter and link
    const mdLinkDoc = `---\nlayout: post\n---\nCheck out [this link](https://notepadxx.org).`;
    expect(detectLanguageFromContent(mdLinkDoc)).toBe('markdown');
  });

  it('detectLanguageFromContent detects pasted JSON including large and malformed JSON', () => {
    expect(detectLanguageFromContent('{"ok":true,"count":3}')).toBe('json');
    expect(detectLanguageFromContent('[{"id": 1}, {"id": 2}]')).toBe('json');

    // Larger than 1 KB valid JSON (up to 64 KB)
    const largeEntries = Array.from({ length: 60 }, (_, idx) => `"key_${idx}": ${idx}`).join(', ');
    expect(detectLanguageFromContent(`{ ${largeEntries} }`)).toBe('json');

    // Malformed JSON still gets JSON mode so formatting surfaces parse errors
    expect(detectLanguageFromContent('{\n  "broken": [1, 2,\n}')).toBe('json');
    expect(detectLanguageFromContent('{"kebab-key": invalid}')).toBe('json');
  });

  it('detectLanguageFromContent detects full HTML and HTML fragments without hijacking XML/SVG or Markdown', () => {
    expect(detectLanguageFromContent('<!DOCTYPE html>\n<html><body>Hi</body></html>')).toBe('html');
    expect(detectLanguageFromContent('<div class="card"><h2>Hello</h2><p>World</p></div>')).toBe('html');
    expect(detectLanguageFromContent('<section><header><h1>Title</h1></header></section>')).toBe('html');
    expect(detectLanguageFromContent('<input type="text" name="email" />')).toBe('html');
    expect(detectLanguageFromContent('<script>\nconst x = 1;\n</script>')).toBe('html');
    expect(detectLanguageFromContent('<style>\nbody { color: red; }\n</style>')).toBe('html');

    // Does not hijack XML/SVG, Markdown with inline HTML, or TSX
    expect(detectLanguageFromContent('<?xml version="1.0"?><note><body>Hi</body></note>')).toBe('xml');
    expect(detectLanguageFromContent('<svg viewBox="0 0 10 10"><circle r="5" /></svg>')).toBe('xml');
    expect(detectLanguageFromContent('# Heading\n\n<span class="tag">note</span>')).toBe('markdown');
    expect(detectLanguageFromContent('export function Card() { return <div className="box"><span>Hi</span></div>; }')).toBe(
      'javascript'
    );
  });

  it('detectLanguageFromContent detects CSS without matching JSON or JS objects', () => {
    expect(detectLanguageFromContent('@import url("https://fonts.googleapis.com/css2?family=Inter");')).toBe('css');
    expect(detectLanguageFromContent('@media (max-width: 768px) { .nav { display: none; } }')).toBe('css');
    expect(detectLanguageFromContent('@keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }')).toBe('css');
    expect(detectLanguageFromContent(':root { --bg: #ffffff; --fg: #111111; }')).toBe('css');
    expect(detectLanguageFromContent('body{color:red;background:blue}')).toBe('css');
    expect(detectLanguageFromContent('.btn-primary:hover {\n  background-color: #2563eb;\n  color: #fff;\n}')).toBe('css');

    // Must not misclassify JSON or JS objects as CSS
    expect(detectLanguageFromContent('{ "color": "red" }')).toBe('json');
    expect(detectLanguageFromContent('const style = { color: "red", padding: 8 };')).toBe('javascript');
  });

  it('detectLanguageFromContent detects TypeScript before JavaScript', () => {
    expect(detectLanguageFromContent('interface User {\n  id: number;\n  name: string;\n}')).toBe('typescript');
    expect(detectLanguageFromContent('export interface Config { debug: boolean; }')).toBe('typescript');
    expect(detectLanguageFromContent('type UserId = string | number;')).toBe('typescript');
    expect(detectLanguageFromContent("import type { Tab } from './types';")).toBe('typescript');
    expect(detectLanguageFromContent('const items: Array<string> = ["a", "b"];')).toBe('typescript');
    expect(detectLanguageFromContent('const roles = ["admin", "user"] as const;')).toBe('typescript');
    expect(detectLanguageFromContent('const parsed = raw as unknown;')).toBe('typescript');
    expect(detectLanguageFromContent('const fn = (name: string): Promise<void> => Promise.resolve();')).toBe('typescript');
  });

  it('detectLanguageFromContent detects JavaScript', () => {
    expect(detectLanguageFromContent('export default function init() { return true; }')).toBe('javascript');
    expect(detectLanguageFromContent('export const answer = 42;')).toBe('javascript');
    expect(detectLanguageFromContent("import { readFile } from 'node:fs';")).toBe('javascript');
    expect(detectLanguageFromContent('const items = [1, 2, 3];')).toBe('javascript');
    expect(detectLanguageFromContent('let count = 0;\nvar legacy = 1;')).toBe('javascript');
    expect(detectLanguageFromContent('function add(a, b) {\n  return a + b;\n}')).toBe('javascript');
    expect(detectLanguageFromContent('class Counter {\n  inc() {}\n}')).toBe('javascript');
    expect(detectLanguageFromContent('console.log("ready");')).toBe('javascript');
    expect(detectLanguageFromContent('module.exports = { ok: true };')).toBe('javascript');
    expect(detectLanguageFromContent('const double = (n) => n * 2;')).toBe('javascript');
  });

  it('detectLanguageFromContent detects Python without shebang', () => {
    expect(detectLanguageFromContent('def greet(name: str) -> str:\n    return f"Hi {name}"')).toBe('python');
    expect(detectLanguageFromContent('class AppConfig:\n    debug = True')).toBe('python');
    expect(detectLanguageFromContent('class CustomError(Exception):\n    pass')).toBe('python');
    expect(detectLanguageFromContent('from pathlib import Path\n\np = Path(".")')).toBe('python');
    expect(detectLanguageFromContent('import json\nimport os')).toBe('python');
    expect(detectLanguageFromContent("if __name__ == '__main__':\n    print('ok')")).toBe('python');
    expect(detectLanguageFromContent('# Helper script\ndef run():\n    return 1')).toBe('python');
  });

  it('detectLanguageFromContent avoids TypeScript false positives on prose and string literals', () => {
    expect(detectLanguageFromContent('Status: unknown\nNext step: check logs')).toBeUndefined();
    expect(detectLanguageFromContent('Type: string\nFormat: number')).toBeUndefined();
    expect(detectLanguageFromContent('Treat this response as unknown until verified.')).toBeUndefined();
    expect(detectLanguageFromContent('type name = John')).toBeUndefined();
    expect(detectLanguageFromContent('console.log("status: unknown");')).toBe('javascript');
    expect(detectLanguageFromContent('const msg = "type: string";')).toBe('javascript');
  });

  it('detectLanguageFromContent rejects non-CSS braces and detects valid @layer/vendor CSS', () => {
    expect(detectLanguageFromContent('foo({ color: "red" })')).toBeUndefined();
    expect(detectLanguageFromContent('Note { author: Alice }')).toBeUndefined();
    expect(detectLanguageFromContent('@layer base { body { margin: 0; } }')).toBe('css');
    expect(detectLanguageFromContent('.card {\n  /* spacing */\n  padding: 16px;\n}')).toBe('css');
    expect(detectLanguageFromContent('.box { -webkit-user-select: none; }')).toBe('css');
  });

  it('detectLanguageFromContent distinguishes Markdown prose/fences, JSX fragments, and malformed JSON arrays', () => {
    expect(detectLanguageFromContent('# Deployment Checklist\n\nfrom Monday import groceries')).toBe('markdown');
    expect(detectLanguageFromContent('Fenced code example:\n\n```ts\nconst x: number = 1;\n```')).toBe('markdown');
    expect(detectLanguageFromContent('<div className="card" onClick={() => save()}>Hi</div>')).toBe('javascript');
    expect(detectLanguageFromContent('[{"id": 1}, ')).toBe('json');
    expect(detectLanguageFromContent('[1, 2, ')).toBe('json');
  });

  it('detectLanguageFromContent prioritizes Markdown fences over Mermaid and handles Python with ## comments', () => {
    expect(
      detectLanguageFromContent('Here is a diagram:\n\n```mermaid\nflowchart TD\n  A --> B\n```')
    ).toBe('markdown');
    expect(detectLanguageFromContent('flowchart TD\n  A --> B')).toBe('mermaid');

    expect(
      detectLanguageFromContent('## Configuration\nimport os\ndef main():\n    return os.getcwd()')
    ).toBe('python');
    expect(detectLanguageFromContent('Intro\n\n## TypeScript\nconst x: string = "hi";')).toBe('markdown');
    expect(detectLanguageFromContent('## Deployment Checklist\n\nfrom Monday import groceries')).toBe('markdown');
  });

  it('detectLanguageFromContent distinguishes JS array method calls from JSON and nested/destructured TS from JS object literals', () => {
    expect(detectLanguageFromContent('[1, 2].join(",")')).toBe('javascript');
    expect(detectLanguageFromContent('["a", "b"].join(",")')).toBe('javascript');

    expect(detectLanguageFromContent('async function f(): CustomBox<Array<number>> { return []; }')).toBe(
      'typescript'
    );
    expect(detectLanguageFromContent('function render({ title }: { title: string }) { return title; }')).toBe(
      'typescript'
    );
    expect(detectLanguageFromContent('const swap = ([a, b]: [string, number]) => [b, a];')).toBe('typescript');
    expect(detectLanguageFromContent('const Schema = define({ name: String, age: Number });')).toBe('javascript');
    expect(detectLanguageFromContent('const res = foo(cond ? { a: 1 } : { b: 2 });')).toBe('javascript');
  });

  it('detectLanguageFromContent detects CSS @supports, @container, and nested CSS rules', () => {
    expect(detectLanguageFromContent('@supports (display: grid) { .grid { display: grid; } }')).toBe('css');
    expect(detectLanguageFromContent('@container (min-width: 400px) { .card { display: flex; } }')).toBe('css');
    expect(detectLanguageFromContent('.card { .title { color: red; } }')).toBe('css');
    expect(detectLanguageFromContent('.card {\n  padding: 16px;\n  .title { color: red; }\n}')).toBe('css');
    expect(detectLanguageFromContent('.card {\n  &:hover { color: red; }\n}')).toBe('css');
    expect(detectLanguageFromContent('h1, h2 { color: red; }')).toBe('css');
    expect(detectLanguageFromContent('h1,h2{color:red;}')).toBe('css');
  });

  it('detectLanguageFromContent detects Mermaid graph TD and pie charts while rejecting pie prose', () => {
    expect(detectLanguageFromContent('graph TD\n  A --> B')).toBe('mermaid');
    expect(detectLanguageFromContent('graph LR\n  A --> B')).toBe('mermaid');
    expect(detectLanguageFromContent('pie title Pets\n  "Dogs" : 386\n  "Cats" : 85')).toBe('mermaid');
    expect(detectLanguageFromContent('pie showData\n  "Dogs" : 386\n  "Cats" : 85')).toBe('mermaid');
    expect(detectLanguageFromContent('pie\n  "Dogs" : 386\n  "Cats" : 85')).toBe('mermaid');

    expect(detectLanguageFromContent('Grocery list:\npie crust\napples\nsugar')).toBeUndefined();
  });

  it('detectLanguageFromContent distinguishes JSX attribute/spread expressions from HTML text and void tags', () => {
    expect(detectLanguageFromContent('<button disabled={isLoading}>Save</button>')).toBe('javascript');
    expect(detectLanguageFromContent('<div {...props}><p>Hello</p></div>')).toBe('javascript');
    expect(detectLanguageFromContent('<button disabled={isLoading as boolean}>Save</button>')).toBe('typescript');
    expect(detectLanguageFromContent('<button onClick={(e: MouseEvent) => save(e)}>Save</button>')).toBe('typescript');

    expect(detectLanguageFromContent('<p>Click => Save</p>')).toBe('html');
    expect(detectLanguageFromContent('<div><p>return (x)</p></div>')).toBe('html');
    expect(detectLanguageFromContent('<img src="logo.png" alt="Logo" />')).toBe('html');
    expect(detectLanguageFromContent('<!-- icon -->\n<svg viewBox="0 0 10 10"><circle r="5" /></svg>')).toBe('xml');
  });

  it('detectLanguageFromContent detects expanded TypeScript constructs and ignores regex backticks while rejecting prose', () => {
    expect(detectLanguageFromContent('const obj: { a: number } = { a: 1 };')).toBe('typescript');
    expect(detectLanguageFromContent('const pair: [string, number] = ["a", 1];')).toBe('typescript');
    expect(detectLanguageFromContent('enum Color { Red, Green, Blue }')).toBe('typescript');
    expect(detectLanguageFromContent('const fn: () => void = () => {};')).toBe('typescript');
    expect(detectLanguageFromContent('function f(): string | number { return 1; }')).toBe('typescript');
    expect(detectLanguageFromContent('foo(/`/);\ninterface Foo { a: number; }')).toBe('typescript');
    expect(detectLanguageFromContent('const x = arr[0] as unknown;')).toBe('typescript');

    expect(detectLanguageFromContent('Bug report (browser: Chrome, os: Linux)')).toBeUndefined();
    expect(detectLanguageFromContent('Please verify (status: unknown)')).toBeUndefined();
    expect(detectLanguageFromContent('Mark this variable as const.')).toBeUndefined();
    expect(detectLanguageFromContent('Note (treat input as unknown)')).toBeUndefined();
  });

  it('detectLanguageFromContent distinguishes YAML without ---, Markdown frontmatter/tilde fences, and Python loops', () => {
    expect(detectLanguageFromContent('name: CI\non:\n  push:\n    branches: [main]')).toBe('yaml');
    expect(
      detectLanguageFromContent('---\ntitle: My Post\n---\n\nJust a regular paragraph with **bold** text.')
    ).toBe('markdown');
    expect(detectLanguageFromContent('---\n\n# Heading\n\nSome text.')).toBe('markdown');
    expect(detectLanguageFromContent('~~~python\ndef hello():\n    return 1\n~~~')).toBe('markdown');
    expect(detectLanguageFromContent('# Quick script\nfor i in range(5):\n    print(i)')).toBe('python');
  });

  it('detectLanguageFromContent requires real SQL clauses and avoids JSON false positives while supporting >64KB nested JSON', () => {
    expect(detectLanguageFromContent('Update: Meeting moved to 3pm tomorrow')).toBeUndefined();
    expect(detectLanguageFromContent('Select an option from the menu:\n1. Open\n2. Save')).toBeUndefined();
    expect(detectLanguageFromContent('SELECT id, name\nFROM users\nWHERE active = 1;')).toBe('sql');
    expect(detectLanguageFromContent('UPDATE users SET active = 0 WHERE id = 1;')).toBe('sql');
    expect(detectLanguageFromContent('DELETE FROM users WHERE id = 1;')).toBe('sql');

    expect(detectLanguageFromContent('["a", "b"][0]')).not.toBe('json');
    expect(detectLanguageFromContent('["a", "b"][0]')).toBe('javascript');
    expect(detectLanguageFromContent('[\n  1,\n  2,\n  None,\n]')).not.toBe('json');
    expect(detectLanguageFromContent('{\n  "a": 1,\n  "b": fn()\n}')).not.toBe('json');

    const row = '[1,2,3],';
    const largeNestedJson = `[${row.repeat(9200)}[1,2,3]]`;
    expect(largeNestedJson.length).toBeGreaterThan(65536);
    expect(detectLanguageFromContent(largeNestedJson)).toBe('json');
  });

  it('detectLanguageFromContent handles SQL multi-arg functions, multi-doc/commented YAML, TS literal unions, and prose return/throw', () => {
    // 1. SQL multi-arg function calls in SELECT
    expect(detectLanguageFromContent('SELECT COALESCE(a, b) FROM users WHERE active = 1;')).toBe('sql');
    expect(detectLanguageFromContent("SELECT CONCAT(first_name, ' ', last_name) AS full_name FROM users;")).toBe(
      'sql'
    );

    // 2. Multi-document YAML & leading # comment before YAML
    expect(
      detectLanguageFromContent(
        '---\napiVersion: v1\nkind: Namespace\n---\napiVersion: v1\nkind: Service\n---\napiVersion: apps/v1\nkind: Deployment'
      )
    ).toBe('yaml');
    expect(detectLanguageFromContent('# GitHub Actions\nname: CI\non:\n  push:\n    branches: [main]')).toBe('yaml');
    expect(detectLanguageFromContent('# Styles\n\nbody { color: red; }')).toBe('markdown');
    expect(detectLanguageFromContent('# Heading\n\nParagraph')).toBe('markdown');

    // 3. TypeScript literal-union type annotations & union as assertions
    expect(detectLanguageFromContent("const mode: 'read' | 'write' = 'read';")).toBe('typescript');
    expect(detectLanguageFromContent('let code: 200 | 404 = 200;')).toBe('typescript');
    expect(detectLanguageFromContent('const x = a as string | number;')).toBe('typescript');

    // 4. Prose return / throw before as unknown / as any
    expect(detectLanguageFromContent('Please return item as unknown, thanks')).toBeUndefined();
    expect(detectLanguageFromContent('Do not throw err as any, log it instead')).toBeUndefined();
  });
});


