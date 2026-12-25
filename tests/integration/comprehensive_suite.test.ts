import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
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
} from '../../src/lib/languages';
import {
  TEMPLATES,
  templateFor,
  templateForExtension,
  MARKDOWN_VARIANTS,
} from '../../src/templates';
import { searchFiles } from '../../src/lib/search';
import { renderMarkdown } from '../../src/lib/markdown';
import { htmlTemplate } from '../../src/templates/html';
import { cssTemplate } from '../../src/templates/css';
import { javascriptTemplate } from '../../src/templates/javascript';
import { typescriptTemplate } from '../../src/templates/typescript';
import { pythonTemplate } from '../../src/templates/python';
import { jsonTemplate } from '../../src/templates/json';
import { markdownTemplate } from '../../src/templates/markdown';
import { sqlTemplate } from '../../src/templates/sql';
import { javaTemplate } from '../../src/templates/java';
import { cTemplate } from '../../src/templates/c';
import { cppTemplate } from '../../src/templates/cpp';
import { csharpTemplate } from '../../src/templates/csharp';
import { phpTemplate } from '../../src/templates/php';
import { goTemplate } from '../../src/templates/go';
import { rustTemplate } from '../../src/templates/rust';
import {
  createInitialLayout,
  splitPane,
  closePane,
  swapPanes,
  switchTabInLayout,
  openInOtherPane,
  onTabClosedInLayout,
  toggleWrapInLayout,
  setPaneWrap,
  sanitizeLayout,
  type LayoutState,
} from '../../src/lib/panes';
import { fnv1a, isDirty } from '../../src/lib/hash';
import {
  SHORTCUTS,
  matchesShortcut,
  findShortcutConflicts,
  type ShortcutDefinition,
} from '../../src/lib/shortcuts';
import {
  AVAILABLE_COMMANDS,
  parseCommand,
} from '../../src/lib/commands';
import { TOPICS, getTopic } from '../../src/help/topics';

// ============================================================================
// 1. LANGUAGE DETECTION, EXTENSION MAPPING & DOWNLOAD FILENAMES
// ============================================================================

