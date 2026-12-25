// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { McpSetupModal } from '@/components/McpSetupModal';

const VALID_TOKEN = 'a'.repeat(64);

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertDomOrder(testIds: readonly string[]): void {
  const elements = testIds.map((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    expect(el, `Expected [data-testid="${id}"] to exist`).not.toBeNull();
    return el as Element;
  });

  for (let i = 0; i < elements.length - 1; i += 1) {
    const relation = elements[i].compareDocumentPosition(elements[i + 1]);
    expect(
      Boolean(relation & Node.DOCUMENT_POSITION_FOLLOWING),
      `Expected ${testIds[i]} to precede ${testIds[i + 1]}`
    ).toBe(true);
  }
}

describe('McpSetupModal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalClipboard = navigator.clipboard;
  const originalActEnv = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.useFakeTimers();
    document.body.style.pointerEvents = '';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = '';
    document.body.style.pointerEvents = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = originalActEnv;
    vi.useRealTimers();
  });

  it('renders 4 guided steps and bottom agent shortcut in exact DOM order with client-agnostic prompt', () => {
    act(() => {
      root.render(<McpSetupModal open={true} onOpenChange={vi.fn()} />);
    });

    const modal = document.querySelector('[data-testid="mcp-setup-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.className).toContain('max-h-[min(42rem,calc(100%-2rem))]');

    assertDomOrder([
      'mcp-step-1',
      'mcp-step-2',
      'mcp-step-3',
      'mcp-step-4',
      'mcp-agent-shortcut',
    ]);

    const text = modal?.textContent ?? '';
    expect(text).toContain('Connect AI Assistants (MCP Setup)');
    expect(text).toContain('Step 1');
    expect(text).toContain('Pick how your AI tool connects to Oh My NotepadXX.');
    expect(text).toContain('Option 1 — Local MCP');
    expect(text).toContain('Free · Offline · Unlimited');
    expect(text).toContain('Option 2 — Cloud AI / Hosted MCP');
    expect(text).toContain('Stage 2 Preview');
    expect(text).toContain('Cloud AI Sidebar — coming soon');
    expect(text).not.toContain('Cloudflare Workers + Durable Objects');
    expect(text).toContain('zero document retention');
    expect(text).toContain('Step 2');
    expect(text).toContain('Step 3');
    expect(text).toContain('Step 4');
    expect(text).toContain('Once your AI client is reloaded and running, click Connect & Test below.');
    expect(text).toContain('Or Skip Manual Setup: Let Your AI Agent Configure It');

    const cloudCard = document.querySelector('[data-testid="mcp-cloud-preview-card"]');
    expect(cloudCard?.getAttribute('aria-disabled')).toBe('true');

    const portInput = document.querySelector('[data-testid="mcp-port-input"]') as HTMLInputElement | null;
    expect(portInput?.value).toBe('31600');

    const tokenInput = document.querySelector('[data-testid="mcp-token-input"]') as HTMLInputElement | null;
    expect(tokenInput?.type).toBe('password');
    const toggleBtn = document.querySelector(
      '[data-testid="mcp-toggle-token-visibility-btn"]'
    ) as HTMLButtonElement | null;
    expect(toggleBtn?.getAttribute('aria-label')).toBe('Show pairing token');
    act(() => {
      toggleBtn?.click();
    });
    expect(tokenInput?.type).toBe('text');
    expect(toggleBtn?.getAttribute('aria-label')).toBe('Hide pairing token');

    const snippet = document.querySelector('[data-testid="mcp-config-snippet"]');
    expect(snippet?.textContent).toContain('"mcpServers"');
    expect(snippet?.textContent).toContain('"notepadxx"');
    expect(snippet?.textContent).toContain('--root');
    expect(snippet?.textContent).toContain('--bridge-port');
    expect(snippet?.textContent).toContain('31600');
    expect(snippet?.textContent).toContain('--bridge-token-env');
    expect(snippet?.textContent).toContain('NOTEPADXX_MCP_TOKEN');

    const prompt = document.querySelector('[data-testid="mcp-agent-prompt"]');
    const promptText = prompt?.textContent ?? '';
    expect(promptText).toContain('--bridge-port 31600');
    expect(promptText).toContain('<your-64-hex-pairing-token>');
    expect(promptText).toContain('Detect my operating system');
    expect(promptText).toContain('AI client/editor I am using right now');
    expect(promptText).not.toMatch(/gemini/i);
    expect(promptText).not.toContain('.gemini/');

    const shortcutText = document.querySelector('[data-testid="mcp-agent-shortcut"]')?.textContent ?? '';
    expect(shortcutText).not.toMatch(/gemini/i);
    expect(shortcutText).not.toContain('.gemini/');

    const guideLink = document.querySelector('[data-testid="mcp-docs-guide-link"]') as HTMLAnchorElement | null;
    expect(guideLink).not.toBeNull();
    expect(guideLink?.getAttribute('href')).toBe('https://ohnotepadocs.alrashedi.cc/#mcp-setup');
    expect(guideLink?.getAttribute('target')).toBe('_blank');
  });

  it('dynamically embeds Step 2 port and token into the client-agnostic AI agent prompt', () => {
    act(() => {
      root.render(<McpSetupModal open={true} onOpenChange={vi.fn()} />);
    });

    const portInput = document.querySelector('[data-testid="mcp-port-input"]') as HTMLInputElement | null;
    const tokenInput = document.querySelector('[data-testid="mcp-token-input"]') as HTMLInputElement | null;

    act(() => {
      if (portInput) setInputValue(portInput, '31888');
      if (tokenInput) setInputValue(tokenInput, VALID_TOKEN);
    });

    const promptText = document.querySelector('[data-testid="mcp-agent-prompt"]')?.textContent ?? '';
    expect(promptText).toContain('--bridge-port 31888');
    expect(promptText).toContain(`"NOTEPADXX_MCP_TOKEN": "${VALID_TOKEN}"`);
    expect(promptText).not.toMatch(/gemini/i);
    expect(promptText).not.toContain('.gemini/');
  });

  it('switches client config targets across Antigravity, Claude Desktop, Cursor, Codex, and Other / Any MCP Client', () => {
    act(() => {
      root.render(<McpSetupModal open={true} onOpenChange={vi.fn()} pairingToken={VALID_TOKEN} />);
    });

    const pathEl = document.querySelector('[data-testid="mcp-client-config-path"]');
    expect(pathEl?.textContent).toBe('~/.gemini/config/mcp_config.json');

    const claudeTab = document.querySelector('[data-testid="mcp-client-tab-claude-desktop"]') as HTMLButtonElement | null;
    const cursorTab = document.querySelector('[data-testid="mcp-client-tab-cursor"]') as HTMLButtonElement | null;
    const codexTab = document.querySelector('[data-testid="mcp-client-tab-codex"]') as HTMLButtonElement | null;
    const otherTab = document.querySelector('[data-testid="mcp-client-tab-other"]') as HTMLButtonElement | null;

    expect(otherTab).not.toBeNull();
    expect(otherTab?.textContent).toContain('Other / Any MCP Client');

    act(() => {
      claudeTab?.click();
    });
    expect(pathEl?.textContent).toBe('claude_desktop_config.json');
    const osHints = document.querySelector('[data-testid="mcp-claude-os-hints"]')?.textContent ?? '';
    expect(osHints).toContain('macOS');
    expect(osHints).toContain('Windows');
    expect(osHints).toContain('Linux');

    act(() => {
      cursorTab?.click();
    });
    expect(pathEl?.textContent).toBe('.cursor/mcp.json');

    act(() => {
      codexTab?.click();
    });
    expect(pathEl?.textContent).toBe('~/.codex/mcp.json');

    act(() => {
      otherTab?.click();
    });
    expect(pathEl?.textContent).toBe(
      'Standard stdio MCP JSON config (VS Code, Windsurf, Cline, Zed, or custom client)'
    );

    const snippet = document.querySelector('[data-testid="mcp-config-snippet"]');
    expect(snippet?.textContent).toContain(VALID_TOKEN);
  });

  it('generates token, validates inputs, and invokes onConnect / onDisconnect', async () => {
    const onConnect = vi.fn().mockResolvedValue(undefined);
    const onDisconnect = vi.fn();
    const onGenerateToken = vi.fn().mockResolvedValue(VALID_TOKEN);

    act(() => {
      root.render(
        <McpSetupModal
          open={true}
          onOpenChange={vi.fn()}
          connectionState="disconnected"
          onConnect={onConnect}
          onDisconnect={onDisconnect}
          onGenerateToken={onGenerateToken}
        />
      );
    });

    const connectBtn = document.querySelector('[data-testid="mcp-connect-btn"]') as HTMLButtonElement | null;
    const generateBtn = document.querySelector('[data-testid="mcp-generate-token-btn"]') as HTMLButtonElement | null;
    const portInput = document.querySelector('[data-testid="mcp-port-input"]') as HTMLInputElement | null;
    const tokenInput = document.querySelector('[data-testid="mcp-token-input"]') as HTMLInputElement | null;

    // Attempting to connect without a 64-hex token shows validation error + troubleshooting hint
    await act(async () => {
      connectBtn?.click();
      await Promise.resolve();
    });
    expect(onConnect).not.toHaveBeenCalled();
    const errorEl = document.querySelector('[data-testid="mcp-setup-error"]');
    expect(errorEl?.textContent).toContain('64-character');
    expect(errorEl?.textContent).toContain('Step 3 is saved');

    // Generate token
    await act(async () => {
      generateBtn?.click();
      await Promise.resolve();
    });
    expect(onGenerateToken).toHaveBeenCalledTimes(1);
    expect(tokenInput?.value).toBe(VALID_TOKEN);

    // Update port and connect
    act(() => {
      if (portInput) setInputValue(portInput, '31777');
    });

    await act(async () => {
      connectBtn?.click();
      await Promise.resolve();
    });
    expect(onConnect).toHaveBeenCalledWith(31777, VALID_TOKEN);

    // Controlled connected state shows Disconnect button and status
    act(() => {
      root.render(
        <McpSetupModal
          open={true}
          onOpenChange={vi.fn()}
          connectionState="connected"
          bridgePort={31777}
          pairingToken={VALID_TOKEN}
          onConnect={onConnect}
          onDisconnect={onDisconnect}
        />
      );
    });

    expect(document.querySelector('[data-testid="mcp-setup-status"]')?.textContent).toContain(
      'Connected · 127.0.0.1:31777'
    );
    const disconnectBtn = document.querySelector('[data-testid="mcp-disconnect-btn"]') as HTMLButtonElement | null;
    expect(disconnectBtn).not.toBeNull();

    act(() => {
      disconnectBtn?.click();
    });
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });

  it('displays external connectionError prop with troubleshooting line and falls back to local token generation', async () => {
    act(() => {
      root.render(
        <McpSetupModal
          open={true}
          onOpenChange={vi.fn()}
          connectionError="Loopback bridge refused connection"
        />
      );
    });

    const errorEl = document.querySelector('[data-testid="mcp-setup-error"]');
    expect(errorEl?.textContent).toContain('Loopback bridge refused connection');
    expect(errorEl?.textContent).toContain('confirm Step 3 is saved');
    expect(errorEl?.textContent).toContain('port and token match Step 2');

    const generateBtn = document.querySelector('[data-testid="mcp-generate-token-btn"]') as HTMLButtonElement | null;
    const tokenInput = document.querySelector('[data-testid="mcp-token-input"]') as HTMLInputElement | null;

    await act(async () => {
      generateBtn?.click();
      await Promise.resolve();
    });

    expect(tokenInput?.value).toMatch(/^[0-9a-f]{64}$/);
  });

  it('copies JSON config and AI prompt and displays Copied feedback for 2 seconds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    act(() => {
      root.render(<McpSetupModal open={true} onOpenChange={vi.fn()} />);
    });

    const copyConfigBtn = document.querySelector(
      '[data-testid="mcp-copy-config-btn"]'
    ) as HTMLButtonElement | null;
    const copyPromptBtn = document.querySelector(
      '[data-testid="mcp-copy-prompt-btn"]'
    ) as HTMLButtonElement | null;
    expect(copyConfigBtn).not.toBeNull();
    expect(copyPromptBtn).not.toBeNull();

    await act(async () => {
      copyConfigBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('"mcpServers"');
    expect(copyConfigBtn?.textContent).toContain('Copied');

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(copyConfigBtn?.textContent).toContain('Copy Config');

    await act(async () => {
      copyPromptBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText.mock.calls[1][0]).toContain('notepadxx-mcp');
    expect(writeText.mock.calls[1][0]).not.toMatch(/gemini/i);
    expect(copyPromptBtn?.textContent).toContain('Copied');

    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    expect(copyPromptBtn?.textContent).toContain('Copy Prompt');
  });

  it('resets document.body.style.pointerEvents on close', () => {
    const onOpenChange = vi.fn();
    act(() => {
      root.render(<McpSetupModal open={true} onOpenChange={onOpenChange} />);
    });

    document.body.style.pointerEvents = 'none';
    const closeBtn = document.querySelector(
      '[data-testid="mcp-setup-close-btn"]'
    ) as HTMLButtonElement | null;
    expect(closeBtn).not.toBeNull();

    act(() => {
      closeBtn?.click();
    });
    expect(document.body.style.pointerEvents).toBe('');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('fails closed instead of generating an all-zero token when crypto.getRandomValues is unavailable', async () => {
    const originalGetRandomValues = globalThis.crypto.getRandomValues;
    Object.defineProperty(globalThis.crypto, 'getRandomValues', {
      value: undefined,
      configurable: true,
    });

    try {
      act(() => {
        root.render(<McpSetupModal open={true} onOpenChange={vi.fn()} />);
      });

      const generateBtn = document.querySelector(
        '[data-testid="mcp-generate-token-btn"]'
      ) as HTMLButtonElement | null;
      const tokenInput = document.querySelector(
        '[data-testid="mcp-token-input"]'
      ) as HTMLInputElement | null;

      await act(async () => {
        generateBtn?.click();
        await Promise.resolve();
      });

      expect(tokenInput?.value).toBe('');
      expect(document.querySelector('[data-testid="mcp-setup-error"]')?.textContent).toContain(
        'CSPRNG'
      );
    } finally {
      Object.defineProperty(globalThis.crypto, 'getRandomValues', {
        value: originalGetRandomValues,
        configurable: true,
      });
    }
  });
});
