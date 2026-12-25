/**
 * Oh My NotepadXX — CommandBar (cmdk) palette and CLI dispatcher.
 */

import React, { useState, useRef } from 'react';
import {
  CommandDialog,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandShortcut,
  CommandSeparator,
} from './ui/command';
import { AVAILABLE_COMMANDS, parseCommand, type ParsedCommand } from '../lib/commands';
import { TOPICS } from '../help/topics';
import { TEMPLATES, MARKDOWN_VARIANTS, mermaidTemplate } from '../templates';
import { BookOpen, Terminal, FileCode, FileText, Settings2 } from 'lucide-react';

export interface CommandBarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onExecuteCommand: (cmd: ParsedCommand) => void;
  /** Open workspace tabs indexed under the "Open Tabs" group. */
  tabs?: Array<{ id: number; name: string }>;
  onFocusTab?: (tabId: number) => void;
  /** Editor preference handlers indexed under the "Editor Preferences" group. */
  fontSize?: number;
  onFontSizeChange?: (size: number) => void;
  onThemeChange?: (theme: 'light' | 'dark' | 'system') => void;
}

export function CommandBar({
  open,
  onOpenChange,
  onExecuteCommand,
  tabs = [],
  onFocusTab,
  fontSize = 14,
  onFontSizeChange,
  onThemeChange,
}: CommandBarProps) {
  const [search, setSearch] = useState('');
  const [prevOpen, setPrevOpen] = useState(open);
  const pendingCommandRef = useRef<ParsedCommand | null>(null);
  const navigatedRef = useRef(false);
  const pendingActionRef = useRef<(() => void) | null>(null);

  if (prevOpen !== open) {
    setPrevOpen(open);
    if (!open) {
      setSearch('');
    }
  }

  const handleOpenChange = (newOpen: boolean) => {
    if (!newOpen) {
      navigatedRef.current = false;
      setSearch('');
    }
    onOpenChange(newOpen);
  };

  const handleSelectCommand = (cmdString: string) => {
    if (pendingCommandRef.current) return;
    setSearch('');
    navigatedRef.current = false;
    const parsed = parseCommand(cmdString);
    pendingCommandRef.current = parsed;
    onOpenChange(false);
  };

  const handleSelectAction = (action: () => void) => {
    if (pendingCommandRef.current || pendingActionRef.current) return;
    setSearch('');
    navigatedRef.current = false;
    pendingActionRef.current = action;
    onOpenChange(false);
  };

  const handleSelectTopic = (topicId: string) => {
    if (pendingCommandRef.current) return;
    setSearch('');
    navigatedRef.current = false;
    onOpenChange(false);
    pendingCommandRef.current = { kind: 'help', topic: topicId };
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) navigatedRef.current = true;
    // Once the user navigates the result list, cmdk alone owns the selected item's Enter.
    if (e.key === 'Enter' && navigatedRef.current) return;
    if (e.key === 'Enter' && search.trim()) {
      // If user typed a custom CLI command like "/split right" or "man panes"
      const parsed = parseCommand(search);
      if (parsed.kind !== 'unknown' || search.startsWith('/')) {
        e.preventDefault();
        e.stopPropagation(); // Capture before cmdk's bubble Enter handler selects an item too.
        handleSelectCommand(search);
      }
    }
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title="Command Palette & Manual"
      description="Type a command (/split, /help, /new) or search documentation"
      onCloseAutoFocus={(event) => {
        const action = pendingActionRef.current;
        if (action) {
          event.preventDefault();
          pendingActionRef.current = null;
          action();
          return;
        }
        const command = pendingCommandRef.current;
        if (!command) return;
        event.preventDefault();
        pendingCommandRef.current = null;
        // Dispatch only after this focus/modal root has finished closing. A new dialog owns focus.
        onExecuteCommand(command);
      }}
    >
      <div onKeyDownCapture={handleKeyDown}>
        <CommandInput
          placeholder="Type a command or search manual (/help, /split, /new)..."
          value={search}
          onValueChange={(value) => { navigatedRef.current = false; setSearch(value); }}
          data-testid="command-palette-input"
        />
      </div>

      <CommandList data-testid="command-palette-list">
        <CommandEmpty>
          <div className="py-2 text-center text-sm text-muted-foreground">
            No matching command found.{' '}
            {search.startsWith('/') || search.startsWith('man ') ? (
              <span className="text-primary block mt-1">Press Enter to execute: <code>{search}</code></span>
            ) : null}
          </div>
        </CommandEmpty>

        {tabs.length > 0 && onFocusTab && (
          <>
            <CommandGroup heading="Open Tabs">
              {tabs.map((tab) => (
                <CommandItem
                  key={tab.id}
                  value={`open tab file switch ${tab.name} ${tab.id}`}
                  onSelect={() => handleSelectAction(() => onFocusTab(tab.id))}
                  className="flex items-center gap-2"
                  data-testid={`open-tab-item-${tab.id}`}
                >
                  <FileText className="h-4 w-4 text-muted-foreground" />
                  <span>{tab.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        <CommandGroup heading="Commands">
          {AVAILABLE_COMMANDS.map((cmd) => (
            <CommandItem
              key={cmd.id}
              value={`${cmd.title} ${cmd.command} ${cmd.category}`}
              onSelect={() => handleSelectCommand(cmd.command)}
              className="flex items-center justify-between"
              data-testid={`command-item-${cmd.id}`}
            >
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-muted-foreground" />
                <span>{cmd.title}</span>
                <span className="text-xs text-muted-foreground font-mono">({cmd.command})</span>
              </div>
              {cmd.shortcut && (
                <CommandShortcut>{cmd.shortcut}</CommandShortcut>
              )}
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Markdown Starter Variants">
          {MARKDOWN_VARIANTS.map((tmpl) => (
            <CommandItem
              key={tmpl.id}
              value={`/template ${tmpl.id} ${tmpl.id.replace('markdown-', '')} template ${tmpl.displayName} markdown ${tmpl.extensions.join(' ')}`}
              onSelect={() => handleSelectCommand(`/template ${tmpl.id}`)}
              className="flex items-center justify-between"
              data-testid={`template-item-${tmpl.id}`}
            >
              <div className="flex items-center gap-2">
                <FileCode className="h-4 w-4 text-primary" />
                <span>{tmpl.displayName}</span>
                <span className="text-xs text-muted-foreground font-mono">(.{tmpl.extensions[0]})</span>
              </div>
              <CommandShortcut className="text-xs font-mono">/template {tmpl.id.replace('markdown-', '')}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Starter Templates (15 Languages)">
          {TEMPLATES.map((tmpl) => (
            <CommandItem
              key={tmpl.id}
              value={`/template ${tmpl.id} template ${tmpl.displayName} ${tmpl.language} ${tmpl.extensions.join(' ')}`}
              onSelect={() => handleSelectCommand(`/template ${tmpl.id}`)}
              className="flex items-center justify-between"
              data-testid={`template-item-${tmpl.id}`}
            >
              <div className="flex items-center gap-2">
                <FileCode className="h-4 w-4 text-primary" />
                <span>{tmpl.displayName}</span>
                <span className="text-xs text-muted-foreground font-mono">(.{tmpl.extensions[0]})</span>
              </div>
              <CommandShortcut className="text-xs font-mono">/template {tmpl.id}</CommandShortcut>
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandSeparator />

        <CommandGroup heading="Diagram Starter Templates">
          <CommandItem
            key={mermaidTemplate.id}
            value={`/template ${mermaidTemplate.id} diagram mermaid flowchart sequence class state ${mermaidTemplate.displayName} ${mermaidTemplate.extensions.join(' ')}`}
            onSelect={() => handleSelectCommand(`/template ${mermaidTemplate.id}`)}
            className="flex items-center justify-between"
            data-testid={`template-item-${mermaidTemplate.id}`}
          >
            <div className="flex items-center gap-2">
              <FileCode className="h-4 w-4 text-primary" />
              <span>{mermaidTemplate.displayName}</span>
              <span className="text-xs text-muted-foreground font-mono">(.{mermaidTemplate.extensions[0]})</span>
            </div>
            <CommandShortcut className="text-xs font-mono">/template {mermaidTemplate.id}</CommandShortcut>
          </CommandItem>
        </CommandGroup>

        <CommandSeparator />

        {(onFontSizeChange || onThemeChange) && (
          <>
            <CommandGroup heading="Editor Preferences">
              {onFontSizeChange && (
                <>
                  <CommandItem
                    value="preferences font size increase larger zoom in"
                    onSelect={() => handleSelectAction(() => onFontSizeChange(Math.min(32, fontSize + 1)))}
                    data-testid="pref-font-increase"
                  >
                    <Settings2 className="h-4 w-4 text-muted-foreground mr-2" />
                    Font Size: Increase
                  </CommandItem>
                  <CommandItem
                    value="preferences font size decrease smaller zoom out"
                    onSelect={() => handleSelectAction(() => onFontSizeChange(Math.max(10, fontSize - 1)))}
                    data-testid="pref-font-decrease"
                  >
                    <Settings2 className="h-4 w-4 text-muted-foreground mr-2" />
                    Font Size: Decrease
                  </CommandItem>
                  <CommandItem
                    value="preferences font size reset default"
                    onSelect={() => handleSelectAction(() => onFontSizeChange(14))}
                    data-testid="pref-font-reset"
                  >
                    <Settings2 className="h-4 w-4 text-muted-foreground mr-2" />
                    Font Size: Reset
                  </CommandItem>
                </>
              )}
              {onThemeChange &&
                (['light', 'dark', 'system'] as const).map((t) => (
                  <CommandItem
                    key={t}
                    value={`preferences theme appearance ${t} mode`}
                    onSelect={() => handleSelectAction(() => onThemeChange(t))}
                    data-testid={`pref-theme-${t}`}
                  >
                    <Settings2 className="h-4 w-4 text-muted-foreground mr-2" />
                    Theme: {t.charAt(0).toUpperCase() + t.slice(1)}
                  </CommandItem>
                ))}
            </CommandGroup>
            <CommandSeparator />
          </>
        )}

        <CommandGroup heading="Help & Manual Pages">
          {TOPICS.map((topic) => (
            <CommandItem
              key={topic.id}
              value={`help manual man ${topic.id} ${topic.name}`}
              onSelect={() => handleSelectTopic(topic.id)}
              className="flex items-center gap-2"
              data-testid={`help-item-${topic.id}`}
            >
              <BookOpen className="h-4 w-4 text-muted-foreground" />
              <span>{topic.name}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
