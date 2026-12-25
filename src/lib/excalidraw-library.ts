/**
 * Oh My NotepadXX — Excalidraw shape-library persistence, offline starter stencils,
 * automatic library categorization, de-duplication, and marketplace helpers.
 *
 * Offline-first: libraries live in a dedicated IndexedDB database (never in the workspace
 * database, so they cannot disturb workspace revisions, backups or cross-window sync) and fall
 * back to memory when IndexedDB is unavailable. Browsing the public marketplace is the ONLY
 * network feature; when offline we show a notice instead of a dead browser error page.
 * Zero `px` rule: no style values here.
 */

import { openDB } from 'idb';
import * as ExcalidrawPkg from '@excalidraw/excalidraw';
import { convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { LibraryItems } from '@excalidraw/excalidraw/types';
import type { LibraryPersistenceAdapter } from '@excalidraw/excalidraw/data/library';
import { isSafeLibraryLink, sanitizeLibraryLink } from './safe-link';

export { isSafeLibraryLink, sanitizeLibraryLink };

export const LIBRARY_DB_NAME = 'notepadxx_excalidraw_library';
const LIBRARY_STORE = 'library';
export const EXCALIDRAW_LIB_KEY = 'excalidraw_library_items';
/** Host of the public Excalidraw library marketplace (user-initiated navigation only). */
export const MARKETPLACE_HOST = 'libraries.excalidraw.com';
export const TARGET_WINDOW_NAME = 'notepadxx_window';
export const MARKETPLACE_TOKEN_STORAGE_KEY = 'notepadxx_excalidraw_browse_token';
export const EXCALIDRAW_MARKETPLACE_CATALOG_URL =
  'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries.json';
export const LIBRARY_UPDATED_EVENT = 'notepadxx:library-updated';
let pendingMarketplaceToken: string | null = null;

export function setExpectedMarketplaceToken(token: string | null): void {
  pendingMarketplaceToken = token;
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) {
        sessionStorage.setItem(MARKETPLACE_TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(MARKETPLACE_TOKEN_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function consumeExpectedMarketplaceToken(returnedToken: string | null): boolean {
  let expected = pendingMarketplaceToken;
  if (!expected) {
    try {
      if (typeof sessionStorage !== 'undefined') {
        expected = sessionStorage.getItem(MARKETPLACE_TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }
  setExpectedMarketplaceToken(null);
  return Boolean(returnedToken && expected && returnedToken === expected);
}

export function buildExcalidrawMarketplaceUrl(
  returnUrl: string,
  token: string,
  theme: 'light' | 'dark' = 'light'
): string {
  return `https://${MARKETPLACE_HOST}?target=${TARGET_WINDOW_NAME}&referrer=${encodeURIComponent(returnUrl)}&useHash=true&token=${encodeURIComponent(token)}&theme=${theme}`;
}

export interface LibraryStore {
  get(): Promise<LibraryItems | undefined>;
  put(items: LibraryItems): Promise<void>;
  getFavorites?(): Promise<string[] | undefined>;
  putFavorites?(ids: string[]): Promise<void>;
  getHiddenStarters?(): Promise<string[] | undefined>;
  putHiddenStarters?(ids: string[]): Promise<void>;
}

export type StencilTier = 'starter' | 'imported';

export interface CategorizedStencilEntry {
  id: string;
  name: string;
  displayName: string;
  category: string;
  tier: StencilTier;
  elements: readonly Record<string, unknown>[];
  item: LibraryItems[number];
}

export interface StencilCategoryGroup {
  key: string;
  category: string;
  slug: string;
  tier: StencilTier;
  items: CategorizedStencilEntry[];
}

export interface StencilTierGroup {
  tier: StencilTier;
  title: string;
  groups: StencilCategoryGroup[];
  totalItems: number;
}

export interface TwoTierLibraryGroups {
  starterTier: StencilTierGroup;
  importedTier: StencilTierGroup;
  favoritesGroup?: StencilCategoryGroup;
}

export interface ViewportCenterScene {
  x: number;
  y: number;
}

export function computeViewportCenterScene(
  appState: {
    zoom?: { value?: number } | number;
    scrollX?: number;
    scrollY?: number;
    width?: number;
    height?: number;
  },
  fallbackDimensions: { width: number; height: number } = { width: 1000, height: 800 }
): ViewportCenterScene {
  const rawZoom =
    typeof appState.zoom === 'object' && appState.zoom !== null
      ? (appState.zoom as { value?: number }).value
      : typeof appState.zoom === 'number'
        ? appState.zoom
        : 1;
  const zoom = typeof rawZoom === 'number' && !isNaN(rawZoom) && rawZoom > 0 ? rawZoom : 1;
  const width = appState.width && appState.width > 0 ? appState.width : fallbackDimensions.width;
  const height = appState.height && appState.height > 0 ? appState.height : fallbackDimensions.height;
  const scrollX = typeof appState.scrollX === 'number' && !isNaN(appState.scrollX) ? appState.scrollX : 0;
  const scrollY = typeof appState.scrollY === 'number' && !isNaN(appState.scrollY) ? appState.scrollY : 0;

  return {
    x: (width / 2) / zoom - scrollX,
    y: (height / 2) / zoom - scrollY,
  };
}

export function clientCoordsToSceneCoords(
  coords: { clientX: number; clientY: number },
  appState: {
    zoom?: { value?: number } | number;
    scrollX?: number;
    scrollY?: number;
    offsetLeft?: number;
    offsetTop?: number;
  },
  containerOffset?: {
    left?: number;
    top?: number;
    offsetLeft?: number;
    offsetTop?: number;
  }
): { x: number; y: number } {
  const rawZoom =
    typeof appState.zoom === 'object' && appState.zoom !== null
      ? (appState.zoom as { value?: number }).value
      : typeof appState.zoom === 'number'
        ? appState.zoom
        : 1;
  const zoom = typeof rawZoom === 'number' && !isNaN(rawZoom) && rawZoom > 0 ? rawZoom : 1;
  const scrollX = typeof appState.scrollX === 'number' && !isNaN(appState.scrollX) ? appState.scrollX : 0;
  const scrollY = typeof appState.scrollY === 'number' && !isNaN(appState.scrollY) ? appState.scrollY : 0;
  const offsetX =
    containerOffset?.left ??
    containerOffset?.offsetLeft ??
    appState.offsetLeft ??
    0;
  const offsetY =
    containerOffset?.top ??
    containerOffset?.offsetTop ??
    appState.offsetTop ??
    0;

  return {
    x: (coords.clientX - offsetX) / zoom - scrollX,
    y: (coords.clientY - offsetY) / zoom - scrollY,
  };
}

export interface ElementsBoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export function computeElementsBoundingBox(elements: readonly Record<string, unknown>[]): ElementsBoundingBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const x = typeof el.x === 'number' && isFinite(el.x) ? el.x : 0;
    const y = typeof el.y === 'number' && isFinite(el.y) ? el.y : 0;
    const w = typeof el.width === 'number' && isFinite(el.width) ? el.width : 0;
    const h = typeof el.height === 'number' && isFinite(el.height) ? el.height : 0;
    const x1 = Math.min(x, x + w);
    const y1 = Math.min(y, y + h);
    const x2 = Math.max(x, x + w);
    const y2 = Math.max(y, y + h);
    if (x1 < minX) minX = x1;
    if (y1 < minY) minY = y1;
    if (x2 > maxX) maxX = x2;
    if (y2 > maxY) maxY = y2;

    if (Array.isArray(el.points)) {
      for (const pt of el.points) {
        if (Array.isArray(pt) && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
          const px = x + pt[0];
          const py = y + pt[1];
          if (isFinite(px) && isFinite(py)) {
            if (px < minX) minX = px;
            if (py < minY) minY = py;
            if (px > maxX) maxX = px;
            if (py > maxY) maxY = py;
          }
        }
      }
    }
  }

  if (!isFinite(minX)) minX = 0;
  if (!isFinite(minY)) minY = 0;
  if (!isFinite(maxX)) maxX = minX + 100;
  if (!isFinite(maxY)) maxY = minY + 100;

  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

const FORBIDDEN_OBJECT_KEYS = new Set<string>(['__proto__', 'constructor', 'prototype']);
const MAX_SANITIZE_DEPTH = 64;

function stripForbiddenKeys<T>(value: T, depth = 0): T {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new RangeError('Maximum object nesting depth exceeded.');
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item, depth + 1)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
      clean[k] = stripForbiddenKeys(v, depth + 1);
    }
    return clean as T;
  }
  return value;
}

/**
 * Normalizes raw Excalidraw library elements (including legacy v1/v2 `.excalidrawlib` packs)
 * so every shape is unlocked (`locked: false`), has valid numeric `angle` (`0`), explicit
 * `roundness` (`null` or `{ type }`), valid text/container bindings, and never leaks
 * `containerId: undefined` as an own property (which breaks Excalidraw hit-testing/dragging).
 */
export function normalizeStencilElements(
  rawElements: readonly Record<string, unknown>[]
): Record<string, unknown>[] {
  if (!Array.isArray(rawElements) || rawElements.length === 0) return [];

  const preNormalized: Record<string, unknown>[] = rawElements
    .filter((el): el is Record<string, unknown> => Boolean(el && typeof el === 'object' && !Array.isArray(el)))
    .map((unsafeRaw, idx) => {
      const raw = stripForbiddenKeys(unsafeRaw);
      const rawType = typeof raw.type === 'string' ? raw.type : 'rectangle';
      const type = rawType === 'draw' ? 'line' : rawType;
      const x = typeof raw.x === 'number' && isFinite(raw.x) ? raw.x : 0;
      const y = typeof raw.y === 'number' && isFinite(raw.y) ? raw.y : 0;
      const width = typeof raw.width === 'number' && isFinite(raw.width) ? raw.width : 100;
      const height = typeof raw.height === 'number' && isFinite(raw.height) ? raw.height : 100;
      const angle = typeof raw.angle === 'number' && isFinite(raw.angle) ? raw.angle : 0;
      const roundness =
        raw.roundness !== undefined
          ? raw.roundness
          : raw.strokeSharpness === 'round'
            ? { type: 3 }
            : null;
      const groupIds = Array.isArray(raw.groupIds)
        ? raw.groupIds.filter((g): g is string => typeof g === 'string')
        : [];
      const boundElements = Array.isArray(raw.boundElements)
        ? raw.boundElements
        : Array.isArray(raw.boundElementIds)
          ? (raw.boundElementIds as unknown[])
              .filter((id): id is string => typeof id === 'string')
              .map((id) => ({ type: 'arrow', id }))
          : null;

      const base: Record<string, unknown> = {
        ...raw,
        id: typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : `stencil-el-${idx + 1}`,
        type,
        x,
        y,
        width,
        height,
        angle,
        strokeColor: typeof raw.strokeColor === 'string' ? raw.strokeColor : '#1e1e1e',
        backgroundColor: typeof raw.backgroundColor === 'string' ? raw.backgroundColor : 'transparent',
        fillStyle: typeof raw.fillStyle === 'string' ? raw.fillStyle : 'solid',
        strokeWidth: typeof raw.strokeWidth === 'number' && isFinite(raw.strokeWidth) ? raw.strokeWidth : 2,
        strokeStyle: typeof raw.strokeStyle === 'string' ? raw.strokeStyle : 'solid',
        roughness: typeof raw.roughness === 'number' && isFinite(raw.roughness) ? raw.roughness : 1,
        opacity: typeof raw.opacity === 'number' && isFinite(raw.opacity) ? raw.opacity : 100,
        groupIds,
        frameId: typeof raw.frameId === 'string' ? raw.frameId : null,
        roundness,
        seed: typeof raw.seed === 'number' && isFinite(raw.seed) ? raw.seed : Math.floor(Math.random() * 1_000_000) + 1,
        version: typeof raw.version === 'number' && isFinite(raw.version) ? raw.version : 1,
        versionNonce:
          typeof raw.versionNonce === 'number' && isFinite(raw.versionNonce)
            ? raw.versionNonce
            : Math.floor(Math.random() * 1_000_000) + 1,
        isDeleted: false,
        locked: false,
        boundElements,
        updated: typeof raw.updated === 'number' ? raw.updated : Date.now(),
        link: sanitizeLibraryLink(raw.link),
        customData: raw.customData && typeof raw.customData === 'object' ? raw.customData : undefined,
      };

      if (type === 'text') {
        const textVal = typeof raw.text === 'string' ? raw.text : '';
        base.text = textVal;
        base.originalText = typeof raw.originalText === 'string' ? raw.originalText : textVal;
        base.fontSize = typeof raw.fontSize === 'number' && isFinite(raw.fontSize) ? raw.fontSize : 20;
        base.fontFamily = typeof raw.fontFamily === 'number' ? raw.fontFamily : 1;
        base.textAlign = typeof raw.textAlign === 'string' ? raw.textAlign : 'left';
        base.verticalAlign = typeof raw.verticalAlign === 'string' ? raw.verticalAlign : 'top';
        base.containerId =
          typeof raw.containerId === 'string' && raw.containerId.length > 0 ? raw.containerId : null;
        base.autoResize = typeof raw.autoResize === 'boolean' ? raw.autoResize : true;
        base.lineHeight = typeof raw.lineHeight === 'number' && isFinite(raw.lineHeight) ? raw.lineHeight : 1.25;
      } else {
        delete base.containerId;
      }

      if (type === 'line' || type === 'arrow' || type === 'freedraw') {
        base.points =
          Array.isArray(raw.points) && raw.points.length > 0
            ? raw.points
            : [
                [0, 0],
                [width, height],
              ];
        base.lastCommittedPoint = raw.lastCommittedPoint ?? null;
        base.startBinding = raw.startBinding && typeof raw.startBinding === 'object' ? raw.startBinding : null;
        base.endBinding = raw.endBinding && typeof raw.endBinding === 'object' ? raw.endBinding : null;
        base.startArrowhead = raw.startArrowhead ?? null;
        base.endArrowhead = raw.endArrowhead !== undefined ? raw.endArrowhead : type === 'arrow' ? 'arrow' : null;
        base.elbowed = typeof raw.elbowed === 'boolean' ? raw.elbowed : false;
      }

      return base;
    });

  let maybeRestore: unknown;
  try {
    maybeRestore = (
      ExcalidrawPkg as unknown as {
        restoreElements?: (
          elements: readonly Record<string, unknown>[],
          localElements: null,
          opts?: { repairBindings?: boolean }
        ) => Record<string, unknown>[];
      }
    ).restoreElements;
  } catch {
    maybeRestore = undefined;
  }

  if (typeof maybeRestore === 'function') {
    try {
      const restored = (
        maybeRestore as (
          elements: readonly Record<string, unknown>[],
          localElements: null,
          opts?: { repairBindings?: boolean }
        ) => Record<string, unknown>[]
      )(preNormalized, null, { repairBindings: true });
      if (Array.isArray(restored) && restored.length === preNormalized.length) {
        return restored.map((rawRestoredEl, idx) => {
          const restoredEl = stripForbiddenKeys(rawRestoredEl);
          const pre = preNormalized[idx];
          const merged: Record<string, unknown> = {
            ...pre,
            ...restoredEl,
            locked: false,
            isDeleted: false,
            angle:
              typeof restoredEl.angle === 'number' && isFinite(restoredEl.angle)
                ? restoredEl.angle
                : (pre.angle as number),
            roundness: restoredEl.roundness !== undefined ? restoredEl.roundness : pre.roundness,
          };
          if (merged.type !== 'text' && typeof merged.containerId !== 'string') {
            delete merged.containerId;
          }
          if ('link' in merged) {
            merged.link = sanitizeLibraryLink(merged.link);
          }
          return merged;
        });
      }
    } catch {
      // Fall back to deterministic preNormalized elements if restoreElements fails in a test mock
    }
  }

  return preNormalized;
}

export interface PreparedStencilInsertion {
  elements: Record<string, unknown>[];
  selectedElementIds: Record<string, true>;
  selectedGroupIds: Record<string, boolean>;
}

/**
 * Clones, normalizes, unlocks, re-IDs, and centers stencil elements at the given viewport center
 * for immediate canvas dragging and manipulation.
 */
export function prepareStencilElementsForInsert(
  rawElements: readonly Record<string, unknown>[],
  targetCenter: ViewportCenterScene,
  offsetStep = 0
): PreparedStencilInsertion {
  const normalized = normalizeStencilElements(rawElements);
  if (normalized.length === 0) {
    return { elements: [], selectedElementIds: {}, selectedGroupIds: {} };
  }

  const bbox = computeElementsBoundingBox(normalized);
  const dx = targetCenter.x - bbox.width / 2 - bbox.minX + offsetStep;
  const dy = targetCenter.y - bbox.height / 2 - bbox.minY + offsetStep;

  const idMap = new Map<string, string>();
  const nowSlug = Date.now().toString(36);
  for (const el of normalized) {
    const rawId = typeof el.id === 'string' ? el.id : '';
    if (rawId) {
      idMap.set(rawId, `${rawId}-${nowSlug}-${Math.random().toString(36).slice(2, 7)}`);
    }
  }

  const groupMap = new Map<string, string>();
  const groupCounts = new Map<string, number>();
  const selectedElementIds: Record<string, true> = {};

  const elements = normalized.map((unsafeEl) => {
    const el = stripForbiddenKeys(unsafeEl);
    const oldId = typeof el.id === 'string' ? el.id : '';
    const newId =
      (oldId && idMap.get(oldId)) || `stencil-${nowSlug}-${Math.random().toString(36).slice(2, 7)}`;

    const oldGroups = Array.isArray(el.groupIds) ? (el.groupIds as string[]) : [];
    const newGroups = oldGroups.map((gid) => {
      let mapped = groupMap.get(gid);
      if (!mapped) {
        mapped = `grp-${nowSlug}-${Math.random().toString(36).slice(2, 7)}`;
        groupMap.set(gid, mapped);
      }
      groupCounts.set(mapped, (groupCounts.get(mapped) ?? 0) + 1);
      return mapped;
    });

    const boundElements = Array.isArray(el.boundElements)
      ? (el.boundElements as Array<{ id: string; type: string }>).map((b) => ({
          ...b,
          id: idMap.get(b.id) || b.id,
        }))
      : el.boundElements ?? null;

    const startBinding =
      el.startBinding && typeof el.startBinding === 'object'
        ? {
            ...(el.startBinding as Record<string, unknown>),
            elementId:
              typeof (el.startBinding as { elementId?: string }).elementId === 'string'
                ? idMap.get((el.startBinding as { elementId: string }).elementId) ||
                  (el.startBinding as { elementId: string }).elementId
                : (el.startBinding as { elementId?: unknown }).elementId,
          }
        : el.startBinding;

    const endBinding =
      el.endBinding && typeof el.endBinding === 'object'
        ? {
            ...(el.endBinding as Record<string, unknown>),
            elementId:
              typeof (el.endBinding as { elementId?: string }).elementId === 'string'
                ? idMap.get((el.endBinding as { elementId: string }).elementId) ||
                  (el.endBinding as { elementId: string }).elementId
                : (el.endBinding as { elementId?: unknown }).elementId,
          }
        : el.endBinding;

    const mappedContainerId =
      typeof el.containerId === 'string' && el.containerId.length > 0
        ? idMap.get(el.containerId) || el.containerId
        : null;

    const isBoundText = el.type === 'text' && typeof mappedContainerId === 'string' && mappedContainerId.length > 0;
    if (!isBoundText) {
      selectedElementIds[newId] = true;
    }

    const cloned: Record<string, unknown> = {
      ...el,
      id: newId,
      x: (typeof el.x === 'number' && isFinite(el.x) ? el.x : bbox.minX) + dx,
      y: (typeof el.y === 'number' && isFinite(el.y) ? el.y : bbox.minY) + dy,
      groupIds: newGroups,
      boundElements,
      frameId: typeof el.frameId === 'string' ? idMap.get(el.frameId) || null : null,
      locked: false,
      isDeleted: false,
      angle: typeof el.angle === 'number' && isFinite(el.angle) ? el.angle : 0,
      roundness: el.roundness !== undefined ? el.roundness : null,
      seed: Math.floor(Math.random() * 1_000_000) + 1,
      version: 1,
      versionNonce: Math.floor(Math.random() * 1_000_000) + 1,
      updated: Date.now(),
    };

    if (el.type === 'text') {
      cloned.containerId = mappedContainerId;
    } else {
      delete cloned.containerId;
    }

    if (startBinding !== undefined) cloned.startBinding = startBinding;
    if (endBinding !== undefined) cloned.endBinding = endBinding;

    return cloned;
  });

  if (Object.keys(selectedElementIds).length === 0 && elements.length > 0) {
    selectedElementIds[elements[0].id as string] = true;
  }

  const selectedGroupIds: Record<string, boolean> = {};
  for (const [groupId, count] of groupCounts.entries()) {
    if (count >= 2) {
      selectedGroupIds[groupId] = true;
    }
  }

  return {
    elements,
    selectedElementIds,
    selectedGroupIds,
  };
}

type Skeleton = Record<string, unknown>;
interface CuratedDef { id: string; name: string; category: string; skeleton: Skeleton[] }

const box = (
  id: string,
  label: string,
  bg: string,
  shape: 'rectangle' | 'diamond' | 'ellipse',
  width = 160,
  height = 80,
  x = 0,
  y = 0,
  fontSize = 16
): Skeleton => {
  const roundness = shape === 'rectangle' ? { type: 3 } : shape === 'diamond' ? { type: 2 } : null;
  return {
    type: shape,
    id,
    x,
    y,
    width,
    height,
    backgroundColor: bg,
    fillStyle: 'solid',
    strokeColor: '#1e1e1e',
    roundness,
    label: { text: label, fontSize },
  };
};

/** Pure data (no Excalidraw runtime) so it is cheap to import and trivially testable. */
export const CURATED_STENCIL_DEFS: CuratedDef[] = [
  // Software Architecture — Ready-Made Composite Diagrams & Components
  {
    id: 'notepadxx-arch-3tier',
    category: 'Software Architecture',
    name: '[Software Architecture] 3-Tier Architecture Diagram',
    skeleton: [
      box('client_tier', 'Client Tier\n(Web / Mobile)', '#a5d8ff', 'rectangle', 140, 75, 0, 0, 14),
      box('app_tier', 'Application Tier\n(REST API / Svc)', '#d0bfff', 'rectangle', 150, 75, 180, 0, 14),
      box('db_tier', 'Data Tier\n(Database)', '#ffd8a8', 'ellipse', 140, 75, 370, 0, 14),
    ],
  },
  {
    id: 'notepadxx-arch-microservices',
    category: 'Software Architecture',
    name: '[Software Architecture] Microservices Architecture',
    skeleton: [
      box('gw', 'API Gateway', '#d0bfff', 'rectangle', 120, 110, 0, 0, 14),
      box('ms1', 'User Service', '#a5d8ff', 'rectangle', 130, 50, 160, 0, 13),
      box('ms2', 'Order Service', '#b2f2bb', 'rectangle', 130, 50, 160, 60, 13),
      box('cache', 'Shared Cache / DB', '#ffd8a8', 'ellipse', 150, 70, 330, 20, 13),
    ],
  },
  {
    id: 'notepadxx-arch-client-server',
    category: 'Software Architecture',
    name: '[Software Architecture] Client & Server Pair',
    skeleton: [
      box('cl', 'Client', '#a5d8ff', 'rectangle', 120, 70, 0, 0),
      box('sv', 'Server', '#d0bfff', 'rectangle', 120, 70, 160, 0),
    ],
  },
  {
    id: 'notepadxx-arch-service',
    category: 'Software Architecture',
    name: '[Software Architecture] Service Block',
    skeleton: [box('s', 'Service', '#d0bfff', 'rectangle', 160, 90)],
  },
  {
    id: 'notepadxx-arch-database',
    category: 'Software Architecture',
    name: '[Software Architecture] Database Cylinder',
    skeleton: [box('db', 'Database', '#ffd8a8', 'ellipse', 150, 100)],
  },
  {
    id: 'notepadxx-arch-cloud',
    category: 'Software Architecture',
    name: '[Software Architecture] Cloud Node',
    skeleton: [box('c', 'Cloud', '#e7f5ff', 'ellipse', 220, 120)],
  },
  {
    id: 'notepadxx-arch-message-queue',
    category: 'Software Architecture',
    name: '[Software Architecture] Message Queue / Event Bus',
    skeleton: [
      box('mq_broker', 'Message Broker\n(Kafka / RabbitMQ)', '#eebefa', 'rectangle', 170, 75, 0, 0, 13),
      box('mq_pub', 'Publisher', '#a5d8ff', 'rectangle', 120, 50, -150, 12, 13),
      box('mq_sub', 'Subscriber', '#b2f2bb', 'rectangle', 120, 50, 200, 12, 13),
    ],
  },
  {
    id: 'notepadxx-arch-cache',
    category: 'Software Architecture',
    name: '[Software Architecture] In-Memory Cache',
    skeleton: [
      box('cache_node', 'In-Memory Cache\n(Redis / Memcached)', '#ffec99', 'rectangle', 180, 80, 0, 0, 13),
    ],
  },
  {
    id: 'notepadxx-arch-api-gateway',
    category: 'Software Architecture',
    name: '[Software Architecture] API Gateway Architecture',
    skeleton: [
      box('gw_client', '[Client]\nWeb / Mobile', '#a5d8ff', 'rectangle', 140, 70, 0, 35, 13),
      box('gw_core', '[API Gateway]\nReverse Proxy & Auth\nRate Limiting', '#d0bfff', 'rectangle', 180, 120, 200, 10, 13),
      box('gw_auth', '[Auth Service]\nJWT / OAuth2', '#ffec99', 'rectangle', 180, 55, 200, 160, 13),
      box('gw_orders', '[Orders API]\nMicroservice', '#b2f2bb', 'rectangle', 150, 55, 440, 10, 13),
      box('gw_users', '[Users API]\nMicroservice', '#b2f2bb', 'rectangle', 150, 55, 440, 75, 13),
      box('gw_db', '[Primary DB]\nShared Data Store', '#ffd8a8', 'ellipse', 130, 75, 640, 35, 13),
    ],
  },

  // Flowchart — Process & Decision Patterns
  {
    id: 'notepadxx-flow-process-pattern',
    category: 'Flowchart',
    name: '[Flowchart] Process Task Pattern',
    skeleton: [
      box('f_start', 'Start', '#b2f2bb', 'ellipse', 110, 55, 0, 18, 14),
      box('f_step', 'Process Task', '#a5d8ff', 'rectangle', 130, 65, 140, 13, 14),
      box('f_dec', 'Is Valid?', '#ffec99', 'diamond', 130, 90, 300, 0, 13),
      box('f_end', 'Complete', '#ffc9c9', 'ellipse', 110, 55, 460, 18, 14),
    ],
  },
  { id: 'notepadxx-flow-process', category: 'Flowchart', name: '[Flowchart] Process Block', skeleton: [box('p', 'Process', '#a5d8ff', 'rectangle')] },
  { id: 'notepadxx-flow-decision', category: 'Flowchart', name: '[Flowchart] Decision Diamond', skeleton: [box('d', 'Decision?', '#ffec99', 'diamond', 180, 110)] },
  { id: 'notepadxx-flow-terminator', category: 'Flowchart', name: '[Flowchart] Start / End Node', skeleton: [box('t', 'Start / End', '#b2f2bb', 'ellipse', 160, 70)] },
  {
    id: 'notepadxx-flow-input-output',
    category: 'Flowchart',
    name: '[Flowchart] Input / Output Data',
    skeleton: [
      box('flow_io', 'Input / Output Data', '#d0bfff', 'rectangle', 170, 75, 0, 0, 14),
    ],
  },
  {
    id: 'notepadxx-flow-subprocess',
    category: 'Flowchart',
    name: '[Flowchart] Subprocess Rails',
    skeleton: [
      box('flow_subp', 'Predefined Subprocess\n[[ Task Rails ]]', '#e7f5ff', 'rectangle', 190, 80, 0, 0, 13),
    ],
  },

  // Database — Schema & Entity Stencils
  {
    id: 'notepadxx-data-entity-table',
    category: 'Database',
    name: '[Database] Entity Table (users)',
    skeleton: [
      box('tbl_hdr', 'users (Table)', '#4dabf7', 'rectangle', 180, 32, 0, 0, 14),
      box('tbl_body', '+ id: UUID (PK)\n+ email: string\n+ username: string\n+ created_at: date', '#ffffff', 'rectangle', 180, 90, 0, 32, 12),
    ],
  },
  {
    id: 'notepadxx-data-table-pair',
    category: 'Database',
    name: '[Database] Relational Table Pair',
    skeleton: [
      box('tbl_parent_hdr', 'customers (Table)', '#4dabf7', 'rectangle', 180, 32, 0, 0, 13),
      box('tbl_parent_body', '+ id: UUID (PK)\n+ name: string\n+ email: string', '#ffffff', 'rectangle', 180, 70, 0, 32, 12),
      box('tbl_child_hdr', 'orders (Table)', '#339af0', 'rectangle', 180, 32, 220, 0, 13),
      box('tbl_child_body', '+ id: UUID (PK)\n+ customer_id: UUID (FK)\n+ total: decimal', '#ffffff', 'rectangle', 180, 70, 220, 32, 12),
    ],
  },
  {
    id: 'notepadxx-data-nosql-store',
    category: 'Database',
    name: '[Database] NoSQL Document Store',
    skeleton: [
      box('nosql_hdr', 'documents (Collection)', '#51cf66', 'rectangle', 190, 32, 0, 0, 13),
      box('nosql_body', '{\n  "_id": "ObjectId (PK)",\n  "userId": "UUID (FK)",\n  "title": "string",\n  "payload": { ... }\n}', '#ffffff', 'rectangle', 190, 85, 0, 32, 11),
    ],
  },
  {
    id: 'notepadxx-data-pipeline-etl',
    category: 'Database',
    name: '[Database] Data Pipeline ETL',
    skeleton: [
      box('etl_extract', 'Extract\n(Raw Ingestion)', '#a5d8ff', 'rectangle', 130, 65, 0, 0, 13),
      box('etl_transform', 'Transform\n(Batch / Stream)', '#ffec99', 'rectangle', 140, 65, 160, 0, 13),
      box('etl_load', 'Load\n(Warehouse / Lake)', '#b2f2bb', 'rectangle', 140, 65, 330, 0, 13),
    ],
  },

  // UI Wireframe — Interface Components
  {
    id: 'notepadxx-ui-window',
    category: 'UI Wireframe',
    name: '[UI Wireframe] Browser Window Frame',
    skeleton: [
      { type: 'rectangle', id: 'w', x: 0, y: 0, width: 280, height: 200, backgroundColor: '#ffffff', fillStyle: 'solid', strokeColor: '#1e1e1e', roundness: { type: 3 } },
      { type: 'rectangle', id: 'wb', x: 0, y: 0, width: 280, height: 32, backgroundColor: '#e9ecef', fillStyle: 'solid', strokeColor: '#1e1e1e', roundness: { type: 3 } },
    ],
  },
  { id: 'notepadxx-ui-button', category: 'UI Wireframe', name: '[UI Wireframe] UI Button', skeleton: [box('b', 'Button', '#4dabf7', 'rectangle', 120, 44)] },
  { id: 'notepadxx-ui-input', category: 'UI Wireframe', name: '[UI Wireframe] UI Input Field', skeleton: [box('i', 'Input', '#ffffff', 'rectangle', 200, 44)] },
  { id: 'notepadxx-ui-card', category: 'UI Wireframe', name: '[UI Wireframe] UI Card Container', skeleton: [box('cd', 'Card', '#f8f9fa', 'rectangle', 200, 140)] },
  {
    id: 'notepadxx-ui-mobile-frame',
    category: 'UI Wireframe',
    name: '[UI Wireframe] Mobile Device Frame',
    skeleton: [
      box('mob_bezel', '', '#f8f9fa', 'rectangle', 200, 340, 0, 0),
      box('mob_notch', '9:41', '#e9ecef', 'rectangle', 200, 28, 0, 0, 11),
      box('mob_home', '', '#dee2e6', 'rectangle', 70, 6, 65, 324),
    ],
  },
  {
    id: 'notepadxx-ui-modal-dialog',
    category: 'UI Wireframe',
    name: '[UI Wireframe] Modal Dialog Overlay',
    skeleton: [
      box('modal_bg', '', 'rgba(0,0,0,0.2)', 'rectangle', 320, 220, 0, 0),
      box('modal_card', 'Confirm Action\n\nAre you sure you want to proceed?', '#ffffff', 'rectangle', 260, 140, 30, 40, 13),
      box('modal_btn_cancel', 'Cancel', '#e9ecef', 'rectangle', 70, 30, 120, 135, 11),
      box('modal_btn_confirm', 'Confirm', '#4dabf7', 'rectangle', 70, 30, 200, 135, 11),
    ],
  },
  {
    id: 'notepadxx-ui-navbar',
    category: 'UI Wireframe',
    name: '[UI Wireframe] App Navigation Bar',
    skeleton: [
      box('nav_bar', 'Logo / Brand       Dashboard   Projects   Settings', '#f8f9fa', 'rectangle', 360, 44, 0, 0, 13),
    ],
  },
];

export const CURATED_STENCIL_IDS = new Set(CURATED_STENCIL_DEFS.map((d) => d.id));
export const STARTER_STENCILS: readonly CuratedDef[] = CURATED_STENCIL_DEFS;

export function isCuratedStarterItem(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const rec = item as { id?: string; tier?: string; source?: string };
  if (rec.tier === 'starter' || rec.source === 'starter') return true;
  if (rec.tier === 'imported' || rec.source === 'imported') return false;
  const id = rec.id || '';
  return id.startsWith('notepadxx-') || CURATED_STENCIL_IDS.has(id);
}

export function isProtectedLibraryItem(item: unknown): boolean {
  return isCuratedStarterItem(item);
}

export const EXCALIDRAW_FAVORITES_KEY = 'excalidraw_favorite_ids';
export const LOCAL_STORAGE_FAVORITES_KEY = 'notepadxx_excalidraw_favorites';

let memoryFavorites: Set<string> | undefined;

function initMemoryFavoritesFromLocalStorage(): Set<string> {
  if (memoryFavorites !== undefined) {
    return memoryFavorites;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_FAVORITES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryFavorites = new Set(
            parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
          );
          return memoryFavorites;
        }
      }
    } catch {
      // ignore JSON or localStorage read error
    }
  }
  memoryFavorites = new Set<string>();
  return memoryFavorites;
}

