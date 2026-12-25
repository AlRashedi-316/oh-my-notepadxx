/**
 * Oh My NotepadXX — MCP Workspace Synchronization & Excalidraw Scene Normalization
 *
 * Pure reconciliation logic for merging Rust MCP server `workspace/sync` snapshots
 * into browser tabs while preserving browser-only user tabs and persisted scenes.
 */

import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { sanitizeLibraryLink } from './safe-link';
import { fnv1a } from './hash';
import { detectLanguage, normalizeLanguageId } from './languages';

export type McpSyncReason = 'connect' | 'resync' | 'tool_mutation';

export interface McpSyncedTab {
  mcpTabId: string;
  name: string;
  language: string;
  content: string;
  path: string | null;
  relativePath: string | null;
  dirty: boolean;
  revision: number;
}

export interface McpWorkspaceSyncPayload {
  seq: number;
  reason: McpSyncReason;
  tool: string | null;
  action: string | null;
  summary: string | null;
  timestampMs: number;
  activeTabId: string | null;
  closedTabIds: string[];
  tabs: McpSyncedTab[];
}

export interface McpActivityEntry {
  id: string;
  seq: number;
  reason: McpSyncReason;
  tool: string;
  action: string | null;
  summary: string;
  timestampMs: number;
}

export interface SyncableTab {
  id: number;
  name: string;
  content: string;
  language: string;
  savedContentHash?: string;
  savedContent?: string;
  relativePath?: string;
  workspaceId?: string;
  mcpTabId?: string;
}

export interface ReconcileMcpWorkspaceSyncOptions<T extends SyncableTab = SyncableTab> {
  allocateTabId?: (existingTabs: readonly T[]) => number;
}

export interface ReconcileMcpWorkspaceSyncResult<T extends SyncableTab = SyncableTab> {
  nextTabs: T[];
  activeBrowserTabId: number | null;
  updatedExcalidrawTabs: T[];
  updatedTextTabs: T[];
  removedTabIds: number[];
  activityEntry: McpActivityEntry | null;
}

export interface ParsedExcalidrawScene {
  elements: ExcalidrawElement[];
  appState: Record<string, unknown>;
  files: Record<string, unknown>;
}

const FORBIDDEN_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);
const MAX_SANITIZE_DEPTH = 64;
const MAX_SYNC_TABS = 500;
const SAFE_DATA_IMAGE_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon|svg\+xml)(?:;charset=[^;,]+)?(?:;base64)?,/i;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripForbiddenKeys<T>(value: T, depth = 0): T {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new RangeError('Maximum object nesting depth exceeded.');
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item, depth + 1)) as unknown as T;
  }
  if (isPlainRecord(value)) {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = stripForbiddenKeys(v, depth + 1);
    }
    return clean as T;
  }
  return value;
}

function isExcalidrawTab(name: string, rawLanguage?: string): boolean {
  const lowerName = name.trim().toLowerCase();
  const lowerLang = (rawLanguage ?? '').trim().toLowerCase();
  return lowerName.endsWith('.excalidraw') || lowerLang === 'excalidraw';
}

export function normalizeMcpTabLanguage(rawLanguage: string, name: string): string {
  const trimmedLang = rawLanguage.trim();
  if (isExcalidrawTab(name, trimmedLang)) {
    // EditorPane renders the Excalidraw whiteboard whenever tabName ends with `.excalidraw`,
    // while Monaco / language metadata uses `'json'` for `.excalidraw` buffers.
    return 'json';
  }
  if (trimmedLang.length > 0) {
    return normalizeLanguageId(trimmedLang);
  }
  return detectLanguage(name) ?? 'plaintext';
}

