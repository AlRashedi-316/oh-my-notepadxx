import { describe, it, expect } from 'vitest';
import { buildTellMeItems, searchTellMe } from '@/lib/tell-me';

const ctx = { tabs: [{ id: 3, name: 'notes.md' }, { id: 4, name: 'server.py' }], fontSize: 14 };
const items = buildTellMeItems(ctx);

describe('Tell Me index & search', () => {
  it('indexes tabs, commands, 22 templates, preferences and manual topics', () => {
    const groups = new Set(items.map((i) => i.group));
    expect(groups).toEqual(new Set(['Open Tabs', 'Commands', 'Templates', 'Editor Preferences', 'Help & Manual']));
    expect(items.filter((i) => i.group === 'Templates')).toHaveLength(22);
  });

  it('finds open tabs by file name and returns a tab action', () => {
    const r = searchTellMe(items, 'server');
    expect(r[0].group).toBe('Open Tabs');
    expect(r[0].action).toEqual({ type: 'tab', tabId: 4 });
  });

  it('finds templates and routes them through /template', () => {
    const r = searchTellMe(items, 'python');
    const tmpl = r.find((i) => i.id === 'tmpl-python');
    expect(tmpl?.action).toEqual({ type: 'command', command: '/template python' });
  });

  it('finds preferences relative to the current font size', () => {
    const inc = searchTellMe(items, 'font increase')[0];
    expect(inc.action).toEqual({ type: 'font', size: 15 });
    expect(searchTellMe(items, 'theme dark')[0].action).toEqual({ type: 'theme', theme: 'dark' });
  });

  it('requires every token to match and returns nothing for gibberish', () => {
    expect(searchTellMe(items, 'zzzzqqqq')).toEqual([]);
    expect(searchTellMe(items, 'python zzzzqqqq')).toEqual([]);
  });

  it('suggests tabs and commands for an empty query and respects the limit', () => {
    const r = searchTellMe(items, '   ', 5);
    expect(r).toHaveLength(5);
    expect(r.every((i) => i.group === 'Open Tabs' || i.group === 'Commands')).toBe(true);
  });
});