describe('1. Language Detection, Extension Mapping & Download Filenames', () => {
  it('registry has exactly 20 languages', () => {
    expect(LANGUAGES.length).toBe(20);
  });

  it('all language IDs are unique strings', () => {
    const ids = LANGUAGES.map((l) => l.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(20);
  });

  it('csharp is present with label C# and defaultExtension cs', () => {
    const cs = LANGUAGES.find((l) => l.id === 'csharp');
    expect(cs).toBeDefined();
    expect(cs?.label).toBe('C#');
    expect(cs?.defaultExtension).toBe('cs');
    expect(cs?.extensions).toContain('cs');
    expect(cs?.extensions).toContain('csx');
  });

  it('plaintext has extensions txt, text, log', () => {
    const pt = LANGUAGES.find((l) => l.id === 'plaintext');
    expect(pt?.extensions).toEqual(['txt', 'text', 'log']);
  });

  it('javascript has extensions js, mjs, cjs, jsx', () => {
    const js = LANGUAGES.find((l) => l.id === 'javascript');
    expect(js?.extensions).toEqual(['js', 'mjs', 'cjs', 'jsx']);
  });

  it('typescript has extensions ts, mts, cts, tsx', () => {
    const ts = LANGUAGES.find((l) => l.id === 'typescript');
    expect(ts?.extensions).toEqual(['ts', 'mts', 'cts', 'tsx']);
  });

  it('python has extensions py, pyw', () => {
    const py = LANGUAGES.find((l) => l.id === 'python');
    expect(py?.extensions).toEqual(['py', 'pyw']);
  });

  it('html has extensions html, htm, xhtml', () => {
    const html = LANGUAGES.find((l) => l.id === 'html');
    expect(html?.extensions).toEqual(['html', 'htm', 'xhtml']);
  });

  it('css has extension css', () => {
    const css = LANGUAGES.find((l) => l.id === 'css');
    expect(css?.extensions).toEqual(['css']);
  });

  it('json has extensions json, jsonc, webmanifest', () => {
    const json = LANGUAGES.find((l) => l.id === 'json');
    expect(json?.extensions).toEqual(['json', 'jsonc', 'webmanifest']);
  });

  it('xml has extensions xml, svg, xsd, xsl, xslt, plist', () => {
    const xml = LANGUAGES.find((l) => l.id === 'xml');
    expect(xml?.extensions).toEqual(['xml', 'svg', 'xsd', 'xsl', 'xslt', 'plist']);
  });

  it('markdown has extensions md, markdown, mdown', () => {
    const md = LANGUAGES.find((l) => l.id === 'markdown');
    expect(md?.extensions).toEqual(['md', 'markdown', 'mdown']);
  });

  it('sql has extension sql', () => {
    const sql = LANGUAGES.find((l) => l.id === 'sql');
    expect(sql?.extensions).toEqual(['sql']);
  });

  it('shell has extensions sh, bash, zsh', () => {
    const sh = LANGUAGES.find((l) => l.id === 'shell');
    expect(sh?.extensions).toEqual(['sh', 'bash', 'zsh']);
  });

  it('yaml has extensions yml, yaml', () => {
    const yml = LANGUAGES.find((l) => l.id === 'yaml');
    expect(yml?.extensions).toEqual(['yml', 'yaml']);
  });

  it('java has extension java', () => {
    const java = LANGUAGES.find((l) => l.id === 'java');
    expect(java?.extensions).toEqual(['java']);
  });

  it('cpp has extensions cpp, cc, cxx, hpp, hh, hxx', () => {
    const cpp = LANGUAGES.find((l) => l.id === 'cpp');
    expect(cpp?.extensions).toEqual(['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx']);
  });

  it('c has extensions c, h', () => {
    const c = LANGUAGES.find((l) => l.id === 'c');
    expect(c?.extensions).toEqual(['c', 'h']);
  });

  it('php has extensions php, phtml', () => {
    const php = LANGUAGES.find((l) => l.id === 'php');
    expect(php?.extensions).toEqual(['php', 'phtml']);
  });

  it('ruby has extension rb', () => {
    const rb = LANGUAGES.find((l) => l.id === 'ruby');
    expect(rb?.extensions).toEqual(['rb']);
  });

  it('go has extension go', () => {
    const go = LANGUAGES.find((l) => l.id === 'go');
    expect(go?.extensions).toEqual(['go']);
  });

  it('rust has extension rs', () => {
    const rs = LANGUAGES.find((l) => l.id === 'rust');
    expect(rs?.extensions).toEqual(['rs']);
  });

  it('extensionOf extracts single extension .py', () => {
    expect(extensionOf('script.py')).toBe('py');
  });

  it('extensionOf extracts single extension .ts', () => {
    expect(extensionOf('main.ts')).toBe('ts');
  });

  it('extensionOf extracts extension from path', () => {
    expect(extensionOf('src/components/Header.tsx')).toBe('tsx');
  });

  it('extensionOf returns empty for dotfile .gitignore', () => {
    expect(extensionOf('.gitignore')).toBe('');
  });

  it('extensionOf returns empty for dotfile .env', () => {
    expect(extensionOf('.env')).toBe('');
  });

  it('extensionOf returns empty for dotfile .bashrc', () => {
    expect(extensionOf('.bashrc')).toBe('');
  });

  it('extensionOf returns empty for trailing dot "file."', () => {
    expect(extensionOf('file.')).toBe('');
  });

  it('extensionOf returns empty for string without dot "Makefile"', () => {
    expect(extensionOf('Makefile')).toBe('');
  });

  it('extensionOf returns empty for "LICENSE"', () => {
    expect(extensionOf('LICENSE')).toBe('');
  });

  it('extensionOf handles uppercase extensions (APP.PY -> py)', () => {
    expect(extensionOf('APP.PY')).toBe('py');
  });

  it('extensionOf handles mixed case extensions (Component.JsX -> jsx)', () => {
    expect(extensionOf('Component.JsX')).toBe('jsx');
  });

  it('extensionOf handles double extensions (archive.tar.gz -> gz)', () => {
    expect(extensionOf('archive.tar.gz')).toBe('gz');
  });

  it('extensionOf handles multiple dots (app.spec.test.ts -> ts)', () => {
    expect(extensionOf('app.spec.test.ts')).toBe('ts');
  });

  it('extensionOf handles leading and trailing spaces in name', () => {
    expect(extensionOf('   script.py   ')).toBe('py');
  });

  it('extensionOf returns empty for empty string', () => {
    expect(extensionOf('')).toBe('');
  });

  it('extensionOf returns empty for whitespace-only string', () => {
    expect(extensionOf('    ')).toBe('');
  });

  it('extensionOf handles filename with numbers (file123.rs -> rs)', () => {
    expect(extensionOf('file123.rs')).toBe('rs');
  });

  it('extensionOf handles filename with dashes and underscores (my-cool_file.go -> go)', () => {
    expect(extensionOf('my-cool_file.go')).toBe('go');
  });

  it('extensionOf rejects spaces within extension (file.t s -> "")', () => {
    expect(extensionOf('file.t s')).toBe('');
  });

  it('hasExtension returns true for file with extension', () => {
    expect(hasExtension('index.html')).toBe(true);
  });

  it('hasExtension returns false for dotfiles', () => {
    expect(hasExtension('.env.local')).toBe(true);
    expect(hasExtension('.env')).toBe(false);
  });

  it('hasExtension returns false for trailing dot', () => {
    expect(hasExtension('document.')).toBe(false);
  });

  it('hasExtension returns false for Untitled-1', () => {
    expect(hasExtension('Untitled-1')).toBe(false);
  });

  it('detectLanguage returns python for main.py', () => {
    expect(detectLanguage('main.py')).toBe('python');
  });

  it('detectLanguage returns python for script.pyw', () => {
    expect(detectLanguage('script.pyw')).toBe('python');
  });

  it('detectLanguage returns javascript for index.js', () => {
    expect(detectLanguage('index.js')).toBe('javascript');
  });

  it('detectLanguage returns javascript for module.mjs', () => {
    expect(detectLanguage('module.mjs')).toBe('javascript');
  });

  it('detectLanguage returns javascript for bundle.cjs', () => {
    expect(detectLanguage('bundle.cjs')).toBe('javascript');
  });

  it('detectLanguage returns javascript for component.jsx', () => {
    expect(detectLanguage('component.jsx')).toBe('javascript');
  });

  it('detectLanguage returns typescript for app.ts', () => {
    expect(detectLanguage('app.ts')).toBe('typescript');
  });

  it('detectLanguage returns typescript for module.mts', () => {
    expect(detectLanguage('module.mts')).toBe('typescript');
  });

  it('detectLanguage returns typescript for bundle.cts', () => {
    expect(detectLanguage('bundle.cts')).toBe('typescript');
  });

  it('detectLanguage returns typescript for component.tsx', () => {
    expect(detectLanguage('component.tsx')).toBe('typescript');
  });

  it('detectLanguage returns html for page.html', () => {
    expect(detectLanguage('page.html')).toBe('html');
  });

  it('detectLanguage returns html for page.htm', () => {
    expect(detectLanguage('page.htm')).toBe('html');
  });

  it('detectLanguage returns css for styles.css', () => {
    expect(detectLanguage('styles.css')).toBe('css');
  });

  it('detectLanguage returns json for config.json', () => {
    expect(detectLanguage('config.json')).toBe('json');
  });

  it('detectLanguage returns json for tsconfig.jsonc', () => {
    expect(detectLanguage('tsconfig.jsonc')).toBe('json');
  });

  it('detectLanguage returns json for manifest.webmanifest', () => {
    expect(detectLanguage('manifest.webmanifest')).toBe('json');
  });

  it('detectLanguage returns markdown for README.md', () => {
    expect(detectLanguage('README.md')).toBe('markdown');
  });

  it('detectLanguage returns sql for query.sql', () => {
    expect(detectLanguage('query.sql')).toBe('sql');
  });

  it('detectLanguage returns shell for deploy.sh', () => {
    expect(detectLanguage('deploy.sh')).toBe('shell');
  });

  it('detectLanguage returns shell for run.bash', () => {
    expect(detectLanguage('run.bash')).toBe('shell');
  });

  it('detectLanguage returns yaml for config.yml', () => {
    expect(detectLanguage('config.yml')).toBe('yaml');
  });

  it('detectLanguage returns yaml for config.yaml', () => {
    expect(detectLanguage('config.yaml')).toBe('yaml');
  });

  it('detectLanguage returns java for App.java', () => {
    expect(detectLanguage('App.java')).toBe('java');
  });

  it('detectLanguage returns cpp for main.cpp', () => {
    expect(detectLanguage('main.cpp')).toBe('cpp');
  });

  it('detectLanguage returns cpp for utils.cxx', () => {
    expect(detectLanguage('utils.cxx')).toBe('cpp');
  });

  it('detectLanguage returns cpp for header.hpp', () => {
    expect(detectLanguage('header.hpp')).toBe('cpp');
  });

  it('detectLanguage returns c for library.c', () => {
    expect(detectLanguage('library.c')).toBe('c');
  });

  it('detectLanguage returns c for header.h', () => {
    expect(detectLanguage('header.h')).toBe('c');
  });

  it('detectLanguage returns csharp for Program.cs', () => {
    expect(detectLanguage('Program.cs')).toBe('csharp');
  });

  it('detectLanguage returns csharp for script.csx', () => {
    expect(detectLanguage('script.csx')).toBe('csharp');
  });

  it('detectLanguage returns php for index.php', () => {
    expect(detectLanguage('index.php')).toBe('php');
  });

  it('detectLanguage returns ruby for app.rb', () => {
    expect(detectLanguage('app.rb')).toBe('ruby');
  });

  it('detectLanguage returns go for main.go', () => {
    expect(detectLanguage('main.go')).toBe('go');
  });

  it('detectLanguage returns rust for lib.rs', () => {
    expect(detectLanguage('lib.rs')).toBe('rust');
  });

  it('detectLanguage returns xml for doc.xml', () => {
    expect(detectLanguage('doc.xml')).toBe('xml');
  });

  it('detectLanguage returns xml for icon.svg', () => {
    expect(detectLanguage('icon.svg')).toBe('xml');
  });

  it('detectLanguage returns undefined for unknown extension .unknown123', () => {
    expect(detectLanguage('file.unknown123')).toBeUndefined();
  });

  it('detectLanguage returns undefined for extensionless file', () => {
    expect(detectLanguage('Dockerfile')).toBeUndefined();
  });

  it('getLanguage returns language info for python', () => {
    const lang = getLanguage('python');
    expect(lang?.id).toBe('python');
    expect(lang?.label).toBe('Python');
  });

  it('getLanguage returns undefined for non-existent language id', () => {
    expect(getLanguage('nonexistent_lang')).toBeUndefined();
  });

  it('languageLabel returns label for known language', () => {
    expect(languageLabel('csharp')).toBe('C#');
    expect(languageLabel('typescript')).toBe('TypeScript');
  });

  it('languageLabel falls back to id for unknown language', () => {
    expect(languageLabel('unknown_lang')).toBe('unknown_lang');
  });

  it('getExtension returns default extension for all 20 languages', () => {
    for (const lang of LANGUAGES) {
      expect(getExtension(lang.id)).toBe(lang.defaultExtension);
    }
  });

  it('getExtension falls back to txt for unknown language', () => {
    expect(getExtension('xyz_unknown')).toBe('txt');
  });

  it('downloadFileName preserves existing extension .html', () => {
    expect(downloadFileName('index.html', 'html')).toBe('index.html');
  });

  it('downloadFileName preserves existing extension .py even if language is different', () => {
    expect(downloadFileName('script.py', 'javascript')).toBe('script.py');
  });

  it('downloadFileName appends default extension when filename has no extension', () => {
    expect(downloadFileName('Untitled-1', 'python')).toBe('Untitled-1.py');
    expect(downloadFileName('notes', 'markdown')).toBe('notes.md');
    expect(downloadFileName('myclass', 'csharp')).toBe('myclass.cs');
  });

  it('downloadFileName defaults empty name to Untitled.<ext>', () => {
    expect(downloadFileName('', 'rust')).toBe('Untitled.rs');
  });

  it('downloadFileName defaults whitespace name to Untitled.<ext>', () => {
    expect(downloadFileName('   ', 'go')).toBe('Untitled.go');
  });

  it('downloadFileName appends default extension to dotfiles lacking standard extension', () => {
    expect(downloadFileName('.env', 'shell')).toBe('.env.sh');
  });

  it('downloadFileName preserves double extension file', () => {
    expect(downloadFileName('app.min.js', 'javascript')).toBe('app.min.js');
  });
});

// ============================================================================
// 2. STARTER TEMPLATES SUITE (ALL 15 TEMPLATES)
// ============================================================================

describe('2. Starter Templates Suite (All 15 Templates)', () => {
  it('TEMPLATES registry contains exactly 15 templates', () => {
    expect(TEMPLATES.length).toBe(15);
  });

  it('all 15 template IDs are distinct', () => {
    const ids = TEMPLATES.map((t) => t.id);
    expect(new Set(ids).size).toBe(15);
  });

  it('contains expected template IDs set', () => {
    const ids = new Set(TEMPLATES.map((t) => t.id));
    const expected = [
      'html', 'css', 'javascript', 'typescript', 'python',
      'json', 'markdown', 'sql', 'java', 'c',
      'cpp', 'csharp', 'php', 'go', 'rust',
    ];
    for (const exp of expected) {
      expect(ids.has(exp)).toBe(true);
    }
  });

  it('every template has a non-empty displayName', () => {
    for (const t of TEMPLATES) {
      expect(t.displayName.trim().length).toBeGreaterThan(0);
    }
  });

  it('every template has a non-empty description', () => {
    for (const t of TEMPLATES) {
      expect(t.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('every template has substantial content (> 30 characters)', () => {
    for (const t of TEMPLATES) {
      expect(t.content.trim().length).toBeGreaterThan(30);
    }
  });

  it('every template content ends with a newline', () => {
    for (const t of TEMPLATES) {
      expect(t.content.endsWith('\n')).toBe(true);
    }
  });

  it('every template language exists in LANGUAGES registry', () => {
    const knownLangs = new Set(LANGUAGES.map((l) => l.id));
    for (const t of TEMPLATES) {
      expect(knownLangs.has(t.language)).toBe(true);
    }
  });

  it('every template extensions array has at least one extension', () => {
    for (const t of TEMPLATES) {
      expect(t.extensions.length).toBeGreaterThan(0);
    }
  });

  it('every template has cursor defined with line >= 1 and column >= 1', () => {
    for (const t of TEMPLATES) {
      expect(t.cursor).toBeDefined();
      expect(t.cursor!.line).toBeGreaterThanOrEqual(1);
      expect(t.cursor!.column).toBeGreaterThanOrEqual(1);
    }
  });

  it('every template cursor line is within total lines of content', () => {
    for (const t of TEMPLATES) {
      const lineCount = t.content.split('\n').length;
      expect(t.cursor!.line).toBeLessThanOrEqual(lineCount);
    }
  });

  // HTML Template
  it('html template has correct metadata', () => {
    expect(htmlTemplate.id).toBe('html');
    expect(htmlTemplate.language).toBe('html');
    expect(htmlTemplate.displayName).toBe('HTML5 Boilerplate');
    expect(htmlTemplate.extensions).toContain('html');
  });

  it('html template contains HTML5 structure', () => {
    expect(htmlTemplate.content).toContain('<!DOCTYPE html>');
    expect(htmlTemplate.content).toContain('<html lang="en">');
    expect(htmlTemplate.content).toContain('<meta charset="UTF-8">');
    expect(htmlTemplate.content).toContain('<title>Document</title>');
  });

  it('html template has correct cursor position', () => {
    expect(htmlTemplate.cursor).toEqual({ line: 9, column: 3 });
  });

  // CSS Template
  it('css template has correct metadata', () => {
    expect(cssTemplate.id).toBe('css');
    expect(cssTemplate.language).toBe('css');
    expect(cssTemplate.displayName).toBe('CSS Stylesheet');
    expect(cssTemplate.extensions).toContain('css');
  });

  it('css template contains box-sizing reset and CSS variables', () => {
    expect(cssTemplate.content).toContain('box-sizing: border-box;');
    expect(cssTemplate.content).toContain(':root {');
    expect(cssTemplate.content).toContain('--font-family');
  });

  it('css template has correct cursor position', () => {
    expect(cssTemplate.cursor).toEqual({ line: 18, column: 1 });
  });

  // JavaScript Template
  it('javascript template has correct metadata', () => {
    expect(javascriptTemplate.id).toBe('javascript');
    expect(javascriptTemplate.language).toBe('javascript');
    expect(javascriptTemplate.displayName).toBe('JavaScript (ESM)');
    expect(javascriptTemplate.extensions).toContain('js');
  });

  it('javascript template contains ESM export and main call', () => {
    expect(javascriptTemplate.content).toContain('export function main()');
    expect(javascriptTemplate.content).toContain('main();');
  });

  it('javascript template has correct cursor position', () => {
    expect(javascriptTemplate.cursor).toEqual({ line: 6, column: 3 });
  });

  // TypeScript Template
  it('typescript template has correct metadata', () => {
    expect(typescriptTemplate.id).toBe('typescript');
    expect(typescriptTemplate.language).toBe('typescript');
    expect(typescriptTemplate.displayName).toBe('TypeScript Module');
    expect(typescriptTemplate.extensions).toContain('ts');
  });

  it('typescript template contains interface and async main', () => {
    expect(typescriptTemplate.content).toContain('export interface AppConfig');
    expect(typescriptTemplate.content).toContain('export async function main(): Promise<void>');
    expect(typescriptTemplate.content).toContain('main().catch(console.error);');
  });

  it('typescript template has correct cursor position', () => {
    expect(typescriptTemplate.cursor).toEqual({ line: 16, column: 3 });
  });

  // Python Template
  it('python template has correct metadata', () => {
    expect(pythonTemplate.id).toBe('python');
    expect(pythonTemplate.language).toBe('python');
    expect(pythonTemplate.displayName).toBe('Python Script');
    expect(pythonTemplate.extensions).toContain('py');
  });

  it('python template contains shebang, type hinted main, and sys.exit guard', () => {
    expect(pythonTemplate.content).toContain('#!/usr/bin/env python3');
    expect(pythonTemplate.content).toContain('def main() -> int:');
    expect(pythonTemplate.content).toContain('if __name__ == "__main__":');
    expect(pythonTemplate.content).toContain('sys.exit(main())');
  });

  it('python template has correct cursor position', () => {
    expect(pythonTemplate.cursor).toEqual({ line: 8, column: 5 });
  });

  // JSON Template
  it('json template has correct metadata', () => {
    expect(jsonTemplate.id).toBe('json');
    expect(jsonTemplate.language).toBe('json');
    expect(jsonTemplate.displayName).toBe('JSON Document');
    expect(jsonTemplate.extensions).toContain('json');
  });

  it('json template is valid JSON parseable', () => {
    const parsed = JSON.parse(jsonTemplate.content);
    expect(parsed.name).toBe('example-project');
    expect(parsed.version).toBe('1.0.0');
    expect(parsed.settings.enabled).toBe(true);
  });

  it('json template has correct cursor position', () => {
    expect(jsonTemplate.cursor).toEqual({ line: 5, column: 18 });
  });

  // Markdown Template
  it('markdown template has correct metadata', () => {
    expect(markdownTemplate.id).toBe('markdown');
    expect(markdownTemplate.language).toBe('markdown');
    expect(markdownTemplate.displayName).toBe('Markdown Document');
    expect(markdownTemplate.extensions).toContain('md');
  });

  it('markdown template contains markdown headings, checklist, code block', () => {
    expect(markdownTemplate.content).toContain('# Document Title');
    expect(markdownTemplate.content).toContain('```bash');
    expect(markdownTemplate.content).toContain('- [x] Initial item');
  });

  it('markdown template has correct cursor position', () => {
    expect(markdownTemplate.cursor).toEqual({ line: 3, column: 1 });
  });

  // SQL Template
  it('sql template has correct metadata', () => {
    expect(sqlTemplate.id).toBe('sql');
    expect(sqlTemplate.language).toBe('sql');
    expect(sqlTemplate.displayName).toBe('SQL Migration / Query');
    expect(sqlTemplate.extensions).toContain('sql');
  });

  it('sql template contains CREATE TABLE, CREATE INDEX, SELECT', () => {
    expect(sqlTemplate.content).toContain('CREATE TABLE IF NOT EXISTS users');
    expect(sqlTemplate.content).toContain('CREATE INDEX IF NOT EXISTS idx_users_username');
    expect(sqlTemplate.content).toContain('SELECT id, username, email');
  });

  it('sql template has correct cursor position', () => {
    expect(sqlTemplate.cursor).toEqual({ line: 15, column: 1 });
  });

  // Java Template
  it('java template has correct metadata', () => {
    expect(javaTemplate.id).toBe('java');
    expect(javaTemplate.language).toBe('java');
    expect(javaTemplate.displayName).toBe('Java Class');
    expect(javaTemplate.extensions).toContain('java');
  });

  it('java template contains package, class Main, and public static void main', () => {
    expect(javaTemplate.content).toContain('package com.example;');
    expect(javaTemplate.content).toContain('public class Main');
    expect(javaTemplate.content).toContain('public static void main(String[] args)');
  });

  it('java template has correct cursor position', () => {
    expect(javaTemplate.cursor).toEqual({ line: 5, column: 9 });
  });

  // C Template
  it('c template has correct metadata', () => {
    expect(cTemplate.id).toBe('c');
    expect(cTemplate.language).toBe('c');
    expect(cTemplate.displayName).toBe('C Program');
    expect(cTemplate.extensions).toContain('c');
  });

  it('c template contains stdio, stdlib, main, EXIT_SUCCESS', () => {
    expect(cTemplate.content).toContain('#include <stdio.h>');
    expect(cTemplate.content).toContain('#include <stdlib.h>');
    expect(cTemplate.content).toContain('int main(int argc, char *argv[])');
    expect(cTemplate.content).toContain('return EXIT_SUCCESS;');
  });

  it('c template has correct cursor position', () => {
    expect(cTemplate.cursor).toEqual({ line: 5, column: 5 });
  });

  // C++ Template
  it('cpp template has correct metadata', () => {
    expect(cppTemplate.id).toBe('cpp');
    expect(cppTemplate.language).toBe('cpp');
    expect(cppTemplate.displayName).toBe('C++ Program');
    expect(cppTemplate.extensions).toContain('cpp');
  });

  it('cpp template contains iostream, vector, std::vector', () => {
    expect(cppTemplate.content).toContain('#include <iostream>');
    expect(cppTemplate.content).toContain('#include <vector>');
    expect(cppTemplate.content).toContain('std::vector<std::string>');
  });

  it('cpp template has correct cursor position', () => {
    expect(cppTemplate.cursor).toEqual({ line: 6, column: 5 });
  });

  // C# Template
  it('csharp template has correct metadata', () => {
    expect(csharpTemplate.id).toBe('csharp');
    expect(csharpTemplate.language).toBe('csharp');
    expect(csharpTemplate.displayName).toBe('C# Program');
    expect(csharpTemplate.extensions).toContain('cs');
  });

  it('csharp template contains using System, namespace, Program, Main', () => {
    expect(csharpTemplate.content).toContain('using System;');
    expect(csharpTemplate.content).toContain('namespace Example');
    expect(csharpTemplate.content).toContain('internal class Program');
    expect(csharpTemplate.content).toContain('static void Main(string[] args)');
  });

  it('csharp template has correct cursor position', () => {
    expect(csharpTemplate.cursor).toEqual({ line: 9, column: 13 });
  });

  // PHP Template
  it('php template has correct metadata', () => {
    expect(phpTemplate.id).toBe('php');
    expect(phpTemplate.language).toBe('php');
    expect(phpTemplate.displayName).toBe('PHP Script');
    expect(phpTemplate.extensions).toContain('php');
  });

  it('php template contains <?php, declare strict_types, namespace, Application', () => {
    expect(phpTemplate.content).toContain('<?php');
    expect(phpTemplate.content).toContain('declare(strict_types=1);');
    expect(phpTemplate.content).toContain('namespace App;');
    expect(phpTemplate.content).toContain('final class Application');
  });

  it('php template has correct cursor position', () => {
    expect(phpTemplate.cursor).toEqual({ line: 11, column: 9 });
  });

  // Go Template
  it('go template has correct metadata', () => {
    expect(goTemplate.id).toBe('go');
    expect(goTemplate.language).toBe('go');
    expect(goTemplate.displayName).toBe('Go Program');
    expect(goTemplate.extensions).toContain('go');
  });

  it('go template contains package main, fmt, func main', () => {
    expect(goTemplate.content).toContain('package main');
    expect(goTemplate.content).toContain('import "fmt"');
    expect(goTemplate.content).toContain('func main()');
  });

  it('go template has correct cursor position', () => {
    expect(goTemplate.cursor).toEqual({ line: 6, column: 2 });
  });

  // Rust Template
  it('rust template has correct metadata', () => {
    expect(rustTemplate.id).toBe('rust');
    expect(rustTemplate.language).toBe('rust');
    expect(rustTemplate.displayName).toBe('Rust Program');
    expect(rustTemplate.extensions).toContain('rs');
  });

  it('rust template contains fn main and println', () => {
    expect(rustTemplate.content).toContain('fn main()');
    expect(rustTemplate.content).toContain('println!("Hello from Rust!");');
  });

  it('rust template has correct cursor position', () => {
    expect(rustTemplate.cursor).toEqual({ line: 2, column: 5 });
  });

  // Lookups via templateFor
  it('templateFor returns template for html', () => {
    expect(templateFor('html')?.id).toBe('html');
  });

  it('templateFor returns template for css', () => {
    expect(templateFor('css')?.id).toBe('css');
  });

  it('templateFor returns template for javascript', () => {
    expect(templateFor('javascript')?.id).toBe('javascript');
  });

  it('templateFor returns template for typescript', () => {
    expect(templateFor('typescript')?.id).toBe('typescript');
  });

  it('templateFor returns template for python', () => {
    expect(templateFor('python')?.id).toBe('python');
  });

  it('templateFor returns template for json', () => {
    expect(templateFor('json')?.id).toBe('json');
  });

  it('templateFor returns template for markdown', () => {
    expect(templateFor('markdown')?.id).toBe('markdown');
  });

  it('templateFor returns template for sql', () => {
    expect(templateFor('sql')?.id).toBe('sql');
  });

  it('templateFor returns template for java', () => {
    expect(templateFor('java')?.id).toBe('java');
  });

  it('templateFor returns template for c', () => {
    expect(templateFor('c')?.id).toBe('c');
  });

  it('templateFor returns template for cpp', () => {
    expect(templateFor('cpp')?.id).toBe('cpp');
  });

  it('templateFor returns template for csharp', () => {
    expect(templateFor('csharp')?.id).toBe('csharp');
  });

  it('templateFor returns template for php', () => {
    expect(templateFor('php')?.id).toBe('php');
  });

  it('templateFor returns template for go', () => {
    expect(templateFor('go')?.id).toBe('go');
  });

  it('templateFor returns template for rust', () => {
    expect(templateFor('rust')?.id).toBe('rust');
  });

  it('templateFor returns undefined for plaintext', () => {
    expect(templateFor('plaintext')).toBeUndefined();
  });

  it('templateFor returns undefined for shell', () => {
    expect(templateFor('shell')).toBeUndefined();
  });

  it('templateFor returns undefined for unknown language', () => {
    expect(templateFor('unknown')).toBeUndefined();
  });

  // Lookups via templateForExtension
  it('templateForExtension works with leading dot (.html)', () => {
    expect(templateForExtension('.html')?.id).toBe('html');
  });

  it('templateForExtension works without leading dot (html)', () => {
    expect(templateForExtension('html')?.id).toBe('html');
  });

  it('templateForExtension works for .py', () => {
    expect(templateForExtension('.py')?.id).toBe('python');
  });

  it('templateForExtension works for .ts', () => {
    expect(templateForExtension('.ts')?.id).toBe('typescript');
  });

  it('templateForExtension works for .cs', () => {
    expect(templateForExtension('.cs')?.id).toBe('csharp');
  });

  it('templateForExtension works for .rs', () => {
    expect(templateForExtension('.rs')?.id).toBe('rust');
  });

  it('templateForExtension is case-insensitive (.PY -> python)', () => {
    expect(templateForExtension('.PY')?.id).toBe('python');
    expect(templateForExtension('TS')?.id).toBe('typescript');
  });

  it('templateForExtension returns undefined for unrecognized extension', () => {
    expect(templateForExtension('.unknown')).toBeUndefined();
    expect(templateForExtension('xyz')).toBeUndefined();
  });
});

// ============================================================================
// 3. SPLIT PANE REDUCER & LAYOUT SANITIZATION
// ============================================================================

describe('3. Split Pane Reducer & Layout Sanitization', () => {
  it('createInitialLayout initializes single-pane layout for default fileId 1', () => {
    const layout = createInitialLayout();
    expect(layout.split).toBe(false);
    expect(layout.direction).toBe('horizontal');
    expect(layout.sizes).toEqual([100, 0]);
    expect(layout.focused).toBe('a');
    expect(layout.panes.a.fileId).toBe(1);
    expect(layout.panes.a.wrap).toBe(false);
    expect(layout.panes.b).toBeUndefined();
  });

  it('createInitialLayout initializes for custom fileId 42', () => {
    const layout = createInitialLayout(42);
    expect(layout.panes.a.fileId).toBe(42);
    expect(layout.focused).toBe('a');
    expect(layout.split).toBe(false);
  });

  it('splitPane splits horizontally when 2 tabs available', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);

    expect(split.split).toBe(true);
    expect(split.direction).toBe('horizontal');
    expect(split.sizes).toEqual([50, 50]);
    expect(split.focused).toBe('b');
    expect(split.panes.a.fileId).toBe(1);
    expect(split.panes.b?.fileId).toBe(2);
    expect(split.panes.b?.wrap).toBe(false);
  });

  it('splitPane splits vertically when 2 tabs available', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'vertical', tabs);

    expect(split.split).toBe(true);
    expect(split.direction).toBe('vertical');
    expect(split.focused).toBe('b');
  });

  it('splitPane with 1 available tab uses fallbackTabId callback', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }];
    const split = splitPane(initial, 'horizontal', tabs, () => 99);

    expect(split.panes.b?.fileId).toBe(99);
  });

  it('splitPane with 1 tab and no callback defaults second tab to currentFileId + 1', () => {
    const initial = createInitialLayout(5);
    const tabs = [{ id: 5 }];
    const split = splitPane(initial, 'horizontal', tabs);

    expect(split.panes.b?.fileId).toBe(6);
  });

  it('splitPane with 3 tabs picks first tab that is not currentFileId', () => {
    const initial = createInitialLayout(2);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs);

    expect(split.panes.a.fileId).toBe(2);
    expect(split.panes.b?.fileId).toBe(1);
  });

  it('splitPane is no-op if already split in the same direction', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split1 = splitPane(initial, 'horizontal', tabs);
    const split2 = splitPane(split1, 'horizontal', tabs);

    expect(split1).toBe(split2);
  });

  it('splitPane toggles direction if already split in different direction', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const splitH = splitPane(initial, 'horizontal', tabs);
    const splitV = splitPane(splitH, 'vertical', tabs);

    expect(splitV.direction).toBe('vertical');
    expect(splitV.split).toBe(true);
    expect(splitV.panes.a.fileId).toBe(1);
    expect(splitV.panes.b?.fileId).toBe(2);
  });

  it('splitPane preserves pane A wrap state', () => {
    const initial = createInitialLayout(1);
    initial.panes.a.wrap = true;
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);

    expect(split.panes.a.wrap).toBe(true);
    expect(split.panes.b?.wrap).toBe(false);
  });

  it('closePane is no-op when not split', () => {
    const initial = createInitialLayout(1);
    const closed = closePane(initial, 'b');
    expect(closed).toBe(initial);
  });

  it('closePane B collapses split and keeps pane A', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const closed = closePane(split, 'b');

    expect(closed.split).toBe(false);
    expect(closed.sizes).toEqual([100, 0]);
    expect(closed.focused).toBe('a');
    expect(closed.panes.a.fileId).toBe(1);
    expect(closed.panes.b).toBeUndefined();
  });

  it('closePane A collapses split and promotes pane B to pane A', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    split.panes.b!.wrap = true;

    const closed = closePane(split, 'a');
    expect(closed.split).toBe(false);
    expect(closed.sizes).toEqual([100, 0]);
    expect(closed.focused).toBe('a');
    expect(closed.panes.a.fileId).toBe(2);
    expect(closed.panes.a.wrap).toBe(true);
    expect(closed.panes.b).toBeUndefined();
  });

  it('swapPanes is no-op when not split', () => {
    const initial = createInitialLayout(1);
    const swapped = swapPanes(initial);
    expect(swapped).toBe(initial);
  });

  it('swapPanes swaps contents between pane A and pane B', () => {
    const initial = createInitialLayout(1);
    initial.panes.a.wrap = true;
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs); // pane A: 1 (wrap: true), pane B: 2 (wrap: false)

    const swapped = swapPanes(split);
    expect(swapped.panes.a.fileId).toBe(2);
    expect(swapped.panes.a.wrap).toBe(false);
    expect(swapped.panes.b?.fileId).toBe(1);
    expect(swapped.panes.b?.wrap).toBe(true);
  });

  it('swapPanes preserves focused pane ID', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);
    expect(split.focused).toBe('b');

    const swapped = swapPanes(split);
    expect(swapped.focused).toBe('b');
  });

  it('swapping panes twice restores original layout', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs);

    const swapped2 = swapPanes(swapPanes(split));
    expect(swapped2.panes.a.fileId).toBe(split.panes.a.fileId);
    expect(swapped2.panes.b?.fileId).toBe(split.panes.b?.fileId);
  });

  it('switchTabInLayout in single pane switches fileId', () => {
    const initial = createInitialLayout(1);
    const res = switchTabInLayout(initial, 2);

    expect(res.redirected).toBe(false);
    expect(res.layout.panes.a.fileId).toBe(2);
  });

  it('switchTabInLayout in single pane is no-op if same fileId', () => {
    const initial = createInitialLayout(1);
    const res = switchTabInLayout(initial, 1);

    expect(res.redirected).toBe(false);
    expect(res.layout).toBe(initial);
  });

  it('switchTabInLayout in single pane preserves wrap', () => {
    const initial = createInitialLayout(1);
    initial.panes.a.wrap = true;
    const res = switchTabInLayout(initial, 2);

    expect(res.layout.panes.a.wrap).toBe(true);
  });

  // Decision 11: Duplicate file prevention
  it('switchTabInLayout (Decision 11): clicking tab visible in pane B while focused on A redirects to B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // pane A: 1, pane B: 2, focused: b
    const focusedA: LayoutState = { ...split, focused: 'a' };

    const res = switchTabInLayout(focusedA, 2);
    expect(res.redirected).toBe(true);
    expect(res.layout.focused).toBe('b');
    expect(res.layout.panes.a.fileId).toBe(1);
    expect(res.layout.panes.b?.fileId).toBe(2);
  });

  it('switchTabInLayout (Decision 11): clicking tab visible in pane A while focused on B redirects to A', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // pane A: 1, pane B: 2, focused: b

    const res = switchTabInLayout(split, 1);
    expect(res.redirected).toBe(true);
    expect(res.layout.focused).toBe('a');
    expect(res.layout.panes.a.fileId).toBe(1);
    expect(res.layout.panes.b?.fileId).toBe(2);
  });

  it('switchTabInLayout: switching to file currently active in focused pane is no-op', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs); // focused: b, file: 2

    const res = switchTabInLayout(split, 2);
    expect(res.redirected).toBe(false);
    expect(res.layout).toBe(split);
  });

  it('switchTabInLayout: switching to third file updates focused pane A', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const focusedA: LayoutState = { ...split, focused: 'a' };

    const res = switchTabInLayout(focusedA, 3);
    expect(res.redirected).toBe(false);
    expect(res.layout.panes.a.fileId).toBe(3);
    expect(res.layout.panes.b?.fileId).toBe(2);
  });

  it('switchTabInLayout: switching to third file updates focused pane B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // focused: b

    const res = switchTabInLayout(split, 3);
    expect(res.redirected).toBe(false);
    expect(res.layout.panes.a.fileId).toBe(1);
    expect(res.layout.panes.b?.fileId).toBe(3);
  });

  it('openInOtherPane splits editor when single pane', () => {
    const initial = createInitialLayout(1);
    const opened = openInOtherPane(initial, 2);

    expect(opened.split).toBe(true);
    expect(opened.direction).toBe('horizontal');
    expect(opened.focused).toBe('b');
    expect(opened.panes.a.fileId).toBe(1);
    expect(opened.panes.b?.fileId).toBe(2);
  });

  it('openInOtherPane respects custom defaultDirection when single pane', () => {
    const initial = createInitialLayout(1);
    const opened = openInOtherPane(initial, 2, 'vertical');

    expect(opened.split).toBe(true);
    expect(opened.direction).toBe('vertical');
  });

  it('openInOtherPane updates other pane when already split (focused A -> updates B)', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs);
    const focusedA: LayoutState = { ...split, focused: 'a' };

    const opened = openInOtherPane(focusedA, 3);
    expect(opened.focused).toBe('b');
    expect(opened.panes.b?.fileId).toBe(3);
    expect(opened.panes.a.fileId).toBe(1);
  });

  it('openInOtherPane updates other pane when already split (focused B -> updates A)', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // focused B

    const opened = openInOtherPane(split, 3);
    expect(opened.focused).toBe('a');
    expect(opened.panes.a.fileId).toBe(3);
    expect(opened.panes.b?.fileId).toBe(2);
  });

  it('onTabClosedInLayout returns layout unchanged if remainingTabs is empty', () => {
    const initial = createInitialLayout(1);
    const res = onTabClosedInLayout(initial, 1, []);
    expect(res).toBe(initial);
  });

  it('onTabClosedInLayout in single pane: closing active file switches to remainingTabs[0]', () => {
    const initial = createInitialLayout(1);
    const res = onTabClosedInLayout(initial, 1, [{ id: 2 }, { id: 3 }]);

    expect(res.panes.a.fileId).toBe(2);
  });

  it('onTabClosedInLayout in single pane: closing inactive file is no-op', () => {
    const initial = createInitialLayout(1);
    const res = onTabClosedInLayout(initial, 9, [{ id: 1 }, { id: 2 }]);

    expect(res).toBe(initial);
  });

  it('onTabClosedInLayout in split: closing file not in either pane is no-op', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // A: 1, B: 2

    const res = onTabClosedInLayout(split, 9, tabs);
    expect(res).toBe(split);
  });

  it('onTabClosedInLayout in split: closing pane A file picks first tab not in B', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }];
    const split = splitPane(initial, 'horizontal', tabs); // A: 1, B: 2

    const res = onTabClosedInLayout(split, 1, [{ id: 2 }, { id: 3 }, { id: 4 }]);
    expect(res.split).toBe(true);
    expect(res.panes.a.fileId).toBe(3);
    expect(res.panes.b?.fileId).toBe(2);
  });

  it('onTabClosedInLayout in split: closing pane A file collapses split if only tab in B remains', () => {
    const initial = createInitialLayout(1);
    const split = splitPane(initial, 'horizontal', [{ id: 1 }, { id: 2 }]); // A: 1, B: 2

    const res = onTabClosedInLayout(split, 1, [{ id: 2 }]);
    expect(res.split).toBe(false);
    expect(res.panes.a.fileId).toBe(2);
  });

  it('onTabClosedInLayout in split: closing pane B file picks first tab not in A', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const split = splitPane(initial, 'horizontal', tabs); // A: 1, B: 2

    const res = onTabClosedInLayout(split, 2, [{ id: 1 }, { id: 3 }]);
    expect(res.split).toBe(true);
    expect(res.panes.a.fileId).toBe(1);
    expect(res.panes.b?.fileId).toBe(3);
  });

  it('onTabClosedInLayout in split: closing pane B file collapses split if only tab in A remains', () => {
    const initial = createInitialLayout(1);
    const split = splitPane(initial, 'horizontal', [{ id: 1 }, { id: 2 }]); // A: 1, B: 2

    const res = onTabClosedInLayout(split, 2, [{ id: 1 }]);
    expect(res.split).toBe(false);
    expect(res.panes.a.fileId).toBe(1);
  });

  it('toggleWrapInLayout toggles wrap on focused pane by default', () => {
    const initial = createInitialLayout(1);
    expect(initial.panes.a.wrap).toBe(false);

    const toggled = toggleWrapInLayout(initial);
    expect(toggled.panes.a.wrap).toBe(true);

    const toggledAgain = toggleWrapInLayout(toggled);
    expect(toggledAgain.panes.a.wrap).toBe(false);
  });

  it('toggleWrapInLayout toggles wrap on explicitly specified pane', () => {
    const initial = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }];
    const split = splitPane(initial, 'horizontal', tabs); // focused: b

    const wrappedA = toggleWrapInLayout(split, 'a');
    expect(wrappedA.panes.a.wrap).toBe(true);
    expect(wrappedA.panes.b?.wrap).toBe(false);
  });

  it('toggleWrapInLayout on non-existent pane returns layout unchanged', () => {
    const initial = createInitialLayout(1);
    const toggled = toggleWrapInLayout(initial, 'b');
    expect(toggled).toBe(initial);
  });

  it('setPaneWrap sets wrap state explicitly', () => {
    const initial = createInitialLayout(1);
    const setTrue = setPaneWrap(initial, 'a', true);
    expect(setTrue.panes.a.wrap).toBe(true);

    const setFalse = setPaneWrap(setTrue, 'a', false);
    expect(setFalse.panes.a.wrap).toBe(false);
  });

  it('setPaneWrap on non-existent pane is safe no-op', () => {
    const initial = createInitialLayout(1);
    const res = setPaneWrap(initial, 'b', true);
    expect(res).toBe(initial);
  });

  // Sanitization
  it('sanitizeLayout handles null saved layout', () => {
    const tabs = [{ id: 10 }];
    const sanitized = sanitizeLayout(null, tabs);

    expect(sanitized.split).toBe(false);
    expect(sanitized.panes.a.fileId).toBe(10);
  });

  it('sanitizeLayout handles undefined saved layout', () => {
    const tabs = [{ id: 20 }];
    const sanitized = sanitizeLayout(undefined, tabs);

    expect(sanitized.panes.a.fileId).toBe(20);
  });

  it('sanitizeLayout handles non-object primitive saved layout', () => {
    const tabs = [{ id: 30 }];
    expect(sanitizeLayout('invalid-json', tabs).panes.a.fileId).toBe(30);
    expect(sanitizeLayout(12345, tabs).panes.a.fileId).toBe(30);
    expect(sanitizeLayout(true, tabs).panes.a.fileId).toBe(30);
  });

  it('sanitizeLayout handles empty object saved layout', () => {
    const tabs = [{ id: 40 }];
    const sanitized = sanitizeLayout({}, tabs);

    expect(sanitized.split).toBe(false);
    expect(sanitized.panes.a.fileId).toBe(40);
  });

  it('sanitizeLayout corrects non-existent pane A fileId to validTabs[0]', () => {
    const tabs = [{ id: 50 }, { id: 60 }];
    const saved = {
      split: false,
      panes: { a: { fileId: 999, wrap: false } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.panes.a.fileId).toBe(50);
  });

  it('sanitizeLayout corrects non-numeric pane A fileId to validTabs[0]', () => {
    const tabs = [{ id: 70 }];
    const saved = {
      split: false,
      panes: { a: { fileId: 'not-a-number' as unknown as number, wrap: false } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.panes.a.fileId).toBe(70);
  });

  it('sanitizeLayout preserves valid pane A wrap boolean', () => {
    const tabs = [{ id: 1 }];
    const saved = {
      split: false,
      panes: { a: { fileId: 1, wrap: true } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.panes.a.wrap).toBe(true);
  });

  it('sanitizeLayout collapses split if split is true but pane B is missing', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      panes: { a: { fileId: 1, wrap: false } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.split).toBe(false);
    expect(sanitized.panes.b).toBeUndefined();
  });

  it('sanitizeLayout collapses split if only 1 valid tab is available', () => {
    const tabs = [{ id: 1 }];
    const saved = {
      split: true,
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.split).toBe(false);
    expect(sanitized.panes.a.fileId).toBe(1);
    expect(sanitized.panes.b).toBeUndefined();
  });

  it('sanitizeLayout resolves duplicate file between pane A and B', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 1, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.split).toBe(true);
    expect(sanitized.panes.a.fileId).toBe(1);
    expect(sanitized.panes.b?.fileId).toBe(2);
  });

  it('sanitizeLayout resolves non-existent pane B fileId by picking alternative tab', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 999, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.split).toBe(true);
    expect(sanitized.panes.b?.fileId).toBe(2);
  });

  it('sanitizeLayout defaults invalid direction to horizontal', () => {
    const tabs = [{ id: 1 }];
    const saved = {
      direction: 'diagonal' as unknown as 'horizontal',
      panes: { a: { fileId: 1, wrap: false } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.direction).toBe('horizontal');
  });

  it('sanitizeLayout preserves vertical direction', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      direction: 'vertical' as const,
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.direction).toBe('vertical');
  });

  it('sanitizeLayout preserves focused b when valid', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      focused: 'b' as const,
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.focused).toBe('b');
  });

  it('sanitizeLayout defaults invalid focused to a', () => {
    const tabs = [{ id: 1 }];
    const saved = {
      focused: 'c' as unknown as 'a',
      panes: { a: { fileId: 1, wrap: false } },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.focused).toBe('a');
  });

  it('sanitizeLayout preserves valid sizes array', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      sizes: [40, 60] as [number, number],
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.sizes).toEqual([40, 60]);
  });

  it('sanitizeLayout defaults malformed sizes array to [50, 50]', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const saved = {
      split: true,
      sizes: 'not-an-array' as unknown as [number, number],
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(saved, tabs);

    expect(sanitized.sizes).toEqual([50, 50]);
  });
});

