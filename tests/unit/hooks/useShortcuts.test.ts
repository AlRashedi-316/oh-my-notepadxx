import { describe, it, expect, vi, beforeEach } from 'vitest';

let currentListeners: Record<string, Array<(event?: unknown) => void>> = {};

vi.mock('react', () => {
  return {
    useRef: (val: unknown) => ({ current: val }),
    useLayoutEffect: (fn: () => void) => fn(),
    useEffect: (fn: () => void) => {
      fn();
    },
  };
});

import { useShortcuts, type ShortcutHandlers } from '@/hooks/useShortcuts';

describe('useShortcuts hook', () => {
  beforeEach(() => {
    currentListeners = {};

    // Minimal window mock for Node environment
    (globalThis as unknown as { window: unknown }).window = {
      addEventListener: (event: string, cb: (event?: unknown) => void) => {
        (currentListeners[event] = currentListeners[event] || []).push(cb);
      },
      removeEventListener: (event: string, cb: (event?: unknown) => void) => {
        currentListeners[event] = (currentListeners[event] || []).filter((fn) => fn !== cb);
      },
    };
  });

  function useSetupHook(handlers: ShortcutHandlers) {
    useShortcuts(handlers);
  }

  function dispatchKey(eventProps: Record<string, unknown>) {
    const event = {
      key: '',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      getModifierState: () => false,
      target: null,
      ...eventProps,
    };
    const keydownListeners = [...(currentListeners['keydown'] || [])];
    for (const fn of keydownListeners) {
      fn(event);
    }
    return event;
  }

  it('does not call preventDefault for bare Ctrl+K unless a valid chord follows', () => {
    const onZenMode = vi.fn();
    useSetupHook({ onZenMode });

    // Bare Ctrl+K pressed
    const kEvent = dispatchKey({ key: 'k', ctrlKey: true });
    expect(kEvent.preventDefault).not.toHaveBeenCalled();
    expect(kEvent.stopPropagation).not.toHaveBeenCalled();
    expect(onZenMode).not.toHaveBeenCalled();

    // Now 'z' pressed -> chord completes
    const zEvent = dispatchKey({ key: 'z' });
    expect(zEvent.preventDefault).toHaveBeenCalled();
    expect(zEvent.stopPropagation).toHaveBeenCalled();
    expect(onZenMode).toHaveBeenCalledTimes(1);
  });

  it('clears pending chord on window blur', () => {
    const onZenMode = vi.fn();
    useSetupHook({ onZenMode });

    // Press Ctrl+K
    dispatchKey({ key: 'k', ctrlKey: true });

    // Window blur event fires
    const blurListeners = [...(currentListeners['blur'] || [])];
    for (const fn of blurListeners) {
      fn();
    }

    // Now press 'z'
    const zEvent = dispatchKey({ key: 'z' });
    expect(zEvent.preventDefault).not.toHaveBeenCalled();
    expect(onZenMode).not.toHaveBeenCalled();
  });

  it('does not complete chord when typing z inside an input element', () => {
    const onZenMode = vi.fn();
    useSetupHook({ onZenMode });

    // Press Ctrl+K
    dispatchKey({ key: 'k', ctrlKey: true });

    // Target is an input outside editor
    const mockInputTarget = {
      tagName: 'INPUT',
      isContentEditable: false,
      closest: () => null,
    };

    const zEvent = dispatchKey({ key: 'z', target: mockInputTarget });
    expect(zEvent.preventDefault).not.toHaveBeenCalled();
    expect(onZenMode).not.toHaveBeenCalled();
  });

  it('dispatches onMacroReplay when macroReplay shortcut is pressed (F4 / Ctrl+Shift+R)', () => {
    const onMacroReplay = vi.fn();
    useSetupHook({ onMacroReplay });

    const f4Event = dispatchKey({ key: 'F4' });
    expect(f4Event.preventDefault).toHaveBeenCalled();
    expect(f4Event.stopPropagation).toHaveBeenCalled();
    expect(onMacroReplay).toHaveBeenCalledTimes(1);

    const ctrlShiftREvent = dispatchKey({ key: 'r', ctrlKey: true, shiftKey: true });
    expect(ctrlShiftREvent.preventDefault).toHaveBeenCalled();
    expect(ctrlShiftREvent.stopPropagation).toHaveBeenCalled();
    expect(onMacroReplay).toHaveBeenCalledTimes(2);
  });

  it('dispatches onCommandBar when Ctrl+P or Ctrl+Shift+P is pressed and prevents browser print default', () => {
    const onCommandBar = vi.fn();
    useSetupHook({ onCommandBar });

    const ctrlPEvent = dispatchKey({ key: 'p', ctrlKey: true });
    expect(ctrlPEvent.preventDefault).toHaveBeenCalled();
    expect(ctrlPEvent.stopPropagation).toHaveBeenCalled();
    expect(onCommandBar).toHaveBeenCalledTimes(1);

    const ctrlShiftPEvent = dispatchKey({ key: 'p', ctrlKey: true, shiftKey: true });
    expect(ctrlShiftPEvent.preventDefault).toHaveBeenCalled();
    expect(ctrlShiftPEvent.stopPropagation).toHaveBeenCalled();
    expect(onCommandBar).toHaveBeenCalledTimes(2);
  });

  it('dispatches onScriptRunner when Alt+J or Ctrl+Shift+J is pressed and prevents browser defaults', () => {
    const onScriptRunner = vi.fn();
    useSetupHook({ onScriptRunner });

    const altJEvent = dispatchKey({ key: 'j', altKey: true });
    expect(altJEvent.preventDefault).toHaveBeenCalled();
    expect(altJEvent.stopPropagation).toHaveBeenCalled();
    expect(onScriptRunner).toHaveBeenCalledTimes(1);

    const ctrlShiftJEvent = dispatchKey({ key: 'j', ctrlKey: true, shiftKey: true });
    expect(ctrlShiftJEvent.preventDefault).toHaveBeenCalled();
    expect(ctrlShiftJEvent.stopPropagation).toHaveBeenCalled();
    expect(onScriptRunner).toHaveBeenCalledTimes(2);
  });

  it('dispatches onTellMe when Alt+Q is pressed, even from text inputs, preferring it over onCommandBar', () => {
    const onTellMe = vi.fn();
    const onCommandBar = vi.fn();
    useSetupHook({ onTellMe, onCommandBar });

    const altQEvent = dispatchKey({ key: 'q', altKey: true });
    expect(altQEvent.preventDefault).toHaveBeenCalled();
    expect(altQEvent.stopPropagation).toHaveBeenCalled();
    expect(onTellMe).toHaveBeenCalledTimes(1);

    const input = { tagName: 'INPUT', closest: () => null, isContentEditable: false };
    dispatchKey({ key: 'q', altKey: true, target: input });
    expect(onTellMe).toHaveBeenCalledTimes(2);
    expect(onCommandBar).not.toHaveBeenCalled();
  });

  it('falls back to onCommandBar for Alt+Q when no onTellMe handler is provided', () => {
    const onCommandBar = vi.fn();
    useSetupHook({ onCommandBar });
    dispatchKey({ key: 'q', altKey: true });
    expect(onCommandBar).toHaveBeenCalledTimes(1);
  });

  it('dispatches onSaveAs when Ctrl+Shift+S is pressed', () => {
    const onSaveAs = vi.fn();
    useSetupHook({ onSaveAs });

    const ev = dispatchKey({ ctrlKey: true, shiftKey: true, key: 's' });
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(onSaveAs).toHaveBeenCalledTimes(1);
  });

  it('dispatches onFormatDocument when Alt+Shift+F is pressed outside form inputs', () => {
    const onFormatDocument = vi.fn();
    useSetupHook({ onFormatDocument });

    const ev = dispatchKey({ altKey: true, shiftKey: true, key: 'F' });
    expect(ev.preventDefault).toHaveBeenCalled();
    expect(ev.stopPropagation).toHaveBeenCalled();
    expect(onFormatDocument).toHaveBeenCalledTimes(1);

    const monacoTarget = { tagName: 'TEXTAREA', isContentEditable: false, closest: () => ({}) };
    const monacoEv = dispatchKey({ altKey: true, shiftKey: true, key: 'f', target: monacoTarget });
    expect(monacoEv.preventDefault).toHaveBeenCalled();
    expect(onFormatDocument).toHaveBeenCalledTimes(2);

    const plainInputTarget = { tagName: 'INPUT', isContentEditable: false, closest: () => null };
    const inputEv = dispatchKey({ altKey: true, shiftKey: true, key: 'f', target: plainInputTarget });
    expect(inputEv.preventDefault).not.toHaveBeenCalled();
    expect(onFormatDocument).toHaveBeenCalledTimes(2);

    const ctrlEv = dispatchKey({ ctrlKey: true, altKey: true, shiftKey: true, key: 'f' });
    expect(ctrlEv.preventDefault).not.toHaveBeenCalled();
    expect(onFormatDocument).toHaveBeenCalledTimes(2);

    // macOS Option+Shift+F emits key: 'Ï' with code: 'KeyF'
    const macEv = dispatchKey({ altKey: true, shiftKey: true, key: 'Ï', code: 'KeyF' });
    expect(macEv.preventDefault).toHaveBeenCalled();
    expect(macEv.stopPropagation).toHaveBeenCalled();
    expect(onFormatDocument).toHaveBeenCalledTimes(3);
  });
});
