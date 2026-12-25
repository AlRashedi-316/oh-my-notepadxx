import { describe, it, expect } from 'vitest';
import {
  TEMPLATES,
  ALL_AVAILABLE_TEMPLATES,
  TEMPLATE_CATEGORIES,
  getTemplateCategory,
  groupTemplatesByCategory,
} from '@/templates/index';
import { MARKDOWN_VARIANTS } from '@/templates/markdown-variants';

describe('template categories', () => {
  it('keeps array invariants intact', () => {
    expect(TEMPLATES.length).toBe(15);
    expect(MARKDOWN_VARIANTS.length).toBe(6);
    expect(ALL_AVAILABLE_TEMPLATES.length).toBe(22);
  });

  it('assigns every template an explicit valid category', () => {
    for (const t of ALL_AVAILABLE_TEMPLATES) {
      expect(TEMPLATE_CATEGORIES[getTemplateCategory(t.id)]).toBeDefined();
    }
    const grouped = groupTemplatesByCategory('');
    expect(grouped.map((g) => g.category.id)).toEqual(['programming', 'web', 'docs', 'diagrams', 'data']);
    expect(grouped.reduce((n, g) => n + g.templates.length, 0)).toBe(22);
  });

  it('filters by query', () => {
    const r = groupTemplatesByCategory('python');
    expect(r).toHaveLength(1);
    expect(r[0].templates.map((t) => t.id)).toEqual(['python']);
    expect(groupTemplatesByCategory('ADR')[0].templates.some((t) => t.id === 'markdown-adr')).toBe(true);
    expect(groupTemplatesByCategory('zzzzqq')).toEqual([]);
  });
});
