import { describe, it, expect } from 'vitest';
import { TEMPLATES } from '@/templates/index';
import {
  MARKDOWN_VARIANTS,
  getMarkdownVariant,
  adrTemplate,
  meetingTemplate,
  meetingNotesTemplate,
} from '@/templates/markdown-variants';

describe('markdown template variants', () => {
  it('preserves the TEMPLATES.length === 15 invariant strictly', () => {
    expect(TEMPLATES.length).toBe(15);
  });

  it('contains exactly 6 specialized markdown variants', () => {
    expect(MARKDOWN_VARIANTS.length).toBe(6);
  });

  it('ensures each variant is well-formed and valid markdown', () => {
    const requiredIds = [
      'markdown-readme',
      'markdown-adr',
      'markdown-changelog',
      'markdown-meeting',
      'markdown-apispec',
      'markdown-mermaid',
    ];

    const actualIds = MARKDOWN_VARIANTS.map((v) => v.id);
    expect(actualIds).toEqual(requiredIds);

    for (const v of MARKDOWN_VARIANTS) {
      expect(v.id).toBeTruthy();
      expect(v.displayName).toBeTruthy();
      expect(v.description).toBeTruthy();
      expect(v.language).toBe('markdown');
      expect(v.extensions).toContain('md');
      expect(v.content.trim().length).toBeGreaterThan(50);
      expect(v.cursor).toBeDefined();
    }
  });

  it('retrieves variants via getMarkdownVariant by ID or short alias', () => {
    expect(getMarkdownVariant('markdown-readme')?.id).toBe('markdown-readme');
    expect(getMarkdownVariant('readme')?.id).toBe('markdown-readme');

    expect(getMarkdownVariant('markdown-adr')?.id).toBe('markdown-adr');
    expect(getMarkdownVariant('adr')?.id).toBe('markdown-adr');

    expect(getMarkdownVariant('changelog')?.id).toBe('markdown-changelog');
    expect(getMarkdownVariant('meeting')?.id).toBe('markdown-meeting');
    expect(getMarkdownVariant('apispec')?.id).toBe('markdown-apispec');
    expect(getMarkdownVariant('markdown-mermaid')?.id).toBe('markdown-mermaid');
    expect(getMarkdownVariant('mermaid')?.id).toBe('markdown-mermaid');

    expect(getMarkdownVariant('nonexistent')).toBeUndefined();
  });

  it('evaluates current date dynamically when adr and meeting template content is accessed', () => {
    const today = new Date().toISOString().slice(0, 10);
    expect(adrTemplate.content).toContain(`- **Date:** ${today}`);
    expect(meetingTemplate.content).toContain(`- **Date:** ${today}`);
    expect(meetingNotesTemplate.content).toContain(`- **Date:** ${today}`);

    const originalDate = globalThis.Date;
    try {
      const mockDate = new Date('2035-12-25T12:00:00Z');
      // @ts-expect-error Mocking global Date for testing dynamic evaluation
      globalThis.Date = class extends originalDate {
        constructor() {
          super();
          return mockDate;
        }
        static now() {
          return mockDate.getTime();
        }
      };
      expect(adrTemplate.content).toContain('- **Date:** 2035-12-25');
      expect(meetingTemplate.content).toContain('- **Date:** 2035-12-25');
      expect(meetingNotesTemplate.content).toContain('- **Date:** 2035-12-25');
    } finally {
      globalThis.Date = originalDate;
    }
  });
});
