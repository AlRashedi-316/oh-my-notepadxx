import { describe, it, expect } from 'vitest';
import { parseCommand, AVAILABLE_COMMANDS } from '@/lib/commands';

describe('commands parser', () => {
  it('preserves new-tab aliases while supporting languages and explaining unknown languages', () => {
    expect(parseCommand('/new tab')).toEqual({ kind: 'new' });
    expect(parseCommand('NEW TAB')).toEqual({ kind: 'new' });
    expect(parseCommand('/new ts')).toEqual({ kind: 'new', language: 'ts' });
    expect(parseCommand('/new markdown-readme')).toEqual({ kind: 'new', language: 'markdown-readme' });
    expect(parseCommand('/new nonexistent-language')).toEqual({ kind: 'invalid', message: 'Unknown language or template: nonexistent-language. Use /template to browse, or /newfile.' });
  });
  it('reaches close, language-new and slash settings without silently ignoring arguments', () => {
    expect(parseCommand('/close')).toEqual({ kind: 'close' });
    expect(parseCommand('/new py')).toEqual({ kind: 'new', language: 'py' });
    expect(parseCommand('/slash commandbar')).toEqual({ kind: 'slash', action: 'commandBar' });
    expect(parseCommand('/preview nonsense').kind).toBe('invalid');
    expect(parseCommand('/split nonsense').kind).toBe('invalid');
    expect(parseCommand('/slash nonsense').kind).toBe('invalid');
  });
  it('parses help and man commands with or without topic', () => {
    expect(parseCommand('/help')).toEqual({ kind: 'help', topic: undefined });
    expect(parseCommand('/help split')).toEqual({ kind: 'help', topic: 'split' });
    expect(parseCommand('help shortcuts')).toEqual({ kind: 'help', topic: 'shortcuts' });

    expect(parseCommand('/man')).toEqual({ kind: 'man', topic: undefined });
    expect(parseCommand('man panes')).toEqual({ kind: 'man', topic: 'panes' });
  });

  it('parses split commands and directions', () => {
    expect(parseCommand('/split')).toEqual({ kind: 'split', direction: 'horizontal' });
    expect(parseCommand('/split right')).toEqual({ kind: 'split', direction: 'horizontal' });
    expect(parseCommand('/split down')).toEqual({ kind: 'split', direction: 'vertical' });
    expect(parseCommand('/split vertical')).toEqual({ kind: 'split', direction: 'vertical' });
  });

  it('parses standard app action commands', () => {
    expect(parseCommand('/new')).toEqual({ kind: 'new' });
    expect(parseCommand('/newfile')).toEqual({ kind: 'newfile' });
    expect(parseCommand('/open')).toEqual({ kind: 'open' });
    expect(parseCommand('/save')).toEqual({ kind: 'save' });
    expect(parseCommand('/swap')).toEqual({ kind: 'swap' });
    expect(parseCommand('/close-split')).toEqual({ kind: 'close-split' });
    expect(parseCommand('/wrap')).toEqual({ kind: 'wrap' });
    expect(parseCommand('/monaco')).toEqual({ kind: 'monaco' });
    expect(parseCommand('/template')).toEqual({ kind: 'template', templateId: undefined });
    expect(parseCommand('/template python')).toEqual({ kind: 'template', templateId: 'python' });
    expect(parseCommand('/templates')).toEqual({ kind: 'template', templateId: undefined });
    expect(parseCommand('template html')).toEqual({ kind: 'template', templateId: 'html' });
    expect(parseCommand('/about')).toEqual({ kind: 'about' });
    expect(parseCommand('/backup')).toEqual({ kind: 'backup' });
    expect(parseCommand('/restore')).toEqual({ kind: 'restore' });
    expect(parseCommand('/install')).toEqual({ kind: 'install' });
    expect(parseCommand('/download')).toEqual({ kind: 'download' });
    expect(parseCommand('/whiteboard')).toEqual({ kind: 'whiteboard' });
    expect(parseCommand('whiteboard')).toEqual({ kind: 'whiteboard' });
    expect(parseCommand('/whiteboard extra')).toEqual({ kind: 'invalid', message: 'Usage: /whiteboard (no arguments).' });
  });

  it('parses commands consistently with or without leading slash', () => {
    expect(parseCommand('save')).toEqual({ kind: 'save' });
    expect(parseCommand('/save')).toEqual({ kind: 'save' });
    expect(parseCommand('split right')).toEqual({ kind: 'split', direction: 'horizontal' });
    expect(parseCommand('/split right')).toEqual({ kind: 'split', direction: 'horizontal' });
    expect(parseCommand('split down')).toEqual({ kind: 'split', direction: 'vertical' });
    expect(parseCommand('swap')).toEqual({ kind: 'swap' });
    expect(parseCommand('close-split')).toEqual({ kind: 'close-split' });
    expect(parseCommand('new')).toEqual({ kind: 'new' });
    expect(parseCommand('newfile')).toEqual({ kind: 'newfile' });
    expect(parseCommand('open')).toEqual({ kind: 'open' });
    expect(parseCommand('wrap')).toEqual({ kind: 'wrap' });
    expect(parseCommand('about')).toEqual({ kind: 'about' });
    expect(parseCommand('backup')).toEqual({ kind: 'backup' });
    expect(parseCommand('restore')).toEqual({ kind: 'restore' });
  });

  it('parses search commands and aliases with or without query', () => {
    expect(parseCommand('/search')).toEqual({ kind: 'search', query: undefined });
    expect(parseCommand('/search hello world')).toEqual({ kind: 'search', query: 'hello world' });
    expect(parseCommand('search pattern')).toEqual({ kind: 'search', query: 'pattern' });
    expect(parseCommand('/grep myFunc')).toEqual({ kind: 'search', query: 'myFunc' });
    expect(parseCommand('/find-in-files test')).toEqual({ kind: 'search', query: 'test' });
  });

  it('parses preview commands and side-by-side mode', () => {
    expect(parseCommand('/preview')).toEqual({ kind: 'preview', side: false });
    expect(parseCommand('preview')).toEqual({ kind: 'preview', side: false });
    expect(parseCommand('/preview side')).toEqual({ kind: 'preview', side: true });
    expect(parseCommand('/preview split')).toEqual({ kind: 'preview', side: true });
    expect(parseCommand('/markdown-preview')).toEqual({ kind: 'preview', side: false });
    expect(parseCommand('/md-preview side')).toEqual({ kind: 'preview', side: true });
  });

  it('returns unknown for unrecognized commands', () => {
    expect(parseCommand('/something-invalid')).toEqual({ kind: 'unknown', raw: '/something-invalid' });
    expect(parseCommand('')).toEqual({ kind: 'unknown', raw: '' });
  });

  it('parses scripts and script commands with argument validation', () => {
    expect(parseCommand('/scripts')).toEqual({ kind: 'scripts' });
    expect(parseCommand('/script')).toEqual({ kind: 'scripts' });
    expect(parseCommand('scripts')).toEqual({ kind: 'scripts' });
    expect(parseCommand('script')).toEqual({ kind: 'scripts' });
    expect(parseCommand('/scripts extra')).toEqual({ kind: 'invalid', message: 'Usage: /scripts (no arguments).' });
    expect(parseCommand('/script extra')).toEqual({ kind: 'invalid', message: 'Usage: /script (no arguments).' });
  });

  it('includes Sandboxed Script Runner in AVAILABLE_COMMANDS with shortcut Alt+J', () => {
    const cmd = AVAILABLE_COMMANDS.find((c) => c.id === 'scripts');
    expect(cmd).toEqual({
      id: 'scripts',
      title: 'Sandboxed Script Runner',
      command: '/scripts',
      category: 'Tools',
      shortcut: 'Alt+J',
    });
  });
});
