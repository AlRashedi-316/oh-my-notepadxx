/**
 * Lightweight template metadata for initial-bundle consumers (command parsing, Tell Me search).
 * Full template bodies stay in ./index and are lazy-loaded when inserting a template.
 */

import type { Template } from './types';

export type TemplateMeta = Omit<Template, 'content' | 'cursor'>;

const BASE_TEMPLATE_METADATA: readonly TemplateMeta[] = [
  {
    id: 'html',
    language: 'html',
    extensions: ['html', 'htm'],
    displayName: 'HTML5 Boilerplate',
    description: 'Clean HTML5 document structure with viewport and charset meta tags',
  },
  {
    id: 'css',
    language: 'css',
    extensions: ['css'],
    displayName: 'CSS Stylesheet',
    description: 'Modern CSS reset and custom variables baseline',
  },
  {
    id: 'javascript',
    language: 'javascript',
    extensions: ['js', 'mjs', 'cjs', 'jsx'],
    displayName: 'JavaScript (ESM)',
    description: 'ES module template with entry point function and error handling',
  },
  {
    id: 'typescript',
    language: 'typescript',
    extensions: ['ts', 'mts', 'cts', 'tsx'],
    displayName: 'TypeScript Module',
    description: 'Strongly typed module with interfaces and async main entry point',
  },
  {
    id: 'python',
    language: 'python',
    extensions: ['py', 'pyw'],
    displayName: 'Python Script',
    description: 'Python script with type hints, argparse scaffold, and main guard',
  },
  {
    id: 'json',
    language: 'json',
    extensions: ['json', 'jsonc', 'webmanifest'],
    displayName: 'JSON Document',
    description: 'Standard JSON object structure with common configuration properties',
  },
  {
    id: 'markdown',
    language: 'markdown',
    extensions: ['md', 'markdown', 'mdown'],
    displayName: 'Markdown Document',
    description: 'Structured Markdown document with headings, checklist, and code blocks',
  },
  {
    id: 'sql',
    language: 'sql',
    extensions: ['sql'],
    displayName: 'SQL Migration / Query',
    description: 'Relational table schema definition with primary keys, indexes, and queries',
  },
  {
    id: 'java',
    language: 'java',
    extensions: ['java'],
    displayName: 'Java Class',
    description: 'Java class blueprint with public static main entry point',
  },
  {
    id: 'c',
    language: 'c',
    extensions: ['c', 'h'],
    displayName: 'C Program',
    description: 'ANSI C source file with standard library includes and main function',
  },
  {
    id: 'cpp',
    language: 'cpp',
    extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'],
    displayName: 'C++ Program',
    description: 'Modern C++20 boilerplate with standard stream I/O and vector usage',
  },
  {
    id: 'csharp',
    language: 'csharp',
    extensions: ['cs', 'csx'],
    displayName: 'C# Program',
    description: '.NET top-level statements or class-based program entry point',
  },
  {
    id: 'php',
    language: 'php',
    extensions: ['php', 'phtml'],
    displayName: 'PHP Script',
    description: 'Strict types PHP script with class declaration and error handling',
  },
  {
    id: 'go',
    language: 'go',
    extensions: ['go'],
    displayName: 'Go Program',
    description: 'Go package main with standard fmt print entry point',
  },
  {
    id: 'rust',
    language: 'rust',
    extensions: ['rs'],
    displayName: 'Rust Program',
    description: 'Rust binary crate entry point with main function',
  },
];

const MARKDOWN_VARIANT_METADATA: readonly TemplateMeta[] = [
  {
    id: 'markdown-readme',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'README.md (Project Documentation)',
    description: 'Comprehensive project README with badges, quick start, configuration, and architecture',
  },
  {
    id: 'markdown-adr',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'Architecture Decision Record (ADR)',
    description: 'Structured Architecture Decision Record documenting context, options, decision, and consequences',
  },
  {
    id: 'markdown-changelog',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'CHANGELOG.md (Keep a Changelog)',
    description: 'Semantic Versioning changelog with Unreleased, Added, Changed, Fixed, and Security sections',
  },
  {
    id: 'markdown-meeting',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'Meeting Minutes & Action Items',
    description: 'Structured meeting notes template with agenda, discussion notes, decisions, and action item tracking',
  },
  {
    id: 'markdown-apispec',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'REST API Specification',
    description: 'RESTful API documentation template with endpoints, request/response schemas, and error codes',
  },
  {
    id: 'markdown-mermaid',
    language: 'markdown',
    extensions: ['md', 'markdown'],
    displayName: 'Markdown Architecture & Flowchart (with Mermaid)',
    description: 'Rich Markdown document containing architecture overview, comparison table, and interactive Mermaid flowchart',
  },
];

const MERMAID_TEMPLATE_METADATA: TemplateMeta = {
  id: 'mermaid',
  language: 'mermaid',
  extensions: ['mmd', 'mermaid'],
  displayName: 'Mermaid Diagram',
  description: 'Flowchart, sequence, class, and state diagrams with offline rendering',
};

export const ALL_TEMPLATE_METADATA: readonly TemplateMeta[] = [
  ...BASE_TEMPLATE_METADATA,
  ...MARKDOWN_VARIANT_METADATA,
  MERMAID_TEMPLATE_METADATA,
];

/**
 * Matches markdown template variant metadata using the same alias rules as getMarkdownVariant.
 */
export function getMarkdownVariantMeta(idOrAlias: string): TemplateMeta | undefined {
  const clean = idOrAlias.trim().toLowerCase();
  if (clean === 'mermaid') {
    return MARKDOWN_VARIANT_METADATA.find((t) => t.id === 'markdown-mermaid');
  }
  return MARKDOWN_VARIANT_METADATA.find(
    (t) =>
      t.id.toLowerCase() === clean ||
      t.id.replace('markdown-', '').toLowerCase() === clean ||
      t.displayName.toLowerCase().includes(clean)
  );
}
