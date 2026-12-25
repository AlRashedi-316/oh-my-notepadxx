import { describe, it, expect } from 'vitest';
import { ALL_AVAILABLE_TEMPLATES, TEMPLATES, getMarkdownVariant, templateFor, templateForExtension } from '@/templates/index';
import { ALL_TEMPLATE_METADATA, getMarkdownVariantMeta } from '@/templates/metadata';
import { LANGUAGES } from '@/lib/languages';

describe('templates registry', () => {
  it('contains exactly 15 templates', () => {
    expect(TEMPLATES.length).toBe(15);
  });

  it('ensures every template is valid and maps to a known language in LANGUAGES', () => {
    const knownLangIds = new Set(LANGUAGES.map((l) => l.id));

    for (const t of TEMPLATES) {
      expect(t.id).toBeTruthy();
      expect(t.displayName).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(t.content.trim().length).toBeGreaterThan(10);
      expect(t.extensions.length).toBeGreaterThan(0);
      expect(knownLangIds.has(t.language)).toBe(true);
    }
  });

  it('retrieves templates by language', () => {
    expect(templateFor('python')?.displayName).toBe('Python Script');
    expect(templateFor('html')?.displayName).toBe('HTML5 Boilerplate');
    expect(templateFor('csharp')?.displayName).toBe('C# Program');
    expect(templateFor('rust')?.displayName).toBe('Rust Program');
    expect(templateFor('plaintext')).toBeUndefined();
  });

  it('retrieves templates by extension', () => {
    expect(templateForExtension('py')?.id).toBe('python');
    expect(templateForExtension('.ts')?.id).toBe('typescript');
    expect(templateForExtension('cs')?.id).toBe('csharp');
    expect(templateForExtension('unknown')).toBeUndefined();
  });

  it('keeps ALL_TEMPLATE_METADATA in sync with ALL_AVAILABLE_TEMPLATES', () => {
    expect(ALL_TEMPLATE_METADATA).toEqual(
      ALL_AVAILABLE_TEMPLATES.map(({ id, language, extensions, displayName, description }) => ({
        id,
        language,
        extensions,
        displayName,
        description,
      }))
    );
  });

  it('keeps getMarkdownVariantMeta in sync with getMarkdownVariant aliases', () => {
    const probes = [
      'mermaid',
      'markdown-mermaid',
      'readme',
      'markdown-readme',
      'adr',
      'changelog',
      'meeting',
      'apispec',
      'architecture',
      'REST API',
      '  README  ',
      'python',
      'nonexistent',
    ];
    for (const probe of probes) {
      const full = getMarkdownVariant(probe);
      const meta = getMarkdownVariantMeta(probe);
      if (full) {
        expect(meta).toEqual({
          id: full.id,
          language: full.language,
          extensions: full.extensions,
          displayName: full.displayName,
          description: full.description,
        });
      } else {
        expect(meta).toBeUndefined();
      }
    }
  });
});