export function getFavoriteItemIdsSync(): Set<string> {
  if (memoryFavorites === undefined) {
    initMemoryFavoritesFromLocalStorage();
  }
  return new Set(memoryFavorites);
}

export function isItemFavorite(id: string): boolean {
  if (!id || typeof id !== 'string') return false;
  if (memoryFavorites === undefined) {
    initMemoryFavoritesFromLocalStorage();
  }
  return memoryFavorites!.has(id);
}

export async function loadFavoriteItemIds(): Promise<Set<string>> {
  if (storeOverride?.getFavorites) {
    try {
      const ids = await storeOverride.getFavorites();
      if (Array.isArray(ids)) {
        memoryFavorites = new Set(ids.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())));
        return new Set(memoryFavorites);
      }
    } catch (err) {
      console.warn('[excalidraw-library] storeOverride.getFavorites failed:', err);
    }
  }

  if (typeof indexedDB !== 'undefined' && !storeOverride) {
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) {
          database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' });
        },
      });
      try {
        const record = await db.get(LIBRARY_STORE, EXCALIDRAW_FAVORITES_KEY);
        if (record && Array.isArray(record.value)) {
          const stringIds = record.value.filter((id: unknown): id is string => typeof id === 'string' && Boolean((id as string).trim()));
          const loaded: Set<string> = new Set<string>(stringIds);
          memoryFavorites = loaded;
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(LOCAL_STORAGE_FAVORITES_KEY, JSON.stringify(Array.from(loaded)));
            } catch {
              // ignore
            }
          }
          return new Set(memoryFavorites);
        }
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn('[excalidraw-library] IndexedDB unavailable for favorites, falling back:', err);
    }
  }

  if (memoryFavorites !== undefined) {
    return new Set(memoryFavorites);
  }

  return initMemoryFavoritesFromLocalStorage();
}

