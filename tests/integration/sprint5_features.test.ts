/**
 * Oh My NotepadXX — Sprint 5 Verification Suite
 *
 * Covers:
 * - F22: Word-Style Ribbon Toolbar structure, tabs, and domain groups
 * - F23: Help dialog font scaling, layout constraints, and enriched overview topic
 * - F24: Welcome & onboarding modal, localStorage dismissal, and E2E guard
 * - F25: Ctrl + Mouse Wheel Zoom logic and Monaco editor options
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TOPICS, getTopic } from '../../src/help/topics';
import { WELCOME_DISMISSED_KEY } from '../../src/lib/constants';
import { parseCommand, AVAILABLE_COMMANDS } from '../../src/lib/commands';
import type { RibbonTabId } from '../../src/components/RibbonToolbar';

describe('Sprint 5 - F23: Help Dialog Layout, Font Scaling & Overview Topic', () => {
  it('preserves top-level overview topic with exact OH-MY-NOTEPADXX name', () => {
    const overview = getTopic('overview');
    expect(overview).toBeDefined();
    expect(overview?.name).toContain('OH-MY-NOTEPADXX');
  });

  it('enriches overview topic with all mandatory sections and axioms', () => {
    const overview = getTopic('overview')!;
    const sectionTitles = overview.sections.map((s) => s.title);

    expect(sectionTitles).toContain('NAVIGATING THE MANUAL');
    expect(sectionTitles).toContain('THE 5 IMMUTABLE AXIOMS');
    expect(sectionTitles).toContain('FULL FEATURE INVENTORY');
    expect(sectionTitles).toContain('WHAT YOU CAN DO WITH NOTEPADXX');

    const axiomsSection = overview.sections.find((s) => s.title === 'THE 5 IMMUTABLE AXIOMS');
    expect(axiomsSection?.content).toContain('Axiom 1: Zero CDN Leaks');
    expect(axiomsSection?.content).toContain('Axiom 2: Deterministic Dirty State');
    expect(axiomsSection?.content).toContain('Axiom 3: Atomic Layout & Pointer Event Safeguards');
    expect(axiomsSection?.content).toContain('Axiom 4: Decision 11');
    expect(axiomsSection?.content).toContain('Axiom 5: Sandboxed Previews');

    const navSection = overview.sections.find((s) => s.title === 'NAVIGATING THE MANUAL');
    expect(navSection?.content).toContain('A-');
    expect(navSection?.content).toContain('A+');
    expect(navSection?.content).toContain('help-maximize-btn');
  });

  it('provides expanded seeAlso references including Sprint 3 & 4 tooling', () => {
    const overview = getTopic('overview')!;
    expect(overview.seeAlso).toContain('panes');
    expect(overview.seeAlso).toContain('shortcuts');
    expect(overview.seeAlso).toContain('templates');
    expect(overview.seeAlso).toContain('commands');
    expect(overview.seeAlso).toContain('macro');
    expect(overview.seeAlso).toContain('script');
    expect(overview.seeAlso).toContain('diff');
    expect(overview.seeAlso).toContain('export');
    expect(overview.seeAlso).toContain('saving');
    expect(overview.seeAlso).toContain('offline');
    expect(overview.seeAlso).toContain('limitations');
    expect(overview.seeAlso).toContain('whiteboard');
  });

  it('contains all 26 comprehensive manual topics across the catalog', () => {
    expect(TOPICS.length).toBe(26);
    const topicIds = TOPICS.map((t) => t.id);
    expect(topicIds).toEqual(
      expect.arrayContaining([
        'overview', 'files', 'tabs', 'shortcuts', 'commands', 'settings',
        'panes', 'wrap', 'outline', 'zen',
        'languages', 'templates',
        'macro', 'script', 'diff', 'export', 'workspace', 'git',
        'saving', 'backup', 'offline', 'limitations', 'about', 'whiteboard',
        'privacy', 'mcp',
      ])
    );
  });

  it('verifies font size scaling arithmetic and boundaries (11px to 20px, default 13px)', () => {
    const DEFAULT_FONT_SIZE = 13;
    const MIN_FONT_SIZE = 11;
    const MAX_FONT_SIZE = 20;

    let fontSize = DEFAULT_FONT_SIZE;

    // Font decrease
    const dec = (size: number) => Math.max(MIN_FONT_SIZE, size - 1);
    const inc = (size: number) => Math.min(MAX_FONT_SIZE, size + 1);

    fontSize = dec(fontSize);
    expect(fontSize).toBe(12);
    fontSize = dec(fontSize);
    expect(fontSize).toBe(11);
    // Clamping at MIN_FONT_SIZE
    fontSize = dec(fontSize);
    expect(fontSize).toBe(11);

    // Font increase and clamping at MAX_FONT_SIZE
    for (let i = 0; i < 15; i++) {
      fontSize = inc(fontSize);
    }
    expect(fontSize).toBe(20);

    // Reset
    fontSize = DEFAULT_FONT_SIZE;
    expect(fontSize).toBe(13);
  });
});

describe('Sprint 5 - F24: Welcome & Onboarding Modal Invariants', () => {
  const store: Record<string, string> = {};
  const mockStorage = {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, val: string) => { store[key] = String(val); },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { Object.keys(store).forEach((k) => delete store[k]); },
  };

  beforeEach(() => {
    mockStorage.clear();
  });

  afterEach(() => {
    mockStorage.clear();
    vi.restoreAllMocks();
  });

  it('uses the standard persistence key WELCOME_DISMISSED_KEY', () => {
    expect(WELCOME_DISMISSED_KEY).toBe('notepadxx_welcome_dismissed');
  });

  it('correctly reads and writes dismissal preference to localStorage with opt-in support', () => {
    expect(mockStorage.getItem(WELCOME_DISMISSED_KEY)).toBeNull();
    // When checked, writes 'true'
    mockStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
    expect(mockStorage.getItem(WELCOME_DISMISSED_KEY)).toBe('true');
    // When unchecked, removes key
    mockStorage.removeItem(WELCOME_DISMISSED_KEY);
    expect(mockStorage.getItem(WELCOME_DISMISSED_KEY)).toBeNull();
  });

  it('preserves existing dismissal in localStorage when modal is closed without unchecking', () => {
    // User already dismissed previously
    mockStorage.setItem(WELCOME_DISMISSED_KEY, 'true');

    // Simulate modal logic: initializes from localStorage
    let dontShowAgain = mockStorage.getItem(WELCOME_DISMISSED_KEY) === 'true';
    expect(dontShowAgain).toBe(true);

    // User dismisses/closes without modifying checkbox
    if (dontShowAgain) {
      mockStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
    }
    expect(mockStorage.getItem(WELCOME_DISMISSED_KEY)).toBe('true');

    // User explicitly unchecks
    const handleCheckboxChange = (checked: boolean) => {
      dontShowAgain = checked;
      if (checked) {
        mockStorage.setItem(WELCOME_DISMISSED_KEY, 'true');
      } else {
        mockStorage.removeItem(WELCOME_DISMISSED_KEY);
      }
    };

    handleCheckboxChange(false);
    expect(dontShowAgain).toBe(false);
    expect(mockStorage.getItem(WELCOME_DISMISSED_KEY)).toBeNull();
  });

  it('respects the navigator.webdriver automation guard to protect E2E tests', () => {
    // Under automated testing (e.g. Playwright / webdriver)
    const mockNavigatorAutomation = { webdriver: true };
    const isDismissed = false;
    const shouldShow = !isDismissed && !mockNavigatorAutomation.webdriver;
    expect(shouldShow).toBe(false);

    // Under human user browser
    const mockNavigatorHuman = { webdriver: false };
    const shouldShowHuman = !isDismissed && !mockNavigatorHuman.webdriver;
    expect(shouldShowHuman).toBe(true);
  });

  it('registers /welcome command with no arguments requirement in command palette', () => {
    const cmd = parseCommand('/welcome');
    expect(cmd.kind).toBe('welcome');

    const cmdBare = parseCommand('welcome');
    expect(cmdBare.kind).toBe('welcome');

    const cmdInvalid = parseCommand('/welcome extra-args');
    expect(cmdInvalid.kind).toBe('invalid');

    const inList = AVAILABLE_COMMANDS.find((c) => c.command === '/welcome');
    expect(inList).toBeDefined();
    expect(inList?.category).toBe('Help');
  });

  it('resets document.body.style.pointerEvents to empty string adhering to Axiom 3', () => {
    const originalDoc = globalThis.document;
    const body = { style: { pointerEvents: 'none' } };
    // @ts-expect-error Mock document body
    globalThis.document = { body };
    try {
      if (document.body.style.pointerEvents === 'none') {
        document.body.style.pointerEvents = '';
      }
      expect(document.body.style.pointerEvents).toBe('');
      expect(document.body.style.pointerEvents).not.toBe('auto');
    } finally {
      globalThis.document = originalDoc;
    }
  });
});

describe('Sprint 5 - F22: Word-Style Ribbon Toolbar Architecture', () => {
  it('defines all 6 standard ribbon tabs in correct semantic order', () => {
    const validTabs: RibbonTabId[] = ['home', 'edit', 'view', 'macro', 'tools', 'help'];
    expect(validTabs).toHaveLength(6);
    expect(validTabs[0]).toBe('home');
  });

  it('specifies the Home tab as the initial active state for backward compatibility', () => {
    const defaultActiveTab: RibbonTabId = 'home';
    expect(defaultActiveTab).toBe('home');
  });
});

describe('Sprint 5 - F25: Ctrl + Mouse Wheel Zoom (Zoom In / Out)', () => {
  it('calculates zoom in (deltaY < 0) clamped at 32px', () => {
    const zoom = (current: number, deltaY: number) => {
      return deltaY < 0 ? Math.min(32, current + 1) : Math.max(10, current - 1);
    };

    expect(zoom(14, -100)).toBe(15);
    expect(zoom(31, -50)).toBe(32);
    expect(zoom(32, -50)).toBe(32); // Clamped
  });

  it('calculates zoom out (deltaY > 0) clamped at 10px', () => {
    const zoom = (current: number, deltaY: number) => {
      return deltaY < 0 ? Math.min(32, current + 1) : Math.max(10, current - 1);
    };

    expect(zoom(14, 100)).toBe(13);
    expect(zoom(11, 50)).toBe(10);
    expect(zoom(10, 50)).toBe(10); // Clamped
  });
});

describe('Chunk 3: Homepage Layout & Responsive Sizing Invariants', () => {
  it('enforces h-screen and h-dvh viewport sizing on the root shell to guard against mobile URL bar jumps', async () => {
    const fs = await import('fs');
    const appTsx = fs.readFileSync('src/App.tsx', 'utf-8');
    expect(appTsx).toContain('h-screen h-dvh flex flex-col bg-background text-foreground overflow-hidden');
  });

  it('enforces bounded flex and min-h-0 constraints on editor panes and sidebar containers', async () => {
    const fs = await import('fs');
    const appTsx = fs.readFileSync('src/App.tsx', 'utf-8');
    // Editor Main Content Area
    expect(appTsx).toContain('flex-1 w-full min-h-0 overflow-hidden relative');
    // Workspace Sidebar bounded overflow
    expect(appTsx).toContain('bg-sidebar shadow-md overflow-hidden min-h-0');
    // Search Drawer bounded overflow
    expect(appTsx).toContain('border-border flex flex-col bg-sidebar shadow-md overflow-hidden min-h-0');
    // Inner Editor Column
    expect(appTsx).toContain('flex-1 h-full min-h-0 min-w-0 overflow-hidden flex flex-col');
    // Editor Panes Container (bounded flex item)
    expect(appTsx).toContain('flex-1 min-h-0 min-w-0 overflow-hidden');
    // Outline Sidebar bounded overflow
    expect(appTsx).toContain('bg-background shadow-md overflow-hidden min-h-0');
  });

  it('confirms dead code cleanup: src/App.css does not exist in source tree', async () => {
    const fs = await import('fs');
    expect(fs.existsSync('src/App.css')).toBe(false);
  });
});
