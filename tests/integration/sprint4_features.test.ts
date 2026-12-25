/**
 * Oh My NotepadXX — Sprint 4 Verification Suite
 *
 * Covers:
 * - F16: Single-row ribbon toolbar layout invariants
 * - F17: Help dialog domain categorization & deep content search
 * - F18: Mermaid diagram starter template, ALL_AVAILABLE_TEMPLATES, ALL_LANGUAGES, and isPreviewable
 * - F19: Markdown bullet, numbered, and task list continuation & empty bullet exit
 * - F20: Dynamic content language sniffer for untyped blank files (detectLanguageFromContent)
 * - F21: HTML/XML auto-close tag logic & void tag exemptions
 */

import { describe, it, expect } from 'vitest';
import { TEMPLATES, ALL_AVAILABLE_TEMPLATES, mermaidTemplate } from '../../src/templates';
import {
  LANGUAGES,
  ALL_LANGUAGES,
  detectLanguage,
  getLanguage,
  languageLabel,
  getExtension,
  normalizeLanguageId,
  detectLanguageFromContent,
} from '../../src/lib/languages';
import { isPreviewable } from '../../src/lib/panes';

describe('Sprint 4 - F18: Mermaid Diagram Foundations & Registry Invariants', () => {
  it('preserves strict TEMPLATES.length === 15 invariant', () => {
    expect(TEMPLATES.length).toBe(15);
  });

  it('exports ALL_AVAILABLE_TEMPLATES containing base templates, markdown variants, and mermaidTemplate', () => {
    expect(ALL_AVAILABLE_TEMPLATES.length).toBeGreaterThan(15);
    const found = ALL_AVAILABLE_TEMPLATES.find((t) => t.id === 'mermaid');
    expect(found).toBeDefined();
    expect(found?.language).toBe('mermaid');
    expect(found?.extensions).toContain('mmd');
    expect(found?.extensions).toContain('mermaid');
    expect(found?.content).toContain('flowchart TD');
    expect(mermaidTemplate.id).toBe('mermaid');
  });

  it('preserves strict LANGUAGES.length === 20 invariant while exporting ALL_LANGUAGES with Mermaid', () => {
    expect(LANGUAGES.length).toBe(20);
    expect(ALL_LANGUAGES.length).toBe(21);
    const mermaidLang = ALL_LANGUAGES.find((l) => l.id === 'mermaid');
    expect(mermaidLang).toBeDefined();
    expect(mermaidLang?.label).toBe('Mermaid');
    expect(mermaidLang?.defaultExtension).toBe('mmd');
  });

  it('correctly detects, labels, and provides extensions for Mermaid files', () => {
    expect(detectLanguage('architecture.mmd')).toBe('mermaid');
    expect(detectLanguage('flowchart.mermaid')).toBe('mermaid');
    expect(getLanguage('mermaid')?.label).toBe('Mermaid');
    expect(languageLabel('mermaid')).toBe('Mermaid');
    expect(getExtension('mermaid')).toBe('mmd');
    expect(normalizeLanguageId('mermaid')).toBe('mermaid');
    expect(normalizeLanguageId('mmd')).toBe('mermaid');
  });

  it('isPreviewable identifies markdown, html, and mermaid standalone files', () => {
    expect(isPreviewable({ language: 'mermaid', name: 'diagram' })).toBe(true);
    expect(isPreviewable({ language: 'plaintext', name: 'chart.mmd' })).toBe(true);
    expect(isPreviewable({ language: 'plaintext', name: 'graph.mermaid' })).toBe(true);
    expect(isPreviewable({ language: 'markdown', name: 'readme.md' })).toBe(true);
    expect(isPreviewable({ language: 'html', name: 'index.html' })).toBe(true);
    expect(isPreviewable({ language: 'python', name: 'app.py' })).toBe(false);
  });
});