export async function saveFavoriteItemIds(ids: Set<string> | string[]): Promise<void> {
  const arrayIds = Array.from(ids).filter((id): id is string => typeof id === 'string' && Boolean(id.trim()));
  const setIds = new Set(arrayIds);
  memoryFavorites = setIds;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_STORAGE_FAVORITES_KEY, JSON.stringify(arrayIds));
    } catch {
      // ignore
    }
  }

  if (storeOverride?.putFavorites) {
    try {
      await storeOverride.putFavorites(arrayIds);
    } catch (err) {
      console.warn('[excalidraw-library] storeOverride.putFavorites failed:', err);
    }
  }

  if (typeof indexedDB !== 'undefined' && !storeOverride) {
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) {
          database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' });
        },
      });
      try {
        await db.put(LIBRARY_STORE, {
          key: EXCALIDRAW_FAVORITES_KEY,
          value: arrayIds,
          updatedAt: Date.now(),
        });
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn('[excalidraw-library] Failed to persist favorites to IndexedDB:', err);
    }
  }
}

export async function toggleFavoriteItem(id: string): Promise<boolean> {
  if (!id || typeof id !== 'string') return false;
  const favorites = await loadFavoriteItemIds();
  let isFav: boolean;
  if (favorites.has(id)) {
    favorites.delete(id);
    isFav = false;
  } else {
    favorites.add(id);
    isFav = true;
  }
  await saveFavoriteItemIds(favorites);
  return isFav;
}

