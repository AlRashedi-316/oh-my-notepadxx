import { describe, it, expect } from 'vitest';
import { SHORTCUTS, matchesShortcut, findShortcutConflicts, isTypingInputOutsideEditor, type ShortcutDefinition } from '@/lib/shortcuts';

describe('shortcuts lib', () => {
  it('keeps Monaco textarea app shortcuts reachable without hijacking dialog typing', () => {
    expect(isTypingInputOutsideEditor({ tagName: 'TEXTAREA', isContentEditable: false, closest: () => ({}) })).toBe(false);
    expect(isTypingInputOutsideEditor({ tagName: 'TEXTAREA', isContentEditable: false, closest: () => null })).toBe(true);
    expect(isTypingInputOutsideEditor({ tagName: 'INPUT', isContentEditable: false, closest: () => null })).toBe(true);
    expect(isTypingInputOutsideEditor({ tagName: 'DIV', isContentEditable: true, closest: () => null })).toBe(true);
    expect(isTypingInputOutsideEditor(null)).toBe(false);
  });
  it('has zero conflicts across all registered app shortcuts', () => {
    const conflicts = findShortcutConflicts(SHORTCUTS);
    expect(conflicts).toEqual([]);
  });

  it('detects duplicate shortcuts when artificially introduced', () => {
    const fakeList: ShortcutDefinition[] = [
      {
        id: 'fake1',
        keys: 'Alt+N',
        label: 'Fake 1',
        description: '',
        group: 'File',
        owner: 'app',
      },
      {
        id: 'fake2',
        keys: 'Alt+N',
        label: 'Fake 2',
        description: '',
        group: 'File',
        owner: 'app',
      },
    ];
    const conflicts = findShortcutConflicts(fakeList);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0]).toContain('Conflict: "fake2" and "fake1"');
  });

  it('matches single modifier shortcuts (Ctrl+S, Cmd+S)', () => {
    const ctrlSEvent = { key: 's', ctrlKey: true };
    expect(matchesShortcut(ctrlSEvent, 'Ctrl+S')).toBe(true);

    const cmdSEvent = { key: 's', metaKey: true };
    expect(matchesShortcut(cmdSEvent, 'Ctrl+S')).toBe(true);

    const wrongKey = { key: 'x', ctrlKey: true };
    expect(matchesShortcut(wrongKey, 'Ctrl+S')).toBe(false);

    const wrongMod = { key: 's', altKey: true };
    expect(matchesShortcut(wrongMod, 'Ctrl+S')).toBe(false);
  });

  it('matches multi-modifier shortcuts (Alt+Shift+N, Alt+Shift+\\)', () => {
    const altShiftN = {
      key: 'N',
      altKey: true,
      shiftKey: true,
    };
    expect(matchesShortcut(altShiftN, 'Alt+Shift+N')).toBe(true);

    const altShiftBackslash = {
      key: '|',
      code: 'Backslash',
      altKey: true,
      shiftKey: true,
    };
    expect(matchesShortcut(altShiftBackslash, 'Alt+Shift+\\')).toBe(true);
  });

  it('matches multiple alternative keys (F1, Ctrl+Shift+P)', () => {
    const f1Event = { key: 'F1' };
    expect(matchesShortcut(f1Event, 'F1, Ctrl+Shift+P')).toBe(true);

    const ctrlShiftPEvent = {
      key: 'p',
      ctrlKey: true,
      shiftKey: true,
    };
    expect(matchesShortcut(ctrlShiftPEvent, 'F1, Ctrl+Shift+P')).toBe(true);
  });

  it('matches commandBar and scriptRunner shortcut definitions without conflict', () => {
    const cmdBarDef = SHORTCUTS.find((s) => s.id === 'commandBar');
    expect(cmdBarDef).toBeDefined();
    expect(cmdBarDef?.keys).toBe('F1, Ctrl+P, Ctrl+Shift+P');
    expect(matchesShortcut({ key: 'p', ctrlKey: true }, cmdBarDef!.keys)).toBe(true);
    expect(matchesShortcut({ key: 'p', ctrlKey: true, shiftKey: true }, cmdBarDef!.keys)).toBe(true);
    expect(matchesShortcut({ key: 'F1' }, cmdBarDef!.keys)).toBe(true);

    const macroReplayDef = SHORTCUTS.find((s) => s.id === 'macroReplay');
    expect(macroReplayDef).toBeDefined();
    expect(macroReplayDef?.keys).toBe('F4, Ctrl+Shift+R');
    expect(matchesShortcut({ key: 'F4' }, macroReplayDef!.keys)).toBe(true);
    expect(matchesShortcut({ key: 'r', ctrlKey: true, shiftKey: true }, macroReplayDef!.keys)).toBe(true);

    const scriptDef = SHORTCUTS.find((s) => s.id === 'scriptRunner');
    expect(scriptDef).toEqual({
      id: 'scriptRunner',
      keys: 'Alt+J, Ctrl+Shift+J',
      label: 'Script Runner',
      description: 'Open sandboxed script transformation runner',
      group: 'Edit',
      owner: 'app',
    });
    expect(matchesShortcut({ key: 'j', altKey: true }, scriptDef!.keys)).toBe(true);
    expect(matchesShortcut({ key: 'j', ctrlKey: true, shiftKey: true }, scriptDef!.keys)).toBe(true);
  });

  it('registers formatDocument (Alt+Shift+F) with zero conflicts and matches KeyF on macOS Option+Shift+F', () => {
    const formatDef = SHORTCUTS.find((s) => s.id === 'formatDocument');
    expect(formatDef).toEqual({
      id: 'formatDocument',
      keys: 'Alt+Shift+F',
      label: 'Format Document',
      description: 'Format the active document',
      group: 'Edit',
      owner: 'app',
    });
    expect(findShortcutConflicts(SHORTCUTS)).toEqual([]);
    expect(matchesShortcut({ altKey: true, shiftKey: true, key: 'f' }, formatDef!.keys)).toBe(true);
    expect(matchesShortcut({ altKey: true, shiftKey: true, key: 'Ï', code: 'KeyF' }, formatDef!.keys)).toBe(true);
  });
});
