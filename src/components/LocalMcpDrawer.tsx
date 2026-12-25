/**
 * Oh My NotepadXX — Local MCP Right-Side Drawer.
 * Displays live loopback bridge status, synced workspace tabs, and recent MCP tool activity.
 * Structured with a pluggable slot so the Stage 2 Cloud AI Chatbot Sidebar renders in the same drawer.
 */

import type React from 'react';
import {
  Plug,
  RefreshCw,
  Settings,
  Unplug,
  X,
  FileCode2,
  Shapes,
  ShieldCheck,
  Sparkles,
  Activity,
} from 'lucide-react';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { DEFAULT_BRIDGE_PORT, type McpConnectionState } from '../lib/mcp-client';

export type RightDrawerSlotMode = 'local-mcp' | 'cloud-ai-chat';

export interface SyncedMcpTab {
  id: number | string;
  name: string;
  path?: string;
  kind?: 'code' | 'text' | 'whiteboard' | 'diagram';
  isWhiteboard?: boolean;
  dirty?: boolean;
  isActive?: boolean;
}

export interface McpActivityEntry {
  id: string;
  tool: string;
  summary: string;
  timestamp: number | Date | string;
  status?: 'success' | 'error';
}

export interface LocalMcpDrawerProps {
  connectionState: McpConnectionState;
  bridgePort?: number;
  syncedTabs?: SyncedMcpTab[];
  activeTabId?: number | string;
  activities?: McpActivityEntry[];
  isSyncing?: boolean;
  onResync?: () => void;
  onOpenSettings?: () => void;
  onDisconnect?: () => void;
  onClose?: () => void;
  onSelectTab?: (tabId: number | string) => void;
  /** Pluggable right-drawer slot mode for Stage 2 Cloud AI Chatbot Sidebar integration. */
  activeSlot?: RightDrawerSlotMode;
  cloudSidebarSlot?: React.ReactNode;
}

function isWhiteboardTab(tab: SyncedMcpTab): boolean {
  return (
    Boolean(tab.isWhiteboard) ||
    tab.kind === 'whiteboard' ||
    tab.kind === 'diagram' ||
    tab.name.toLowerCase().endsWith('.excalidraw')
  );
}