export const EXCALIDRAW_HIDDEN_STARTERS_KEY = 'notepadxx_hidden_starter_stencils';
export const LOCAL_STORAGE_HIDDEN_STARTERS_KEY = 'notepadxx_hidden_starter_stencils';

let memoryHiddenStarters: Set<string> | undefined;

function initMemoryHiddenStartersFromLocalStorage(): Set<string> {
  if (memoryHiddenStarters !== undefined) {
    return memoryHiddenStarters;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_HIDDEN_STARTERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          memoryHiddenStarters = new Set(
            parsed.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
          );
          return memoryHiddenStarters;
        }
      }
    } catch {
      // ignore JSON or localStorage read error
    }
  }
  memoryHiddenStarters = new Set<string>();
  return memoryHiddenStarters;
}

export function getHiddenStarterItemIdsSync(): Set<string> {
  if (memoryHiddenStarters === undefined) {
    initMemoryHiddenStartersFromLocalStorage();
  }
  return new Set(memoryHiddenStarters);
}

export async function getHiddenStarterItemIds(): Promise<Set<string>> {
  if (storeOverride?.getHiddenStarters) {
    try {
      const ids = await storeOverride.getHiddenStarters();
      if (Array.isArray(ids)) {
        memoryHiddenStarters = new Set(
          ids.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
        );
        return new Set(memoryHiddenStarters);
      }
    } catch (err) {
      console.warn('[excalidraw-library] storeOverride.getHiddenStarters failed:', err);
    }
  }

  if (typeof indexedDB !== 'undefined' && !storeOverride) {
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) {
          database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' });
        },
      });
      try {
        const record = await db.get(LIBRARY_STORE, EXCALIDRAW_HIDDEN_STARTERS_KEY);
        if (record && Array.isArray(record.value)) {
          const stringIds = record.value.filter(
            (id: unknown): id is string => typeof id === 'string' && Boolean((id as string).trim())
          );
          const loaded: Set<string> = new Set<string>(stringIds);
          memoryHiddenStarters = loaded;
          if (typeof localStorage !== 'undefined') {
            try {
              localStorage.setItem(LOCAL_STORAGE_HIDDEN_STARTERS_KEY, JSON.stringify(Array.from(loaded)));
            } catch {
              // ignore
            }
          }
          return new Set(memoryHiddenStarters);
        }
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn('[excalidraw-library] IndexedDB unavailable for hidden starters, falling back:', err);
    }
  }

  if (memoryHiddenStarters !== undefined) {
    return new Set(memoryHiddenStarters);
  }

  return initMemoryHiddenStartersFromLocalStorage();
}

export async function saveHiddenStarterItemIds(ids: Set<string> | string[]): Promise<void> {
  const arrayIds = Array.from(ids).filter((id): id is string => typeof id === 'string' && Boolean(id.trim()));
  const setIds = new Set(arrayIds);
  memoryHiddenStarters = setIds;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_STORAGE_HIDDEN_STARTERS_KEY, JSON.stringify(arrayIds));
    } catch {
      // ignore
    }
  }

  if (storeOverride?.putHiddenStarters) {
    try {
      await storeOverride.putHiddenStarters(arrayIds);
    } catch (err) {
      console.warn('[excalidraw-library] storeOverride.putHiddenStarters failed:', err);
    }
  }

  if (typeof indexedDB !== 'undefined' && !storeOverride) {
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) {
          database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' });
        },
      });
      try {
        await db.put(LIBRARY_STORE, {
          key: EXCALIDRAW_HIDDEN_STARTERS_KEY,
          value: arrayIds,
          updatedAt: Date.now(),
        });
      } finally {
        db.close();
      }
    } catch (err) {
      console.warn('[excalidraw-library] Failed to persist hidden starters to IndexedDB:', err);
    }
  }
}

export async function hideStarterStencil(id: string): Promise<void> {
  if (!id || typeof id !== 'string') return;
  const hidden = await getHiddenStarterItemIds();
  hidden.add(id);
  await saveHiddenStarterItemIds(hidden);
}

export async function unhideStarterStencil(id: string): Promise<void> {
  if (!id || typeof id !== 'string') return;
  const hidden = await getHiddenStarterItemIds();
  if (hidden.has(id)) {
    hidden.delete(id);
    await saveHiddenStarterItemIds(hidden);
  }
}

export async function resetStarterStencils(): Promise<void> {
  await saveHiddenStarterItemIds([]);
}

let memoryItems: LibraryItems | undefined;
let storeOverride: LibraryStore | null = null;
let pendingImportCategory: string | null = null;
export const itemCategoryRegistry = new Map<string, { category: string; displayName: string; tier: StencilTier }>();

export function setPendingImportCategory(category: string | null): void {
  pendingImportCategory = category ? stripCategoryBrackets(category.trim()) : null;
}

export function getPendingImportCategory(): string | null {
  return pendingImportCategory;
}

export function setLibraryStoreForTesting(store: LibraryStore | null): void {
  storeOverride = store;
  memoryItems = undefined;
  memoryFavorites = undefined;
  memoryHiddenStarters = undefined;
  pendingImportCategory = null;
  cachedMarketplaceCatalog = null;
  itemCategoryRegistry.clear();
}

/**
 * Computes a deterministic structural fingerprint for a library item's elements
 * so identical stencils are never duplicated even if Excalidraw assigns a new item ID.
 */
export function fingerprintLibraryItem(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const rec = item as { id?: string; name?: string; elements?: unknown[] };
  if (!Array.isArray(rec.elements) || rec.elements.length === 0) {
    return rec.id || rec.name || '';
  }
  const parts = rec.elements.map((el) => {
    if (!el || typeof el !== 'object') return '';
    const e = el as {
      type?: string;
      width?: number;
      height?: number;
      backgroundColor?: string;
      strokeColor?: string;
      text?: string;
      label?: { text?: string };
    };
    const labelText = (e.text || e.label?.text || '').trim().toLowerCase();
    return `${e.type || 'shape'}:${Math.round(e.width || 0)}x${Math.round(e.height || 0)}:${e.backgroundColor || ''}:${labelText}`;
  });
  return parts.join('|');
}

const PRESERVED_ACRONYMS = new Set(['AWS', 'GCP', 'UI', 'UX', 'API', 'SQL', 'ERD', 'AI', 'ML', 'K8S']);

/**
 * Strips leading and trailing brackets ('[', ']') and surrounding whitespace.
 * Handles nested/multiple brackets, e.g. "[[Community Stencils]]" -> "Community Stencils".
 */
export function stripCategoryBrackets(input: string): string {
  if (typeof input !== 'string') return '';
  let res = input.trim();
  while (res.startsWith('[') || res.endsWith(']')) {
    res = res.replace(/^\[+/, '').replace(/\]+$/, '').trim();
  }
  return res;
}

/**
 * Normalizes category strings for matching/comparison.
 * Strips tier prefixes (e.g. ^(imported|starter|favorites):), strips leading/trailing brackets,
 * converts to lower-case, and collapses non-alphanumeric chars to hyphens.
 * Returns empty string if input is empty or contains no alphanumeric characters.
 */
