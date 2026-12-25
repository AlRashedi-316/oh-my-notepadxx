// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  clientCoordsToSceneCoords,
  groupLibraryItemsByTier,
  CURATED_STENCIL_DEFS,
  CURATED_STENCIL_IDS,
  STARTER_STENCILS,
  getHiddenStarterItemIds,
  getHiddenStarterItemIdsSync,
  hideStarterStencil,
  unhideStarterStencil,
  resetStarterStencils,
  LOCAL_STORAGE_HIDDEN_STARTERS_KEY,
  buildExcalidrawMarketplaceUrl,
  MARKETPLACE_HOST,
  TARGET_WINDOW_NAME,
  isSafeLibraryLink,
  sanitizeLibraryLink,
  isProtectedLibraryItem,
  createUserLibraryItem,
  addUserLibraryItem,
  deleteLibraryItem,
  deleteLibraryCategory,
  getStarterCategories,
  loadFavoriteItemIds,
  saveFavoriteItemIds,
  toggleFavoriteItem,
  isItemFavorite,
  getFavoriteItemIdsSync,
  exportCustomLibraryJson,
  setLibraryStoreForTesting,
  loadExcalidrawLibrary,
  saveExcalidrawLibrary,
  parseExcalidrawLibraryJson,
  stripCategoryBrackets,
  normalizeCategoryMatchKey,
  fingerprintLibraryItem,
  itemCategoryRegistry,
  buildCuratedStarterLibrary,
  resolveLibraryItemCategoryAndName,
  EXCALIDRAW_FAVORITES_KEY,
  LOCAL_STORAGE_FAVORITES_KEY,
  type StencilCategoryGroup,
  type LibraryStore,
} from '../../../src/lib/excalidraw-library';
import type { LibraryItems } from '@excalidraw/excalidraw/types';

