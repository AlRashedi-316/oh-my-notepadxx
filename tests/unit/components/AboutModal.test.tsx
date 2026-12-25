// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { AboutModal } from '@/components/AboutModal';

describe('AboutModal Component', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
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
  });

  it('renders about dialog with required attributes, badges, and author credits', () => {
    const onOpenChange = vi.fn();
    const onCheckForUpdate = vi.fn();

    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={onOpenChange}
          onCheckForUpdate={onCheckForUpdate}
          isCheckingUpdate={false}
        />
      );
    });

    // Verify dialog container
    const dialog = document.querySelector('[data-testid="about-dialog"]');
    expect(dialog).not.toBeNull();

    // Verify Version Badge
    const versionBadge = document.querySelector('[data-testid="badge-app-version"]');
    expect(versionBadge).not.toBeNull();
    expect(versionBadge?.textContent).toContain('v1.4.1');

    // Verify removed privacy/license header pills and Website Repo link
    expect(document.querySelector('[data-testid="badge-zero-telemetry"]')).toBeNull();
    expect(document.querySelector('[data-testid="badge-mit-license"]')).toBeNull();
    expect(document.querySelector('[data-testid="badge-mit-license-link"]')).toBeNull();
    expect(document.querySelector('a[href="https://github.com/AlRashedi-316/notepadxx-website"]')).toBeNull();
    expect(document.body.textContent).not.toContain('Zero Telemetry · 100% Local');
    expect(document.body.textContent).not.toContain('Website Repo');

    // Verify Credits & Copyright (Ali AlRashedi credited first)
    const copyrightEl = document.querySelector('[data-testid="about-copyright"]');
    expect(copyrightEl).not.toBeNull();
    const copyrightText = copyrightEl?.textContent ?? '';
    expect(copyrightText).toContain('Ali AlRashedi');
    expect(copyrightText).toContain('Ali Almahdi');
    expect(copyrightText.indexOf('Ali AlRashedi')).toBeLessThan(copyrightText.indexOf('Ali Almahdi'));

    const licenseLink = document.querySelector('[data-testid="about-license-link"]');
    expect(licenseLink).not.toBeNull();
    expect(licenseLink?.getAttribute('href')).toBe(
      'https://github.com/AlRashedi-316/oh-my-notepadxx/blob/main/LICENSE'
    );

    const noticeLink = document.querySelector('[data-testid="about-notice-link"]');
    expect(noticeLink).not.toBeNull();
    expect(noticeLink?.getAttribute('href')).toBe(
      'https://github.com/AlRashedi-316/oh-my-notepadxx/blob/main/NOTICE.md'
    );
    expect(document.querySelector('a[href="https://alrashedi.cc"]')).not.toBeNull();

    // Verify Credits & Content (Ali AlRashedi credited before Ali Almahdi in dialog body)
    const dialogText = dialog?.textContent ?? '';
    expect(dialogText).toContain('Ali AlRashedi');
    expect(dialogText).toContain('Ali Almahdi');
    expect(dialogText.indexOf('Ali AlRashedi')).toBeLessThan(dialogText.indexOf('Ali Almahdi'));
    const repoLink = document.querySelector('a[href="https://github.com/AlRashedi-316/oh-my-notepadxx"]');
    expect(repoLink).not.toBeNull();
    const websiteLink = document.querySelector('a[href="https://ohnotepadocs.alrashedi.cc"]');
    expect(websiteLink).not.toBeNull();

    // Verify Check for Update button
    const updateBtn = document.querySelector('[data-testid="about-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(updateBtn).not.toBeNull();
    updateBtn?.click();
    expect(onCheckForUpdate).toHaveBeenCalledTimes(1);

    // Verify Close button
    const buttons = Array.from(document.querySelectorAll('button'));
    const closeBtn = buttons.find((b) => b.textContent?.trim() === 'Close');
    expect(closeBtn).toBeDefined();
    closeBtn?.click();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('displays real-time checking status with disabled button and spinner', () => {
    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={vi.fn()}
          isCheckingUpdate={true}
          updateStatus="checking"
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl).not.toBeNull();
    expect(statusEl?.textContent).toContain('Checking for updates...');

    const btn = document.querySelector('[data-testid="about-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(btn?.disabled).toBe(true);
    expect(btn?.textContent).toContain('Checking...');
  });

  it('displays up-to-date status banner', () => {
    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={vi.fn()}
          isCheckingUpdate={false}
          updateStatus="up-to-date"
          updateCheckResult={{
            status: 'up-to-date',
            message: 'NotepadXX is up to date (v1.2.0).',
            version: '1.2.0',
          }}
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl).not.toBeNull();
    expect(statusEl?.textContent).toContain('NotepadXX is up to date');

    const btn = document.querySelector('[data-testid="about-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(btn?.disabled).toBe(false);
    expect(btn?.textContent).toContain('Check for Updates');
  });

  it('uses Oh My NotepadXX fallback copy when up-to-date result omits message', () => {
    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={vi.fn()}
          isCheckingUpdate={false}
          updateStatus="up-to-date"
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl?.textContent).toContain('Oh My NotepadXX is up to date (v1.4.1).');
  });

  it('displays update-available status with action button to apply update', () => {
    const onApplyUpdate = vi.fn();

    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={vi.fn()}
          isCheckingUpdate={false}
          updateStatus="update-available"
          updateCheckResult={{
            status: 'update-available',
            message: 'Version v1.3.0 is available!',
            version: '1.3.0',
          }}
          onApplyUpdate={onApplyUpdate}
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl).not.toBeNull();
    expect(statusEl?.textContent).toContain('Version v1.3.0 is available!');

    const applyBtn = document.querySelector('[data-testid="about-apply-update-btn"]') as HTMLButtonElement | null;
    expect(applyBtn).not.toBeNull();
    applyBtn?.click();
    expect(onApplyUpdate).toHaveBeenCalledTimes(1);
  });

  it('displays offline status and offers retry capability', () => {
    const onCheckForUpdate = vi.fn();

    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={onCheckForUpdate}
          isCheckingUpdate={false}
          updateStatus="offline"
          updateCheckResult={{
            status: 'offline',
            message: 'You are currently offline. Update check requires an internet connection.',
          }}
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl).not.toBeNull();
    expect(statusEl?.textContent).toContain('offline');

    const btn = document.querySelector('[data-testid="about-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(btn?.textContent).toContain('Retry');
    btn?.click();
    expect(onCheckForUpdate).toHaveBeenCalledTimes(1);
  });

  it('displays error status with actionable details and retry button', () => {
    const onCheckForUpdate = vi.fn();

    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={vi.fn()}
          onCheckForUpdate={onCheckForUpdate}
          isCheckingUpdate={false}
          updateStatus="error"
          updateCheckResult={{
            status: 'error',
            message: 'Update check timed out. Please check your connection and try again.',
            error: 'TIMEOUT',
          }}
        />
      );
    });

    const statusEl = document.querySelector('[data-testid="about-update-status"]');
    expect(statusEl).not.toBeNull();
    expect(statusEl?.textContent).toContain('timed out');

    const btn = document.querySelector('[data-testid="about-check-for-update-btn"]') as HTMLButtonElement | null;
    expect(btn?.textContent).toContain('Retry');
    btn?.click();
    expect(onCheckForUpdate).toHaveBeenCalledTimes(1);
  });

  it('renders What\'s New button when onOpenPatchNotes is provided and opens patch notes on click', () => {
    const onOpenChange = vi.fn();
    const onOpenPatchNotes = vi.fn();

    flushSync(() => {
      root.render(
        <AboutModal
          open={true}
          onOpenChange={onOpenChange}
          onCheckForUpdate={vi.fn()}
          isCheckingUpdate={false}
          onOpenPatchNotes={onOpenPatchNotes}
        />
      );
    });

    const whatsNewBtn = document.querySelector('[data-testid="about-whats-new-btn"]') as HTMLButtonElement | null;
    expect(whatsNewBtn).not.toBeNull();
    whatsNewBtn?.click();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenPatchNotes).toHaveBeenCalledTimes(1);
  });
});