export function normalizeCategoryMatchKey(input: string): string {
  if (typeof input !== 'string') return '';
  let val = input.trim().replace(/^(imported|starter|favorites):/i, '');
  val = stripCategoryBrackets(val);
  val = val.replace(/^(imported|starter|favorites):/i, '');
  val = stripCategoryBrackets(val);
  return val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Converts a URL path, library slug, or `.excalidrawlib` filename into a clean category name.
 * Examples:
 * - "https://libraries.excalidraw.com/libraries/youritjang/software-architecture.excalidrawlib" -> "Software Architecture"
 * - "aws-architecture-icons.excalidrawlib" -> "AWS Architecture Icons"
 * - "stick-figures.excalidrawlib" -> "Stick Figures"
 */
export function deriveCategoryFromLibrarySource(sourceNameOrUrl: string): string {
  const raw = (sourceNameOrUrl || '').trim();
  if (!raw) return 'Community Library';

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // ignore malformed URI encoding
  }

  // Strip query string and hash
  const withoutQueryOrHash = decoded.split(/[?#]/)[0];
  // Extract basename
  const filePart = withoutQueryOrHash.split('/').filter(Boolean).pop() || decoded;
  // Strip .excalidrawlib, .excalidraw, .json
  const stem = filePart.replace(/\.(excalidrawlib|excalidraw|json)$/i, '').trim();

  // Strip category brackets if any
  const withoutBrackets = stripCategoryBrackets(stem);

  // Replace hyphens, underscores, dots, and multiple spaces with a single space
  const cleaned = withoutBrackets
    .replace(/[-_.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return 'Community Library';

  const result = cleaned
    .split(' ')
    .map((w) => {
      const upper = w.toUpperCase();
      if (PRESERVED_ACRONYMS.has(upper)) return upper;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');

  return stripCategoryBrackets(result);
}

function normalizeCategoryLabel(rawCategory: string): string {
  const trimmed = stripCategoryBrackets(rawCategory.trim());
  if (/^architecture$/i.test(trimmed) || /^software\s+architecture$/i.test(trimmed)) {
    return 'Software Architecture';
  }
  if (/^aws$/i.test(trimmed) || /^amazon\s+web\s+services$/i.test(trimmed)) {
    return 'AWS';
  }
  if (/^flowchart$/i.test(trimmed)) {
    return 'Flowchart';
  }
  if (/^database$/i.test(trimmed)) {
    return 'Database';
  }
  if (/^ui(\s+wireframe)?$/i.test(trimmed) || /^wireframe$/i.test(trimmed)) {
    return 'UI Wireframe';
  }
  return trimmed;
}

/**
 * Extracts or infers the category and clean display name for any Excalidraw library item.
 * Strictly enforces two tiers: Starter (Tier 1) only gets built-in categories;
 * Imported (Tier 2) NEVER keyword-guesses into built-in categories.
 */
export function resolveLibraryItemCategoryAndName(
  item: unknown,
  fallbackCategory?: string | null
): { category: string; displayName: string; fullName: string; tier: StencilTier } {
  const rec = (item && typeof item === 'object' ? item : {}) as {
    id?: string;
    name?: string;
    category?: string;
    tier?: StencilTier;
    elements?: Array<{ text?: string; label?: { text?: string } }>;
  };

  const isStarter = isCuratedStarterItem(rec);
  const tier: StencilTier = isStarter ? 'starter' : 'imported';
  const fp = fingerprintLibraryItem(rec);
  const rawName = (rec.name || '').trim();

  // Extract readable label from elements if item.name is missing
  const elementTexts = Array.isArray(rec.elements)
    ? rec.elements
        .map((e) => (e?.text || e?.label?.text || '').trim().replace(/\s+/g, ' '))
        .filter(Boolean)
    : [];
  const fallbackLabel =
    elementTexts.length > 0 ? elementTexts.slice(0, 2).join(' / ').slice(0, 42) : 'Stencil Item';

  // 1. Curated Starter Item (Tier 1)
  if (isStarter) {
    const starterDef = CURATED_STENCIL_DEFS.find((d) => d.id === rec.id);
    const bracketMatch = rawName.match(/^\[+([^\]]+)\]+\s*(.+)$/);
    const rawCategory = starterDef?.category || (bracketMatch ? normalizeCategoryLabel(bracketMatch[1]) : (rec.category ? normalizeCategoryLabel(rec.category) : 'Software Architecture'));
    const category = stripCategoryBrackets(rawCategory);
    const displayName = bracketMatch ? bracketMatch[2].replace(/^\]+\s*/, '').trim() : (rawName || starterDef?.name?.replace(/^\[[^\]]+\]\s*/, '') || fallbackLabel);
    const fullName = `[${category}] ${displayName}`;
    if (rec.id) itemCategoryRegistry.set(rec.id, { category, displayName, tier });
    if (fp) itemCategoryRegistry.set(fp, { category, displayName, tier });
    return { category, displayName, fullName, tier };
  }

  // 2. Imported Item (Tier 2): Check explicit "[Category] Name" prefix
  const bracketMatch = rawName.match(/^\[+([^\]]+)\]+\s*(.+)$/);
  if (bracketMatch) {
    const rawCategory = bracketMatch[1].trim() || 'Community Stencils';
    const category = stripCategoryBrackets(rawCategory) || 'Community Stencils';
    const displayName = bracketMatch[2].replace(/^\]+\s*/, '').trim();
    const fullName = `[${category}] ${displayName}`;
    if (rec.id) itemCategoryRegistry.set(rec.id, { category, displayName, tier });
    if (fp) itemCategoryRegistry.set(fp, { category, displayName, tier });
    return { category, displayName, fullName, tier };
  }

  // Check explicit item.category property or registry
  const registered =
    (rec.id ? itemCategoryRegistry.get(rec.id) : undefined) ??
    (fp ? itemCategoryRegistry.get(fp) : undefined);
  const rawExplicitCategory = rec.category?.trim() || registered?.category;
  const explicitCategory = rawExplicitCategory ? stripCategoryBrackets(rawExplicitCategory) : undefined;
  const baseLabel = rawName || registered?.displayName || fallbackLabel;

  if (explicitCategory) {
    const fullName = `[${explicitCategory}] ${baseLabel}`;
    if (rec.id) itemCategoryRegistry.set(rec.id, { category: explicitCategory, displayName: baseLabel, tier });
    if (fp) itemCategoryRegistry.set(fp, { category: explicitCategory, displayName: baseLabel, tier });
    return { category: explicitCategory, displayName: baseLabel, fullName, tier };
  }

  // 3. Fallback / Pending Import Category
  if (fallbackCategory && fallbackCategory.trim()) {
    const category = stripCategoryBrackets(fallbackCategory) || 'Community Stencils';
    const fullName = `[${category}] ${baseLabel}`;
    if (rec.id) itemCategoryRegistry.set(rec.id, { category, displayName: baseLabel, tier });
    if (fp) itemCategoryRegistry.set(fp, { category, displayName: baseLabel, tier });
    return { category, displayName: baseLabel, fullName, tier };
  }

  // 4. Untagged Imported Item: ZERO keyword guessing into built-in categories!
  const category = 'Community Stencils';
  const fullName = `[${category}] ${baseLabel}`;
  if (rec.id) itemCategoryRegistry.set(rec.id, { category, displayName: baseLabel, tier });
  if (fp) itemCategoryRegistry.set(fp, { category, displayName: baseLabel, tier });
  return { category, displayName: baseLabel, fullName, tier };
}

export const CATEGORY_ORDER = [
  'Software Architecture',
  'Flowchart',
  'Database',
  'UI Wireframe',
];

/**
 * Returns the list of canonical starter category names.
 */
export function getStarterCategories(): string[] {
  return [...CATEGORY_ORDER];
}

/**
 * Sorts library items into deterministic category blocks so that native Excalidraw grids
 * render Tier 1 starter stencils first, followed by Tier 2 imported stencils.
 */
export function sortLibraryItemsByCategory(items: LibraryItems): LibraryItems {
  if (!Array.isArray(items)) return items;
  return [...items].sort((a, b) => {
    const itemA = resolveLibraryItemCategoryAndName(a);
    const itemB = resolveLibraryItemCategoryAndName(b);
    if (itemA.tier !== itemB.tier) {
      return itemA.tier === 'starter' ? -1 : 1;
    }
    const catA = itemA.category;
    const catB = itemB.category;
    if (itemA.tier === 'starter') {
      const idxA = CATEGORY_ORDER.indexOf(catA);
      const idxB = CATEGORY_ORDER.indexOf(catB);
      if (idxA !== -1 && idxB !== -1) {
        if (idxA !== idxB) return idxA - idxB;
      } else if (idxA !== -1) {
        return -1;
      } else if (idxB !== -1) {
        return 1;
      }
    }
    const cmp = catA.localeCompare(catB);
    if (cmp !== 0) return cmp;
    return itemA.displayName.localeCompare(itemB.displayName);
  }) as unknown as LibraryItems;
}

/**
 * De-duplicates library items by ID and element structural fingerprint.
 * Fixes Line 322 bug: items with different shapes sharing generic names like "Icon" are preserved.
 */
export function deduplicateLibraryItems(items: LibraryItems, fallbackCategory?: string | null): LibraryItems {
  if (!Array.isArray(items)) return [] as unknown as LibraryItems;
  const seenIds = new Set<string>();
  const seenFingerprints = new Set<string>();
  const result: unknown[] = [];

  const activeCategory = fallbackCategory ?? pendingImportCategory;

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as {
      id?: string;
      name?: string;
      category?: string;
      tier?: StencilTier;
      status?: string;
      created?: number;
      elements?: unknown[];
    };
    if (!Array.isArray(item.elements) || item.elements.length === 0) continue;

    const id = item.id || `stencil-${result.length + 1}`;
    const fp = fingerprintLibraryItem(item);
    const { category, fullName, tier } = resolveLibraryItemCategoryAndName(item, activeCategory);

    if (seenIds.has(id)) continue;
    if (fp && seenFingerprints.has(fp)) continue;

    seenIds.add(id);
    if (fp) seenFingerprints.add(fp);

    result.push({
      ...item,
      id,
      name: fullName,
      category,
      tier,
      status: item.status === 'unpublished' ? 'unpublished' : 'published',
      created: typeof item.created === 'number' ? item.created : Date.now(),
    });
  }

  return sortLibraryItemsByCategory(result as unknown as LibraryItems);
}

export type CategorizedLibraryGroup = StencilCategoryGroup;

/**
 * Groups library items into Tier 1 (Offline Stencils) and Tier 2 (Imported from Excalidraw).
 */
export function groupLibraryItemsByTier(
  items: LibraryItems,
  favoriteIds?: Set<string>,
  hiddenStarterIds?: Set<string>
): TwoTierLibraryGroups {
  const deduped = deduplicateLibraryItems(items);
  const starterGroupsMap = new Map<string, CategorizedStencilEntry[]>();
  const importedGroupsMap = new Map<string, { canonicalCategory: string; items: CategorizedStencilEntry[] }>();
  const favoriteEntries: CategorizedStencilEntry[] = [];
  const favoriteIdSet = favoriteIds instanceof Set ? favoriteIds : undefined;
  const hiddenStarterIdSet =
    hiddenStarterIds instanceof Set ? hiddenStarterIds : getHiddenStarterItemIdsSync();

  for (const rawItem of deduped) {
    const rec = rawItem as unknown as {
      id: string;
      name?: string;
      category?: string;
      tier?: StencilTier;
      elements: readonly Record<string, unknown>[];
    };
    const { category, displayName, fullName, tier } = resolveLibraryItemCategoryAndName(rec);
    const entry: CategorizedStencilEntry = {
      id: rec.id,
      name: fullName,
      displayName,
      category,
      tier,
      elements: Array.isArray(rec.elements) ? rec.elements : [],
      item: rawItem,
    };

    if (tier === 'starter') {
      if (hiddenStarterIdSet.has(rec.id)) {
        continue;
      }
      const list = starterGroupsMap.get(category) ?? [];
      list.push(entry);
      starterGroupsMap.set(category, list);
    } else {
      const catKey = normalizeCategoryMatchKey(category) || category.toLowerCase();
      const existing = importedGroupsMap.get(catKey);
      if (!existing) {
        importedGroupsMap.set(catKey, { canonicalCategory: category, items: [entry] });
      } else {
        if (existing.canonicalCategory === existing.canonicalCategory.toLowerCase() && category !== category.toLowerCase()) {
          existing.canonicalCategory = category;
        }
        existing.items.push(entry);
      }
    }

    if (favoriteIdSet && favoriteIdSet.has(rec.id)) {
      favoriteEntries.push(entry);
    }
  }

  const starterCategories = Array.from(starterGroupsMap.keys()).sort((a, b) => {
    const idxA = CATEGORY_ORDER.indexOf(a);
    const idxB = CATEGORY_ORDER.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  const starterCategoryGroups: StencilCategoryGroup[] = starterCategories
    .map((category) => ({
      key: `starter:${category}`,
      category,
      slug: category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
      tier: 'starter' as const,
      items: starterGroupsMap.get(category) || [],
    }))
    .filter((group) => group.items.length > 0);

  const importedCategoryGroups: StencilCategoryGroup[] = Array.from(importedGroupsMap.values())
    .sort((a, b) => a.canonicalCategory.localeCompare(b.canonicalCategory))
    .map(({ canonicalCategory, items }) => {
      for (const item of items) {
        item.category = canonicalCategory;
      }
      return {
        key: `imported:${canonicalCategory}`,
        category: canonicalCategory,
        slug: canonicalCategory.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
        tier: 'imported' as const,
        items,
      };
    })
    .filter((group) => group.items.length > 0);

  const starterTotal = starterCategoryGroups.reduce((acc, g) => acc + g.items.length, 0);
  const importedTotal = importedCategoryGroups.reduce((acc, g) => acc + g.items.length, 0);

  const favoritesGroup: StencilCategoryGroup | undefined =
    favoriteEntries.length > 0
      ? {
          key: 'favorites:Favorites',
          category: 'Favorites',
          slug: 'favorites',
          tier: 'imported',
          items: favoriteEntries,
        }
      : undefined;

  return {
    starterTier: {
      tier: 'starter',
      title: 'Offline Stencils',
      groups: starterCategoryGroups,
      totalItems: starterTotal,
    },
    importedTier: {
      tier: 'imported',
      title: 'Imported from Excalidraw',
      groups: importedCategoryGroups,
      totalItems: importedTotal,
    },
    ...(favoritesGroup ? { favoritesGroup } : {}),
  };
}

/**
 * Groups library items into ordered categories for the Categorized Stencil & Library Drawer.
 * Returns Tier 1 starter stencils first, followed by Tier 2 imported library packs.
 */
export function groupLibraryItemsByCategory(
  items: LibraryItems,
  favoriteIds?: Set<string>,
  hiddenStarterIds?: Set<string>
): StencilCategoryGroup[] {
  const { starterTier, importedTier, favoritesGroup } = groupLibraryItemsByTier(items, favoriteIds, hiddenStarterIds);
  return favoritesGroup
    ? [favoritesGroup, ...starterTier.groups, ...importedTier.groups]
    : [...starterTier.groups, ...importedTier.groups];
}

/**
 * Parses a `.excalidrawlib` or JSON library payload (supporting both v1 `library` and v2 `libraryItems`)
 * and tags all imported items with the category derived from the filename or URL.
 */
export function parseExcalidrawLibraryJson(jsonText: string, sourceFileNameOrUrl: string = ''): LibraryItems {
  const parsed = stripForbiddenKeys(JSON.parse(jsonText)) as {
    libraryItems?: unknown[];
    library?: unknown[][];
    name?: string;
  };
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [] as unknown as LibraryItems;
  }
  const category = deriveCategoryFromLibrarySource(parsed.name || sourceFileNameOrUrl);
  const rawItems: unknown[] = [];

  if (Array.isArray(parsed.libraryItems)) {
    parsed.libraryItems.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;
      const rec = item as { id?: string; name?: string; elements?: unknown[] };
      if (!Array.isArray(rec.elements) || rec.elements.length === 0) return;
      const normalizedElements = normalizeStencilElements(rec.elements as readonly Record<string, unknown>[]);
      rawItems.push({
        ...rec,
        id: rec.id || `imported-${category.toLowerCase().replace(/\s+/g, '-')}-${idx + 1}`,
        name: rec.name ? (rec.name.startsWith('[') ? rec.name : `[${category}] ${rec.name}`) : undefined,
        category,
        tier: 'imported' as const,
        status: 'published',
        created: Date.now(),
        elements: normalizedElements,
      });
    });
  } else if (Array.isArray(parsed.library)) {
    parsed.library.forEach((elementsGroup, idx) => {
      if (!Array.isArray(elementsGroup) || elementsGroup.length === 0) return;
      const normalizedElements = normalizeStencilElements(elementsGroup as readonly Record<string, unknown>[]);
      rawItems.push({
        id: `imported-${category.toLowerCase().replace(/\s+/g, '-')}-${idx + 1}`,
        category,
        tier: 'imported' as const,
        status: 'published',
        created: Date.now(),
        elements: normalizedElements,
      });
    });
  }

  return deduplicateLibraryItems(rawItems as unknown as LibraryItems, category);
}