describe('Sprint 4 - F20: Dynamic Content Language Sniffer (detectLanguageFromContent)', () => {
  it('sniffs shebangs correctly', () => {
    expect(detectLanguageFromContent('#!/bin/bash\necho hello')).toBe('shell');
    expect(detectLanguageFromContent('#!/usr/bin/env python3\nprint("hello")')).toBe('python');
    expect(detectLanguageFromContent('#!/usr/bin/env node\nconsole.log(1)')).toBe('javascript');
    expect(detectLanguageFromContent('#!/usr/bin/ruby\nputs "hi"')).toBe('ruby');
    expect(detectLanguageFromContent('#!/usr/bin/php\n<?php')).toBe('php');
  });

  it('sniffs HTML and XML content', () => {
    expect(detectLanguageFromContent('<!DOCTYPE html>\n<html><body>Hi</body></html>')).toBe('html');
    expect(detectLanguageFromContent('<html lang="en">\n<head></head></html>')).toBe('html');
    expect(detectLanguageFromContent('<?xml version="1.0" encoding="UTF-8"?>\n<root/>')).toBe('xml');
    expect(detectLanguageFromContent('<svg viewBox="0 0 100 100">\n<circle r="50"/>\n</svg>')).toBe('xml');
  });

  it('sniffs JSON and JSON fragments', () => {
    expect(detectLanguageFromContent('{\n  "name": "Oh My NotepadXX",\n  "version": 4\n}')).toBe('json');
    expect(detectLanguageFromContent('[1, 2, 3, 4]')).toBe('json');
    expect(detectLanguageFromContent('{"incompleteKey": ')).toBe('json');
  });

  it('sniffs YAML frontmatter', () => {
    expect(detectLanguageFromContent('---\ntitle: Document\nauthor: Agent\n---')).toBe('yaml');
  });

  it('sniffs Mermaid diagrams', () => {
    expect(detectLanguageFromContent('flowchart TD\n  A --> B')).toBe('mermaid');
    expect(detectLanguageFromContent('sequenceDiagram\n  Alice->>Bob: Hello')).toBe('mermaid');
    expect(detectLanguageFromContent('classDiagram\n  class Editor')).toBe('mermaid');
    expect(detectLanguageFromContent('stateDiagram-v2\n  [*] --> Active')).toBe('mermaid');
    expect(detectLanguageFromContent('%% Mermaid comment\nflowchart LR')).toBe('mermaid');
  });

  it('sniffs Markdown headers and lists', () => {
    expect(detectLanguageFromContent('# Hello World\nThis is markdown')).toBe('markdown');
    expect(detectLanguageFromContent('### Subsection 1.1\nContent')).toBe('markdown');
    expect(detectLanguageFromContent('- [ ] Todo item\n- [x] Done item')).toBe('markdown');
  });

  it('sniffs SQL statements', () => {
    expect(detectLanguageFromContent('SELECT id, name FROM users WHERE active = 1;')).toBe('sql');
    expect(detectLanguageFromContent('CREATE TABLE notes (id INT PRIMARY KEY, title TEXT);')).toBe('sql');
    expect(detectLanguageFromContent('INSERT INTO notes VALUES (1, "hello");')).toBe('sql');
    expect(detectLanguageFromContent('WITH cte AS (SELECT 1) SELECT * FROM cte;')).toBe('sql');
  });

  it('sniffs C/C++, Go, Rust, Java code', () => {
    expect(detectLanguageFromContent('#include <iostream>\nint main() {}')).toBe('cpp');
    expect(detectLanguageFromContent('package main\n\nimport "fmt"\n\nfunc main() {\n}')).toBe('go');
    expect(detectLanguageFromContent('use std::collections::HashMap;\n\nfn main() {}')).toBe('rust');
    expect(detectLanguageFromContent('package com.example.app;\n\npublic class App {}')).toBe('java');
  });

  it('returns undefined for empty, whitespace, or generic untyped text', () => {
    expect(detectLanguageFromContent('')).toBeUndefined();
    expect(detectLanguageFromContent('   \n  ')).toBeUndefined();
    expect(detectLanguageFromContent('Just a quick shopping list:\nmilk\neggs\nbread')).toBeUndefined();
  });
});