// ============================================================================
// 4. HASH & DIRTY STATE TRACKING (FNV-1A & ISDIRTY)
// ============================================================================

describe('4. Hash & Dirty State Tracking (FNV-1a & isDirty)', () => {
  it('fnv1a of empty string returns 811c9dc5', () => {
    expect(fnv1a('')).toBe('811c9dc5');
  });

  it('fnv1a returns exactly 8 characters', () => {
    expect(fnv1a('a')).toHaveLength(8);
    expect(fnv1a('hello world')).toHaveLength(8);
    expect(fnv1a('very long test string'.repeat(100))).toHaveLength(8);
  });

  it('fnv1a returns lowercase hex characters', () => {
    const hash = fnv1a('Test String 123');
    expect(/^[0-9a-f]{8}$/.test(hash)).toBe(true);
  });

  it('fnv1a is deterministic', () => {
    const input = 'console.log("deterministic test");';
    expect(fnv1a(input)).toBe(fnv1a(input));
  });

  it('fnv1a produces different hashes for different ascii inputs', () => {
    expect(fnv1a('foo')).not.toBe(fnv1a('bar'));
    expect(fnv1a('test1')).not.toBe(fnv1a('test2'));
  });

  it('fnv1a avalanche effect: single character mutation completely alters hash', () => {
    const h1 = fnv1a('abc');
    const h2 = fnv1a('abd');
    expect(h1).not.toBe(h2);
  });

  it('fnv1a distinguishes space from empty string', () => {
    expect(fnv1a(' ')).not.toBe(fnv1a(''));
  });

  it('fnv1a distinguishes space, tab, newline, and carriage return', () => {
    const space = fnv1a(' ');
    const tab = fnv1a('\t');
    const nl = fnv1a('\n');
    const cr = fnv1a('\r');

    const set = new Set([space, tab, nl, cr]);
    expect(set.size).toBe(4);
  });

  it('fnv1a distinguishes LF from CRLF line endings', () => {
    expect(fnv1a('line1\nline2')).not.toBe(fnv1a('line1\r\nline2'));
  });

  it('fnv1a hashes multiline JavaScript code deterministically', () => {
    const code = `function add(a, b) {\n  return a + b;\n}`;
    expect(fnv1a(code)).toBe(fnv1a(code));
  });

  it('fnv1a hashes Unicode Arabic text deterministically', () => {
    const arabic = 'مرحبا بالعالم - محرر الأكواد';
    expect(fnv1a(arabic)).toHaveLength(8);
    expect(fnv1a(arabic)).toBe(fnv1a(arabic));
  });

  it('fnv1a hashes Unicode Japanese text deterministically', () => {
    const japanese = 'こんにちは世界';
    expect(fnv1a(japanese)).toHaveLength(8);
    expect(fnv1a(japanese)).toBe(fnv1a(japanese));
  });

  it('fnv1a hashes Unicode Cyrillic text deterministically', () => {
    const cyrillic = 'Привет мир';
    expect(fnv1a(cyrillic)).toHaveLength(8);
    expect(fnv1a(cyrillic)).toBe(fnv1a(cyrillic));
  });

  it('fnv1a hashes Emojis deterministically', () => {
    const emojis = '🚀✨🎉🔥💻';
    expect(fnv1a(emojis)).toHaveLength(8);
    expect(fnv1a(emojis)).toBe(fnv1a(emojis));
  });

  it('fnv1a handles mixed ASCII, Unicode and symbols', () => {
    const mixed = 'const greeting = "Hello, 世界! 🌍"; // comment';
    expect(fnv1a(mixed)).toHaveLength(8);
  });

  it('fnv1a handles null bytes in string', () => {
    const strWithNull = 'hello\0world';
    expect(fnv1a(strWithNull)).toHaveLength(8);
    expect(fnv1a(strWithNull)).not.toBe(fnv1a('helloworld'));
  });

  it('fnv1a hashes large text (10 KB) without error', () => {
    const large = 'A'.repeat(10 * 1024);
    expect(fnv1a(large)).toHaveLength(8);
  });

  it('fnv1a hashes very large text (100 KB) without error', () => {
    const huge = 'X'.repeat(100 * 1024);
    expect(fnv1a(huge)).toHaveLength(8);
  });

  it('isDirty returns false when savedContentHash is undefined (legacy tabs)', () => {
    expect(isDirty('some content', undefined)).toBe(false);
    expect(isDirty('', undefined)).toBe(false);
  });

  it('isDirty returns false when currentContent matches savedContentHash', () => {
    const content = 'clean code';
    const hash = fnv1a(content);
    expect(isDirty(content, hash)).toBe(false);
  });

  it('isDirty returns true when single character is appended', () => {
    const content = 'clean code';
    const hash = fnv1a(content);
    expect(isDirty(content + '!', hash)).toBe(true);
  });

  it('isDirty returns true when trailing newline is added', () => {
    const content = 'code without newline';
    const hash = fnv1a(content);
    expect(isDirty(content + '\n', hash)).toBe(true);
  });

  it('isDirty returns true when whitespace is modified', () => {
    const content = 'const x = 1;';
    const hash = fnv1a(content);
    expect(isDirty('const x  = 1;', hash)).toBe(true);
  });

  it('isDirty returns true when content is emptied but hash was non-empty', () => {
    const hash = fnv1a('non empty');
    expect(isDirty('', hash)).toBe(true);
  });

  it('isDirty returns false when empty content matches empty content hash', () => {
    const emptyHash = fnv1a('');
    expect(isDirty('', emptyHash)).toBe(false);
  });

  it('isDirty returns true when non-empty content compared to empty hash', () => {
    const emptyHash = fnv1a('');
    expect(isDirty('non empty', emptyHash)).toBe(true);
  });

  it('isDirty lifecycle: clean -> modified (dirty) -> reverted (clean)', () => {
    const original = 'original file content';
    const savedHash = fnv1a(original);

    // Initial state: clean
    expect(isDirty(original, savedHash)).toBe(false);

    // Edited: dirty
    const edited = original + ' with edit';
    expect(isDirty(edited, savedHash)).toBe(true);

    // Reverted: clean
    expect(isDirty(original, savedHash)).toBe(false);
  });

  it('isDirty handles unicode text changes', () => {
    const original = 'رسالة أصلية';
    const savedHash = fnv1a(original);

    expect(isDirty(original, savedHash)).toBe(false);
    expect(isDirty(original + ' إضافية', savedHash)).toBe(true);
  });

  it('isDirty handles middle deletion', () => {
    const original = 'abcdefghij';
    const savedHash = fnv1a(original);
    const modified = 'abcfghij';

    expect(isDirty(modified, savedHash)).toBe(true);
  });
});

