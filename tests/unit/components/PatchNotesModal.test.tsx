// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { PatchNotesModal } from '@/components/PatchNotesModal';
import { LAST_SEEN_VERSION_KEY, PATCH_NOTES_MUTED_KEY } from '@/lib/constants';
import {
  CURRENT_PATCH_NOTES,
  EARLIER_HIGHLIGHTS,
  shouldAutoOpenPatchNotes,
} from '@/lib/patch-notes';
import { AVAILABLE_COMMANDS, parseCommand } from '@/lib/commands';

describe('PatchNotesModal & Release Highlights', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.clear();
    document.body.style.pointerEvents = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    flushSync(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    document.body.style.pointerEvents = '';
    localStorage.clear();
  });

  it('renders modal with v1.4.1 badge, release date, 4 cards, and collapsible earlier highlights', () => {
    flushSync(() => {
      root.render(
        <PatchNotesModal
          open={true}
          onOpenChange={vi.fn()}
          onOpenHelp={vi.fn()}
        />
      );
    });

    const modal = document.querySelector('[data-testid="patch-notes-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.className).toContain('max-h-[min(42rem,calc(100%-2rem))]');
    expect(modal?.className).toContain('overflow-y-auto');
    expect(modal?.className).toContain('scroll-smooth');
    expect(modal?.className).toContain('overscroll-contain');

    const badge = document.querySelector('[data-testid="patch-notes-version-badge"]');
    expect(badge?.textContent).toBe('v1.4.1');

    const text = modal?.textContent ?? '';
    expect(text).toContain("What's New in Oh My NotepadXX");
    expect(text).toContain('Dec 19, 2026');
    expect(text).toContain('4-Step Local MCP Setup & AI Prompt');
    expect(text).toContain('Live & Refresh-Safe Sync');
    expect(text).toContain('Whiteboard Marketplace & Library Close Fix');
    expect(text).toContain('Dark & Light Diagram Consistency');
    expect(text).toContain('Earlier Highlights');
    expect(text).toContain('v1.4.0');
    expect(text).toContain('v1.3.1');
    expect(text).toContain('v1.2');
    expect(text).toContain('v1.1');
    expect(text).toContain('v1.0');
  });

  it('uses plain-English copy free of internal jargon and AI buzzwords', () => {
    flushSync(() => {
      root.render(<PatchNotesModal open={true} onOpenChange={vi.fn()} />);
    });

    const modalText = document.querySelector('[data-testid="patch-notes-modal"]')?.textContent ?? '';
    const dataText = [
      CURRENT_PATCH_NOTES.subtitle,
      ...CURRENT_PATCH_NOTES.highlights.flatMap((h) => [h.title, h.description]),
      ...EARLIER_HIGHLIGHTS.flatMap((e) => [e.version, e.summary]),
    ].join(' ');

    const forbiddenTerms = [
      'toctou',
      'regex',
      'rollup',
      'cachestorage',
      'ipc',
      'fnv-1a',
      'csp',
      'semver',
      'delve',
      'crucial',
      'showcase',
      'seamless',
      'elevate',
    ];

    for (const combined of [modalText, dataText]) {
      const lower = combined.toLowerCase();
      for (const term of forbiddenTerms) {
        expect(lower).not.toContain(term);
      }
    }
  });

  it('persists LAST_SEEN_VERSION_KEY and clears pointer-events safeguard on Got It dismiss', () => {
    const onOpenChange = vi.fn();
    document.body.style.pointerEvents = 'none';

    flushSync(() => {
      root.render(
        <PatchNotesModal
          open={true}
          onOpenChange={onOpenChange}
          currentVersion="1.4.1"
        />
      );
    });

    const closeBtn = document.querySelector('[data-testid="patch-notes-close-btn"]') as HTMLButtonElement | null;
    expect(closeBtn).not.toBeNull();

    flushSync(() => {
      closeBtn?.click();
    });

    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.4.1');
    expect(document.body.style.pointerEvents).toBe('');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('persists LAST_SEEN_VERSION_KEY and opens User Guide when clicking Open User Guide', () => {
    const onOpenChange = vi.fn();
    const onOpenHelp = vi.fn();

    flushSync(() => {
      root.render(
        <PatchNotesModal
          open={true}
          onOpenChange={onOpenChange}
          onOpenHelp={onOpenHelp}
          currentVersion="1.4.1"
        />
      );
    });

    const helpBtn = document.querySelector('[data-testid="patch-notes-open-help-btn"]') as HTMLButtonElement | null;
    expect(helpBtn).not.toBeNull();

    flushSync(() => {
      helpBtn?.click();
    });

    expect(localStorage.getItem(LAST_SEEN_VERSION_KEY)).toBe('1.4.1');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenHelp).toHaveBeenCalledTimes(1);
  });

  it('toggles PATCH_NOTES_MUTED_KEY when clicking the mute checkbox', () => {
    flushSync(() => {
      root.render(<PatchNotesModal open={true} onOpenChange={vi.fn()} />);
    });

    const checkbox = document.querySelector('[data-testid="patch-notes-mute-checkbox"]') as HTMLButtonElement | null;
    expect(checkbox).not.toBeNull();
    expect(localStorage.getItem(PATCH_NOTES_MUTED_KEY)).toBeNull();

    flushSync(() => {
      checkbox?.click();
    });
    expect(localStorage.getItem(PATCH_NOTES_MUTED_KEY)).toBe('true');

    flushSync(() => {
      checkbox?.click();
    });
    expect(localStorage.getItem(PATCH_NOTES_MUTED_KEY)).toBeNull();
  });

  it('evaluates shouldAutoOpenPatchNotes truth table accurately', () => {
    // First-time visitor: Welcome handles onboarding, not What's New
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: false,
        lastSeenVersion: null,
        currentVersion: '1.4.1',
        muted: false,
        isWebdriver: false,
      })
    ).toBe(false);

    // Returning user on an older version
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: true,
        lastSeenVersion: '1.4.0',
        currentVersion: '1.4.1',
        muted: false,
        isWebdriver: false,
      })
    ).toBe(true);

    // Returning user who dismissed Welcome before LAST_SEEN_VERSION_KEY existed
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: true,
        lastSeenVersion: null,
        currentVersion: '1.4.1',
        muted: false,
        isWebdriver: false,
      })
    ).toBe(true);

    // Returning user who already saw current version
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: true,
        lastSeenVersion: '1.4.1',
        currentVersion: '1.4.1',
        muted: false,
        isWebdriver: false,
      })
    ).toBe(false);

    // Returning user who muted automatic patch notes
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: true,
        lastSeenVersion: '1.4.0',
        currentVersion: '1.4.1',
        muted: true,
        isWebdriver: false,
      })
    ).toBe(false);

    // Automated browser (Playwright / webdriver)
    expect(
      shouldAutoOpenPatchNotes({
        welcomeDismissed: true,
        lastSeenVersion: '1.4.0',
        currentVersion: '1.4.1',
        muted: false,
        isWebdriver: true,
      })
    ).toBe(false);
  });

  it('parses /whatsnew, /whats-new, /changelog, and /patchnotes commands', () => {
    expect(parseCommand('/whatsnew')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('whatsnew')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('/whats-new')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('whats-new')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('/changelog')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('/patchnotes')).toEqual({ kind: 'whatsnew' });
    expect(parseCommand('/whatsnew extra').kind).toBe('invalid');
    expect(parseCommand('/whats-new extra').kind).toBe('invalid');

    const cmd = AVAILABLE_COMMANDS.find((c) => c.id === 'whatsnew');
    expect(cmd).toEqual({
      id: 'whatsnew',
      title: "What's New (Release Highlights)",
      command: '/whatsnew',
      category: 'Help',
    });
  });
});