describe('Excalidraw Library & Stencil Unit Tests', () => {
  describe('clientCoordsToSceneCoords', () => {
    it('converts client coordinates to scene coordinates at 1.0x zoom with 0 scroll', () => {
      const coords = { clientX: 300, clientY: 200 };
      const appState = { zoom: 1, scrollX: 0, scrollY: 0 };
      const sceneCoords = clientCoordsToSceneCoords(coords, appState);
      expect(sceneCoords).toEqual({ x: 300, y: 200 });
    });

    it('accounts for container offset left and top', () => {
      const coords = { clientX: 350, clientY: 250 };
      const appState = { zoom: 1, scrollX: 0, scrollY: 0 };
      const containerOffset = { left: 50, top: 50 };
      const sceneCoords = clientCoordsToSceneCoords(coords, appState, containerOffset);
      expect(sceneCoords).toEqual({ x: 300, y: 200 });
    });

    it('handles numeric zoom and pan scroll offsets correctly', () => {
      // (clientX - left) / zoom - scrollX
      // (450 - 0) / 1.5 - (-150) = 300 + 150 = 450
      // (600 - 0) / 1.5 - 200 = 400 - 200 = 200
      const coords = { clientX: 450, clientY: 600 };
      const appState = { zoom: 1.5, scrollX: -150, scrollY: 200 };
      const sceneCoords = clientCoordsToSceneCoords(coords, appState);
      expect(sceneCoords.x).toBeCloseTo(450, 4);
      expect(sceneCoords.y).toBeCloseTo(200, 4);
    });

    it('handles object-based zoom ({ value: number }) and fallback offsets', () => {
      const coords = { clientX: 500, clientY: 300 };
      const appState = { zoom: { value: 2 }, scrollX: 50, scrollY: -50, offsetLeft: 100, offsetTop: 60 };
      // (500 - 100) / 2 - 50 = 200 - 50 = 150
      // (300 - 60) / 2 - (-50) = 120 + 50 = 170
      const sceneCoords = clientCoordsToSceneCoords(coords, appState);
      expect(sceneCoords).toEqual({ x: 150, y: 170 });
    });
  });

  describe('groupLibraryItemsByTier & Category Collision Prevention', () => {
    it('generates distinct keys for starter and imported tiers even with identical category names', () => {
      const mockItems: LibraryItems = [
        {
          id: 'notepadxx-arch-service',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        },
        {
          id: 'imported-custom-svc',
          status: 'published',
          created: 2,
          name: '[Software Architecture] Custom Microservice',
          category: 'Software Architecture',
          tier: 'imported',
          elements: [{ id: 'el-2', type: 'rectangle', x: 10, y: 10, width: 120, height: 60 }],
        },
      ] as unknown as LibraryItems;

      const { starterTier, importedTier } = groupLibraryItemsByTier(mockItems);

      const starterArchGroup = starterTier.groups.find((g: StencilCategoryGroup) => g.category === 'Software Architecture');
      const importedArchGroup = importedTier.groups.find((g: StencilCategoryGroup) => g.category === 'Software Architecture');

      expect(starterArchGroup).toBeDefined();
      expect(importedArchGroup).toBeDefined();

      // Ensure key distinguishes the two tiers
      expect(starterArchGroup?.key).toBe('starter:Software Architecture');
      expect(importedArchGroup?.key).toBe('imported:Software Architecture');
      expect(starterArchGroup?.key).not.toBe(importedArchGroup?.key);
    });

    it('groups imported categories case-insensitively so items with "Community Stencils" and "community stencils" share a single canonical category group', () => {
      const mockItems: LibraryItems = [
        {
          id: 'imported-comm-1',
          status: 'published',
          created: 1,
          name: '[Community Stencils] Item A',
          category: 'Community Stencils',
          tier: 'imported',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        },
        {
          id: 'imported-comm-2',
          status: 'published',
          created: 2,
          name: '[community stencils] Item B',
          category: 'community stencils',
          tier: 'imported',
          elements: [{ id: 'el-2', type: 'rectangle', x: 10, y: 10, width: 120, height: 60 }],
        },
      ] as unknown as LibraryItems;

      const { importedTier } = groupLibraryItemsByTier(mockItems);
      expect(importedTier.groups).toHaveLength(1);
      expect(importedTier.groups[0].category).toBe('Community Stencils');
      expect(importedTier.groups[0].items).toHaveLength(2);
    });
  });

  describe('stripCategoryBrackets & normalizeCategoryMatchKey', () => {
    describe('stripCategoryBrackets', () => {
      it('strips single leading and trailing brackets and whitespace', () => {
        expect(stripCategoryBrackets('[Community Stencils]')).toBe('Community Stencils');
        expect(stripCategoryBrackets('  [ Community Stencils ]  ')).toBe('Community Stencils');
      });

      it('strips nested or multiple brackets', () => {
        expect(stripCategoryBrackets('[[Community Stencils]]')).toBe('Community Stencils');
        expect(stripCategoryBrackets('[[[Community Stencils]]]')).toBe('Community Stencils');
      });

      it('leaves unbracketed string unchanged', () => {
        expect(stripCategoryBrackets('Community Stencils')).toBe('Community Stencils');
      });

      it('handles empty strings, bracket-only strings, and non-string inputs', () => {
        expect(stripCategoryBrackets('')).toBe('');
        expect(stripCategoryBrackets('   ')).toBe('');
        expect(stripCategoryBrackets('[]')).toBe('');
        expect(stripCategoryBrackets('[[]]')).toBe('');
        expect(stripCategoryBrackets(null as unknown as string)).toBe('');
        expect(stripCategoryBrackets(undefined as unknown as string)).toBe('');
      });
    });

    describe('normalizeCategoryMatchKey', () => {
      it('normalizes category strings to slugified lower-case format', () => {
        expect(normalizeCategoryMatchKey('Community Stencils')).toBe('community-stencils');
        expect(normalizeCategoryMatchKey('community stencils')).toBe('community-stencils');
        expect(normalizeCategoryMatchKey('community_stencils')).toBe('community-stencils');
        expect(normalizeCategoryMatchKey('community-stencils')).toBe('community-stencils');
      });

      it('strips brackets before normalizing', () => {
        expect(normalizeCategoryMatchKey('[Community Stencils]')).toBe('community-stencils');
        expect(normalizeCategoryMatchKey('[[Community Stencils]]')).toBe('community-stencils');
      });

      it('strips tier prefixes (imported, starter, favorites)', () => {
        expect(normalizeCategoryMatchKey('imported:Community Stencils')).toBe('community-stencils');
        expect(normalizeCategoryMatchKey('starter:Software Architecture')).toBe('software-architecture');
        expect(normalizeCategoryMatchKey('favorites:Favorites')).toBe('favorites');
      });

      it('returns empty string if input is empty or contains no alphanumeric characters', () => {
        expect(normalizeCategoryMatchKey('')).toBe('');
        expect(normalizeCategoryMatchKey('   ')).toBe('');
        expect(normalizeCategoryMatchKey('[]')).toBe('');
        expect(normalizeCategoryMatchKey('---')).toBe('');
        expect(normalizeCategoryMatchKey('__')).toBe('');
      });
    });
  });

  describe('Curated Stencils Modernization', () => {
    it('applies roundness type 3 to rectangles and type 2 to diamonds', () => {
      const arch3Tier = CURATED_STENCIL_DEFS.find((d) => d.id === 'notepadxx-arch-3tier');
      expect(arch3Tier).toBeDefined();
      const rectEl = arch3Tier?.skeleton.find((s) => s.type === 'rectangle');
      expect(rectEl?.roundness).toEqual({ type: 3 });

      const decisionDef = CURATED_STENCIL_DEFS.find((d) => d.id === 'notepadxx-flow-decision');
      expect(decisionDef).toBeDefined();
      const diamondEl = decisionDef?.skeleton.find((s) => s.type === 'diamond');
      expect(diamondEl?.roundness).toEqual({ type: 2 });

      const ellipseEl = arch3Tier?.skeleton.find((s) => s.type === 'ellipse');
      expect(ellipseEl?.roundness).toBeNull();
    });

    it('contains all required modern stencils across all 4 categories', () => {
      const expectedIds = [
        // Software Architecture
        'notepadxx-arch-message-queue',
        'notepadxx-arch-cache',
        'notepadxx-arch-api-gateway',
        // Flowchart
        'notepadxx-flow-input-output',
        'notepadxx-flow-subprocess',
        // Database
        'notepadxx-data-table-pair',
        'notepadxx-data-nosql-store',
        'notepadxx-data-pipeline-etl',
        // UI Wireframe
        'notepadxx-ui-mobile-frame',
        'notepadxx-ui-modal-dialog',
        'notepadxx-ui-navbar',
      ];

      for (const id of expectedIds) {
        expect(CURATED_STENCIL_IDS.has(id)).toBe(true);
        const def = CURATED_STENCIL_DEFS.find((d) => d.id === id);
        expect(def).toBeDefined();
        expect(def?.skeleton.length).toBeGreaterThan(0);
      }

      const apiGw = CURATED_STENCIL_DEFS.find((d) => d.id === 'notepadxx-arch-api-gateway');
      expect(apiGw?.skeleton.length).toBe(6);
    });

    it('preserves all legacy starter stencils without breaking IDs', () => {
      const legacyIds = [
        'notepadxx-arch-3tier',
        'notepadxx-arch-microservices',
        'notepadxx-arch-client-server',
        'notepadxx-arch-service',
        'notepadxx-arch-database',
        'notepadxx-arch-cloud',
        'notepadxx-flow-process-pattern',
        'notepadxx-flow-process',
        'notepadxx-flow-decision',
        'notepadxx-flow-terminator',
        'notepadxx-data-entity-table',
        'notepadxx-ui-window',
        'notepadxx-ui-button',
        'notepadxx-ui-input',
        'notepadxx-ui-card',
      ];

      for (const id of legacyIds) {
        expect(CURATED_STENCIL_IDS.has(id)).toBe(true);
      }
    });

    it('safely removed AWS stencils from curated starter library', () => {
      const removedAwsIds = [
        'notepadxx-aws-ec2',
        'notepadxx-aws-s3',
        'notepadxx-aws-lambda',
        'notepadxx-aws-rds',
        'notepadxx-aws-vpc-subnet',
        'notepadxx-aws-alb',
      ];
      for (const id of removedAwsIds) {
        expect(CURATED_STENCIL_IDS.has(id)).toBe(false);
      }
      expect(CURATED_STENCIL_DEFS.some((d) => d.category === 'AWS')).toBe(false);
    });
  });

  describe('buildExcalidrawMarketplaceUrl', () => {
    const returnUrl = 'http://localhost:5173/return-target';
    const token = 'test-token-xyz';

    it('serializes default theme as light in the query string', () => {
      const urlStr = buildExcalidrawMarketplaceUrl(returnUrl, token);
      const url = new URL(urlStr);

      expect(url.hostname).toBe(MARKETPLACE_HOST);
      expect(url.searchParams.get('target')).toBe(TARGET_WINDOW_NAME);
      expect(url.searchParams.get('referrer')).toBe(returnUrl);
      expect(url.searchParams.get('token')).toBe(token);
      expect(url.searchParams.get('theme')).toBe('light');
      expect(urlStr).toContain('&theme=light');
    });

    it('serializes explicit light theme in query string', () => {
      const urlStr = buildExcalidrawMarketplaceUrl(returnUrl, token, 'light');
      const url = new URL(urlStr);
      expect(url.searchParams.get('theme')).toBe('light');
      expect(urlStr).toContain('&theme=light');
    });

    it('serializes explicit dark theme in query string', () => {
      const urlStr = buildExcalidrawMarketplaceUrl(returnUrl, token, 'dark');
      const url = new URL(urlStr);
      expect(url.searchParams.get('theme')).toBe('dark');
      expect(urlStr).toContain('&theme=dark');
    });
  });

  describe('isSafeLibraryLink & sanitizeLibraryLink', () => {
    it('accepts safe schemes: http, https, mailto', () => {
      expect(isSafeLibraryLink('http://example.com')).toBe(true);
      expect(isSafeLibraryLink('https://example.com/item')).toBe(true);
      expect(isSafeLibraryLink('https://example.com/path?foo=bar#section')).toBe(true);
      expect(isSafeLibraryLink('mailto:user@example.com')).toBe(true);
    });

    it('rejects malicious schemes: javascript, data, vbscript, file', () => {
      expect(isSafeLibraryLink('javascript:alert(1)')).toBe(false);
      expect(isSafeLibraryLink('javascript://alert(1)')).toBe(false);
      expect(isSafeLibraryLink('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafeLibraryLink('vbscript:msgbox(1)')).toBe(false);
      expect(isSafeLibraryLink('file:///etc/passwd')).toBe(false);
    });

    it('rejects malformed inputs and protocol-relative URLs', () => {
      expect(isSafeLibraryLink('//evil.com')).toBe(false);
      expect(isSafeLibraryLink('/path/only')).toBe(false);
      expect(isSafeLibraryLink('not a url')).toBe(false);
      expect(isSafeLibraryLink('http://')).toBe(false);
      expect(isSafeLibraryLink('mailto:')).toBe(false);
    });

    it('rejects strings with control characters', () => {
      expect(isSafeLibraryLink('https://example.com\x00/bad')).toBe(false);
      expect(isSafeLibraryLink('https://example.com\x1f/bad')).toBe(false);
      expect(isSafeLibraryLink('https://example.com\x7f/bad')).toBe(false);
      expect(isSafeLibraryLink('https://example.com\x08/bad')).toBe(false);
    });

    it('rejects empty strings and non-string inputs', () => {
      expect(isSafeLibraryLink('')).toBe(false);
      expect(isSafeLibraryLink('   ')).toBe(false);
      expect(isSafeLibraryLink(null)).toBe(false);
      expect(isSafeLibraryLink(undefined)).toBe(false);
      expect(isSafeLibraryLink(123)).toBe(false);
      expect(isSafeLibraryLink({})).toBe(false);
      expect(isSafeLibraryLink([])).toBe(false);
    });

    it('sanitizeLibraryLink returns trimmed safe link or null', () => {
      expect(sanitizeLibraryLink('  https://example.com/item  ')).toBe('https://example.com/item');
      expect(sanitizeLibraryLink('http://example.com')).toBe('http://example.com');
      expect(sanitizeLibraryLink('mailto:user@example.com')).toBe('mailto:user@example.com');
      expect(sanitizeLibraryLink('javascript:alert(1)')).toBeNull();
      expect(sanitizeLibraryLink('data:text/html,<script>alert(1)</script>')).toBeNull();
      expect(sanitizeLibraryLink('//evil.com')).toBeNull();
      expect(sanitizeLibraryLink('https://example.com\x00')).toBeNull();
      expect(sanitizeLibraryLink('')).toBeNull();
      expect(sanitizeLibraryLink('   ')).toBeNull();
      expect(sanitizeLibraryLink(null)).toBeNull();
      expect(sanitizeLibraryLink(undefined)).toBeNull();
      expect(sanitizeLibraryLink(42)).toBeNull();
    });
  });

  describe('Chunk 5.2: Library Management & Favorites Engine', () => {
    function memoryStore(initialItems?: LibraryItems): LibraryStore & { value?: LibraryItems; favs?: string[]; hidden?: string[] } {
      const store: LibraryStore & { value?: LibraryItems; favs?: string[]; hidden?: string[] } = {
        value: initialItems ? [...initialItems] : undefined,
        favs: undefined,
        hidden: undefined,
        async get() {
          return store.value;
        },
        async put(items) {
          store.value = items;
        },
        async getFavorites() {
          return store.favs;
        },
        async putFavorites(ids) {
          store.favs = ids;
        },
        async getHiddenStarters() {
          return store.hidden;
        },
        async putHiddenStarters(ids) {
          store.hidden = ids;
        },
      };
      return store;
    }

    beforeEach(() => {
      localStorage.clear();
      setLibraryStoreForTesting(memoryStore());
    });

    afterEach(() => {
      localStorage.clear();
      setLibraryStoreForTesting(null);
    });

    describe('isProtectedLibraryItem & Curated Stencil Protection', () => {
      it('identifies curated built-in stencils by notepadxx- prefix and catalog ID', () => {
        expect(isProtectedLibraryItem({ id: 'notepadxx-arch-service' })).toBe(true);
        expect(isProtectedLibraryItem({ id: 'notepadxx-flow-process' })).toBe(true);
        expect(isProtectedLibraryItem({ id: 'notepadxx-data-pipeline-etl' })).toBe(true);
        expect(isProtectedLibraryItem({ id: 'notepadxx-ui-navbar' })).toBe(true);
      });

      it('identifies curated starter stencils by tier property', () => {
        expect(isProtectedLibraryItem({ id: 'some-id', tier: 'starter' })).toBe(true);
        expect(isProtectedLibraryItem({ id: 'some-id', source: 'starter' })).toBe(true);
      });

      it('returns false for imported and custom items', () => {
        expect(isProtectedLibraryItem({ id: 'custom-12345' })).toBe(false);
        expect(isProtectedLibraryItem({ id: 'imported-stick-figures-1' })).toBe(false);
        expect(isProtectedLibraryItem({ id: 'notepadxx-custom', tier: 'imported' })).toBe(false);
        expect(isProtectedLibraryItem(null)).toBe(false);
        expect(isProtectedLibraryItem(undefined)).toBe(false);
        expect(isProtectedLibraryItem({})).toBe(false);
      });
    });

    describe('createUserLibraryItem & addUserLibraryItem', () => {
      it('creates a custom library item with normalized elements and metadata', () => {
        const rawElements = [
          {
            id: 'raw-1',
            type: 'rectangle',
            x: 100,
            y: 50,
            width: 120,
            height: 60,
            locked: true,
          },
        ];
        const item = createUserLibraryItem({
          name: '  Custom Widget  ',
          category: '  UI Components  ',
          elements: rawElements,
        });

        expect(item.id).toMatch(/^custom-\d+-[a-z0-9]+$/);
        expect(item.name).toBe('Custom Widget');
        expect(item.category).toBe('UI Components');
        expect(item.status).toBe('published');
        expect(item.tier).toBe('imported');
        expect(typeof item.created).toBe('number');
        expect(item.elements).toHaveLength(1);
        // Element normalization checks
        const el = item.elements[0] as Record<string, unknown>;
        expect(el.locked).toBe(false);
        expect(el.angle).toBe(0);
        expect(el.roundness).toBeDefined();
      });

      it('defaults category to "Custom" if omitted or blank', () => {
        const elements = [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }];
        const itemWithoutCat = createUserLibraryItem({ name: 'Icon Shape', elements });
        expect(itemWithoutCat.category).toBe('Custom');

        const itemWithBlankCat = createUserLibraryItem({ name: 'Icon Shape 2', category: '   ', elements });
        expect(itemWithBlankCat.category).toBe('Custom');
      });

      it('validates name and elements, throwing descriptive errors', () => {
        const validElements = [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }];
        expect(() => createUserLibraryItem({ name: '', elements: validElements })).toThrow(/Item name must be a non-empty string/);
        expect(() => createUserLibraryItem({ name: '   ', elements: validElements })).toThrow(/Item name must be a non-empty string/);
        expect(() => createUserLibraryItem({ name: 123 as unknown as string, elements: validElements })).toThrow(/Item name must be a non-empty string/);
        expect(() => createUserLibraryItem({ name: 'Box', elements: [] })).toThrow(/Item elements must be a non-empty array/);
        expect(() => createUserLibraryItem(null as unknown as { name: string; elements: [] })).toThrow(/Invalid item parameters/);
      });

      it('addUserLibraryItem appends item to library and persists it', async () => {
        const item = createUserLibraryItem({
          name: 'Database Node',
          category: 'Backend',
          elements: [{ id: 'el-db', type: 'ellipse', x: 0, y: 0, width: 80, height: 80 }],
        });

        const updated = await addUserLibraryItem(item);
        expect(updated).toHaveLength(1);
        expect(updated[0].id).toBe(item.id);

        const loaded = await loadExcalidrawLibrary();
        expect(loaded).toHaveLength(1);
        expect(loaded[0].id).toBe(item.id);
      });

      it('addUserLibraryItem refuses to overwrite or mutate protected built-in items', async () => {
        const protectedItem = {
          id: 'notepadxx-arch-service',
          status: 'published' as const,
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter' as const,
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        } as unknown as LibraryItems[number];

        await expect(addUserLibraryItem(protectedItem)).rejects.toThrow(/Cannot mutate or overwrite protected built-in library item/);
      });
    });

    describe('deleteLibraryItem & deleteLibraryCategory', () => {
      it('deletes custom library item and returns updated library', async () => {
        const item1 = createUserLibraryItem({
          name: 'Item 1',
          category: 'MyCat',
          elements: [{ id: 'e1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        const item2 = createUserLibraryItem({
          name: 'Item 2',
          category: 'MyCat',
          elements: [{ id: 'e2', type: 'ellipse', x: 0, y: 0, width: 60, height: 60 }],
        });

        await addUserLibraryItem(item1);
        await addUserLibraryItem(item2);
        expect(await loadExcalidrawLibrary()).toHaveLength(2);

        const remaining = await deleteLibraryItem(item1.id);
        expect(remaining).toHaveLength(1);
        expect(remaining[0].id).toBe(item2.id);

        const reloaded = await loadExcalidrawLibrary();
        expect(reloaded).toHaveLength(1);
        expect(reloaded[0].id).toBe(item2.id);
      });

      it('deleteLibraryItem on a starter ID hides it and removes it from favorites without throwing', async () => {
        const starterId = 'notepadxx-arch-service';
        await toggleFavoriteItem(starterId);
        expect(isItemFavorite(starterId)).toBe(true);

        const result = await deleteLibraryItem(starterId);
        expect(result).toBeDefined();

        const hidden = await getHiddenStarterItemIds();
        expect(hidden.has(starterId)).toBe(true);
        expect(isItemFavorite(starterId)).toBe(false);
      });

      it('deleteLibraryItem on an imported item deletes it as before', async () => {
        const item = createUserLibraryItem({
          name: 'Deletable Custom Item',
          category: 'Custom',
          elements: [{ id: 'del-item-1', type: 'rectangle', x: 0, y: 0, width: 60, height: 40 }],
        });
        await addUserLibraryItem(item);
        const beforeDelete = await loadExcalidrawLibrary();
        expect(beforeDelete.some((i) => i.id === item.id)).toBe(true);

        const afterDelete = await deleteLibraryItem(item.id);
        expect(afterDelete.some((i) => i.id === item.id)).toBe(false);

        const hidden = await getHiddenStarterItemIds();
        expect(hidden.has(item.id)).toBe(false);
      });

      it('deleteLibraryItem removes deleted item from favorites automatically', async () => {
        const item = createUserLibraryItem({
          name: 'Favorite Shape',
          category: 'Shapes',
          elements: [{ id: 'e-fav', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);
        await toggleFavoriteItem(item.id);
        expect(isItemFavorite(item.id)).toBe(true);

        await deleteLibraryItem(item.id);
        expect(isItemFavorite(item.id)).toBe(false);
        const favs = await loadFavoriteItemIds();
        expect(favs.has(item.id)).toBe(false);
      });

      it('getStarterCategories returns canonical starter categories in order', () => {
        const categories = getStarterCategories();
        expect(categories).toEqual(['Software Architecture', 'Flowchart', 'Database', 'UI Wireframe']);
      });

      it('deleteLibraryCategory deletes a starter category by hiding all matching stencils and cleaning up favorites', async () => {
        const starter = buildCuratedStarterLibrary(((s: unknown) => s) as never);
        await saveExcalidrawLibrary(starter);

        const archDefs = CURATED_STENCIL_DEFS.filter(
          (d) => normalizeCategoryMatchKey(d.category) === 'software-architecture'
        );
        expect(archDefs.length).toBeGreaterThan(0);

        const favId = archDefs[0].id;
        await toggleFavoriteItem(favId);
        expect(isItemFavorite(favId)).toBe(true);

        const updated = await deleteLibraryCategory('Software Architecture', 'starter');
        expect(updated).toBeDefined();

        const hiddenIds = await getHiddenStarterItemIds();
        for (const def of archDefs) {
          expect(hiddenIds.has(def.id)).toBe(true);
        }

        expect(isItemFavorite(favId)).toBe(false);
        const favs = await loadFavoriteItemIds();
        expect(favs.has(favId)).toBe(false);

        const { starterTier } = groupLibraryItemsByTier(starter, undefined, hiddenIds);
        const archGroup = starterTier.groups.find((g) => g.category === 'Software Architecture');
        expect(archGroup).toBeUndefined();

        expect(starterTier.groups.some((g) => g.category === 'Flowchart')).toBe(true);
        expect(starterTier.groups.some((g) => g.category === 'Database')).toBe(true);

        await resetStarterStencils();
        const freshHidden = await getHiddenStarterItemIds();
        expect(freshHidden.size).toBe(0);

        const restoredTier = groupLibraryItemsByTier(starter, undefined, freshHidden).starterTier;
        const restoredArch = restoredTier.groups.find((g) => g.category === 'Software Architecture');
        expect(restoredArch).toBeDefined();
        expect(restoredArch?.items.length).toBe(archDefs.length);
      });

      it('deleteLibraryCategory handles bracketed, slugified, and unbracketed starter category names', async () => {
        const starter = buildCuratedStarterLibrary(((s: unknown) => s) as never);
        await saveExcalidrawLibrary(starter);

        const flowDefs = CURATED_STENCIL_DEFS.filter(
          (d) => normalizeCategoryMatchKey(d.category) === 'flowchart'
        );
        expect(flowDefs.length).toBeGreaterThan(0);

        await deleteLibraryCategory('[Flowchart]', 'starter');

        const hiddenIds = await getHiddenStarterItemIds();
        for (const def of flowDefs) {
          expect(hiddenIds.has(def.id)).toBe(true);
        }

        await resetStarterStencils();
      });

      it('deleteLibraryCategory removes only non-curated items in category and cleans up favorites', async () => {
        const itemA = createUserLibraryItem({
          name: 'Card A',
          category: 'Temporary Category',
          elements: [{ id: 'eA', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        const itemB = createUserLibraryItem({
          name: 'Card B',
          category: 'Temporary Category',
          elements: [{ id: 'eB', type: 'rectangle', x: 10, y: 10, width: 60, height: 60 }],
        });
        const itemKeep = createUserLibraryItem({
          name: 'Card C',
          category: 'Keep Category',
          elements: [{ id: 'eC', type: 'rectangle', x: 20, y: 20, width: 70, height: 70 }],
        });

        await addUserLibraryItem(itemA);
        await addUserLibraryItem(itemB);
        await addUserLibraryItem(itemKeep);

        await toggleFavoriteItem(itemA.id);
        await toggleFavoriteItem(itemKeep.id);
        expect(isItemFavorite(itemA.id)).toBe(true);
        expect(isItemFavorite(itemKeep.id)).toBe(true);

        const remaining = await deleteLibraryCategory('Temporary Category', 'imported');
        expect(remaining).toHaveLength(1);
        expect(remaining[0].id).toBe(itemKeep.id);

        expect(isItemFavorite(itemA.id)).toBe(false);
        expect(isItemFavorite(itemKeep.id)).toBe(true);
      });

      it('deletes category when given bracketed category name like "[Community Stencils]"', async () => {
        const item = createUserLibraryItem({
          name: 'Bracketed Target Item',
          category: 'Community Stencils',
          elements: [{ id: 'e-b1', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);
        const before = await loadExcalidrawLibrary();
        expect(before.some((i) => i.id === item.id)).toBe(true);

        const updated = await deleteLibraryCategory('[Community Stencils]', 'imported');
        expect(updated.some((i) => i.id === item.id)).toBe(false);
      });

      it('deletes category when given case variations ("community stencils" vs "Community Stencils")', async () => {
        const item = createUserLibraryItem({
          name: 'Case Target Item',
          category: 'Community Stencils',
          elements: [{ id: 'e-case', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);

        const updated = await deleteLibraryCategory('community stencils', 'imported');
        expect(updated.some((i) => i.id === item.id)).toBe(false);
      });

      it('deletes category when given slug variations ("community-stencils")', async () => {
        const item = createUserLibraryItem({
          name: 'Slug Target Item',
          category: 'Community Stencils',
          elements: [{ id: 'e-slug', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);

        const updated = await deleteLibraryCategory('community-stencils', 'imported');
        expect(updated.some((i) => i.id === item.id)).toBe(false);
      });

      it('purges items without IDs that belong to the deleted category', async () => {
        const itemNoId = {
          name: '[Temporary Cat] Shape without ID',
          category: 'Temporary Cat',
          tier: 'imported' as const,
          elements: [{ type: 'rectangle', x: 0, y: 0, width: 40, height: 40 }],
        };
        const itemWithId = createUserLibraryItem({
          name: 'Keep Item',
          category: 'Other Cat',
          elements: [{ id: 'e-keep', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await saveExcalidrawLibrary([itemNoId, itemWithId] as unknown as LibraryItems);

        const updated = await deleteLibraryCategory('Temporary Cat', 'imported');
        expect(updated).toHaveLength(1);
        expect((updated[0] as { id?: string }).id).toBe(itemWithId.id);
      });

      it('purges all imported items down to 0, leaving only starter stencils (importedTier.totalItems === 0)', async () => {
        const starter = buildCuratedStarterLibrary((skeleton: never) => skeleton as unknown);
        const imported1 = createUserLibraryItem({
          name: 'Pack 1 Item 1',
          category: 'Community Stencils',
          elements: [{ id: 'p1', type: 'rectangle', x: 0, y: 0, width: 40, height: 40 }],
        });
        const imported2 = createUserLibraryItem({
          name: 'Pack 1 Item 2',
          category: 'Community Stencils',
          elements: [{ id: 'p2', type: 'ellipse', x: 10, y: 10, width: 40, height: 40 }],
        });

        await saveExcalidrawLibrary([...starter, imported1, imported2] as unknown as LibraryItems);

        const beforeGroups = groupLibraryItemsByTier(await loadExcalidrawLibrary());
        expect(beforeGroups.importedTier.totalItems).toBe(2);

        const updated = await deleteLibraryCategory('Community Stencils', 'imported');
        const afterGroups = groupLibraryItemsByTier(updated);

        expect(afterGroups.importedTier.totalItems).toBe(0);
        expect(afterGroups.importedTier.groups).toHaveLength(0);
        expect(afterGroups.starterTier.totalItems).toBe(beforeGroups.starterTier.totalItems);
      });

      it('cleans up itemCategoryRegistry when deleting category', async () => {
        const item = createUserLibraryItem({
          name: 'Registered Item',
          category: 'To Clean',
          elements: [{ id: 'el-clean', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);
        const fp = fingerprintLibraryItem(item);

        resolveLibraryItemCategoryAndName(item);
        expect(itemCategoryRegistry.has(item.id)).toBe(true);
        if (fp) {
          expect(itemCategoryRegistry.has(fp)).toBe(true);
        }

        await deleteLibraryCategory('To Clean', 'imported');

        expect(itemCategoryRegistry.has(item.id)).toBe(false);
        if (fp) {
          expect(itemCategoryRegistry.has(fp)).toBe(false);
        }
      });

      it('deleteLibraryItem cleans up itemCategoryRegistry for id and fingerprint', async () => {
        const item = createUserLibraryItem({
          name: 'Single Registered Item',
          category: 'Single Cat',
          elements: [{ id: 'el-single', type: 'rectangle', x: 0, y: 0, width: 50, height: 50 }],
        });
        await addUserLibraryItem(item);
        const fp = fingerprintLibraryItem(item);

        resolveLibraryItemCategoryAndName(item);
        expect(itemCategoryRegistry.has(item.id)).toBe(true);
        if (fp) {
          expect(itemCategoryRegistry.has(fp)).toBe(true);
        }

        await deleteLibraryItem(item.id);

        expect(itemCategoryRegistry.has(item.id)).toBe(false);
        if (fp) {
          expect(itemCategoryRegistry.has(fp)).toBe(false);
        }
      });

      it('throws error when categoryName produces empty normalized key', async () => {
        await expect(deleteLibraryCategory('', 'imported')).rejects.toThrow('Invalid category name.');
        await expect(deleteLibraryCategory('   ', 'imported')).rejects.toThrow('Invalid category name.');
        await expect(deleteLibraryCategory('[]', 'imported')).rejects.toThrow('Invalid category name.');
        await expect(deleteLibraryCategory('---', 'imported')).rejects.toThrow('Invalid category name.');
      });
    });

    describe('Favorites Engine & Offline Persistence', () => {
      it('uses expected storage and localStorage keys', () => {
        expect(EXCALIDRAW_FAVORITES_KEY).toBe('excalidraw_favorite_ids');
        expect(LOCAL_STORAGE_FAVORITES_KEY).toBe('notepadxx_excalidraw_favorites');
      });

      it('toggles item favorite state on and off', async () => {
        const id = 'custom-item-123';
        expect(isItemFavorite(id)).toBe(false);

        const nowFav = await toggleFavoriteItem(id);
        expect(nowFav).toBe(true);
        expect(isItemFavorite(id)).toBe(true);
        expect(getFavoriteItemIdsSync().has(id)).toBe(true);

        const unfaved = await toggleFavoriteItem(id);
        expect(unfaved).toBe(false);
        expect(isItemFavorite(id)).toBe(false);
        expect(getFavoriteItemIdsSync().has(id)).toBe(false);
      });

      it('un-favoriting an item does NOT delete the item from the library', async () => {
        const item = createUserLibraryItem({
          name: 'Important Stencil',
          category: 'General',
          elements: [{ id: 'e-imp', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        });
        await addUserLibraryItem(item);
        expect(await loadExcalidrawLibrary()).toHaveLength(1);

        // Favorite it
        await toggleFavoriteItem(item.id);
        expect(isItemFavorite(item.id)).toBe(true);

        // Unfavorite it
        await toggleFavoriteItem(item.id);
        expect(isItemFavorite(item.id)).toBe(false);

        // Verify item is STILL in the library!
        const libraryItems = await loadExcalidrawLibrary();
        expect(libraryItems).toHaveLength(1);
        expect(libraryItems[0].id).toBe(item.id);
      });

      it('syncs favorites with localStorage for synchronous initial hydration', async () => {
        await saveFavoriteItemIds(['fav-1', 'fav-2']);
        const storedJson = localStorage.getItem(LOCAL_STORAGE_FAVORITES_KEY);
        expect(storedJson).toBeDefined();
        expect(JSON.parse(storedJson!)).toEqual(['fav-1', 'fav-2']);

        // Simulate next session / reload by wiping memory cache
        setLibraryStoreForTesting(null);
        // Synchronous inquiry should immediately re-hydrate from localStorage
        expect(isItemFavorite('fav-1')).toBe(true);
        expect(isItemFavorite('fav-2')).toBe(true);
        expect(isItemFavorite('fav-other')).toBe(false);
        expect(getFavoriteItemIdsSync()).toEqual(new Set(['fav-1', 'fav-2']));
      });
    });

    describe('groupLibraryItemsByTier with Favorites', () => {
      it('populates favoritesGroup when matching favorite IDs exist', () => {
        const starterItem = {
          id: 'notepadxx-arch-service',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        };
        const customItem = {
          id: 'custom-widget-1',
          status: 'published',
          created: 2,
          name: '[UI] Custom Widget',
          category: 'UI',
          tier: 'imported',
          elements: [{ id: 'el-2', type: 'ellipse', x: 10, y: 10, width: 60, height: 60 }],
        };
        const items = [starterItem, customItem] as unknown as LibraryItems;
        const favoriteIds = new Set(['notepadxx-arch-service', 'custom-widget-1']);

        const grouped = groupLibraryItemsByTier(items, favoriteIds);
        expect(grouped.favoritesGroup).toBeDefined();
        expect(grouped.favoritesGroup?.key).toBe('favorites:Favorites');
        expect(grouped.favoritesGroup?.category).toBe('Favorites');
        expect(grouped.favoritesGroup?.slug).toBe('favorites');
        expect(grouped.favoritesGroup?.items).toHaveLength(2);

        const idsInFavorites = grouped.favoritesGroup?.items.map((i) => i.id);
        expect(idsInFavorites).toContain('notepadxx-arch-service');
        expect(idsInFavorites).toContain('custom-widget-1');
      });

      it('omits favoritesGroup when favoriteIds is undefined or has no matches', () => {
        const customItem = {
          id: 'custom-widget-1',
          status: 'published',
          created: 2,
          name: '[UI] Custom Widget',
          category: 'UI',
          tier: 'imported',
          elements: [{ id: 'el-2', type: 'ellipse', x: 10, y: 10, width: 60, height: 60 }],
        };
        const items = [customItem] as unknown as LibraryItems;

        const withoutFavs = groupLibraryItemsByTier(items);
        expect(withoutFavs.favoritesGroup).toBeUndefined();

        const withUnmatchedFavs = groupLibraryItemsByTier(items, new Set(['non-existent-id']));
        expect(withUnmatchedFavs.favoritesGroup).toBeUndefined();
      });
    });

    describe('exportCustomLibraryJson', () => {
      it('exports custom library items and favorited starter items to valid .excalidrawlib JSON', () => {
        const starterUnfav = {
          id: 'notepadxx-arch-service',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        };
        const starterFav = {
          id: 'notepadxx-flow-process',
          status: 'published',
          created: 1,
          name: '[Flowchart] Process Block',
          category: 'Flowchart',
          tier: 'starter',
          elements: [{ id: 'el-2', type: 'rectangle', x: 0, y: 0, width: 120, height: 80 }],
        };
        const customItem = {
          id: 'custom-shape-1',
          status: 'published',
          created: 100,
          name: '[Custom] Custom Shape',
          category: 'Custom',
          tier: 'imported',
          elements: [{ id: 'el-3', type: 'rectangle', x: 0, y: 0, width: 80, height: 40 }],
        };

        const allItems = [starterUnfav, starterFav, customItem] as unknown as LibraryItems;
        const favorites = new Set(['notepadxx-flow-process']);

        const json = exportCustomLibraryJson(allItems, favorites);
        const parsed = JSON.parse(json);

        expect(parsed.type).toBe('excalidrawlib');
        expect(parsed.version).toBe(2);
        expect(Array.isArray(parsed.libraryItems)).toBe(true);

        const exportedIds = parsed.libraryItems.map((item: { id: string }) => item.id);
        // Custom item is included
        expect(exportedIds).toContain('custom-shape-1');
        // Favorited starter item is included
        expect(exportedIds).toContain('notepadxx-flow-process');
        // Un-favorited starter item is EXCLUDED
        expect(exportedIds).not.toContain('notepadxx-arch-service');

        // Verify parseExcalidrawLibraryJson can parse it back
        const roundTripped = parseExcalidrawLibraryJson(json, 'my-exported-library.excalidrawlib');
        expect(roundTripped).toHaveLength(2);
      });
    });

    describe('Offline Starter Stencils Library Management & User Customization', () => {
      it('hiding a built-in starter stencil removes it from groupLibraryItemsByTier', async () => {
        const starterItem1 = {
          id: 'notepadxx-arch-service',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        };
        const starterItem2 = {
          id: 'notepadxx-arch-database',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Database Store',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-2', type: 'rectangle', x: 0, y: 0, width: 120, height: 80 }],
        };
        const items = [starterItem1, starterItem2] as unknown as LibraryItems;

        const before = groupLibraryItemsByTier(items);
        expect(before.starterTier.totalItems).toBe(2);
        expect(before.starterTier.groups[0].items.map((i) => i.id)).toContain('notepadxx-arch-service');

        await hideStarterStencil('notepadxx-arch-service');

        const after = groupLibraryItemsByTier(items);
        expect(after.starterTier.totalItems).toBe(1);
        expect(after.starterTier.groups[0].items.map((i) => i.id)).not.toContain('notepadxx-arch-service');
        expect(after.starterTier.groups[0].items.map((i) => i.id)).toContain('notepadxx-arch-database');
      });

      it('built-in static assets (STARTER_STENCILS) remain unmodified in memory', async () => {
        const initialCount = STARTER_STENCILS.length;
        const initialFirstId = STARTER_STENCILS[0].id;

        await hideStarterStencil(initialFirstId);
        await deleteLibraryItem(initialFirstId);

        expect(STARTER_STENCILS.length).toBe(initialCount);
        expect(STARTER_STENCILS[0].id).toBe(initialFirstId);
        expect(STARTER_STENCILS.some((s) => s.id === initialFirstId)).toBe(true);
      });

      it('resetStarterStencils restores all built-in stencils', async () => {
        const starterItem = {
          id: 'notepadxx-flow-process',
          status: 'published',
          created: 1,
          name: '[Flowchart] Process Block',
          category: 'Flowchart',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        };
        const items = [starterItem] as unknown as LibraryItems;

        await hideStarterStencil(starterItem.id);
        const hiddenBefore = await getHiddenStarterItemIds();
        expect(hiddenBefore.has(starterItem.id)).toBe(true);

        const groupsHidden = groupLibraryItemsByTier(items);
        expect(groupsHidden.starterTier.totalItems).toBe(0);

        await resetStarterStencils();
        const hiddenAfter = await getHiddenStarterItemIds();
        expect(hiddenAfter.size).toBe(0);

        const groupsRestored = groupLibraryItemsByTier(items);
        expect(groupsRestored.starterTier.totalItems).toBe(1);
      });

      it('unhideStarterStencil restores a single hidden stencil', async () => {
        await hideStarterStencil('notepadxx-arch-service');
        await hideStarterStencil('notepadxx-flow-process');

        let hidden = await getHiddenStarterItemIds();
        expect(hidden.has('notepadxx-arch-service')).toBe(true);
        expect(hidden.has('notepadxx-flow-process')).toBe(true);

        await unhideStarterStencil('notepadxx-arch-service');

        hidden = await getHiddenStarterItemIds();
        expect(hidden.has('notepadxx-arch-service')).toBe(false);
        expect(hidden.has('notepadxx-flow-process')).toBe(true);
      });

      it('omits empty category groups when all items in category are hidden, but preserves tier structure', async () => {
        const starterItem = {
          id: 'notepadxx-arch-service',
          status: 'published',
          created: 1,
          name: '[Software Architecture] Service Block',
          category: 'Software Architecture',
          tier: 'starter',
          elements: [{ id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 100, height: 50 }],
        };
        const items = [starterItem] as unknown as LibraryItems;

        await hideStarterStencil(starterItem.id);

        const groups = groupLibraryItemsByTier(items);
        expect(groups.starterTier).toBeDefined();
        expect(groups.starterTier.tier).toBe('starter');
        expect(groups.starterTier.title).toBe('Offline Stencils');
        expect(groups.starterTier.groups).toHaveLength(0);
        expect(groups.starterTier.totalItems).toBe(0);
      });

      it('syncs hidden starters with localStorage for synchronous initial hydration', async () => {
        localStorage.setItem(
          LOCAL_STORAGE_HIDDEN_STARTERS_KEY,
          JSON.stringify(['notepadxx-ui-navbar'])
        );
        setLibraryStoreForTesting(null);

        const syncIds = getHiddenStarterItemIdsSync();
        expect(syncIds.has('notepadxx-ui-navbar')).toBe(true);

        const asyncIds = await getHiddenStarterItemIds();
        expect(asyncIds.has('notepadxx-ui-navbar')).toBe(true);
      });
    });
  });
});
