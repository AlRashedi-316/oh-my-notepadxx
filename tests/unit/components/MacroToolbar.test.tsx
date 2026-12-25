/**
 * Oh My NotepadXX — MacroToolbar Unit Test Suite
 *
 * Verifies toolbar controls: Record, Pause, Stop, Play, Repeat Popover,
 * Library, Script Runner buttons, visual indicators, tooltips,
 * disabled states, and Radix UI safeguards (type="button").
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import React from 'react';
import { MacroToolbar, type MacroToolbarProps } from '@/components/MacroToolbar';
import type { KeystrokeMacro } from '@/lib/macro';

function createMockMacro(overrides?: Partial<KeystrokeMacro>): KeystrokeMacro {
  return {
    id: 'test-macro-1',
    name: 'Test Macro',
    type: 'keystroke',
    actions: [{ type: 'type', text: 'Hello', timestamp: 1000 }],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

interface ButtonElementProps {
  'data-testid'?: string;
  onClick?: () => void;
  [key: string]: unknown;
}

function findToolbarButton(
  element: React.ReactElement<{ children?: React.ReactNode }>,
  testId: string
): React.ReactElement<ButtonElementProps> | undefined {
  const children = React.Children.toArray(element.props?.children);
  return children.find(
    (child): child is React.ReactElement<ButtonElementProps> =>
      React.isValidElement<ButtonElementProps>(child) && child.props['data-testid'] === testId
  );
}

describe('MacroToolbar component', () => {
  const defaultProps: MacroToolbarProps = {
    editor: null,
    state: 'idle',
    currentMacro: null,
    actionCount: 0,
    onStartRecording: vi.fn(),
    onPauseRecording: vi.fn(),
    onResumeRecording: vi.fn(),
    onStopRecording: vi.fn(),
    onReplayCurrent: vi.fn().mockResolvedValue(undefined),
    onOpenLibrary: vi.fn(),
    onOpenScriptRunner: vi.fn(),
    disabled: false,
  };

  let prevH: unknown;

  beforeEach(() => {
    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    if (internals) {
      prevH = internals.H;
      internals.H = {
        useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()],
        useEffect: () => {},
      };
    }
  });

  afterEach(() => {
    const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H: unknown } })
      .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    if (internals && prevH !== undefined) {
      internals.H = prevH;
    }
  });

  it('renders all primary toolbar controls with data-testid attributes', () => {
    const html = renderToString(<MacroToolbar {...defaultProps} />);

    expect(html).toContain('data-testid="macro-toolbar"');
    expect(html).toContain('data-testid="macro-record-btn"');
    expect(html).toContain('data-testid="macro-pause-btn"');
    expect(html).toContain('data-testid="macro-stop-btn"');
    expect(html).toContain('data-testid="macro-play-btn"');
    expect(html).toContain('data-testid="macro-repeat-btn"');
    expect(html).toContain('data-testid="macro-library-btn"');
    expect(html).toContain('data-testid="script-runner-btn"');
  });

  it('enforces explicit type="button" on all rendered buttons for Radix safeguard', () => {
    const html = renderToString(<MacroToolbar {...defaultProps} />);

    // Match all button tags in rendered output
    const buttonMatches = html.match(/<button[^>]*>/g) || [];
    expect(buttonMatches.length).toBeGreaterThan(0);

    for (const btn of buttonMatches) {
      expect(btn).toContain('type="button"');
    }
  });

  it('renders idle state with correct data attributes and disabled actions', () => {
    const html = renderToString(<MacroToolbar {...defaultProps} state="idle" currentMacro={null} />);

    expect(html).toContain('data-recording="false"');
    expect(html).toContain('data-paused="false"');
    // Play button should be disabled when currentMacro is null
    expect(html).toMatch(/data-testid="macro-play-btn"[^>]*disabled|disabled[^>]*data-testid="macro-play-btn"/);
    // Pause and Stop should be disabled when idle
    expect(html).toMatch(/data-testid="macro-pause-btn"[^>]*disabled|disabled[^>]*data-testid="macro-pause-btn"/);
    expect(html).toMatch(/data-testid="macro-stop-btn"[^>]*disabled|disabled[^>]*data-testid="macro-stop-btn"/);
  });

  it('renders recording state with pulsing red indicator and enabled stop/pause', () => {
    const html = renderToString(
      <MacroToolbar
        {...defaultProps}
        state="recording"
        actionCount={5}
      />
    );

    expect(html).toContain('data-recording="true"');
    expect(html).toContain('data-paused="false"');
    expect(html).toContain('Recording');
    // Pulsing indicator class check
    expect(html).toContain('animate-ping');
    // Pause and Stop should NOT be disabled
    expect(html).not.toMatch(/data-testid="macro-pause-btn"[^>]*disabled/);
    expect(html).not.toMatch(/data-testid="macro-stop-btn"[^>]*disabled/);
  });

  it('renders paused state with amber indicator and resume tooltip', () => {
    const html = renderToString(
      <MacroToolbar
        {...defaultProps}
        state="paused"
        actionCount={3}
      />
    );

    expect(html).toContain('data-recording="false"');
    expect(html).toContain('data-paused="true"');
    expect(html).toContain('Paused');
    expect(html).toContain('bg-amber-500');
  });

  it('enables play and repeat buttons when currentMacro exists in idle state', () => {
    const macro = createMockMacro();
    const html = renderToString(
      <MacroToolbar
        {...defaultProps}
        state="idle"
        currentMacro={macro}
      />
    );

    expect(html).not.toMatch(/data-testid="macro-play-btn"[^>]*disabled/);
    expect(html).not.toMatch(/data-testid="macro-repeat-btn"[^>]*disabled/);
  });

  it('disables all buttons when disabled prop is true', () => {
    const macro = createMockMacro();
    const html = renderToString(
      <MacroToolbar
        {...defaultProps}
        state="idle"
        currentMacro={macro}
        disabled={true}
      />
    );

    expect(html).toMatch(/data-testid="macro-record-btn"[^>]*disabled|disabled[^>]*data-testid="macro-record-btn"/);
    expect(html).toMatch(/data-testid="macro-play-btn"[^>]*disabled|disabled[^>]*data-testid="macro-play-btn"/);
    expect(html).toMatch(/data-testid="macro-repeat-btn"[^>]*disabled|disabled[^>]*data-testid="macro-repeat-btn"/);
    expect(html).toMatch(/data-testid="macro-library-btn"[^>]*disabled|disabled[^>]*data-testid="macro-library-btn"/);
    expect(html).toMatch(/data-testid="script-runner-btn"[^>]*disabled|disabled[^>]*data-testid="script-runner-btn"/);
  });

  it('calls onStartRecording when Record button clicked in idle state', () => {
    const onStart = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      state: 'idle',
      onStartRecording: onStart,
    });

    const recordBtn = findToolbarButton(element, 'macro-record-btn');
    expect(recordBtn).toBeTruthy();
    recordBtn?.props.onClick?.();
    expect(onStart).toHaveBeenCalledTimes(1);
  });

  it('calls onStopRecording when Record button clicked in recording state', () => {
    const onStop = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      state: 'recording',
      onStopRecording: onStop,
    });

    const recordBtn = findToolbarButton(element, 'macro-record-btn');
    expect(recordBtn).toBeTruthy();
    recordBtn?.props.onClick?.();
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('calls onPauseRecording when Pause button clicked in recording state', () => {
    const onPause = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      state: 'recording',
      onPauseRecording: onPause,
    });

    const pauseBtn = findToolbarButton(element, 'macro-pause-btn');
    expect(pauseBtn).toBeTruthy();
    pauseBtn?.props.onClick?.();
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('calls onResumeRecording when Pause button clicked in paused state', () => {
    const onResume = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      state: 'paused',
      onResumeRecording: onResume,
    });

    const pauseBtn = findToolbarButton(element, 'macro-pause-btn');
    expect(pauseBtn).toBeTruthy();
    pauseBtn?.props.onClick?.();
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('calls onReplayCurrent(1) when Play button clicked', () => {
    const onReplay = vi.fn().mockResolvedValue(undefined);
    const macro = createMockMacro();
    const element = MacroToolbar({
      ...defaultProps,
      state: 'idle',
      currentMacro: macro,
      onReplayCurrent: onReplay,
    });

    const playBtn = findToolbarButton(element, 'macro-play-btn');
    expect(playBtn).toBeTruthy();
    playBtn?.props.onClick?.();
    expect(onReplay).toHaveBeenCalledWith(1);
  });

  it('calls onOpenLibrary when Library button clicked', () => {
    const onOpenLib = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      onOpenLibrary: onOpenLib,
    });

    const libBtn = findToolbarButton(element, 'macro-library-btn');
    expect(libBtn).toBeTruthy();
    libBtn?.props.onClick?.();
    expect(onOpenLib).toHaveBeenCalledTimes(1);
  });

  it('calls onOpenScriptRunner when Scripts button clicked', () => {
    const onOpenScripts = vi.fn();
    const element = MacroToolbar({
      ...defaultProps,
      onOpenScriptRunner: onOpenScripts,
    });

    const scriptBtn = findToolbarButton(element, 'script-runner-btn');
    expect(scriptBtn).toBeTruthy();
    scriptBtn?.props.onClick?.();
    expect(onOpenScripts).toHaveBeenCalledTimes(1);
  });
});