function formatActivityTime(timestamp: number | Date | string): string {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    return String(timestamp);
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LocalMcpDrawer({
  connectionState,
  bridgePort = DEFAULT_BRIDGE_PORT,
  syncedTabs = [],
  activeTabId,
  activities = [],
  isSyncing = false,
  onResync,
  onOpenSettings,
  onDisconnect,
  onClose,
  onSelectTab,
  activeSlot = 'local-mcp',
  cloudSidebarSlot,
}: LocalMcpDrawerProps) {
  const statusLabel =
    connectionState === 'connected'
      ? `Connected · 127.0.0.1:${bridgePort}`
      : connectionState === 'connecting'
        ? 'Connecting...'
        : 'Disconnected';

  return (
    <aside
      aria-label="Local MCP Drawer"
      data-testid="local-mcp-drawer"
      className="h-full flex flex-col overflow-hidden bg-background text-foreground text-sm"
    >
      {/* Header & Controls */}
      <div className="border-b p-3 space-y-2.5 shrink-0 bg-muted/20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Plug className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
            <h2 className="font-medium truncate">Local MCP</h2>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-7 w-7 p-0 shrink-0"
            onClick={onClose}
            aria-label="Close MCP drawer"
            title="Close"
            data-testid="mcp-drawer-close-btn"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Live Connection Status Badge */}
        <div className="flex items-center justify-between gap-2">
          <Badge
            variant="outline"
            data-testid="mcp-drawer-status-badge"
            className="gap-1.5 px-2 py-0.5 text-xs font-medium"
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                connectionState === 'connected'
                  ? 'bg-emerald-500'
                  : connectionState === 'connecting'
                    ? 'bg-amber-500 animate-pulse'
                    : 'bg-muted-foreground/50'
              }`}
              aria-hidden="true"
            />
            <span>{statusLabel}</span>
          </Badge>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            disabled={isSyncing || connectionState !== 'connected'}
            onClick={onResync}
            data-testid="mcp-drawer-resync-btn"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 mr-1 ${isSyncing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Re-sync Now</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={onOpenSettings}
            data-testid="mcp-drawer-settings-btn"
          >
            <Settings className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
            <span>Settings</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs text-destructive hover:text-destructive"
            disabled={connectionState === 'disconnected'}
            onClick={onDisconnect}
            data-testid="mcp-drawer-disconnect-btn"
          >
            <Unplug className="h-3.5 w-3.5 mr-1" aria-hidden="true" />
            <span>Disconnect</span>
          </Button>
        </div>
      </div>

      {/* Pluggable Drawer Body Slot */}
      <div
        className="flex-1 min-h-0 flex flex-col overflow-hidden"
        data-testid="mcp-drawer-slot"
        data-slot-mode={activeSlot}
      >
        {activeSlot === 'cloud-ai-chat' && cloudSidebarSlot ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-3" data-testid="mcp-drawer-cloud-slot">
            {cloudSidebarSlot}
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
            {/* Synced Tabs */}
            <section aria-label="Synced Tabs" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Synced Tabs
                </h3>
                <Badge variant="secondary" className="text-[0.625rem] px-1.5 py-0">
                  {syncedTabs.length}
                </Badge>
              </div>

              <ul data-testid="mcp-synced-tabs-list" className="space-y-1">
                {syncedTabs.length === 0 ? (
                  <li className="rounded-md border border-dashed p-2.5 text-xs text-muted-foreground">
                    No open tabs synced yet.
                  </li>
                ) : (
                  syncedTabs.map((tab) => {
                    const isCurrent =
                      Boolean(tab.isActive) || (activeTabId !== undefined && tab.id === activeTabId);
                    const whiteboard = isWhiteboardTab(tab);
                    return (
                      <li key={String(tab.id)}>
                        <button
                          type="button"
                          onClick={() => onSelectTab?.(tab.id)}
                          data-testid={`mcp-synced-tab-${String(tab.id)}`}
                          aria-current={isCurrent ? 'true' : undefined}
                          className={`w-full text-left rounded-md border px-2 py-1.5 transition-colors cursor-pointer flex items-start gap-2 focus-visible:outline focus-visible:outline-2 ${
                            isCurrent
                              ? 'border-primary/50 bg-primary/10'
                              : 'border-transparent hover:border-border hover:bg-muted/60'
                          }`}
                        >
                          {whiteboard ? (
                            <Shapes
                              className="h-4 w-4 shrink-0 text-primary mt-0.5"
                              aria-hidden="true"
                            />
                          ) : (
                            <FileCode2
                              className="h-4 w-4 shrink-0 text-muted-foreground mt-0.5"
                              aria-hidden="true"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-medium truncate">{tab.name}</span>
                              {tab.dirty && (
                                <Badge
                                  variant="secondary"
                                  className="text-[0.625rem] px-1.5 py-0 shrink-0"
                                  data-testid={`mcp-tab-dirty-${String(tab.id)}`}
                                >
                                  Dirty
                                </Badge>
                              )}
                            </div>
                            {tab.path && (
                              <p className="text-[0.6875rem] text-muted-foreground truncate">
                                {tab.path}
                              </p>
                            )}
                          </div>
                        </button>
                      </li>
                    );
                  })
                )}
              </ul>
            </section>

            {/* Recent MCP Activity */}
            <section aria-label="Recent MCP Activity" className="space-y-2">
              <div className="flex items-center gap-1.5">
                <Activity className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Recent MCP Activity
                </h3>
              </div>

              <ul data-testid="mcp-activity-list" className="space-y-1.5">
                {activities.length === 0 ? (
                  <li className="rounded-md border border-dashed p-2.5 text-xs text-muted-foreground">
                    No recent MCP tool calls.
                  </li>
                ) : (
                  activities.map((entry) => (
                    <li
                      key={entry.id}
                      data-testid={`mcp-activity-item-${entry.id}`}
                      className={`rounded-md border p-2 text-xs space-y-0.5 ${
                        entry.status === 'error'
                          ? 'border-destructive/40 bg-destructive/5'
                          : 'bg-muted/20'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-foreground truncate">
                          {entry.tool}
                        </span>
                        <time className="text-[0.6875rem] text-muted-foreground shrink-0 tabular-nums">
                          {formatActivityTime(entry.timestamp)}
                        </time>
                      </div>
                      <p className="text-[0.6875rem] text-muted-foreground leading-snug break-words">
                        {entry.summary}
                      </p>
                    </li>
                  ))
                )}
              </ul>
            </section>
          </div>
        )}
      </div>

      {/* Footer */}
      <footer className="border-t px-3 py-2 bg-muted/20 text-[0.6875rem] text-muted-foreground space-y-1 shrink-0">
        <div className="flex items-center gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
          <span>100% local loopback · Zero cloud uploads</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
          <span>Cloud AI Sidebar (coming soon)</span>
        </div>
      </footer>
    </aside>
  );
}