const idbStore: LibraryStore = {
  async get() {
    if (typeof indexedDB === 'undefined') return memoryItems;
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) { database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' }); },
      });
      try {
        const record = await db.get(LIBRARY_STORE, EXCALIDRAW_LIB_KEY);
        return Array.isArray(record?.value) ? deduplicateLibraryItems(record.value as LibraryItems) : memoryItems;
      } finally { db.close(); }
    } catch (err) {
      console.warn('[excalidraw-library] IndexedDB unavailable, using memory:', err);
      return memoryItems;
    }
  },
  async put(items) {
    const deduped = deduplicateLibraryItems(items);
    memoryItems = deduped;
    if (typeof indexedDB === 'undefined') return;
    try {
      const db = await openDB(LIBRARY_DB_NAME, 1, {
        upgrade(database) { database.createObjectStore(LIBRARY_STORE, { keyPath: 'key' }); },
      });
      try { await db.put(LIBRARY_STORE, { key: EXCALIDRAW_LIB_KEY, value: deduped, updatedAt: Date.now() }); }
      finally { db.close(); }
    } catch (err) {
      console.warn('[excalidraw-library] Failed to persist library items (kept in memory):', err);
    }
  },
};

const activeStore = (): LibraryStore => storeOverride ?? idbStore;

export async function loadExcalidrawLibrary(): Promise<LibraryItems> {
  const raw = (await activeStore().get()) ?? [];
  return deduplicateLibraryItems(raw);
}

export async function saveExcalidrawLibrary(
  items: LibraryItems,
  fallbackCategory?: string | null
): Promise<void> {
  const previous = (await activeStore().get()) ?? [];
  const prevIdMap = new Map<string, LibraryItems[number]>();
  const prevFpMap = new Map<string, LibraryItems[number]>();

  for (const prevItem of previous) {
    if (prevItem.id) prevIdMap.set(prevItem.id, prevItem);
    const fp = fingerprintLibraryItem(prevItem);
    if (fp) prevFpMap.set(fp, prevItem);
  }

  const batchCategory = fallbackCategory ?? pendingImportCategory ?? null;
  let consumedPendingCategory = false;

  const taggedItems: unknown[] = [];
  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as LibraryItems[number] & { category?: string; name?: string; tier?: StencilTier };
    const fp = fingerprintLibraryItem(item);
    const existing = (item.id ? prevIdMap.get(item.id) : undefined) ?? (fp ? prevFpMap.get(fp) : undefined);

    if (existing) {
      // Existing item: preserve previous category, established name, and tier
      const existingRec = existing as { category?: string; name?: string; tier?: StencilTier };
      const { category, fullName, tier } = resolveLibraryItemCategoryAndName(existing);
      taggedItems.push({
        ...item,
        name: existingRec.name || fullName,
        category: existingRec.category || category,
        tier: existingRec.tier || tier,
      });
    } else {
      // Newly added item in this batch
      const isStarter = isCuratedStarterItem(item);
      const catToUse = isStarter ? undefined : batchCategory;
      const { category, fullName, tier } = resolveLibraryItemCategoryAndName(item, catToUse);
      if (!isStarter && pendingImportCategory && category === pendingImportCategory) {
        consumedPendingCategory = true;
      }
      taggedItems.push({
        ...item,
        name: fullName,
        category,
        tier,
      });
    }
  }

  const deduped = deduplicateLibraryItems(taggedItems as unknown as LibraryItems);
  if (consumedPendingCategory) {
    pendingImportCategory = null;
  }
  await activeStore().put(deduped);
}

/**
 * Creates a valid Excalidraw library item for user-created / imported shapes.
 */
export function createUserLibraryItem(params: {
  name: string;
  category?: string;
  elements: readonly Record<string, unknown>[];
}): LibraryItems[number] & { category: string; tier: StencilTier } {
  if (!params || typeof params !== 'object') {
    throw new Error('Invalid item parameters.');
  }
  const name = typeof params.name === 'string' ? params.name.trim() : '';
  if (!name) {
    throw new Error('Item name must be a non-empty string.');
  }
  if (!Array.isArray(params.elements) || params.elements.length === 0) {
    throw new Error('Item elements must be a non-empty array.');
  }

  const category = params.category ? stripCategoryBrackets(params.category.trim()) || 'Custom' : 'Custom';
  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const normalizedElements = normalizeStencilElements(params.elements);

  return {
    id,
    status: 'published' as const,
    created: Date.now(),
    name,
    category,
    tier: 'imported' as const,
    elements: normalizedElements,
  } as unknown as LibraryItems[number] & { category: string; tier: StencilTier };
}

/**
 * Loads the existing library, appends the user item, persists to IndexedDB, and returns the updated library.
 */
export async function addUserLibraryItem(item: LibraryItems[number]): Promise<LibraryItems> {
  if (!item || typeof item !== 'object') {
    throw new Error('Invalid library item.');
  }
  if (isProtectedLibraryItem(item) || isCuratedStarterItem(item)) {
    throw new Error(`Cannot mutate or overwrite protected built-in library item: ${item.id}`);
  }
  const existing = await loadExcalidrawLibrary();
  const updated = [...existing, item];
  await saveExcalidrawLibrary(updated as LibraryItems, (item as { category?: string }).category);
  return await loadExcalidrawLibrary();
}

/**
 * Deletes a single library item by ID.
 * For built-in offline starter stencils, safely hides them from the user's personal library.
 * For custom/imported stencils, permanently deletes them from storage.
 * Automatically removes the deleted or hidden item from favorites if favorited.
 */
export async function deleteLibraryItem(id: string): Promise<LibraryItems> {
  if (!id || typeof id !== 'string') {
    throw new Error('Invalid library item ID.');
  }

  const isStarter =
    isCuratedStarterItem({ id }) || CURATED_STENCIL_IDS.has(id) || id.startsWith('notepadxx-');

  if (isStarter) {
    await hideStarterStencil(id);

    // Automatically remove id from favorites if favorited
    const favorites = await loadFavoriteItemIds();
    if (favorites.has(id)) {
      favorites.delete(id);
      await saveFavoriteItemIds(favorites);
    }

    return await loadExcalidrawLibrary();
  }

  const current = await loadExcalidrawLibrary();
  const target = current.find((item) => (item as { id?: string }).id === id);
  if (target && (isProtectedLibraryItem(target) || isCuratedStarterItem(target))) {
    await hideStarterStencil(id);

    const favorites = await loadFavoriteItemIds();
    if (favorites.has(id)) {
      favorites.delete(id);
      await saveFavoriteItemIds(favorites);
    }

    return await loadExcalidrawLibrary();
  }

  itemCategoryRegistry.delete(id);
  if (target) {
    const fp = fingerprintLibraryItem(target);
    if (fp) {
      itemCategoryRegistry.delete(fp);
    }
  }

  const updated = current.filter((item) => (item as { id?: string }).id !== id);
  await saveExcalidrawLibrary(updated as LibraryItems);

  // Automatically remove id from favorites if favorited
  const favorites = await loadFavoriteItemIds();
  if (favorites.has(id)) {
    favorites.delete(id);
    await saveFavoriteItemIds(favorites);
  }

  return await loadExcalidrawLibrary();
}

/**
 * Deletes all items in a category.
 * When deleting a starter category (tier === 'starter' or matching built-in starter categories):
 * hides all matching starter stencils and removes them from favorites.
 * When deleting an imported category: permanently removes non-curated items and cleans up favorites.
 */
export async function deleteLibraryCategory(
  categoryName: string,
  tier?: StencilTier
): Promise<LibraryItems> {
  const targetKey = normalizeCategoryMatchKey(categoryName);
  if (!targetKey) {
    throw new Error('Invalid category name.');
  }

  const isStarter =
    tier === 'starter' ||
    (tier !== 'imported' &&
      CURATED_STENCIL_DEFS.some(
        (def) => normalizeCategoryMatchKey(def.category) === targetKey
      ));

  if (isStarter) {
    const current = await loadExcalidrawLibrary();
    const matchingDefs = CURATED_STENCIL_DEFS.filter(
      (def) => normalizeCategoryMatchKey(def.category) === targetKey
    );
    const matchingIds = new Set(matchingDefs.map((d) => d.id));

    // Also include any items in current library that are curated/starter and match targetKey
    for (const rawItem of current) {
      if (isProtectedLibraryItem(rawItem) || isCuratedStarterItem(rawItem)) {
        const item = rawItem as { id?: string; category?: string; name?: string };
        const resolved = resolveLibraryItemCategoryAndName(item);
        if (
          normalizeCategoryMatchKey(resolved.category) === targetKey ||
          (item.category && normalizeCategoryMatchKey(item.category) === targetKey)
        ) {
          if (item.id) matchingIds.add(item.id);
        }
      }
    }

    for (const id of matchingIds) {
      await hideStarterStencil(id);
    }

    if (matchingIds.size > 0) {
      const favorites = await loadFavoriteItemIds();
      let changed = false;
      for (const id of matchingIds) {
        if (favorites.has(id)) {
          favorites.delete(id);
          changed = true;
        }
      }
      if (changed) {
        await saveFavoriteItemIds(favorites);
      }
    }

    return await loadExcalidrawLibrary();
  }

  const current = await loadExcalidrawLibrary();
  const deletedIds: string[] = [];

  const remaining = current.filter((rawItem) => {
    if (isProtectedLibraryItem(rawItem)) {
      return true;
    }
    const item = rawItem as {
      id?: string;
      name?: string;
      category?: string;
    };
    const resolved = resolveLibraryItemCategoryAndName(item);
    const resolvedMatch = normalizeCategoryMatchKey(resolved.category) === targetKey;
    const itemCategoryMatch =
      typeof item.category === 'string' && normalizeCategoryMatchKey(item.category) === targetKey;
    let bracketMatch = false;
    if (typeof item.name === 'string') {
      const match = item.name.match(/^\[+([^\]]+)\]+/);
      if (match && normalizeCategoryMatchKey(match[1]) === targetKey) {
        bracketMatch = true;
      }
    }
    const fp = fingerprintLibraryItem(item);
    const reg =
      (item.id ? itemCategoryRegistry.get(item.id) : undefined) ??
      (fp ? itemCategoryRegistry.get(fp) : undefined);
    const registryMatch = Boolean(reg && normalizeCategoryMatchKey(reg.category) === targetKey);

    if (resolvedMatch || itemCategoryMatch || bracketMatch || registryMatch) {
      if (item.id) {
        deletedIds.push(item.id);
        itemCategoryRegistry.delete(item.id);
      }
      if (fp) {
        itemCategoryRegistry.delete(fp);
      }
      return false;
    }
    return true;
  });

  await saveExcalidrawLibrary(remaining as LibraryItems);

  if (deletedIds.length > 0) {
    const favorites = await loadFavoriteItemIds();
    let changed = false;
    for (const id of deletedIds) {
      if (favorites.has(id)) {
        favorites.delete(id);
        changed = true;
      }
    }
    if (changed) {
      await saveFavoriteItemIds(favorites);
    }
  }

  return await loadExcalidrawLibrary();
}

/**
 * Exports custom library items and favorited items to a valid .excalidrawlib JSON string.
 */
export function exportCustomLibraryJson(
  items: LibraryItems,
  favoriteIds?: Set<string>
): string {
  const safeItems = Array.isArray(items) ? items : [];
  const exportItems = safeItems.filter((item) => {
    const isCurated = isProtectedLibraryItem(item);
    const id = (item as { id?: string }).id || '';
    const isFav = favoriteIds instanceof Set ? favoriteIds.has(id) : false;
    return !isCurated || isFav;
  });

  const payload = {
    type: 'excalidrawlib',
    version: 2,
    source: 'https://notepadxx.org',
    libraryItems: exportItems.map((item) => {
      const rec = item as Record<string, unknown>;
      return {
        id: rec.id,
        status: rec.status ?? 'published',
        created: rec.created ?? Date.now(),
        name: rec.name,
        ...(rec.category ? { category: rec.category } : {}),
        elements: rec.elements,
      };
    }),
  };

  return JSON.stringify(payload, null, 2);
}

