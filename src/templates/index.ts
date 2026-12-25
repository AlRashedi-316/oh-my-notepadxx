/**
 * Oh My NotepadXX — Template registry and lookups.
 */

import type { Template } from './types';
import { htmlTemplate } from './html';
import { cssTemplate } from './css';
import { javascriptTemplate } from './javascript';
import { typescriptTemplate } from './typescript';
import { pythonTemplate } from './python';
import { jsonTemplate } from './json';
import { markdownTemplate } from './markdown';
import { sqlTemplate } from './sql';
import { javaTemplate } from './java';
import { cTemplate } from './c';
import { cppTemplate } from './cpp';
import { csharpTemplate } from './csharp';
import { phpTemplate } from './php';
import { goTemplate } from './go';
import { rustTemplate } from './rust';

export type { Template } from './types';

import { MARKDOWN_VARIANTS } from './markdown-variants';
import { mermaidTemplate } from './mermaid';

export const TEMPLATES: Template[] = [
  htmlTemplate,
  cssTemplate,
  javascriptTemplate,
  typescriptTemplate,
  pythonTemplate,
  jsonTemplate,
  markdownTemplate,
  sqlTemplate,
  javaTemplate,
  cTemplate,
  cppTemplate,
  csharpTemplate,
  phpTemplate,
  goTemplate,
  rustTemplate,
];

// [Sprint 4 - F18] Extended template collection for UI pickers while preserving TEMPLATES.length === 15
export const ALL_AVAILABLE_TEMPLATES: Template[] = [
  ...TEMPLATES,
  ...MARKDOWN_VARIANTS,
  mermaidTemplate,
];

export { mermaidTemplate };

const byLanguage = new Map<string, Template>(TEMPLATES.map((t) => [t.language, t]));
byLanguage.set('mermaid', mermaidTemplate);

const byExtension = new Map<string, Template>();
for (const t of TEMPLATES) {
  for (const ext of t.extensions) {
    byExtension.set(ext.toLowerCase(), t);
  }
}
for (const ext of mermaidTemplate.extensions) {
  byExtension.set(ext.toLowerCase(), mermaidTemplate);
}

/**
 * Returns a template for a given Monaco language id, if available.
 */
export function templateFor(language: string): Template | undefined {
  return byLanguage.get(language);
}

/**
 * Returns a template for a given file extension, if available.
 */
export function templateForExtension(ext: string): Template | undefined {
  const cleanExt = ext.startsWith('.') ? ext.slice(1).toLowerCase() : ext.toLowerCase();
  return byExtension.get(cleanExt);
}

export { MARKDOWN_VARIANTS, getMarkdownVariant, markdownMermaidTemplate } from './markdown-variants';


// [Issue 9] Template taxonomy for categorized pickers. Does not alter TEMPLATES / MARKDOWN_VARIANTS.
export type TemplateCategory = 'programming' | 'web' | 'docs' | 'diagrams' | 'data';

export interface CategoryInfo {
  id: TemplateCategory;
  label: string;
  order: number;
}

export const TEMPLATE_CATEGORIES: Record<TemplateCategory, CategoryInfo> = {
  programming: { id: 'programming', label: 'Programming Languages', order: 1 },
  web: { id: 'web', label: 'Web & Styling', order: 2 },
  docs: { id: 'docs', label: 'Markdown & Documentation', order: 3 },
  diagrams: { id: 'diagrams', label: 'Diagrams & Visuals', order: 4 },
  data: { id: 'data', label: 'Data & Configuration', order: 5 },
};

export const TEMPLATE_CATEGORY_MAP: Record<string, TemplateCategory> = {
  c: 'programming',
  cpp: 'programming',
  csharp: 'programming',
  go: 'programming',
  java: 'programming',
  javascript: 'programming',
  php: 'programming',
  python: 'programming',
  rust: 'programming',
  typescript: 'programming',
  html: 'web',
  css: 'web',
  markdown: 'docs',
  'markdown-readme': 'docs',
  'markdown-adr': 'docs',
  'markdown-changelog': 'docs',
  'markdown-meeting': 'docs',
  'markdown-apispec': 'docs',
  mermaid: 'diagrams',
  'markdown-mermaid': 'diagrams',
  json: 'data',
  sql: 'data',
};

export function getTemplateCategory(templateId: string): TemplateCategory {
  return TEMPLATE_CATEGORY_MAP[templateId] || 'programming';
}

export interface TemplateGroup {
  category: CategoryInfo;
  templates: Template[];
}

/**
 * Groups templates by category (ordered), filtering by a case-insensitive query
 * matched against name, id, language, description and extensions.
 */
export function groupTemplatesByCategory(
  query = '',
  templates: Template[] = ALL_AVAILABLE_TEMPLATES,
): TemplateGroup[] {
  const q = query.trim().toLowerCase();
  const matches = (t: Template) =>
    !q ||
    [t.displayName, t.id, t.language, t.description, ...t.extensions].some((s) =>
      s.toLowerCase().includes(q),
    );
  return Object.values(TEMPLATE_CATEGORIES)
    .sort((a, b) => a.order - b.order)
    .map((category) => ({
      category,
      templates: templates.filter((t) => getTemplateCategory(t.id) === category.id && matches(t)),
    }))
    .filter((g) => g.templates.length > 0);
}
