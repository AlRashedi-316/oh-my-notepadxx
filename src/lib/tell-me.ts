/**
 * Oh My NotepadXX — "Tell Me" omnibox index and search.
 *
 * Builds a flat, searchable index of everything the Office-style top search bar can do
 * (commands, open tabs, templates, editor preferences, manual topics) and ranks matches.
 * Pure functions only; the UI layer executes the returned action descriptors.
 */

import { AVAILABLE_COMMANDS } from './commands';
import { HELP_TOPIC_INDEX } from '../help/topic-index';
import { ALL_TEMPLATE_METADATA } from '../templates/metadata';

export type TellMeGroup = 'Open Tabs' | 'Commands' | 'Templates' | 'Editor Preferences' | 'Help & Manual';

export type TellMeAction =
  | { type: 'command'; command: string }
  | { type: 'topic'; topicId: string }
  | { type: 'tab'; tabId: number }
  | { type: 'font'; size: number }
  | { type: 'theme'; theme: 'light' | 'dark' | 'system' };

export interface TellMeItem {
  id: string;
  group: TellMeGroup;
  label: string;
  /** Secondary text such as the slash command or shortcut. */
  hint?: string;
  /** Extra lowercase search terms. */
  keywords: string;
  action: TellMeAction;
}

export interface TellMeContext {
  tabs?: Array<{ id: number; name: string }>;
  fontSize?: number;
}

export const DEFAULT_FONT_SIZE = 14;
const MIN_FONT_SIZE = 10;
const MAX_FONT_SIZE = 32;

export function buildTellMeItems(ctx: TellMeContext = {}): TellMeItem[] {
  const items: TellMeItem[] = [];

  for (const tab of ctx.tabs ?? []) {
    items.push({
      id: `tab-${tab.id}`,
      group: 'Open Tabs',
      label: tab.name,
      hint: 'Switch to tab',
      keywords: `open tab file switch ${tab.name}`.toLowerCase(),
      action: { type: 'tab', tabId: tab.id },
    });
  }

  for (const cmd of AVAILABLE_COMMANDS) {
    items.push({
      id: `cmd-${cmd.id}`,
      group: 'Commands',
      label: cmd.title,
      hint: cmd.shortcut ?? cmd.command,
      keywords: `${cmd.command} ${cmd.category} ${cmd.id}`.toLowerCase(),
      action: { type: 'command', command: cmd.command },
    });
  }

  for (const tmpl of ALL_TEMPLATE_METADATA) {
    items.push({
      id: `tmpl-${tmpl.id}`,
      group: 'Templates',
      label: `New ${tmpl.displayName}`,
      hint: `.${tmpl.extensions[0]}`,
      keywords:
        `template new starter /template ${tmpl.id} ${tmpl.language} ${tmpl.description} ${tmpl.extensions.join(' ')}`.toLowerCase(),
      action: { type: 'command', command: `/template ${tmpl.id}` },
    });
  }

  const size = ctx.fontSize ?? DEFAULT_FONT_SIZE;
  items.push(
    {
      id: 'pref-font-increase',
      group: 'Editor Preferences',
      label: 'Font Size: Increase',
      keywords: 'preferences font size increase larger bigger zoom in',
      action: { type: 'font', size: Math.min(MAX_FONT_SIZE, size + 1) },
    },
    {
      id: 'pref-font-decrease',
      group: 'Editor Preferences',
      label: 'Font Size: Decrease',
      keywords: 'preferences font size decrease smaller zoom out',
      action: { type: 'font', size: Math.max(MIN_FONT_SIZE, size - 1) },
    },
    {
      id: 'pref-font-reset',
      group: 'Editor Preferences',
      label: 'Font Size: Reset',
      keywords: 'preferences font size reset default',
      action: { type: 'font', size: DEFAULT_FONT_SIZE },
    },
  );
  for (const theme of ['light', 'dark', 'system'] as const) {
    items.push({
      id: `pref-theme-${theme}`,
      group: 'Editor Preferences',
      label: `Theme: ${theme.charAt(0).toUpperCase()}${theme.slice(1)}`,
      keywords: `preferences theme appearance ${theme} mode color dark light`,
      action: { type: 'theme', theme },
    });
  }

  for (const topic of HELP_TOPIC_INDEX) {
    items.push({
      id: `help-${topic.id}`,
      group: 'Help & Manual',
      label: topic.name,
      hint: `man ${topic.id}`,
      keywords: `help manual man docs documentation ${topic.id} ${topic.name}`.toLowerCase(),
      action: { type: 'topic', topicId: topic.id },
    });
  }

  return items;
}

const GROUP_ORDER: TellMeGroup[] = ['Open Tabs', 'Commands', 'Templates', 'Editor Preferences', 'Help & Manual'];

function score(item: TellMeItem, tokens: string[]): number {
  const label = item.label.toLowerCase();
  let total = 0;
  for (const token of tokens) {
    if (label.startsWith(token)) total += 4;
    else if (label.includes(` ${token}`)) total += 3;
    else if (label.includes(token)) total += 2;
    else if (item.keywords.includes(token)) total += 1;
    else return 0; // every token must match somewhere
  }
  return total;
}

/**
 * Returns up to `limit` matches ordered by relevance (ties broken by group order, then label).
 * An empty query returns open tabs and the most common commands as suggestions.
 */
export function searchTellMe(items: TellMeItem[], query: string, limit = 12): TellMeItem[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return items.filter((i) => i.group === 'Open Tabs' || i.group === 'Commands').slice(0, limit);
  }
  return items
    .map((item) => ({ item, s: score(item, tokens) }))
    .filter((x) => x.s > 0)
    .sort(
      (a, b) =>
        b.s - a.s ||
        GROUP_ORDER.indexOf(a.item.group) - GROUP_ORDER.indexOf(b.item.group) ||
        a.item.label.localeCompare(b.item.label),
    )
    .slice(0, limit)
    .map((x) => x.item);
}