/** Plugs into Excalidraw's `useHandleLibrary`: loads on mount, saves on every change. */
export const excalidrawLibraryAdapter: LibraryPersistenceAdapter = {
  load: async () => {
    const items = await loadExcalidrawLibrary();
    if (!items || items.length === 0) {
      const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
      await saveExcalidrawLibrary(starter);
      return { libraryItems: starter };
    }
    return { libraryItems: items };
  },
  save: async ({ libraryItems }) => {
    await saveExcalidrawLibrary(libraryItems);
  },
};

/** True when an anchor href points at the online marketplace. */
export function isMarketplaceLink(href: string | null | undefined): boolean {
  if (!href) return false;
  try {
    const host = new URL(href, 'http://localhost').hostname;
    return host === MARKETPLACE_HOST;
  } catch { return false; }
}

/** Origin + path (no hash/query): where the marketplace sends the user back to. */
export function libraryReturnUrlFor(loc: Pick<Location, 'origin' | 'pathname'>): string {
  return `${loc.origin}${loc.pathname}`;
}

/** Offline notice shown instead of a failed navigation to the marketplace. */
export const OFFLINE_MARKETPLACE_MESSAGE =
  'You are offline. Browsing the Excalidraw library marketplace needs internet access. ' +
  'Load the built-in offline stencils now, or reconnect later and use "Browse libraries" — ' +
  'you will be redirected back here and the stencils install automatically. ' +
  'You can also drop a .excalidrawlib file onto the canvas.';

/**
 * Normalizes an Excalidraw library URL. If the user clicks "Add to Excalidraw" on
 * `libraries.excalidraw.com`, the URL is hosted at `https://libraries.excalidraw.com/libraries/<path>`.
 * Because `libraries.excalidraw.com` does not serve CORS headers, fetching it in the browser
 * fails with "Failed to fetch". We rewrite it to the official `raw.githubusercontent.com`
 * repository URL which serves `access-control-allow-origin: *` and passes the host allowlist.
 *
 * Rejects path traversal (`..`, encoded `%2e%2e`, `/./`, `\`), unsupported protocols,
 * and malformed URLs by returning `null`.
 */
export function normalizeCommunityLibraryUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) return null;
  }

  try {
    // Unroll multi-level URL encoding to catch nested traversal vectors (e.g. %252e%252e)
    let unrolled = trimmed;
    let prev = '';
    let iterations = 0;
    while (unrolled !== prev && iterations < 5) {
      prev = unrolled;
      try {
        unrolled = decodeURIComponent(unrolled);
      } catch {
        return null;
      }
      iterations++;
    }

    // Check for traversal sequences, backslashes, or decoded control chars
    if (
      unrolled.includes('..') ||
      unrolled.includes('\\') ||
      /(^|\/)\.\.?(\/|$)/.test(unrolled)
    ) {
      return null;
    }
    for (let i = 0; i < unrolled.length; i++) {
      const code = unrolled.charCodeAt(i);
      if ((code >= 0 && code <= 31) || code === 127) return null;
    }

    const url = new URL(trimmed);
    if (url.protocol !== 'https:') {
      return null;
    }
    if (url.username !== '' || url.password !== '' || url.port !== '') {
      return null;
    }
    if (url.search !== '' || url.hash !== '') {
      return null;
    }

    // Inspect pathname segments after URL parsing
    const segments = url.pathname.split('/');
    if (segments.some((seg) => seg === '..' || seg === '.')) {
      return null;
    }

    if (url.hostname === 'libraries.excalidraw.com' && url.pathname.startsWith('/libraries/')) {
      const relPath = url.pathname.replace(/^\/libraries\//, '');
      if (!relPath || relPath.split('/').some((s) => s === '..' || s === '.')) {
        return null;
      }
      return `https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/${relPath}`;
    }

    if (
      url.hostname === 'raw.githubusercontent.com' &&
      url.pathname.startsWith('/excalidraw/excalidraw-libraries/')
    ) {
      return url.href;
    }

    return null;
  } catch {
    return null;
  }
}

/** Same shape as Excalidraw's `convertToExcalidrawElements`; injected so this module needs no runtime import (offline-safe). */
export type SkeletonConverter = (skeleton: never, opts?: { regenerateIds?: boolean }) => unknown;

/** Builds real Excalidraw library items from the curated definitions (schema v2 `LibraryItem`s). */
export function buildCuratedStarterLibrary(convert: SkeletonConverter): LibraryItems {
  const items = CURATED_STENCIL_DEFS.map((def) => ({
    id: def.id,
    status: 'published' as const,
    created: 1,
    name: def.name,
    category: def.category,
    tier: 'starter' as const,
    elements: convert(def.skeleton as never, { regenerateIds: false }),
  })) as unknown as LibraryItems;
  return deduplicateLibraryItems(items);
}

export interface ExcalidrawMarketplaceAuthor {
  name?: string;
  url?: string;
}

export interface ExcalidrawMarketplaceCatalogEntry {
  name: string;
  description: string;
  source: string;
  libraryUrl: string;
  authors: Array<string | ExcalidrawMarketplaceAuthor>;
  itemNames: string[];
}

export interface MarketplaceCatalogResult {
  online: boolean;
  items: ExcalidrawMarketplaceCatalogEntry[];
  cached?: boolean;
  error?: string;
}

let cachedMarketplaceCatalog: ExcalidrawMarketplaceCatalogEntry[] | null = null;

function resolveCatalogEntryLibraryUrl(rawSource: string): string | null {
  const trimmed = rawSource.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    return normalizeCommunityLibraryUrl(trimmed);
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }
  const rel = trimmed.replace(/^\/+/, '').replace(/^libraries\/+/i, '');
  if (!rel) return null;
  return normalizeCommunityLibraryUrl(`https://libraries.excalidraw.com/libraries/${rel}`);
}

function parseCatalogAuthors(rawAuthors: unknown): Array<string | ExcalidrawMarketplaceAuthor> {
  if (!Array.isArray(rawAuthors)) return [];
  const authors: Array<string | ExcalidrawMarketplaceAuthor> = [];
  for (const author of rawAuthors) {
    if (typeof author === 'string') {
      const trimmed = author.trim();
      if (trimmed) authors.push(trimmed);
    } else if (author && typeof author === 'object' && !Array.isArray(author)) {
      const rec = author as { name?: unknown; url?: unknown };
      const parsed: ExcalidrawMarketplaceAuthor = {};
      if (typeof rec.name === 'string' && rec.name.trim()) {
        parsed.name = rec.name.trim();
      }
      if (typeof rec.url === 'string' && rec.url.trim()) {
        parsed.url = rec.url.trim();
      }
      if (parsed.name || parsed.url) {
        authors.push(parsed);
      }
    }
  }
  return authors;
}

function parseCatalogEntry(raw: unknown): ExcalidrawMarketplaceCatalogEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as {
    name?: unknown;
    description?: unknown;
    source?: unknown;
    authors?: unknown;
    itemNames?: unknown;
  };

  if (typeof rec.name !== 'string' || !rec.name.trim()) return null;
  if (typeof rec.source !== 'string' || !rec.source.trim()) return null;
  if (rec.description !== undefined && typeof rec.description !== 'string') return null;
  if (rec.authors !== undefined && !Array.isArray(rec.authors)) return null;
  if (rec.itemNames !== undefined && !Array.isArray(rec.itemNames)) return null;

  const libraryUrl = resolveCatalogEntryLibraryUrl(rec.source);
  if (!libraryUrl) return null;

  const itemNames = Array.isArray(rec.itemNames)
    ? rec.itemNames
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim())
    : [];

  return {
    name: rec.name.trim(),
    description: typeof rec.description === 'string' ? rec.description.trim() : '',
    source: rec.source.trim(),
    libraryUrl,
    authors: parseCatalogAuthors(rec.authors),
    itemNames,
  };
}

/**
 * Explicitly fetches the official Excalidraw marketplace catalog (never called at startup).
 * Caches validated entries in memory for the session and fails gracefully when offline.
 */
export async function fetchExcalidrawMarketplaceCatalog(opts?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  forceRefresh?: boolean;
}): Promise<MarketplaceCatalogResult> {
  if (cachedMarketplaceCatalog !== null && !opts?.forceRefresh) {
    return {
      online: true,
      items: cachedMarketplaceCatalog,
      cached: true,
    };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      online: false,
      items: [],
      error: 'Browser is offline.',
    };
  }

  const fetchFn = opts?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) {
    return {
      online: false,
      items: [],
      error: 'Fetch API is unavailable.',
    };
  }

  const timeoutMs =
    typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : 6000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(EXCALIDRAW_MARKETPLACE_CATALOG_URL, {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok) {
      return {
        online: false,
        items: [],
        error: `Marketplace catalog request failed with HTTP ${response.status}.`,
      };
    }
    if (
      typeof response.url === 'string' &&
      response.url.length > 0 &&
      response.url !== EXCALIDRAW_MARKETPLACE_CATALOG_URL &&
      !normalizeCommunityLibraryUrl(response.url)
    ) {
      return {
        online: false,
        items: [],
        error: 'Marketplace catalog redirected to a disallowed host.',
      };
    }

    const rawText = await readResponseTextWithinLimit(response, DEFAULT_LIBRARY_MAX_BYTES);
    const rawData: unknown = JSON.parse(rawText);
    if (!Array.isArray(rawData)) {
      return {
        online: false,
        items: [],
        error: 'Invalid marketplace catalog format: expected a JSON array.',
      };
    }

    const validated: ExcalidrawMarketplaceCatalogEntry[] = [];
    for (const entry of rawData) {
      const parsed = parseCatalogEntry(entry);
      if (parsed) {
        validated.push(parsed);
      }
    }

    cachedMarketplaceCatalog = validated;
    return {
      online: true,
      items: validated,
      cached: false,
    };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Marketplace catalog request timed out after ${timeoutMs}ms.`
          : err.message
        : String(err);
    return {
      online: false,
      items: [],
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface InstalledStencilSummary {
  id: string;
  name: string;
  category: string;
}

export interface InstallOfficialMarketplaceLibraryResult {
  libraryUrl: string;
  normalizedUrl: string;
  category: string;
  addedCount: number;
  totalLibraryItems: number;
  addedStencils: InstalledStencilSummary[];
  mergedItems: LibraryItems;
}

export const DEFAULT_LIBRARY_FETCH_TIMEOUT_MS = 10_000;
export const DEFAULT_LIBRARY_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Reads a fetch Response as UTF-8 text while strictly enforcing `maxBytes` during streaming
 * (preventing unbounded memory buffering when `Content-Length` is missing or spoofed).
 */
export async function readResponseTextWithinLimit(
  response: Response,
  maxBytes: number
): Promise<string> {
  const contentLength = response.headers?.get?.('content-length');
  if (contentLength) {
    const declaredBytes = Number(contentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new Error(`Library payload exceeds maximum allowed size of ${maxBytes} bytes.`);
    }
  }

  const body = (response as { body?: ReadableStream<Uint8Array> | null }).body;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => {});
            throw new Error(`Library payload exceeds maximum allowed size of ${maxBytes} bytes.`);
          }
          chunks.push(value);
        }
      }
    } finally {
      reader.releaseLock?.();
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return new TextDecoder().decode(merged);
  }

  let jsonText: string;
  if (typeof response.text === 'function') {
    jsonText = await response.text();
  } else if (typeof response.json === 'function') {
    jsonText = JSON.stringify(await response.json());
  } else {
    throw new Error('Invalid fetch response: missing text/json body reader.');
  }

  const byteLength =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(jsonText).byteLength
      : jsonText.length;
  if (byteLength > maxBytes) {
    throw new Error(`Library payload exceeds maximum allowed size of ${maxBytes} bytes.`);
  }
  return jsonText;
}

/**
 * Fetches, validates, merges, and persists an official Excalidraw marketplace `.excalidrawlib` pack.
 * Rejects non-official hosts and path traversal via `normalizeCommunityLibraryUrl`.
 */
export async function installOfficialMarketplaceLibrary(
  libraryUrl: string,
  opts?: {
    category?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
  }
): Promise<InstallOfficialMarketplaceLibraryResult> {
  const normalizedUrl = normalizeCommunityLibraryUrl(libraryUrl);
  if (!normalizedUrl) {
    throw new Error(
      'Invalid official Excalidraw marketplace library URL. Only https://libraries.excalidraw.com/libraries/... or https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/... URLs without path traversal are allowed.'
    );
  }

  const fetchFn = opts?.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchFn) {
    throw new Error('Fetch API is unavailable.');
  }

  const timeoutMs =
    typeof opts?.timeoutMs === 'number' && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : DEFAULT_LIBRARY_FETCH_TIMEOUT_MS;
  const maxBytes =
    typeof opts?.maxBytes === 'number' && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? opts.maxBytes
      : DEFAULT_LIBRARY_MAX_BYTES;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let jsonText: string;
  try {
    const response = await fetchFn(normalizedUrl, {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch library (${response.status}).`);
    }
    if (
      typeof response.url === 'string' &&
      response.url.length > 0 &&
      !normalizeCommunityLibraryUrl(response.url)
    ) {
      throw new Error('Library download redirected to a disallowed host.');
    }
    jsonText = await readResponseTextWithinLimit(response, maxBytes);
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Library download timed out after ${timeoutMs}ms.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid .excalidrawlib JSON payload.');
  }

  if (
    !parsedRaw ||
    typeof parsedRaw !== 'object' ||
    Array.isArray(parsedRaw) ||
    (!Array.isArray((parsedRaw as { libraryItems?: unknown }).libraryItems) &&
      !Array.isArray((parsedRaw as { library?: unknown }).library))
  ) {
    throw new Error('Invalid .excalidrawlib payload: missing libraryItems or library array.');
  }

  const parsedItems = parseExcalidrawLibraryJson(jsonText, normalizedUrl);
  const explicitCategory =
    typeof opts?.category === 'string' && opts.category.trim()
      ? stripCategoryBrackets(opts.category.trim())
      : '';
  const resolvedCategory =
    explicitCategory ||
    (parsedItems[0]
      ? resolveLibraryItemCategoryAndName(parsedItems[0]).category
      : deriveCategoryFromLibrarySource(normalizedUrl));

  const preparedItems = explicitCategory
    ? (parsedItems.map((item) => {
        const { displayName } = resolveLibraryItemCategoryAndName(item);
        return {
          ...item,
          category: explicitCategory,
          name: `[${explicitCategory}] ${displayName}`,
          tier: 'imported' as const,
        };
      }) as unknown as LibraryItems)
    : parsedItems;

  const existingItems = await loadExcalidrawLibrary();
  const existingIds = new Set<string>();
  const existingFingerprints = new Set<string>();
  for (const item of existingItems) {
    if (item.id) existingIds.add(item.id);
    const fp = fingerprintLibraryItem(item);
    if (fp) existingFingerprints.add(fp);
  }

  const merged = deduplicateLibraryItems([
    ...existingItems,
    ...preparedItems,
  ] as unknown as LibraryItems);
  await saveExcalidrawLibrary(merged);
  const persistedItems = await loadExcalidrawLibrary();

  const addedStencils: InstalledStencilSummary[] = [];
  for (const item of persistedItems) {
    const id = (item as { id?: string }).id || '';
    const fp = fingerprintLibraryItem(item);
    const isExisting = (id && existingIds.has(id)) || (fp && existingFingerprints.has(fp));
    if (!isExisting) {
      const resolved = resolveLibraryItemCategoryAndName(item);
      addedStencils.push({
        id,
        name: resolved.displayName,
        category: resolved.category,
      });
    }
  }

  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function' &&
    typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(
      new CustomEvent(LIBRARY_UPDATED_EVENT, {
        detail: {
          libraryUrl,
          normalizedUrl,
          category: resolvedCategory,
          addedCount: addedStencils.length,
          totalLibraryItems: persistedItems.length,
        },
      })
    );
  }

  return {
    libraryUrl,
    normalizedUrl,
    category: resolvedCategory,
    addedCount: addedStencils.length,
    totalLibraryItems: persistedItems.length,
    addedStencils,
    mergedItems: persistedItems,
  };
}