function buildActivityEntry(snapshot: McpWorkspaceSyncPayload): McpActivityEntry | null {
  const hasToolOrSummary =
    snapshot.reason === 'tool_mutation' ||
    (typeof snapshot.tool === 'string' && snapshot.tool.trim().length > 0) ||
    (typeof snapshot.summary === 'string' && snapshot.summary.trim().length > 0);

  if (!hasToolOrSummary) {
    return null;
  }

  const tool = snapshot.tool?.trim() || snapshot.reason;
  const action = snapshot.action?.trim() || null;
  const summary =
    snapshot.summary?.trim() ||
    (action ? `${tool} (${action})` : `Workspace updated via ${tool}`);

  return {
    id: `mcp-sync-${snapshot.seq}-${snapshot.timestampMs}`,
    seq: snapshot.seq,
    reason: snapshot.reason,
    tool,
    action,
    summary,
    timestampMs: snapshot.timestampMs,
  };
}

/**
 * Reconciles an incoming MCP `workspace/sync` snapshot against the current browser tabs.
 *
 * Guarantees:
 * - Non-MCP user tabs (`mcpTabId === undefined` without a `relativePath` match) are never modified or closed.
 * - Synced tabs are removed ONLY when explicitly listed in `snapshot.closedTabIds`
 *   (so an MCP server restart with 0 tabs never wipes persisted browser tabs).
 * - Matches incoming tabs by `mcpTabId` first, then falls back to `relativePath`.
 */