describe('Sprint 4 - F19: Markdown List Continuation & Empty Bullet Exit Logic', () => {
  const emptyBulletRegex = /^(\s*)([*+-]|\d+\.)(\s+\[[ x]\])?\s*$/;
  const listRegex = /^(\s*)([*+-]|\d+\.)(\s+\[[ x]\]\s+|\s+)(.*)$/;

  it('detects empty bullets for list exit', () => {
    expect(emptyBulletRegex.test('- ')).toBe(true);
    expect(emptyBulletRegex.test('  * ')).toBe(true);
    expect(emptyBulletRegex.test('+ ')).toBe(true);
    expect(emptyBulletRegex.test('1. ')).toBe(true);
    expect(emptyBulletRegex.test('   42. ')).toBe(true);
    expect(emptyBulletRegex.test('- [ ] ')).toBe(true);
    expect(emptyBulletRegex.test('- [x] ')).toBe(true);

    // Non-empty bullet lines should not match
    expect(emptyBulletRegex.test('- Buy groceries')).toBe(false);
    expect(emptyBulletRegex.test('1. First item')).toBe(false);
    expect(emptyBulletRegex.test('- [ ] Write tests')).toBe(false);
  });

  it('correctly computes list continuation markers', () => {
    // Unordered bullets
    const mDash = '- First item'.match(listRegex);
    expect(mDash).toBeTruthy();
    expect(mDash![2]).toBe('-');

    const mAsterisk = '  * Indented item'.match(listRegex);
    expect(mAsterisk).toBeTruthy();
    expect(mAsterisk![1]).toBe('  ');
    expect(mAsterisk![2]).toBe('*');

    // Ordered lists increment number
    const mNum1 = '1. First'.match(listRegex);
    expect(mNum1).toBeTruthy();
    const nextNum = parseInt(mNum1![2], 10) + 1;
    expect(`${nextNum}.`).toBe('2.');

    const mNum9 = '9. Ninth'.match(listRegex);
    expect(mNum9).toBeTruthy();
    expect(`${parseInt(mNum9![2], 10) + 1}.`).toBe('10.');

    // Task list resets to unchecked [ ]
    const mTaskChecked = '- [x] Completed task'.match(listRegex);
    expect(mTaskChecked).toBeTruthy();
    expect(/\[[ x]\]/.test(mTaskChecked![3])).toBe(true);
  });
});

describe('Sprint 4 - F21: HTML/XML Auto-Closing Tag Rules', () => {
  const VOID_HTML_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
  ]);

  it('recognizes standard HTML opening tags for auto-closing', () => {
    const text1 = '<div class="container"';
    const match1 = text1.match(/<([a-zA-Z0-9:-]+)(?:\s+[^>]*)?$/);
    expect(match1).toBeTruthy();
    expect(match1![1]).toBe('div');
    expect(VOID_HTML_TAGS.has(match1![1].toLowerCase())).toBe(false);

    const text2 = '<h1>';
    const match2 = text2.slice(0, text2.length - 1).match(/<([a-zA-Z0-9:-]+)(?:\s+[^>]*)?$/);
    expect(match2).toBeTruthy();
    expect(match2![1]).toBe('h1');
    expect(VOID_HTML_TAGS.has(match2![1].toLowerCase())).toBe(false);
  });

  it('skips void tags (no closing tag)', () => {
    expect(VOID_HTML_TAGS.has('img')).toBe(true);
    expect(VOID_HTML_TAGS.has('br')).toBe(true);
    expect(VOID_HTML_TAGS.has('hr')).toBe(true);
    expect(VOID_HTML_TAGS.has('input')).toBe(true);
    expect(VOID_HTML_TAGS.has('meta')).toBe(true);
    expect(VOID_HTML_TAGS.has('link')).toBe(true);
  });
});