export type MarketplaceSearchSource = 'all' | 'local' | 'marketplace';

export interface SearchLocalAndMarketplaceStencilsParams {
  query?: string;
  category?: string;
  source?: MarketplaceSearchSource;
  limit?: number;
}

export interface SearchLocalAndMarketplaceStencilsDeps {
  localItems?: LibraryItems;
  starterItems?: LibraryItems;
  catalog?: MarketplaceCatalogResult;
  fetchCatalog?: () => Promise<MarketplaceCatalogResult>;
  loadLocal?: () => Promise<LibraryItems>;
  hiddenStarterIds?: Set<string>;
}

export interface LocalStencilSearchResult {
  source: 'local';
  id: string;
  name: string;
  fullName: string;
  category: string;
  tier: StencilTier;
  ready: true;
  status: 'installed';
}

export interface MarketplaceStencilSearchResult {
  source: 'marketplace';
  name: string;
  description: string;
  category: string;
  libraryUrl: string;
  catalogSource: string;
  authors: Array<string | ExcalidrawMarketplaceAuthor>;
  itemNames: string[];
  ready: boolean;
  status: 'installed' | 'available_to_install';
}

export type StencilSearchResultItem =
  | LocalStencilSearchResult
  | MarketplaceStencilSearchResult;

export interface SearchLocalAndMarketplaceStencilsResult {
  online: boolean;
  source: MarketplaceSearchSource;
  query: string;
  category: string | null;
  limit: number;
  totalLocalMatches: number;
  totalMarketplaceMatches: number;
  items: StencilSearchResultItem[];
  error?: string;
}

function clampMarketplaceLimit(rawLimit: number | undefined): number {
  if (typeof rawLimit !== 'number' || !Number.isFinite(rawLimit)) {
    return 20;
  }
  const intLimit = Math.trunc(rawLimit);
  if (intLimit < 1) return 1;
  if (intLimit > 50) return 50;
  return intLimit;
}

function matchesCategoryFilter(candidateCategory: string, filterCategory: string): boolean {
  const filterTrimmed = filterCategory.trim();
  if (!filterTrimmed) return true;
  const candidateKey = normalizeCategoryMatchKey(candidateCategory);
  const filterKey = normalizeCategoryMatchKey(filterTrimmed);
  if (filterKey && candidateKey === filterKey) return true;
  return candidateCategory.toLowerCase().includes(filterTrimmed.toLowerCase());
}

function authorTextForSearch(authors: Array<string | ExcalidrawMarketplaceAuthor>): string {
  return authors
    .map((a) => (typeof a === 'string' ? a : `${a.name ?? ''} ${a.url ?? ''}`))
    .join(' ');
}

/**
 * Combines curated starter stencils + local IndexedDB items (`ready: true`) with
 * official marketplace catalog entries (`ready: boolean`, `status: 'installed' | 'available_to_install'`).
 */
export async function searchLocalAndMarketplaceStencils(
  params: SearchLocalAndMarketplaceStencilsParams = {},
  deps: SearchLocalAndMarketplaceStencilsDeps = {}
): Promise<SearchLocalAndMarketplaceStencilsResult> {
  const source: MarketplaceSearchSource =
    params.source === 'local' || params.source === 'marketplace' ? params.source : 'all';
  const query = typeof params.query === 'string' ? params.query.trim() : '';
  const queryLower = query.toLowerCase();
  const categoryFilter = typeof params.category === 'string' ? params.category.trim() : '';
  const limit = clampMarketplaceLimit(params.limit);

  const localRaw =
    deps.localItems ??
    (await (deps.loadLocal ? deps.loadLocal() : loadExcalidrawLibrary()));
  const hiddenSet =
    deps.hiddenStarterIds ??
    (deps.localItems !== undefined ? new Set<string>() : await getHiddenStarterItemIds());
  const rawStarters =
    deps.starterItems ??
    buildCuratedStarterLibrary(convertToExcalidrawElements as never);
  const visibleStarters = rawStarters.filter((item) => !hiddenSet.has(item.id));

  const combinedLocal = deduplicateLibraryItems([
    ...localRaw,
    ...visibleStarters,
  ] as unknown as LibraryItems);

  const localResults: LocalStencilSearchResult[] = [];
  const installedImportedCategories = new Set<string>();
  const installedImportedItemNames = new Set<string>();

  for (const item of combinedLocal) {
    const resolved = resolveLibraryItemCategoryAndName(item);
    const id = (item as { id?: string }).id || '';
    if (resolved.tier === 'imported') {
      const catKey = normalizeCategoryMatchKey(resolved.category);
      if (catKey) installedImportedCategories.add(catKey);
      const nameKey = resolved.displayName.trim().toLowerCase();
      if (nameKey) installedImportedItemNames.add(nameKey);
    }

    if (categoryFilter && !matchesCategoryFilter(resolved.category, categoryFilter)) {
      continue;
    }
    if (queryLower) {
      const haystack = `${id} ${resolved.displayName} ${resolved.fullName} ${resolved.category}`.toLowerCase();
      if (!haystack.includes(queryLower)) {
        continue;
      }
    }

    localResults.push({
      source: 'local',
      id,
      name: resolved.displayName,
      fullName: resolved.fullName,
      category: resolved.category,
      tier: resolved.tier,
      ready: true,
      status: 'installed',
    });
  }

  let catalogResult: MarketplaceCatalogResult = {
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    items: [],
  };

  if (source === 'all' || source === 'marketplace') {
    catalogResult =
      deps.catalog ??
      (await (deps.fetchCatalog
        ? deps.fetchCatalog()
        : fetchExcalidrawMarketplaceCatalog()));
  }

  const marketplaceResults: MarketplaceStencilSearchResult[] = [];
  if (source !== 'local' && catalogResult.online) {
    for (const entry of catalogResult.items) {
      const derivedCategory = deriveCategoryFromLibrarySource(entry.libraryUrl || entry.source);
      const entryCategoryKey = normalizeCategoryMatchKey(entry.name);
      const derivedCategoryKey = normalizeCategoryMatchKey(derivedCategory);

      const categoryInstalled =
        (entryCategoryKey !== '' && installedImportedCategories.has(entryCategoryKey)) ||
        (derivedCategoryKey !== '' && installedImportedCategories.has(derivedCategoryKey));
      const itemInstalled =
        entry.itemNames.length > 0 &&
        entry.itemNames.some((itemName) =>
          installedImportedItemNames.has(itemName.trim().toLowerCase())
        );
      const isInstalled = categoryInstalled || itemInstalled;

      const displayCategory = entry.name || derivedCategory;
      if (
        categoryFilter &&
        !matchesCategoryFilter(displayCategory, categoryFilter) &&
        !matchesCategoryFilter(derivedCategory, categoryFilter)
      ) {
        continue;
      }

      if (queryLower) {
        const haystack = [
          entry.name,
          entry.description,
          derivedCategory,
          entry.source,
          entry.itemNames.join(' '),
          authorTextForSearch(entry.authors),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(queryLower)) {
          continue;
        }
      }

      marketplaceResults.push({
        source: 'marketplace',
        name: entry.name,
        description: entry.description,
        category: derivedCategory,
        libraryUrl: entry.libraryUrl,
        catalogSource: entry.source,
        authors: entry.authors,
        itemNames: entry.itemNames,
        ready: isInstalled,
        status: isInstalled ? 'installed' : 'available_to_install',
      });
    }
  }

  let items: StencilSearchResultItem[];
  if (source === 'local') {
    items = localResults.slice(0, limit);
  } else if (source === 'marketplace') {
    items = marketplaceResults.slice(0, limit);
  } else if (localResults.length + marketplaceResults.length <= limit) {
    items = [...localResults, ...marketplaceResults];
  } else if (marketplaceResults.length === 0) {
    items = localResults.slice(0, limit);
  } else if (localResults.length === 0) {
    items = marketplaceResults.slice(0, limit);
  } else {
    const half = Math.ceil(limit / 2);
    let localTake = Math.min(localResults.length, half);
    const marketTake = Math.min(marketplaceResults.length, limit - localTake);
    if (localTake + marketTake < limit) {
      localTake = Math.min(localResults.length, limit - marketTake);
    }
    items = [
      ...localResults.slice(0, localTake),
      ...marketplaceResults.slice(0, marketTake),
    ];
  }

  return {
    online: catalogResult.online,
    source,
    query,
    category: categoryFilter || null,
    limit,
    totalLocalMatches: localResults.length,
    totalMarketplaceMatches: marketplaceResults.length,
    items,
    ...(catalogResult.error ? { error: catalogResult.error } : {}),
  };
}