export function reconcileMcpWorkspaceSync<T extends SyncableTab>(
  currentTabs: readonly T[],
  snapshot: McpWorkspaceSyncPayload,
  opts?: ReconcileMcpWorkspaceSyncOptions<T>
): ReconcileMcpWorkspaceSyncResult<T> {
  const closedSet = new Set(snapshot.closedTabIds);
  const cappedTabs = snapshot.tabs.slice(0, MAX_SYNC_TABS);
  const incomingIds = new Set(cappedTabs.map((t) => t.mcpTabId));

  // Track which existing tab indices are claimed by incoming snapshot tabs.
  const claimedIndices = new Set<number>();
  const matchedIndexForMcpTab = new Map<string, number>();

  // Pass 1: exact `mcpTabId` matches.
  for (const mcpTab of cappedTabs) {
    const idx = currentTabs.findIndex(
      (tab, index) => !claimedIndices.has(index) && tab.mcpTabId === mcpTab.mcpTabId
    );
    if (idx !== -1) {
      claimedIndices.add(idx);
      matchedIndexForMcpTab.set(mcpTab.mcpTabId, idx);
    }
  }

  // Pass 2: fallback `relativePath` matches for tabs not already matched by `mcpTabId`.
  for (const mcpTab of cappedTabs) {
    if (matchedIndexForMcpTab.has(mcpTab.mcpTabId)) continue;
    const rel = mcpTab.relativePath?.trim();
    if (!rel) continue;
    const idx = currentTabs.findIndex(
      (tab, index) =>
        !claimedIndices.has(index) &&
        typeof tab.relativePath === 'string' &&
        tab.relativePath.trim() === rel
    );
    if (idx !== -1) {
      claimedIndices.add(idx);
      matchedIndexForMcpTab.set(mcpTab.mcpTabId, idx);
    }
  }

  const removedTabIds: number[] = [];
  const nextTabsByOldIndex = new Map<number, T>();
  const updatedExcalidrawTabs: T[] = [];
  const updatedTextTabs: T[] = [];

  // Process existing tabs: preserve user tabs and non-closed synced tabs.
  for (let i = 0; i < currentTabs.length; i++) {
    const existing = currentTabs[i];
    if (
      !claimedIndices.has(i) &&
      existing.mcpTabId !== undefined &&
      closedSet.has(existing.mcpTabId) &&
      !incomingIds.has(existing.mcpTabId)
    ) {
      removedTabIds.push(existing.id);
      continue;
    }
    nextTabsByOldIndex.set(i, existing);
  }

  let fallbackMaxId = currentTabs.reduce((max, t) => Math.max(max, t.id), 0);
  const workingTabsForAlloc: T[] = [...currentTabs];

  const allocateId = (): number => {
    if (opts?.allocateTabId) {
      const id = opts.allocateTabId(workingTabsForAlloc);
      fallbackMaxId = Math.max(fallbackMaxId, id);
      return id;
    }
    fallbackMaxId += 1;
    return fallbackMaxId;
  };

  const appendedTabs: T[] = [];

  for (const mcpTab of cappedTabs) {
    const matchedIdx = matchedIndexForMcpTab.get(mcpTab.mcpTabId);
    const existing = matchedIdx !== undefined ? currentTabs[matchedIdx] : undefined;
    const normalizedLang = normalizeMcpTabLanguage(mcpTab.language, mcpTab.name);
    const normalizedRelPath = mcpTab.relativePath ?? existing?.relativePath;
    const cleanSavedHash = !mcpTab.dirty
      ? fnv1a(mcpTab.content)
      : (existing?.savedContentHash ?? fnv1a(''));
    const cleanSavedContent = !mcpTab.dirty
      ? mcpTab.content
      : (existing?.savedContent ?? '');

    if (existing) {
      const contentChanged = existing.content !== mcpTab.content;
      const nameChanged = existing.name !== mcpTab.name;
      const updatedTab: T = {
        ...existing,
        mcpTabId: mcpTab.mcpTabId,
        name: mcpTab.name,
        content: mcpTab.content,
        language: normalizedLang,
        ...(normalizedRelPath !== undefined ? { relativePath: normalizedRelPath } : {}),
        savedContentHash: cleanSavedHash,
        savedContent: cleanSavedContent,
      };
      nextTabsByOldIndex.set(matchedIdx!, updatedTab);

      if (contentChanged || nameChanged) {
        if (isExcalidrawTab(updatedTab.name, mcpTab.language)) {
          updatedExcalidrawTabs.push(updatedTab);
        } else {
          updatedTextTabs.push(updatedTab);
        }
      }
    } else {
      const newId = allocateId();
      const createdTab = {
        id: newId,
        mcpTabId: mcpTab.mcpTabId,
        name: mcpTab.name,
        content: mcpTab.content,
        language: normalizedLang,
        savedContentHash: cleanSavedHash,
        savedContent: cleanSavedContent,
        ...(normalizedRelPath !== undefined ? { relativePath: normalizedRelPath } : {}),
      } as T;
      workingTabsForAlloc.push(createdTab);
      appendedTabs.push(createdTab);

      if (isExcalidrawTab(createdTab.name, mcpTab.language)) {
        updatedExcalidrawTabs.push(createdTab);
      } else {
        updatedTextTabs.push(createdTab);
      }
    }
  }

  const nextTabs: T[] = [];
  for (let i = 0; i < currentTabs.length; i++) {
    const tab = nextTabsByOldIndex.get(i);
    if (tab) {
      nextTabs.push(tab);
    }
  }
  nextTabs.push(...appendedTabs);

  let activeBrowserTabId: number | null = null;
  if (snapshot.activeTabId) {
    const activeMatch = nextTabs.find((tab) => tab.mcpTabId === snapshot.activeTabId);
    if (activeMatch) {
      activeBrowserTabId = activeMatch.id;
    }
  }

  return {
    nextTabs,
    activeBrowserTabId,
    updatedExcalidrawTabs,
    updatedTextTabs,
    removedTabIds,
    activityEntry: buildActivityEntry(snapshot),
  };
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizePoints(rawPoints: unknown, width: number, height: number): [number, number][] {
  if (!Array.isArray(rawPoints) || rawPoints.length === 0) {
    return [
      [0, 0],
      [width, height],
    ];
  }
  const normalized: [number, number][] = [];
  for (const pt of rawPoints) {
    if (Array.isArray(pt) && pt.length >= 2) {
      normalized.push([finiteNumber(pt[0], 0), finiteNumber(pt[1], 0)]);
    }
  }
  return normalized.length > 0
    ? normalized
    : [
        [0, 0],
        [width, height],
      ];
}

const DARK_CANVAS_BACKGROUNDS = new Set(['#1e1e1e', '#121212', '#18181b', '#09090b', '#000000']);
const DARK_MODE_LIGHT_STROKES = new Set(['#d4d4d8', '#f4f4f5', '#e4e4e7']);

/** Maps dark-mode default light strokes back to Excalidraw's light-space default ink. */
function normalizeSceneStrokeColor(value: unknown, sceneWasDark: boolean): string {
  if (typeof value !== 'string') return '#1e1e1e';
  if (sceneWasDark && DARK_MODE_LIGHT_STROKES.has(value.toLowerCase())) return '#1e1e1e';
  return value;
}

/**
 * Parses and normalizes an `.excalidraw` JSON payload from MCP with zero-freeze guards:
 * unlocks all elements (`locked: false`), replaces any non-finite coordinates/dimensions,
 * drops deleted elements, strips prototype-pollution keys, and avoids leaking `containerId: undefined`.
 */
export function parseMcpExcalidrawScene(content: string): ParsedExcalidrawScene {
  const defaultAppState: Record<string, unknown> = {
    viewBackgroundColor: '#ffffff',
  };

  if (!content || !content.trim()) {
    return { elements: [], appState: defaultAppState, files: {} };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { elements: [], appState: defaultAppState, files: {} };
  }

  if (!isPlainRecord(parsed)) {
    return { elements: [], appState: defaultAppState, files: {} };
  }

  let sanitizedRoot: Record<string, unknown>;
  try {
    sanitizedRoot = stripForbiddenKeys(parsed);
  } catch {
    return { elements: [], appState: defaultAppState, files: {} };
  }
  const rawAppState = isPlainRecord(sanitizedRoot.appState) ? sanitizedRoot.appState : {};
  const sceneWasDark = rawAppState.theme === 'dark';
  const rawElements = Array.isArray(sanitizedRoot.elements) ? sanitizedRoot.elements : [];
  const normalizedElements: ExcalidrawElement[] = [];

  for (let i = 0; i < rawElements.length; i++) {
    const raw = rawElements[i];
    if (!isPlainRecord(raw)) continue;
    if (raw.isDeleted === true) continue;

    const rawType = typeof raw.type === 'string' && raw.type.length > 0 ? raw.type : 'rectangle';
    const type = rawType === 'draw' ? 'line' : rawType;
    const x = finiteNumber(raw.x, 0);
    const y = finiteNumber(raw.y, 0);
    const width = finiteNumber(raw.width, 100);
    const height = finiteNumber(raw.height, 100);
    const angle = finiteNumber(raw.angle, 0);

    const groupIds = Array.isArray(raw.groupIds)
      ? raw.groupIds.filter((g): g is string => typeof g === 'string')
      : [];

    const boundElements = Array.isArray(raw.boundElements) ? raw.boundElements : null;

    const base: Record<string, unknown> = {
      ...raw,
      id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `mcp-el-${i + 1}`,
      type,
      x,
      y,
      width,
      height,
      angle,
      strokeColor: normalizeSceneStrokeColor(raw.strokeColor, sceneWasDark),
      backgroundColor: typeof raw.backgroundColor === 'string' ? raw.backgroundColor : 'transparent',
      fillStyle: typeof raw.fillStyle === 'string' ? raw.fillStyle : 'solid',
      strokeWidth: finiteNumber(raw.strokeWidth, 2),
      strokeStyle: typeof raw.strokeStyle === 'string' ? raw.strokeStyle : 'solid',
      roughness: finiteNumber(raw.roughness, 1),
      opacity: finiteNumber(raw.opacity, 100),
      groupIds,
      frameId: typeof raw.frameId === 'string' ? raw.frameId : null,
      roundness: raw.roundness !== undefined ? raw.roundness : null,
      seed: finiteNumber(raw.seed, i + 1),
      version: Math.max(1, finiteNumber(raw.version, 1)),
      versionNonce: finiteNumber(raw.versionNonce, i + 1),
      isDeleted: false,
      locked: false,
      boundElements,
      updated: finiteNumber(raw.updated, Date.now()),
    };

    if (raw.link !== undefined) {
      base.link = sanitizeLibraryLink(raw.link);
    }

    if (type === 'text') {
      const textVal = typeof raw.text === 'string' ? raw.text : '';
      base.text = textVal;
      base.originalText = typeof raw.originalText === 'string' ? raw.originalText : textVal;
      const fontSize = finiteNumber(raw.fontSize, 20);
      base.fontSize = fontSize > 0 ? fontSize : 20;
      base.fontFamily = finiteNumber(raw.fontFamily, 1);
      base.textAlign = typeof raw.textAlign === 'string' ? raw.textAlign : 'left';
      base.verticalAlign = typeof raw.verticalAlign === 'string' ? raw.verticalAlign : 'top';
      base.containerId =
        typeof raw.containerId === 'string' && raw.containerId.length > 0 ? raw.containerId : null;
      base.autoResize = typeof raw.autoResize === 'boolean' ? raw.autoResize : true;
      const lineHeight = finiteNumber(raw.lineHeight, 1.25);
      base.lineHeight = lineHeight > 0 ? lineHeight : 1.25;
    } else {
      delete base.containerId;
    }

    if (type === 'line' || type === 'arrow' || type === 'freedraw') {
      base.points = normalizePoints(raw.points, width, height);
      base.lastCommittedPoint = raw.lastCommittedPoint ?? null;
      base.startBinding = isPlainRecord(raw.startBinding) ? raw.startBinding : null;
      base.endBinding = isPlainRecord(raw.endBinding) ? raw.endBinding : null;
      base.startArrowhead = raw.startArrowhead ?? null;
      base.endArrowhead =
        raw.endArrowhead !== undefined ? raw.endArrowhead : type === 'arrow' ? 'arrow' : null;
      base.elbowed = typeof raw.elbowed === 'boolean' ? raw.elbowed : false;
    }

    normalizedElements.push(base as unknown as ExcalidrawElement);
  }

  const appState: Record<string, unknown> = {
    ...rawAppState,
    viewBackgroundColor:
      typeof rawAppState.viewBackgroundColor === 'string' && rawAppState.viewBackgroundColor
        ? rawAppState.viewBackgroundColor
        : '#ffffff',
  };
  // Incoming scenes must never override the user's active Oh My NotepadXX theme.
  delete appState.theme;
  if (sceneWasDark && DARK_CANVAS_BACKGROUNDS.has(String(appState.viewBackgroundColor).toLowerCase())) {
    // Excalidraw inverts light-space colors in dark mode; a dark canvas colour would render bright.
    appState.viewBackgroundColor = '#ffffff';
  }

  if (typeof rawAppState.scrollX === 'number') {
    appState.scrollX = finiteNumber(rawAppState.scrollX, 0);
  }
  if (typeof rawAppState.scrollY === 'number') {
    appState.scrollY = finiteNumber(rawAppState.scrollY, 0);
  }
  if (isPlainRecord(rawAppState.zoom) && typeof rawAppState.zoom.value === 'number') {
    const z = rawAppState.zoom.value;
    appState.zoom = { value: Number.isFinite(z) && z > 0 ? z : 1 };
  } else if (typeof rawAppState.zoom === 'number') {
    const z = rawAppState.zoom;
    appState.zoom = { value: Number.isFinite(z) && z > 0 ? z : 1 };
  }

  const files: Record<string, unknown> = {};
  if (isPlainRecord(sanitizedRoot.files)) {
    for (const [fileId, entry] of Object.entries(sanitizedRoot.files)) {
      if (!isPlainRecord(entry)) continue;
      if (typeof entry.dataURL !== 'string' || !SAFE_DATA_IMAGE_URL_RE.test(entry.dataURL.trim())) {
        continue;
      }
      files[fileId] = entry;
    }
  }

  return {
    elements: normalizedElements,
    appState,
    files,
  };
}