// ============================================================================
// 5. SHORTCUTS REGISTRY & CONFLICT DETECTION ENGINE
// ============================================================================

describe('5. Shortcuts Registry & Conflict Detection Engine', () => {
  it('SHORTCUTS contains at least 15 shortcut definitions', () => {
    expect(SHORTCUTS.length).toBeGreaterThanOrEqual(15);
  });

  it('all shortcut IDs are unique', () => {
    const ids = SHORTCUTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(SHORTCUTS.length);
  });

  it('every shortcut has non-empty keys, label, description, and group', () => {
    for (const s of SHORTCUTS) {
      expect(s.id.trim().length).toBeGreaterThan(0);
      expect(s.keys.trim().length).toBeGreaterThan(0);
      expect(s.label.trim().length).toBeGreaterThan(0);
      expect(s.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('all shortcuts belong to allowed groups', () => {
    const validGroups = new Set(['File', 'Edit', 'View', 'Panes', 'Navigation', 'Help']);
    for (const s of SHORTCUTS) {
      expect(validGroups.has(s.group)).toBe(true);
    }
  });

  it('all shortcuts have valid owner (app or monaco)', () => {
    for (const s of SHORTCUTS) {
      expect(s.owner === 'app' || s.owner === 'monaco').toBe(true);
    }
  });

  it('findShortcutConflicts returns empty array for default SHORTCUTS', () => {
    const conflicts = findShortcutConflicts(SHORTCUTS);
    expect(conflicts).toEqual([]);
  });

  it('findShortcutConflicts detects duplicate shortcuts when introduced', () => {
    const dummy: ShortcutDefinition[] = [
      { id: 'action1', keys: 'Alt+N', label: '1', description: '', group: 'File', owner: 'app' },
      { id: 'action2', keys: 'Alt+N', label: '2', description: '', group: 'File', owner: 'app' },
    ];
    const conflicts = findShortcutConflicts(dummy);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0]).toContain('action2');
    expect(conflicts[0]).toContain('action1');
  });

  it('findShortcutConflicts detects conflict with case variations (alt+n vs Alt+N)', () => {
    const dummy: ShortcutDefinition[] = [
      { id: 'a1', keys: 'Alt+N', label: '1', description: '', group: 'File', owner: 'app' },
      { id: 'a2', keys: 'alt+n', label: '2', description: '', group: 'File', owner: 'app' },
    ];
    const conflicts = findShortcutConflicts(dummy);
    expect(conflicts.length).toBe(1);
  });

  it('findShortcutConflicts detects conflict with modifier aliases (cmd vs meta)', () => {
    const dummy: ShortcutDefinition[] = [
      { id: 'a1', keys: 'Cmd+S', label: '1', description: '', group: 'File', owner: 'app' },
      { id: 'a2', keys: 'Meta+S', label: '2', description: '', group: 'File', owner: 'app' },
    ];
    const conflicts = findShortcutConflicts(dummy);
    expect(conflicts.length).toBe(1);
  });

  it('findShortcutConflicts ignores monaco owner shortcuts from conflicts', () => {
    const dummy: ShortcutDefinition[] = [
      { id: 'appAction', keys: 'Ctrl+F', label: 'App', description: '', group: 'Edit', owner: 'app' },
      { id: 'monacoAction', keys: 'Ctrl+F', label: 'Monaco', description: '', group: 'Edit', owner: 'monaco' },
    ];
    const conflicts = findShortcutConflicts(dummy);
    expect(conflicts).toEqual([]);
  });

  it('matchesShortcut matches Ctrl+S with ctrlKey', () => {
    expect(matchesShortcut({ key: 's', ctrlKey: true }, 'Ctrl+S')).toBe(true);
  });

  it('matchesShortcut matches Ctrl+S with metaKey (Mac Cmd+S)', () => {
    expect(matchesShortcut({ key: 's', metaKey: true }, 'Ctrl+S')).toBe(true);
  });

  it('matchesShortcut rejects Ctrl+S without ctrl or meta', () => {
    expect(matchesShortcut({ key: 's' }, 'Ctrl+S')).toBe(false);
  });

  it('matchesShortcut rejects Ctrl+S with wrong key', () => {
    expect(matchesShortcut({ key: 'x', ctrlKey: true }, 'Ctrl+S')).toBe(false);
  });

  it('matchesShortcut rejects Ctrl+S with extra alt modifier', () => {
    expect(matchesShortcut({ key: 's', ctrlKey: true, altKey: true }, 'Ctrl+S')).toBe(false);
  });

  it('matchesShortcut matches Ctrl+O for open file', () => {
    expect(matchesShortcut({ key: 'o', ctrlKey: true }, 'Ctrl+O')).toBe(true);
    expect(matchesShortcut({ key: 'o', metaKey: true }, 'Ctrl+O')).toBe(true);
  });

  it('matchesShortcut matches Alt+N for new tab', () => {
    expect(matchesShortcut({ key: 'n', altKey: true }, 'Alt+N')).toBe(true);
  });

  it('matchesShortcut rejects Alt+N without altKey', () => {
    expect(matchesShortcut({ key: 'n' }, 'Alt+N')).toBe(false);
  });

  it('matchesShortcut matches Alt+W for close tab', () => {
    expect(matchesShortcut({ key: 'w', altKey: true }, 'Alt+W')).toBe(true);
  });

  it('matchesShortcut matches Alt+Z for toggle wrap', () => {
    expect(matchesShortcut({ key: 'z', altKey: true }, 'Alt+Z')).toBe(true);
  });

  it('matchesShortcut matches Alt+1 for focus pane 1', () => {
    expect(matchesShortcut({ key: '1', altKey: true }, 'Alt+1')).toBe(true);
  });

  it('matchesShortcut matches Alt+2 for focus pane 2', () => {
    expect(matchesShortcut({ key: '2', altKey: true }, 'Alt+2')).toBe(true);
  });

  it('matchesShortcut matches Alt+Shift+N for new file', () => {
    expect(matchesShortcut({ key: 'n', altKey: true, shiftKey: true }, 'Alt+Shift+N')).toBe(true);
    expect(matchesShortcut({ key: 'N', altKey: true, shiftKey: true }, 'Alt+Shift+N')).toBe(true);
  });

  it('matchesShortcut rejects Alt+Shift+N if shiftKey is missing', () => {
    expect(matchesShortcut({ key: 'n', altKey: true }, 'Alt+Shift+N')).toBe(false);
  });

  it('matchesShortcut rejects Alt+Shift+N if altKey is missing', () => {
    expect(matchesShortcut({ key: 'n', shiftKey: true }, 'Alt+Shift+N')).toBe(false);
  });

  it('matchesShortcut matches Alt+Shift+S for swap panes', () => {
    expect(matchesShortcut({ key: 's', altKey: true, shiftKey: true }, 'Alt+Shift+S')).toBe(true);
  });

  it('matchesShortcut matches Alt+Shift+W for close split pane', () => {
    expect(matchesShortcut({ key: 'w', altKey: true, shiftKey: true }, 'Alt+Shift+W')).toBe(true);
  });

  it('matchesShortcut matches Ctrl+\\ with key backslash', () => {
    expect(matchesShortcut({ key: '\\', ctrlKey: true }, 'Ctrl+\\')).toBe(true);
  });

  it('matchesShortcut matches Ctrl+\\ with key pipe | (shifted backslash)', () => {
    expect(matchesShortcut({ key: '|', ctrlKey: true }, 'Ctrl+\\')).toBe(true);
  });

  it('matchesShortcut matches Ctrl+\\ with code Backslash', () => {
    expect(matchesShortcut({ key: 'Unidentified', code: 'Backslash', ctrlKey: true }, 'Ctrl+\\')).toBe(true);
  });

  it('matchesShortcut matches Alt+Shift+\\ with key backslash', () => {
    expect(matchesShortcut({ key: '\\', altKey: true, shiftKey: true }, 'Alt+Shift+\\')).toBe(true);
  });

  it('matchesShortcut matches Alt+Shift+\\ with key pipe |', () => {
    expect(matchesShortcut({ key: '|', altKey: true, shiftKey: true }, 'Alt+Shift+\\')).toBe(true);
  });

  it('matchesShortcut matches Alt+Shift+\\ with code Backslash', () => {
    expect(matchesShortcut({ key: '|', code: 'Backslash', altKey: true, shiftKey: true }, 'Alt+Shift+\\')).toBe(true);
  });

  it('matchesShortcut matches Alt+[ with key [', () => {
    expect(matchesShortcut({ key: '[', altKey: true }, 'Alt+[')).toBe(true);
  });

  it('matchesShortcut matches Alt+[ with code BracketLeft', () => {
    expect(matchesShortcut({ key: 'Unidentified', code: 'BracketLeft', altKey: true }, 'Alt+[')).toBe(true);
  });

  it('matchesShortcut matches Alt+] with key ]', () => {
    expect(matchesShortcut({ key: ']', altKey: true }, 'Alt+]')).toBe(true);
  });

  it('matchesShortcut matches Alt+] with code BracketRight', () => {
    expect(matchesShortcut({ key: 'Unidentified', code: 'BracketRight', altKey: true }, 'Alt+]')).toBe(true);
  });

  it('matchesShortcut matches comma-separated alternative 1 (F1)', () => {
    expect(matchesShortcut({ key: 'F1' }, 'F1, Ctrl+Shift+P')).toBe(true);
    expect(matchesShortcut({ key: 'f1' }, 'F1, Ctrl+Shift+P')).toBe(true);
  });

  it('matchesShortcut matches comma-separated alternative 2 (Ctrl+Shift+P)', () => {
    expect(matchesShortcut({ key: 'p', ctrlKey: true, shiftKey: true }, 'F1, Ctrl+Shift+P')).toBe(true);
  });

  it('matchesShortcut rejects when neither alternative matches', () => {
    expect(matchesShortcut({ key: 'F2' }, 'F1, Ctrl+Shift+P')).toBe(false);
    expect(matchesShortcut({ key: 'p', ctrlKey: true }, 'F1, Ctrl+Shift+P')).toBe(false);
  });
});

// ============================================================================
// 6. CLI COMMAND PARSER (CMDK COMMANDBAR)
// ============================================================================

describe('6. CLI Command Parser (cmdk CommandBar)', () => {
  it('AVAILABLE_COMMANDS contains at least 14 commands', () => {
    expect(AVAILABLE_COMMANDS.length).toBeGreaterThanOrEqual(14);
  });

  it('all command IDs in AVAILABLE_COMMANDS are unique', () => {
    const ids = AVAILABLE_COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(AVAILABLE_COMMANDS.length);
  });

  it('every command in AVAILABLE_COMMANDS has title, command, category', () => {
    for (const c of AVAILABLE_COMMANDS) {
      expect(c.title.trim().length).toBeGreaterThan(0);
      expect(c.command.trim().length).toBeGreaterThan(0);
      expect(c.category.trim().length).toBeGreaterThan(0);
    }
  });

  it('parseCommand returns unknown for empty string', () => {
    expect(parseCommand('')).toEqual({ kind: 'unknown', raw: '' });
  });

  it('parseCommand returns unknown for whitespace-only string', () => {
    expect(parseCommand('     ')).toEqual({ kind: 'unknown', raw: '' });
  });

  it('parseCommand parses /help without topic', () => {
    expect(parseCommand('/help')).toEqual({ kind: 'help', topic: undefined });
  });

  it('parseCommand parses help without slash', () => {
    expect(parseCommand('help')).toEqual({ kind: 'help', topic: undefined });
  });

  it('parseCommand parses /help with single word topic', () => {
    expect(parseCommand('/help panes')).toEqual({ kind: 'help', topic: 'panes' });
    expect(parseCommand('/help shortcuts')).toEqual({ kind: 'help', topic: 'shortcuts' });
  });

  it('parseCommand lowercases help topic', () => {
    expect(parseCommand('/help TEMPLATES')).toEqual({ kind: 'help', topic: 'templates' });
  });

  it('parseCommand parses /help with multi-word topic', () => {
    expect(parseCommand('/help split right')).toEqual({ kind: 'help', topic: 'split right' });
  });

  it('parseCommand parses /man without topic', () => {
    expect(parseCommand('/man')).toEqual({ kind: 'man', topic: undefined });
  });

  it('parseCommand parses man without slash and with topic', () => {
    expect(parseCommand('man overview')).toEqual({ kind: 'man', topic: 'overview' });
  });

  it('parseCommand parses /new', () => {
    expect(parseCommand('/new')).toEqual({ kind: 'new' });
  });

  it('parseCommand parses /newfile', () => {
    expect(parseCommand('/newfile')).toEqual({ kind: 'newfile' });
  });

  it('parseCommand parses /new-file', () => {
    expect(parseCommand('/new-file')).toEqual({ kind: 'newfile' });
  });

  it('parseCommand parses /open', () => {
    expect(parseCommand('/open')).toEqual({ kind: 'open' });
  });

  it('parseCommand parses /save', () => {
    expect(parseCommand('/save')).toEqual({ kind: 'save' });
  });

  it('parseCommand parses /split default as horizontal', () => {
    expect(parseCommand('/split')).toEqual({ kind: 'split', direction: 'horizontal' });
  });

  it('parseCommand parses /split right as horizontal', () => {
    expect(parseCommand('/split right')).toEqual({ kind: 'split', direction: 'horizontal' });
  });

  it('parseCommand parses /split horizontal as horizontal', () => {
    expect(parseCommand('/split horizontal')).toEqual({ kind: 'split', direction: 'horizontal' });
  });

  it('parseCommand parses /split down as vertical', () => {
    expect(parseCommand('/split down')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand parses /split vertical as vertical', () => {
    expect(parseCommand('/split vertical')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand parses /split v as vertical', () => {
    expect(parseCommand('/split v')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand parses /split stacked as vertical', () => {
    expect(parseCommand('/split stacked')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand explains invalid split directions instead of silently splitting horizontally', () => {
    expect(parseCommand('/split other')).toEqual({ kind: 'invalid', message: 'Usage: /split right | down.' });
  });

  it('parseCommand parses /close-split', () => {
    expect(parseCommand('/close-split')).toEqual({ kind: 'close-split' });
  });

  it('parseCommand parses /unsplit', () => {
    expect(parseCommand('/unsplit')).toEqual({ kind: 'close-split' });
  });

  it('parseCommand parses /swap', () => {
    expect(parseCommand('/swap')).toEqual({ kind: 'swap' });
  });

  it('parseCommand parses /wrap', () => {
    expect(parseCommand('/wrap')).toEqual({ kind: 'wrap' });
  });

  it('parseCommand parses /monaco', () => {
    expect(parseCommand('/monaco')).toEqual({ kind: 'monaco' });
  });

  it('parseCommand parses /about', () => {
    expect(parseCommand('/about')).toEqual({ kind: 'about' });
  });

  it('parseCommand parses /backup', () => {
    expect(parseCommand('/backup')).toEqual({ kind: 'backup' });
  });

  it('parseCommand parses /restore', () => {
    expect(parseCommand('/restore')).toEqual({ kind: 'restore' });
  });

  it('parseCommand is case-insensitive (/NEW -> new)', () => {
    expect(parseCommand('/NEW')).toEqual({ kind: 'new' });
  });

  it('parseCommand is case-insensitive (/SAVE -> save)', () => {
    expect(parseCommand('/SAVE')).toEqual({ kind: 'save' });
  });

  it('parseCommand is case-insensitive (/SPLIT DOWN -> split vertical)', () => {
    expect(parseCommand('/SPLIT DOWN')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand handles leading and trailing spaces', () => {
    expect(parseCommand('   /new   ')).toEqual({ kind: 'new' });
  });

  it('parseCommand handles extra internal spaces', () => {
    expect(parseCommand('/split    down')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parseCommand returns unknown for unrecognized command', () => {
    expect(parseCommand('/unknown-cmd')).toEqual({ kind: 'unknown', raw: '/unknown-cmd' });
  });

  it('parseCommand returns unknown for arbitrary text', () => {
    expect(parseCommand('some random input')).toEqual({ kind: 'unknown', raw: 'some random input' });
  });
});

// ============================================================================
// 7. HELP TOPICS & MONOSPACE MANUAL PAGES
// ============================================================================

describe('7. Help Topics & Monospace Manual Pages', () => {
  it('TOPICS contains all registered topics', () => {
    expect(TOPICS.length).toBe(26);
  });

  it('all topic IDs are unique', () => {
    const ids = TOPICS.map((t) => t.id);
    expect(new Set(ids).size).toBe(26);
  });

  it('contains overview topic', () => {
    expect(TOPICS.some((t) => t.id === 'overview')).toBe(true);
  });

  it('contains panes topic', () => {
    expect(TOPICS.some((t) => t.id === 'panes')).toBe(true);
  });

  it('contains shortcuts topic', () => {
    expect(TOPICS.some((t) => t.id === 'shortcuts')).toBe(true);
  });

  it('contains templates topic', () => {
    expect(TOPICS.some((t) => t.id === 'templates')).toBe(true);
  });

  it('contains languages topic', () => {
    expect(TOPICS.some((t) => t.id === 'languages')).toBe(true);
  });

  it('contains files topic', () => {
    expect(TOPICS.some((t) => t.id === 'files')).toBe(true);
  });

  it('contains wrap topic', () => {
    expect(TOPICS.some((t) => t.id === 'wrap')).toBe(true);
  });

  it('contains commands topic', () => {
    expect(TOPICS.some((t) => t.id === 'commands')).toBe(true);
  });

  it('contains offline topic', () => {
    expect(TOPICS.some((t) => t.id === 'offline')).toBe(true);
  });

  it('contains tabs topic', () => {
    expect(TOPICS.some((t) => t.id === 'tabs')).toBe(true);
  });

  it('contains saving topic', () => {
    expect(TOPICS.some((t) => t.id === 'saving')).toBe(true);
  });

  it('contains backup topic', () => {
    expect(TOPICS.some((t) => t.id === 'backup')).toBe(true);
  });

  it('contains settings topic', () => {
    expect(TOPICS.some((t) => t.id === 'settings')).toBe(true);
  });

  it('contains about topic', () => {
    expect(TOPICS.some((t) => t.id === 'about')).toBe(true);
  });

  it('contains limitations topic', () => {
    expect(TOPICS.some((t) => t.id === 'limitations')).toBe(true);
  });

  it('contains whiteboard topic', () => {
    expect(TOPICS.some((t) => t.id === 'whiteboard')).toBe(true);
  });

  it('every topic has non-empty name, synopsis, description', () => {
    for (const t of TOPICS) {
      expect(t.name.trim().length).toBeGreaterThan(0);
      expect(t.synopsis.trim().length).toBeGreaterThan(0);
      expect(t.description.trim().length).toBeGreaterThan(0);
    }
  });

  it('every topic has at least one section', () => {
    for (const t of TOPICS) {
      expect(t.sections.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('every topic section has non-empty title and content', () => {
    for (const t of TOPICS) {
      for (const s of t.sections) {
        expect(s.title.trim().length).toBeGreaterThan(0);
        expect(s.content.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('every topic has seeAlso array', () => {
    for (const t of TOPICS) {
      expect(Array.isArray(t.seeAlso)).toBe(true);
    }
  });

  it('getTopic retrieves topic by id "overview"', () => {
    expect(getTopic('overview')?.id).toBe('overview');
  });

  it('getTopic retrieves topic by id "panes"', () => {
    expect(getTopic('panes')?.id).toBe('panes');
  });

  it('getTopic resolves alias "split" to panes topic', () => {
    const topic = getTopic('split');
    expect(topic?.id).toBe('panes');
  });

  it('getTopic resolves alias "keys" to shortcuts topic', () => {
    const topic = getTopic('keys');
    expect(topic?.id).toBe('shortcuts');
  });

  it('getTopic resolves alias "man" to commands topic', () => {
    const topic = getTopic('man');
    expect(topic?.id).toBe('commands');
  });

  it('getTopic resolves alias "help" to overview topic', () => {
    const topic = getTopic('help');
    expect(topic?.id).toBe('overview');
  });

  it('getTopic resolves whiteboard and its aliases', () => {
    const wb = getTopic('whiteboard');
    expect(wb?.id).toBe('whiteboard');
    expect(getTopic('excalidraw')?.id).toBe('whiteboard');
    expect(getTopic('draw')?.id).toBe('whiteboard');
    expect(getTopic('canvas')?.id).toBe('whiteboard');
    expect(getTopic('diagram')?.id).toBe('whiteboard');
    expect(getTopic('diagrams')?.id).toBe('whiteboard');
    expect(getTopic('mermaid-whiteboard')?.id).toBe('whiteboard');
  });

  it('getTopic is case-insensitive ("PANES" -> panes)', () => {
    expect(getTopic('PANES')?.id).toBe('panes');
    expect(getTopic('sPlIt')?.id).toBe('panes');
  });

  it('getTopic trims leading and trailing whitespace', () => {
    expect(getTopic('  panes  ')?.id).toBe('panes');
  });

  it('getTopic returns undefined for unknown topic', () => {
    expect(getTopic('unknown-topic')).toBeUndefined();
  });

  it('getTopic returns undefined for empty string', () => {
    expect(getTopic('')).toBeUndefined();
  });

  it('shortcuts topic includes registered shortcuts list', () => {
    const topic = getTopic('shortcuts');
    const content = topic?.sections[0]?.content || '';
    expect(content).toContain('Ctrl+S');
    expect(content).toContain('Alt+N');
    expect(content).toContain('Alt+Z');
  });

  it('templates topic includes registered templates list', () => {
    const topic = getTopic('templates');
    const content = topic?.sections[0]?.content || '';
    expect(content).toContain('HTML5 Boilerplate');
    expect(content).toContain('Python Script');
    expect(content).toContain('C# Program');
  });

  it('languages topic includes registered languages list', () => {
    const topic = getTopic('languages');
    const content = topic?.sections[0]?.content || '';
    expect(content).toContain('typescript');
    expect(content).toContain('python');
    expect(content).toContain('csharp');
  });

  it('all seeAlso entries across all topics resolve to valid topics or aliases', () => {
    for (const t of TOPICS) {
      for (const see of t.seeAlso) {
        expect(getTopic(see)).toBeDefined();
      }
    }
  });
});

// ============================================================================
// 8. EDGE CASES, INVARIANTS, STRESS & BOUNDARY TESTS
// ============================================================================

describe('8. Edge Cases, Invariants, Stress & Boundary Tests', () => {
  it('panes: rapid split, swap, close sequence maintains invariant layout', () => {
    let layout = createInitialLayout(1);
    const tabs = [{ id: 1 }, { id: 2 }, { id: 3 }];

    layout = splitPane(layout, 'horizontal', tabs);
    expect(layout.split).toBe(true);

    layout = swapPanes(layout);
    expect(layout.panes.a.fileId).toBe(2);
    expect(layout.panes.b?.fileId).toBe(1);

    layout = swapPanes(layout);
    expect(layout.panes.a.fileId).toBe(1);
    expect(layout.panes.b?.fileId).toBe(2);

    layout = closePane(layout, 'b');
    expect(layout.split).toBe(false);

    layout = splitPane(layout, 'vertical', tabs);
    expect(layout.split).toBe(true);
    expect(layout.direction).toBe('vertical');

    layout = closePane(layout, 'a');
    expect(layout.split).toBe(false);
    expect(layout.panes.a.fileId).toBe(2);
  });

  it('panes: switching through 10 sequential tabs updates layout cleanly', () => {
    let layout = createInitialLayout(1);
    for (let i = 2; i <= 10; i++) {
      const res = switchTabInLayout(layout, i);
      expect(res.redirected).toBe(false);
      layout = res.layout;
      expect(layout.panes.a.fileId).toBe(i);
    }
  });

  it('panes: toggling wrap 50 times leaves wrap state consistent (even = false)', () => {
    let layout = createInitialLayout(1);
    for (let i = 0; i < 50; i++) {
      layout = toggleWrapInLayout(layout, 'a');
    }
    expect(layout.panes.a.wrap).toBe(false);
  });

  it('panes: toggling wrap 51 times leaves wrap state consistent (odd = true)', () => {
    let layout = createInitialLayout(1);
    for (let i = 0; i < 51; i++) {
      layout = toggleWrapInLayout(layout, 'a');
    }
    expect(layout.panes.a.wrap).toBe(true);
  });

  it('panes: closing active tab with 5 tabs open picks next available tab', () => {
    const initial = createInitialLayout(1);
    const remaining = [{ id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }];
    const updated = onTabClosedInLayout(initial, 1, remaining);

    expect(updated.panes.a.fileId).toBe(2);
  });

  it('panes: sanitizeLayout handles negative file IDs gracefully', () => {
    const tabs = [{ id: 10 }, { id: 20 }];
    const malformed = {
      split: false,
      panes: { a: { fileId: -5, wrap: false } },
    };
    const sanitized = sanitizeLayout(malformed, tabs);
    expect(sanitized.panes.a.fileId).toBe(10);
  });

  it('panes: sanitizeLayout handles MAX_SAFE_INTEGER file ID', () => {
    const tabs = [{ id: 10 }, { id: 20 }];
    const malformed = {
      split: false,
      panes: { a: { fileId: Number.MAX_SAFE_INTEGER, wrap: false } },
    };
    const sanitized = sanitizeLayout(malformed, tabs);
    expect(sanitized.panes.a.fileId).toBe(10);
  });

  it('panes: sanitizeLayout handles empty validTabs array by falling back to 1', () => {
    const malformed = {
      split: false,
      panes: { a: { fileId: 99, wrap: false } },
    };
    const sanitized = sanitizeLayout(malformed, []);
    expect(sanitized.panes.a.fileId).toBe(1);
  });

  it('panes: sanitizeLayout handles malformed sizes array (strings in array)', () => {
    const tabs = [{ id: 1 }, { id: 2 }];
    const malformed = {
      split: true,
      sizes: ['50', '50'] as unknown as [number, number],
      panes: {
        a: { fileId: 1, wrap: false },
        b: { fileId: 2, wrap: false },
      },
    };
    const sanitized = sanitizeLayout(malformed, tabs);
    expect(sanitized.sizes).toEqual([50, 50]);
  });

  it('hash: collision resilience test across 100 distinct generated strings', () => {
    const hashes = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const str = `unique_content_token_${i}_${i * 1337}`;
      const h = fnv1a(str);
      hashes.add(h);
    }
    expect(hashes.size).toBe(100);
  });

  it('hash: RTL Arabic text hash stability', () => {
    const rtl = 'النص العربي هنا للاختبار';
    const h1 = fnv1a(rtl);
    const h2 = fnv1a(rtl);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(8);
  });

  it('hash: Hebrew text hash stability', () => {
    const hebrew = 'שלום עולם, בדיקת גיבוב';
    const h1 = fnv1a(hebrew);
    const h2 = fnv1a(hebrew);
    expect(h1).toBe(h2);
    expect(h1).toHaveLength(8);
  });

  it('hash: surrogate pairs and complex emoji string produces 8-char hex', () => {
    const emojis = '👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈';
    const h = fnv1a(emojis);
    expect(h).toHaveLength(8);
    expect(/^[0-9a-f]{8}$/.test(h)).toBe(true);
  });

  it('hash: large 250 KB string hashes without crash or stack overflow', () => {
    const chunk = 'abcdefghijklmnopqrstuvwxyz0123456789\n';
    const huge = chunk.repeat(7000); // ~259 KB
    const h = fnv1a(huge);
    expect(h).toHaveLength(8);
  });

  it('hash: isDirty transitions cleanly over 10 consecutive edits and undos', () => {
    const base = 'base content';
    const baseHash = fnv1a(base);

    for (let i = 1; i <= 10; i++) {
      const edit = `${base}_iteration_${i}`;
      expect(isDirty(edit, baseHash)).toBe(true);
      expect(isDirty(base, baseHash)).toBe(false);
    }
  });

  it('languages: filename with multiple consecutive dots (file...txt)', () => {
    expect(extensionOf('file...txt')).toBe('txt');
  });

  it('languages: filename starting with numbers (123.js)', () => {
    expect(extensionOf('123.js')).toBe('js');
    expect(detectLanguage('123.js')).toBe('javascript');
  });

  it('languages: filename with URL encoded characters (file%20name.py)', () => {
    expect(extensionOf('file%20name.py')).toBe('py');
    expect(detectLanguage('file%20name.py')).toBe('python');
  });

  it('languages: unicode filename with extension (résumé.txt)', () => {
    expect(extensionOf('résumé.txt')).toBe('txt');
    expect(detectLanguage('résumé.txt')).toBe('plaintext');
  });

  it('languages: Chinese filename (测试.go)', () => {
    expect(extensionOf('测试.go')).toBe('go');
    expect(detectLanguage('测试.go')).toBe('go');
  });

  it('shortcuts: event with both ctrlKey and metaKey set matches Ctrl+S', () => {
    expect(matchesShortcut({ key: 's', ctrlKey: true, metaKey: true }, 'Ctrl+S')).toBe(true);
  });

  it('shortcuts: event with extra key modifiers does not falsely match', () => {
    expect(matchesShortcut({ key: 's', ctrlKey: true, shiftKey: true }, 'Ctrl+S')).toBe(false);
  });

  it('commands: command with tabs and newlines (/split\\tdown)', () => {
    expect(parseCommand('/split\tdown')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('commands: /new tab remains the blank-tab alias alongside /new [language]', () => {
    expect(parseCommand('/new tab')).toEqual({ kind: 'new' });
  });

  // ============================================================================
  // MULTI-FILE SEARCH, MARKDOWN LIVE PREVIEW & TEMPLATE VARIANTS SUITE
  // ============================================================================

  it('search engine: matches patterns across multiple files and returns 1-based coordinates', () => {
    const files = [
      { id: 1, name: 'index.ts', content: 'const a = 1;\nconsole.log(a);' },
      { id: 2, name: 'utils.ts', content: 'export function test() {\n  return 42;\n}' },
    ];

    const result = searchFiles(files, 'console');
    expect(result.totalMatches).toBe(1);
    expect(result.fileCount).toBe(1);
    expect(result.results[0].matches[0]).toMatchObject({
      fileId: 1,
      fileName: 'index.ts',
      line: 2,
      column: 1,
      length: 7,
      matchText: 'console',
    });
  });

  it('search engine: respects regex toggle and handles syntax errors safely', () => {
    const files = [{ id: 1, name: 'data.txt', content: 'item-100\nitem-200\nitem-xyz' }];
    const rxMatch = searchFiles(files, 'item-\\d+', { useRegex: true });
    expect(rxMatch.totalMatches).toBe(2);

    const invalidRx = searchFiles(files, '(unclosed', { useRegex: true });
    expect(invalidRx.error).toBeDefined();
    expect(invalidRx.totalMatches).toBe(0);
  });

  it('search engine: whole-word matching isolates word boundaries', () => {
    const files = [{ id: 1, name: 'doc.txt', content: 'target targeted subtarget TARGET' }];
    const res = searchFiles(files, 'target', { matchWholeWord: true });
    expect(res.totalMatches).toBe(2); // "target" and "TARGET" (case-insensitive by default)

    const resCase = searchFiles(files, 'target', { matchWholeWord: true, matchCase: true });
    expect(resCase.totalMatches).toBe(1);
  });

  it('markdown engine: renders and sanitizes markdown HTML securely', () => {
    const input = '# Hello\n\n```ts\nconst x: number = 10;\n```\n<script>alert(1)</script>';
    const rendered = renderMarkdown(input);

    expect(rendered).toContain('<h1>Hello</h1>');
    expect(rendered).toContain('<pre><code class="language-ts" data-lang="ts">');
    expect(rendered).not.toContain('<script');
    expect(rendered).not.toContain('alert(1)');
  });

  it('markdown variants: maintains 15-template suite invariant and provides 6 specialized variants', () => {
    expect(TEMPLATES.length).toBe(15);
    expect(MARKDOWN_VARIANTS.length).toBe(6);

    const variantIds = MARKDOWN_VARIANTS.map((v) => v.id);
    expect(variantIds).toContain('markdown-readme');
    expect(variantIds).toContain('markdown-adr');
    expect(variantIds).toContain('markdown-changelog');
    expect(variantIds).toContain('markdown-meeting');
    expect(variantIds).toContain('markdown-apispec');
    expect(variantIds).toContain('markdown-mermaid');

    for (const v of MARKDOWN_VARIANTS) {
      expect(v.language).toBe('markdown');
      expect(v.content.length).toBeGreaterThan(100);
      expect(v.cursor).toBeDefined();
    }
  });

  it('commands: parses multi-file search and markdown preview commands accurately', () => {
    expect(parseCommand('/search')).toEqual({ kind: 'search', query: undefined });
    expect(parseCommand('/search myQuery')).toEqual({ kind: 'search', query: 'myQuery' });
    expect(parseCommand('/grep myFunc')).toEqual({ kind: 'search', query: 'myFunc' });
    expect(parseCommand('/preview')).toEqual({ kind: 'preview', side: false });
    expect(parseCommand('/preview side')).toEqual({ kind: 'preview', side: true });
  });

  it('shortcuts: zero conflicts with search and preview shortcuts registered', () => {
    const conflicts = findShortcutConflicts(SHORTCUTS);
    expect(conflicts).toEqual([]);
  });

  it('search engine: matches whole words with symbols without false positives ($state, c++)', () => {
    const files = [
      { id: 1, name: 'state.ts', content: 'const $state = 1;\nlet my$state = 2;\nreturn $state;' },
      { id: 2, name: 'cpp.cpp', content: 'std::string lang = "c++";\nlang c++20;' },
    ];

    const dollarMatch = searchFiles(files, '$state', { matchWholeWord: true });
    expect(dollarMatch.totalMatches).toBe(2);

    const cppMatch = searchFiles(files, 'c++', { matchWholeWord: true });
    expect(cppMatch.totalMatches).toBe(1);
    expect(cppMatch.results[0].matches[0].line).toBe(1);
  });

  it('markdown engine: safely escapes HTML entities inside code blocks while preserving code content', () => {
    const input = '```html\n<script>alert(1)</script>\n<div class="test">safe</div>\n```';
    const html = renderMarkdown(input);

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;div class=&quot;test&quot;&gt;');
    expect(html).not.toMatch(/<pre><code[^>]*><script>/);
  });

  it('language registry: normalizes aliases and extensions to Monaco IDs', () => {
    expect(normalizeLanguageId('js')).toBe('javascript');
    expect(normalizeLanguageId('ts')).toBe('typescript');
    expect(normalizeLanguageId('py')).toBe('python');
    expect(normalizeLanguageId('sh')).toBe('shell');
    expect(normalizeLanguageId('bash')).toBe('shell');
  });
});

// ============================================================================
// 19. MONACO FIND WIDGET OVERLAY CONFIGURATION & ZERO VIEWZONE INVARIANT
// ============================================================================

describe('19. Monaco Find Widget Overlay Configuration & Zero ViewZone Invariant', () => {
  it('verifies EditorPane configures find.addExtraSpaceOnTop: false and selection seeding', () => {
    const editorPanePath = path.resolve(__dirname, '../../src/components/EditorPane.tsx');
    const content = fs.readFileSync(editorPanePath, 'utf-8');
    expect(content).toContain('addExtraSpaceOnTop: false');
    expect(content).toContain("autoFindInSelection: 'multiline'");
    expect(content).toContain("seedSearchStringFromSelection: 'always'");
  });

  it('verifies DiffDialog configures find.addExtraSpaceOnTop: false for diff comparison editor', () => {
    const diffDialogPath = path.resolve(__dirname, '../../src/components/DiffDialog.tsx');
    const content = fs.readFileSync(diffDialogPath, 'utf-8');
    expect(content).toContain('createDiffEditor');
    expect(content).toContain('addExtraSpaceOnTop: false');
    expect(content).toContain("autoFindInSelection: 'multiline'");
    expect(content).toContain("seedSearchStringFromSelection: 'always'");
  });
});

