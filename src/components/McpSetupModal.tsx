/**
 * Oh My NotepadXX — AI Assistant & Loopback MCP Setup Modal (Lazy-loaded).
 * Guides users through a 4-step local 127.0.0.1 loopback MCP bridge setup
 * plus a client-agnostic AI agent shortcut card and Stage 2 Cloud preview.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import {
  Plug,
  Terminal,
  Copy,
  Check,
  Bot,
  ShieldCheck,
  KeyRound,
  RefreshCw,
  Unplug,
  AlertCircle,
  Loader2,
  Cloud,
  Lock,
  ExternalLink,
  Eye,
  EyeOff,
} from 'lucide-react';
import {
  DEFAULT_BRIDGE_PORT,
  generatePairingToken,
  type McpConnectionState,
} from '../lib/mcp-client';

export interface McpSetupModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectionState?: McpConnectionState;
  bridgePort?: number;
  pairingToken?: string;
  connectionError?: string | null;
  onConnect?: (port: number, token: string) => Promise<void> | void;
  onDisconnect?: () => void;
  onGenerateToken?: () => Promise<string> | string;
}

type ClientTargetId = 'antigravity' | 'claude-desktop' | 'cursor' | 'codex' | 'other';

interface ClientTargetInfo {
  id: ClientTargetId;
  label: string;
  configPath: string;
  osHints?: ReadonlyArray<{ os: string; path: string }>;
}

const CLIENT_TARGETS: readonly ClientTargetInfo[] = [
  {
    id: 'antigravity',
    label: 'Antigravity',
    configPath: '~/.gemini/config/mcp_config.json',
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    configPath: 'claude_desktop_config.json',
    osHints: [
      { os: 'macOS', path: '~/Library/Application Support/Claude/claude_desktop_config.json' },
      { os: 'Windows', path: '%APPDATA%\\Claude\\claude_desktop_config.json' },
      { os: 'Linux', path: '~/.config/Claude/claude_desktop_config.json' },
    ],
  },
  {
    id: 'cursor',
    label: 'Cursor',
    configPath: '.cursor/mcp.json',
  },
  {
    id: 'codex',
    label: 'Codex',
    configPath: '~/.codex/mcp.json',
  },
  {
    id: 'other',
    label: 'Other / Any MCP Client',
    configPath: 'Standard stdio MCP JSON config (VS Code, Windsurf, Cline, Zed, or custom client)',
  },
];

const HEX_64_REGEX = /^[0-9a-fA-F]{64}$/;

function createLocalHexToken(): string {
  return generatePairingToken();
}

function parsePortValue(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
  return num;
}

function buildClientConfigJson(port: number, token: string): string {
  const tokenPlaceholder = token.trim() || '<your-64-hex-pairing-token>';
  return JSON.stringify(
    {
      mcpServers: {
        notepadxx: {
          command: 'notepadxx-mcp',
          args: [
            '--root',
            '/path/to/your/workspace',
            '--bridge-port',
            String(port),
            '--bridge-token-env',
            'NOTEPADXX_MCP_TOKEN',
          ],
          env: {
            NOTEPADXX_MCP_TOKEN: tokenPlaceholder,
          },
        },
      },
    },
    null,
    2
  );
}

function buildAgentSetupPrompt(port: number, token: string): string {
  const tokenValue = token.trim() || '<your-64-hex-pairing-token>';
  return [
    `Configure the local "notepadxx" MCP server (notepadxx-mcp) on my computer so my AI client connects to Oh My NotepadXX over 127.0.0.1.`,
    `1. Detect my operating system (Linux, macOS, or Windows) and the AI client/editor I am using right now.`,
    `2. Find or build the local notepadxx-mcp binary (notepadxx-oxide/target/release/notepadxx-mcp or notepadxx-mcp.exe) and use its full absolute path.`,
    `3. Locate the MCP config file for my current AI client (or ask me where it lives if I use a custom client) and add a "notepadxx" stdio server entry with: "--root <my-workspace-folder>" (ask if I want "--read-only"), "--bridge-port ${port}", "--bridge-token-env NOTEPADXX_MCP_TOKEN", and "env": { "NOTEPADXX_MCP_TOKEN": "${tokenValue}" }.`,
    `4. Show me the exact config file path and the JSON you plan to add before saving. Do not upload anything to the cloud.`,
    `5. Tell me to reload/restart my AI client and click "Connect & Test" in Step 4 of Oh My NotepadXX (Help -> MCP Setup).`,
  ].join('\n');
}

async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') return false;

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999rem';
  textarea.style.top = '0';
  document.body.appendChild(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    textarea.remove();
  }
  return copied;
}

export function McpSetupModal({
  open,
  onOpenChange,
  connectionState,
  bridgePort = DEFAULT_BRIDGE_PORT,
  pairingToken = '',
  connectionError = null,
  onConnect,
  onDisconnect,
  onGenerateToken,
}: McpSetupModalProps) {
  const [portInput, setPortInput] = useState<string>(String(bridgePort));
  const [tokenInput, setTokenInput] = useState<string>(pairingToken);
  const [showToken, setShowToken] = useState(false);
  const [selectedClient, setSelectedClient] = useState<ClientTargetId>('antigravity');
  const [internalState, setInternalState] = useState<McpConnectionState>('disconnected');
  const [localError, setLocalError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [copiedTarget, setCopiedTarget] = useState<'config' | 'prompt' | 'token' | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPortInput(String(bridgePort));
  }, [bridgePort]);

  useEffect(() => {
    if (pairingToken) {
      setTokenInput(pairingToken);
    }
  }, [pairingToken]);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const effectiveState: McpConnectionState = connectionState ?? internalState;
  const effectiveError = connectionError ?? localError;
  const validPortForSnippet = parsePortValue(portInput) ?? DEFAULT_BRIDGE_PORT;
  const activeClient =
    CLIENT_TARGETS.find((client) => client.id === selectedClient) ?? CLIENT_TARGETS[0];

  const configSnippet = useMemo(
    () => buildClientConfigJson(validPortForSnippet, tokenInput),
    [validPortForSnippet, tokenInput]
  );

  const agentPrompt = useMemo(
    () => buildAgentSetupPrompt(validPortForSnippet, tokenInput),
    [validPortForSnippet, tokenInput]
  );

  const handleClose = () => {
    // Axiom 3 Pointer Event Safeguard
    if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
      document.body.style.pointerEvents = '';
    }
    onOpenChange(false);
  };

  const handleCopy = async (target: 'config' | 'prompt' | 'token', text: string) => {
    const ok = await copyTextSafely(text);
    if (!ok) return;

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    setCopiedTarget(target);
    timerRef.current = setTimeout(() => {
      setCopiedTarget(null);
      timerRef.current = null;
    }, 2000);
  };

  const handleGenerate = async () => {
    setLocalError(null);
    setIsGenerating(true);
    try {
      const nextToken = onGenerateToken ? await onGenerateToken() : createLocalHexToken();
      setTokenInput(nextToken);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to generate pairing token.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleConnectClick = async () => {
    setLocalError(null);
    const parsedPort = parsePortValue(portInput);
    if (parsedPort === null) {
      setLocalError('Bridge port must be an integer between 1 and 65535.');
      return;
    }

    const normalizedToken = tokenInput.trim().toLowerCase();
    if (!HEX_64_REGEX.test(normalizedToken)) {
      setLocalError('Pairing token must be a 64-character hexadecimal string.');
      return;
    }

    if (connectionState === undefined) {
      setInternalState('connecting');
    }

    try {
      await onConnect?.(parsedPort, normalizedToken);
      if (connectionState === undefined) {
        setInternalState('connected');
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : String(err));
      if (connectionState === undefined) {
        setInternalState('disconnected');
      }
    }
  };

  const handleDisconnectClick = () => {
    setLocalError(null);
    onDisconnect?.();
    if (connectionState === undefined) {
      setInternalState('disconnected');
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(val) => {
        if (!val) handleClose();
        else onOpenChange(val);
      }}
    >
      <DialogContent
        className="grid-cols-[minmax(0,1fr)] w-[calc(100%-2rem)] max-w-[min(48rem,calc(100%-2rem))] sm:max-w-[min(48rem,calc(100%-2rem))] p-4 sm:p-6 max-h-[min(42rem,calc(100%-2rem))] overflow-y-auto overflow-x-hidden scroll-smooth overscroll-contain"
        data-testid="mcp-setup-modal"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (typeof document !== 'undefined' && document.body.style.pointerEvents === 'none') {
            document.body.style.pointerEvents = '';
          }
        }}
      >
        <DialogHeader className="min-w-0 space-y-1.5 border-b pb-4 pr-6">
          <div className="flex items-start gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center text-primary shrink-0">
              <Plug className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-xl font-bold tracking-tight">
                  Connect AI Assistants (MCP Setup)
                </DialogTitle>
                <Badge variant="default" className="text-xs font-semibold">
                  Local Bridge Ready
                </Badge>
              </div>
              <DialogDescription className="text-xs text-muted-foreground">
                Follow the 4 steps below to connect any local AI client over 127.0.0.1 loopback, or use the AI agent shortcut at the bottom.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="min-w-0 space-y-4 py-4">
          {/* Step 1 — Choose Connection Mode */}
          <section
            className="min-w-0 rounded-lg border bg-muted/20 p-3.5 space-y-3"
            data-testid="mcp-step-1"
            aria-label="Step 1: Choose Connection Mode"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Badge variant="secondary" className="text-[0.6875rem] font-semibold shrink-0">
                  Step 1
                </Badge>
                <h3 className="text-sm font-semibold">Choose Connection Mode</h3>
              </div>
              <p className="text-xs text-muted-foreground break-words">
                Pick how your AI tool connects to Oh My NotepadXX.
              </p>
            </div>

            <div
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0"
              role="radiogroup"
              aria-label="MCP connection mode"
            >
              {/* Option 1 — Local MCP (Active) */}
              <div
                role="radio"
                aria-checked="true"
                tabIndex={0}
                data-testid="mcp-option-local-card"
                className="min-w-0 rounded-lg border-2 border-primary bg-primary/5 p-3 space-y-1.5 text-left break-words"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-sm min-w-0">
                    <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                    <span>Option 1 — Local MCP</span>
                  </div>
                  <Badge variant="default" className="text-[0.6875rem] shrink-0">
                    Active
                  </Badge>
                </div>
                <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  Free · Offline · Unlimited
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed break-words">
                  Pairs directly with your local <code className="font-mono text-foreground">notepadxx-mcp</code> process over <code className="font-mono text-foreground">127.0.0.1</code> WebSocket with zero cloud uploads.
                </p>
              </div>

              {/* Option 2 — Cloud AI / Hosted MCP (Stage 2 Preview · Disabled) */}
              <div
                role="radio"
                aria-checked="false"
                aria-disabled="true"
                data-testid="mcp-cloud-preview-card"
                className="min-w-0 rounded-lg border border-dashed border-border bg-muted/30 p-3 space-y-1.5 opacity-80 cursor-not-allowed select-none break-words"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-sm text-muted-foreground min-w-0">
                    <Cloud className="h-4 w-4 shrink-0" />
                    <span>Option 2 — Cloud AI / Hosted MCP</span>
                  </div>
                  <Badge variant="secondary" className="text-[0.6875rem] shrink-0">
                    Stage 2 Preview
                  </Badge>
                </div>
                <p className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                  <Lock className="h-3 w-3 shrink-0" />
                  <span>Disabled · Zero network calls</span>
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed break-words">
                  Cloud AI Sidebar — coming soon. Optional online assistant with zero document retention.
                </p>
              </div>
            </div>
          </section>

          {/* Step 2 — Set Your Local Port & Secret Token */}
          <section
            className="min-w-0 rounded-lg border bg-muted/20 p-3.5 space-y-3"
            data-testid="mcp-step-2"
            aria-label="Step 2: Set Your Local Port and Secret Token"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <Badge variant="secondary" className="text-[0.6875rem] font-semibold shrink-0">
                  Step 2
                </Badge>
                <KeyRound className="h-4 w-4 text-primary shrink-0" />
                <h3 className="text-sm font-semibold">Set Your Local Port &amp; Secret Token</h3>
              </div>
              <p className="text-xs text-muted-foreground break-words">
                Both your AI client and Oh My NotepadXX share this exact port and token on your own computer (<code className="font-mono text-foreground">127.0.0.1</code>).
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-[7rem_minmax(0,1fr)] gap-3 items-end min-w-0">
              <div className="min-w-0 space-y-1">
                <label htmlFor="mcp-bridge-port-input" className="text-xs font-medium">
                  Bridge Port
                </label>
                <Input
                  id="mcp-bridge-port-input"
                  data-testid="mcp-port-input"
                  type="number"
                  min={1}
                  max={65535}
                  value={portInput}
                  disabled={effectiveState === 'connected' || effectiveState === 'connecting'}
                  onChange={(e) => {
                    setPortInput(e.target.value);
                    setLocalError(null);
                  }}
                  className="h-8 text-xs font-mono min-w-0 w-full"
                />
              </div>

              <div className="min-w-0 space-y-1">
                <label htmlFor="mcp-pairing-token-input" className="text-xs font-medium">
                  64-Hex Pairing Token
                </label>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 min-w-0">
                  <Input
                    id="mcp-pairing-token-input"
                    data-testid="mcp-token-input"
                    type={showToken ? 'text' : 'password'}
                    autoComplete="off"
                    placeholder="Paste or generate a 64-hex token"
                    value={tokenInput}
                    disabled={effectiveState === 'connected' || effectiveState === 'connecting'}
                    onChange={(e) => {
                      setTokenInput(e.target.value);
                      setLocalError(null);
                    }}
                    className="h-8 text-xs font-mono min-w-0 w-full sm:w-auto flex-1"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 w-8 p-0 shrink-0"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-label={showToken ? 'Hide pairing token' : 'Show pairing token'}
                    title={showToken ? 'Hide pairing token' : 'Show pairing token'}
                    data-testid="mcp-toggle-token-visibility-btn"
                  >
                    {showToken ? (
                      <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2.5 text-xs shrink-0"
                    disabled={
                      isGenerating ||
                      effectiveState === 'connected' ||
                      effectiveState === 'connecting'
                    }
                    onClick={() => void handleGenerate()}
                    data-testid="mcp-generate-token-btn"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 mr-1 ${isGenerating ? 'animate-spin' : ''}`} />
                    <span>Generate</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 px-2.5 text-xs shrink-0"
                    disabled={!tokenInput.trim()}
                    onClick={() => void handleCopy('token', tokenInput.trim())}
                    data-testid="mcp-copy-token-btn"
                    title="Copy pairing token"
                  >
                    {copiedTarget === 'token' ? (
                      <>
                        <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 mr-1" />
                        <span>Copy</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>

            <p className="text-[0.6875rem] text-muted-foreground break-words">
              WebSocket binds strictly to <code className="font-mono text-foreground break-all">ws://127.0.0.1:{validPortForSnippet}/ws</code>.
            </p>
          </section>

          {/* Step 3 — Paste Config Into Your AI Client & Reload It */}
          <section
            className="min-w-0 rounded-lg border bg-muted/20 p-3.5 space-y-3"
            data-testid="mcp-step-3"
            aria-label="Step 3: Paste Config Into Your AI Client and Reload It"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge variant="secondary" className="text-[0.6875rem] font-semibold shrink-0">
                    Step 3
                  </Badge>
                  <Terminal className="h-4 w-4 text-primary shrink-0" />
                  <h3 className="text-sm font-semibold">Paste Config Into Your AI Client &amp; Reload It</h3>
                </div>
                <p className="text-xs text-muted-foreground break-words">
                  Pick your AI client below, paste this JSON into its config file, save, and restart or reload the client.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs shrink-0"
                onClick={() => void handleCopy('config', configSnippet)}
                data-testid="mcp-copy-config-btn"
              >
                {copiedTarget === 'config' ? (
                  <>
                    <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 mr-1" />
                    <span>Copy Config</span>
                  </>
                )}
              </Button>
            </div>

            {/* 5 Client Target Tabs */}
            <div
              className="flex flex-wrap items-center gap-1.5 min-w-0"
              role="tablist"
              aria-label="MCP client config target"
            >
              {CLIENT_TARGETS.map((client) => {
                const isSelected = client.id === selectedClient;
                return (
                  <button
                    key={client.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    data-testid={`mcp-client-tab-${client.id}`}
                    onClick={() => setSelectedClient(client.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-primary bg-primary/10 text-foreground'
                        : 'border-border bg-background text-muted-foreground hover:text-foreground hover:bg-muted'
                    }`}
                  >
                    {client.label}
                  </button>
                );
              })}
            </div>

            <div className="min-w-0 space-y-1.5">
              <p className="text-xs text-muted-foreground leading-relaxed break-words">
                Target config for <strong className="text-foreground">{activeClient.label}</strong>:{' '}
                <code className="font-mono text-foreground break-all" data-testid="mcp-client-config-path">
                  {activeClient.configPath}
                </code>
              </p>

              {activeClient.osHints && (
                <ul
                  className="rounded-md border bg-background/70 px-2.5 py-2 space-y-1 text-[0.6875rem] text-muted-foreground min-w-0"
                  data-testid="mcp-claude-os-hints"
                >
                  {activeClient.osHints.map((hint) => (
                    <li key={hint.os} className="break-words">
                      <strong className="text-foreground">{hint.os}:</strong>{' '}
                      <code className="font-mono text-foreground break-all">{hint.path}</code>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <pre
              className="w-full max-w-full min-w-0 whitespace-pre-wrap break-all sm:break-words overflow-x-auto rounded-md border bg-background p-3 text-xs font-mono select-all leading-relaxed"
              data-testid="mcp-config-snippet"
            >
              {configSnippet}
            </pre>

            <p className="text-xs text-muted-foreground leading-relaxed break-words">
              Replace <code className="font-mono text-foreground break-all">/path/to/your/workspace</code> with your project folder (and use the full path to <code className="font-mono text-foreground">notepadxx-mcp</code> if it is not on your <code className="font-mono text-foreground">PATH</code>), save the file, then reload or restart your AI client.
            </p>
          </section>

          {/* Step 4 — Connect & Test */}
          <section
            className="min-w-0 rounded-lg border bg-muted/20 p-3.5 space-y-3"
            data-testid="mcp-step-4"
            aria-label="Step 4: Connect and Test"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <Badge variant="secondary" className="text-[0.6875rem] font-semibold shrink-0">
                    Step 4
                  </Badge>
                  <Plug className="h-4 w-4 text-primary shrink-0" />
                  <h3 className="text-sm font-semibold">Connect &amp; Test</h3>
                </div>
                <p className="text-xs text-muted-foreground break-words">
                  Once your AI client is reloaded and running, click Connect &amp; Test below.
                </p>
              </div>

              <div
                className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-0.5 text-xs font-medium shrink-0"
                data-testid="mcp-setup-status"
                role="status"
                aria-live="polite"
              >
                <span
                  className={`h-2 w-2 rounded-full shrink-0 ${
                    effectiveState === 'connected'
                      ? 'bg-emerald-500'
                      : effectiveState === 'connecting'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-muted-foreground/50'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {effectiveState === 'connected'
                    ? `Connected · 127.0.0.1:${validPortForSnippet}`
                    : effectiveState === 'connecting'
                      ? 'Connecting...'
                      : 'Disconnected'}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 min-w-0">
              <p className="text-[0.6875rem] text-muted-foreground break-words">
                Connects locally to <code className="font-mono text-foreground break-all">ws://127.0.0.1:{validPortForSnippet}/ws</code> and opens the Local MCP drawer.
              </p>

              {effectiveState === 'connected' ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8 px-3 text-xs shrink-0"
                  onClick={handleDisconnectClick}
                  data-testid="mcp-disconnect-btn"
                >
                  <Unplug className="h-3.5 w-3.5 mr-1.5" />
                  <span>Disconnect</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-8 px-3 text-xs shrink-0"
                  disabled={effectiveState === 'connecting'}
                  onClick={() => void handleConnectClick()}
                  data-testid="mcp-connect-btn"
                >
                  {effectiveState === 'connecting' ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      <span>Connecting...</span>
                    </>
                  ) : (
                    <>
                      <Plug className="h-3.5 w-3.5 mr-1.5" />
                      <span>Connect &amp; Test</span>
                    </>
                  )}
                </Button>
              )}
            </div>

            {effectiveError && (
              <div
                role="alert"
                data-testid="mcp-setup-error"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive min-w-0"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="min-w-0 space-y-1">
                  <p className="font-medium break-words">{effectiveError}</p>
                  <p className="text-[0.6875rem] text-destructive/90 break-words">
                    Troubleshooting: confirm Step 3 is saved, your AI client was reloaded, and the port and token match Step 2.
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* Bottom Shortcut Card — Or Skip Manual Setup: Let Your AI Agent Configure It */}
          <section
            className="min-w-0 rounded-lg border border-primary/30 bg-primary/5 p-3.5 space-y-3"
            data-testid="mcp-agent-shortcut"
            aria-label="Or Skip Manual Setup: Let Your AI Agent Configure It"
          >
            <div className="flex flex-wrap items-start justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2 min-w-0">
                  <Bot className="h-4 w-4 text-primary shrink-0" />
                  <h3 className="text-sm font-semibold">
                    Or Skip Manual Setup: Let Your AI Agent Configure It
                  </h3>
                </div>
                <p className="text-xs text-muted-foreground break-words">
                  Copy this universal prompt into any MCP-compatible AI assistant (Claude Desktop, Cursor, Windsurf, VS Code, Cline, Zed, Codex, Antigravity, or custom client) and it will configure <code className="font-mono text-foreground">notepadxx-mcp</code> using your Step 2 port and token.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs shrink-0"
                onClick={() => void handleCopy('prompt', agentPrompt)}
                data-testid="mcp-copy-prompt-btn"
              >
                {copiedTarget === 'prompt' ? (
                  <>
                    <Check className="h-3.5 w-3.5 mr-1 text-emerald-500" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 mr-1" />
                    <span>Copy Prompt</span>
                  </>
                )}
              </Button>
            </div>

            <pre
              className="w-full max-w-full min-w-0 whitespace-pre-wrap break-all sm:break-words overflow-x-auto rounded-md border bg-background p-3 text-xs font-mono select-all leading-relaxed"
              data-testid="mcp-agent-prompt"
            >
              {agentPrompt}
            </pre>
          </section>
        </div>

        <DialogFooter className="min-w-0 flex flex-col flex-wrap sm:flex-row items-center justify-between gap-3 pt-3 border-t">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
              <span className="break-words">100% local loopback over 127.0.0.1 with zero cloud uploads.</span>
            </div>
            <a
              href="https://ohnotepadocs.alrashedi.cc/#mcp-setup"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="mcp-docs-guide-link"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0"
            >
              <span>Full Setup Guide</span>
              <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
            </a>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleClose}
            data-testid="mcp-setup-close-btn"
            className="text-xs h-8"
          >
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
