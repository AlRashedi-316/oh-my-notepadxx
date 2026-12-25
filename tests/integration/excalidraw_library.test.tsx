// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURATED_STENCIL_DEFS,
  EXCALIDRAW_MARKETPLACE_CATALOG_URL,
  LIBRARY_UPDATED_EVENT,
  MARKETPLACE_HOST,
  buildCuratedStarterLibrary,
  deduplicateLibraryItems,
  deriveCategoryFromLibrarySource,
  excalidrawLibraryAdapter,
  fetchExcalidrawMarketplaceCatalog,
  groupLibraryItemsByCategory,
  groupLibraryItemsByTier,
  getPendingImportCategory,
  installOfficialMarketplaceLibrary,
  isCuratedStarterItem,
  isMarketplaceLink,
  libraryReturnUrlFor,
  loadExcalidrawLibrary,
  normalizeCommunityLibraryUrl,
  parseExcalidrawLibraryJson,
  saveExcalidrawLibrary,
  searchLocalAndMarketplaceStencils,
  setLibraryStoreForTesting,
  setPendingImportCategory,
  OFFLINE_MARKETPLACE_MESSAGE,
  buildExcalidrawMarketplaceUrl,
  computeViewportCenterScene,
  computeElementsBoundingBox,
  normalizeStencilElements,
  prepareStencilElementsForInsert,
  TARGET_WINDOW_NAME,
  type LibraryStore,
} from '../../src/lib/excalidraw-library';
import { convertToExcalidrawElements } from '@excalidraw/excalidraw';
import type { LibraryItems } from '@excalidraw/excalidraw/types';

function memoryStore(): LibraryStore & { value?: LibraryItems } {
  const store: LibraryStore & { value?: LibraryItems } = {
    value: undefined,
    async get() { return store.value; },
    async put(items) { store.value = items; },
  };
  return store;
}

describe('Issues 3, 4, 11, 12 & 13: Excalidraw library persistence, de-duplication, and categorization', () => {
  beforeEach(() => setLibraryStoreForTesting(memoryStore()));
  afterEach(() => setLibraryStoreForTesting(null));

  it('loads and seeds curated starter stencils when store is empty', async () => {
    expect(await loadExcalidrawLibrary()).toEqual([]);
    const result = await excalidrawLibraryAdapter.load({ source: 'load' } as never);
    expect(result?.libraryItems.length).toBe(CURATED_STENCIL_DEFS.length);
    expect(await loadExcalidrawLibrary()).toHaveLength(CURATED_STENCIL_DEFS.length);
  });

  it('round-trips library items through the persistence adapter (survives reload)', async () => {
    const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    await excalidrawLibraryAdapter.save({ libraryItems: starter });
    const loaded = await loadExcalidrawLibrary();
    expect(loaded).toHaveLength(starter.length);
    await saveExcalidrawLibrary([]);
    expect(await loadExcalidrawLibrary()).toEqual([]);
  });

  it('builds the curated offline starter library as valid v2 library items with real elements', async () => {
    const items = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    expect(items).toHaveLength(CURATED_STENCIL_DEFS.length);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    for (const item of items) {
      expect(['published', 'unpublished']).toContain(item.status);
      expect(item.elements.length).toBeGreaterThan(0);
      for (const el of item.elements) {
        expect(typeof el.id).toBe('string');
        expect(typeof el.type).toBe('string');
      }
    }
  });

  it('contains zero standalone arrow elements (Issue 12: native Excalidraw arrows are default)', () => {
    for (const def of CURATED_STENCIL_DEFS) {
      for (const shape of def.skeleton) {
        expect(shape.type).not.toBe('arrow');
      }
    }
  });

  it('de-duplicates personal library items when Offline Stencils are loaded repeatedly (Issue 12)', () => {
    const firstLoad = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    const secondLoad = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    // Simulate Excalidraw regenerating item IDs on re-import
    const regeneratedIds = secondLoad.map((item, idx) => ({
      ...item,
      id: `regenerated-id-${idx}`,
    })) as unknown as LibraryItems;

    const merged = deduplicateLibraryItems([...firstLoad, ...regeneratedIds]);
    expect(merged).toHaveLength(firstLoad.length);
  });

  it('groups starter and imported stencils into Software Architecture, Flowchart, Database, and UI Wireframe categories (Issue 13)', () => {
    const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    const groups = groupLibraryItemsByCategory(starter);
    const categoryNames = groups.map((g) => g.category);

    expect(categoryNames).toContain('Software Architecture');
    expect(categoryNames).not.toContain('AWS');
    expect(categoryNames).toContain('Flowchart');
    expect(categoryNames).toContain('Database');
    expect(categoryNames).toContain('UI Wireframe');
  });

  it('auto-categorizes imported .excalidrawlib files based on library source name (Issue 13)', () => {
    expect(deriveCategoryFromLibrarySource('aws-architecture-icons.excalidrawlib')).toBe('AWS Architecture Icons');
    expect(deriveCategoryFromLibrarySource('stick-figures.excalidrawlib')).toBe('Stick Figures');
    expect(deriveCategoryFromLibrarySource('software-architecture.excalidrawlib')).toBe('Software Architecture');

    const sampleAwsLib = JSON.stringify({
      type: 'excalidrawlib',
      version: 2,
      libraryItems: [
        {
          id: 'aws-custom-1',
          status: 'published',
          created: 1700000000000,
          elements: [
            { id: 'el-1', type: 'rectangle', x: 0, y: 0, width: 120, height: 60, text: 'ECS Cluster' },
          ],
        },
      ],
    });

    const parsedAws = parseExcalidrawLibraryJson(sampleAwsLib, 'aws-architecture-icons.excalidrawlib');
    expect(parsedAws).toHaveLength(1);
    const groups = groupLibraryItemsByCategory(parsedAws);
    expect(groups[0].category).toBe('AWS Architecture Icons');
    expect(groups[0].items[0].displayName).toContain('ECS Cluster');
  });

  it('preserves distinct shapes sharing identical or generic names without dropping them (Line 322 fix)', () => {
    const shapes = [1, 2, 3, 4, 5].map((idx) => ({
      id: `custom-icon-${idx}`,
      name: 'Icon',
      category: 'Icons',
      elements: [
        { id: `el-${idx}`, type: 'rectangle', width: 50 + idx * 10, height: 50, text: `Icon ${idx}` },
      ],
    }));
    const deduped = deduplicateLibraryItems(shapes as unknown as LibraryItems);
    expect(deduped).toHaveLength(5);
  });

  it('segregates starter items into Tier 1 and community items into Tier 2 via groupLibraryItemsByTier', () => {
    const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    expect(isCuratedStarterItem(starter[0])).toBe(true);

    const communityLib = JSON.stringify({
      type: 'excalidrawlib',
      version: 2,
      libraryItems: [
        {
          id: 'community-stick-1',
          status: 'published',
          name: 'Running Stick',
          elements: [{ id: 's1', type: 'rectangle', width: 40, height: 80, text: 'database aws architecture' }],
        },
      ],
    });
    const parsedCommunity = parseExcalidrawLibraryJson(communityLib, 'stick-figures.excalidrawlib');
    expect(isCuratedStarterItem(parsedCommunity[0])).toBe(false);

    const combined = deduplicateLibraryItems([...starter, ...parsedCommunity]);

    const tiers = groupLibraryItemsByTier(combined);
    expect(tiers.starterTier.title).toBe('Offline Stencils');
    expect(tiers.starterTier.totalItems).toBe(starter.length);
    expect(tiers.importedTier.title).toBe('Imported from Excalidraw');
    expect(tiers.importedTier.totalItems).toBe(1);

    // Ensure community item with "database aws architecture" text is NOT guessed into starter categories
    expect(tiers.importedTier.groups[0].category).toBe('Stick Figures');
    expect(tiers.importedTier.groups[0].tier).toBe('imported');
    expect(tiers.starterTier.groups.every((g) => g.tier === 'starter')).toBe(true);
  });

  it('preserves pendingImportCategory across starter loading and clears only when imported items consume it', async () => {
    setPendingImportCategory('Stick Figures');
    expect(getPendingImportCategory()).toBe('Stick Figures');

    // Loading starter items
    const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    await saveExcalidrawLibrary(starter);

    // pendingImportCategory must survive starter saves!
    expect(getPendingImportCategory()).toBe('Stick Figures');

    // Saving imported non-starter items consumes pendingImportCategory
    const communityItems = [
      {
        id: 'stick-1',
        elements: [{ id: 'el-1', type: 'rectangle', width: 30, height: 60 }],
      },
    ] as unknown as LibraryItems;
    await saveExcalidrawLibrary(communityItems);

    expect(getPendingImportCategory()).toBeNull();
    const stored = await loadExcalidrawLibrary();
    const stick = stored.find((i) => i.id === 'stick-1');
    expect((stick as { category?: string }).category).toBe('Stick Figures');
  });

  it('rewrites libraries.excalidraw.com URLs to raw.githubusercontent.com for CORS support (Issue 11)', () => {
    const rawUrl = 'https://libraries.excalidraw.com/libraries/arach/software-architecture.excalidrawlib';
    expect(normalizeCommunityLibraryUrl(rawUrl)).toBe(
      'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/arach/software-architecture.excalidrawlib'
    );
  });

  it('allows raw.githubusercontent.com URLs under excalidraw/excalidraw-libraries/ and rejects all other hosts', () => {
    const validGithubUrl =
      'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/user/lib.excalidrawlib';
    expect(normalizeCommunityLibraryUrl(validGithubUrl)).toBe(validGithubUrl);

    // Reject non-whitelisted github repository
    expect(
      normalizeCommunityLibraryUrl('https://raw.githubusercontent.com/attacker/repo/main/lib.json')
    ).toBeNull();

    // Reject non-whitelisted hostnames
    expect(normalizeCommunityLibraryUrl('https://evil.com/libraries/lib.excalidrawlib')).toBeNull();
    expect(normalizeCommunityLibraryUrl('https://example.com/lib.json')).toBeNull();
    expect(normalizeCommunityLibraryUrl('https://github.com/excalidraw/excalidraw-libraries')).toBeNull();

    // Reject libraries.excalidraw.com if path does not start with /libraries/
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/other/lib.json')).toBeNull();
  });

  it('rejects non-HTTPS http:// community library URLs', () => {
    expect(
      normalizeCommunityLibraryUrl('http://libraries.excalidraw.com/libraries/arach/software-architecture.excalidrawlib')
    ).toBeNull();
    expect(
      normalizeCommunityLibraryUrl('http://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/user/lib.excalidrawlib')
    ).toBeNull();
  });

  it('BUG-07: normalizeCommunityLibraryUrl returns null on path traversal, encoded traversals, or malformed URLs', () => {
    // Direct traversal with ..
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/libraries/../secret.json')).toBeNull();
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/libraries/../../etc/passwd')).toBeNull();

    // Encoded traversal %2e%2e
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/libraries/%2e%2e/%2e%2e/passwd')).toBeNull();
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/libraries/%252e%252e/exploit')).toBeNull();
    expect(normalizeCommunityLibraryUrl('https://libraries.excalidraw.com/libraries/foo%2F..%2Fbar')).toBeNull();

    // Malformed and non-HTTP protocols
    expect(normalizeCommunityLibraryUrl('')).toBeNull();
    expect(normalizeCommunityLibraryUrl('   ')).toBeNull();
    expect(normalizeCommunityLibraryUrl('not-a-valid-url')).toBeNull();
    expect(normalizeCommunityLibraryUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeCommunityLibraryUrl('file:///etc/passwd')).toBeNull();
    expect(normalizeCommunityLibraryUrl('data:text/plain;base64,SGVsbG8=')).toBeNull();
  });

  it('BUG-07: ensures fetch is never invoked when library URL contains traversal or invalid tokens', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    try {
      const testCases = [
        'https://libraries.excalidraw.com/libraries/../secret.json',
        'https://libraries.excalidraw.com/libraries/%2e%2e/%2e%2e/passwd',
        'https://libraries.excalidraw.com/libraries/%252e%252e/exploit',
        'javascript:alert(1)',
        'not a url',
      ];
      for (const raw of testCases) {
        const normalized = normalizeCommunityLibraryUrl(raw);
        expect(normalized).toBeNull();
        if (normalized) {
          await fetch(normalized);
        }
      }
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('recognises only marketplace links and builds a hashless return URL', () => {
    expect(isMarketplaceLink(`https://${MARKETPLACE_HOST}/?target=x`)).toBe(true);
    expect(isMarketplaceLink('https://example.com/')).toBe(false);
    expect(isMarketplaceLink(null)).toBe(false);
    expect(libraryReturnUrlFor({ origin: 'http://localhost:5173', pathname: '/' })).toBe('http://localhost:5173/');
  });

  it('offline message explains the internet requirement and the redirect-back flow', () => {
    expect(OFFLINE_MARKETPLACE_MESSAGE).toMatch(/offline/i);
    expect(OFFLINE_MARKETPLACE_MESSAGE).toMatch(/internet access/i);
    expect(OFFLINE_MARKETPLACE_MESSAGE).toMatch(/redirected back/i);
  });

  it('performs per-import delta category tagging across multiple sequential imports (Issue 13)', async () => {
    const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
    await saveExcalidrawLibrary(starter);

    // Sequential Import 1: Logos library with Slack, Docker, GitHub
    const logosItems: LibraryItems = [
      {
        id: 'logo-slack',
        status: 'published',
        name: 'Slack',
        elements: [{ id: 'el-slack', type: 'rectangle', x: 0, y: 0, width: 40, height: 40, text: 'Slack' }],
      },
      {
        id: 'logo-docker',
        status: 'published',
        name: 'Docker',
        elements: [{ id: 'el-docker', type: 'rectangle', x: 0, y: 0, width: 50, height: 50, text: 'Docker' }],
      },
    ] as unknown as LibraryItems;

    // Simulate #addLibrary redirect setting pendingImportCategory = 'Logos'
    const { setPendingImportCategory } = await import('../../src/lib/excalidraw-library');
    setPendingImportCategory('Logos');

    // Excalidraw passes merged array to adapter.save
    await excalidrawLibraryAdapter.save({ libraryItems: [...starter, ...logosItems] });

    let stored = await loadExcalidrawLibrary();
    expect(stored.length).toBe(starter.length + 2);

    // Verify existing starter items preserved their categories
    const archItems = stored.filter((i) => (i as { category?: string }).category === 'Software Architecture');
    expect(archItems.length).toBeGreaterThan(0);

    // Verify newly added items were tagged with Logos
    const slackItem = stored.find((i) => i.id === 'logo-slack');
    expect(slackItem).toBeDefined();
    expect((slackItem as { category?: string }).category).toBe('Logos');
    expect(slackItem?.name).toBe('[Logos] Slack');

    const dockerItem = stored.find((i) => i.id === 'logo-docker');
    expect((dockerItem as { category?: string }).category).toBe('Logos');

    // Sequential Import 2: Cloud / Architecture library with VPC and Subnet
    const cloudItems: LibraryItems = [
      {
        id: 'cloud-vpc',
        status: 'published',
        name: 'Virtual Private Cloud',
        elements: [{ id: 'el-vpc', type: 'rectangle', x: 0, y: 0, width: 200, height: 150, text: 'VPC' }],
      },
      {
        id: 'cloud-subnet',
        status: 'published',
        name: 'Private Subnet',
        elements: [{ id: 'el-subnet', type: 'rectangle', x: 0, y: 0, width: 150, height: 100, text: 'Subnet' }],
      },
    ] as unknown as LibraryItems;

    setPendingImportCategory('Cloud Architecture');
    await excalidrawLibraryAdapter.save({ libraryItems: [...stored, ...cloudItems] });

    stored = await loadExcalidrawLibrary();
    expect(stored.length).toBe(starter.length + 2 + 2);

    // Starter still intact
    expect(stored.some((i) => (i as { category?: string }).category === 'Software Architecture')).toBe(true);

    // Logos items from Import 1 STILL have 'Logos' (NOT overwritten by Import 2)
    const slackRecheck = stored.find((i) => i.id === 'logo-slack');
    expect((slackRecheck as { category?: string }).category).toBe('Logos');
    expect(slackRecheck?.name).toBe('[Logos] Slack');

    // Cloud items from Import 2 have 'Cloud Architecture'
    const vpcItem = stored.find((i) => i.id === 'cloud-vpc');
    expect((vpcItem as { category?: string }).category).toBe('Cloud Architecture');
    expect(vpcItem?.name).toBe('[Cloud Architecture] Virtual Private Cloud');

    // Groups check: both Logos and Cloud Architecture appear as distinct categories
    const groups = groupLibraryItemsByCategory(stored);
    const categoryNames = groups.map((g) => g.category);
    expect(categoryNames).toContain('Software Architecture');
    expect(categoryNames).not.toContain('AWS');
    expect(categoryNames).toContain('Logos');
    expect(categoryNames).toContain('Cloud Architecture');
  });

  describe('Unified Library & Viewport Centering helpers', () => {
    it('computes scene viewport center under various zoom and scroll configurations', () => {
      // Default / unscaled: zoom 1, scroll 0, width 800, height 600
      const center1 = computeViewportCenterScene({
        zoom: 1,
        scrollX: 0,
        scrollY: 0,
        width: 800,
        height: 600,
      });
      expect(center1).toEqual({ x: 400, y: 300 });

      // Zoom object with value: zoom 2, scrollX -100, scrollY 50, width 1000, height 800
      const center2 = computeViewportCenterScene({
        zoom: { value: 2 },
        scrollX: -100,
        scrollY: 50,
        width: 1000,
        height: 800,
      });
      // X = (1000 / 2) / 2 - (-100) = 250 + 100 = 350
      // Y = (800 / 2) / 2 - 50 = 200 - 50 = 150
      expect(center2).toEqual({ x: 350, y: 150 });

      // Fallback dimensions when appState width/height missing
      const centerFallback = computeViewportCenterScene(
        {
          zoom: 1,
          scrollX: 10,
          scrollY: 20,
        },
        { width: 1200, height: 900 }
      );
      expect(centerFallback).toEqual({ x: 600 - 10, y: 450 - 20 });
    });

    it('computes elements bounding box accurately across multiple composite elements', () => {
      const elements = [
        { id: '1', x: 100, y: 150, width: 200, height: 100 },
        { id: '2', x: 50, y: 80, width: 70, height: 40 },
        { id: '3', x: 250, y: 220, width: 120, height: 90 },
      ];
      // minX = 50, minY = 80
      // maxX = max(100+200=300, 50+70=120, 250+120=370) = 370
      // maxY = max(150+100=250, 80+40=120, 220+90=310) = 310
      // width = 370 - 50 = 320
      // height = 310 - 80 = 230
      const bbox = computeElementsBoundingBox(elements);
      expect(bbox).toEqual({
        minX: 50,
        minY: 80,
        maxX: 370,
        maxY: 310,
        width: 320,
        height: 230,
      });

      // Gracefully handles empty array
      const emptyBbox = computeElementsBoundingBox([]);
      expect(emptyBbox.minX).toBe(0);
      expect(emptyBbox.minY).toBe(0);
      expect(emptyBbox.width).toBe(100);
      expect(emptyBbox.height).toBe(100);
    });

    it('builds marketplace URL with TARGET_WINDOW_NAME, encoded referrer, and token', () => {
      const returnUrl = 'http://localhost:5173/app?tab=whiteboard';
      const token = 'sec_token_abc123';
      const urlStr = buildExcalidrawMarketplaceUrl(returnUrl, token);

      expect(TARGET_WINDOW_NAME).toBe('notepadxx_window');
      const url = new URL(urlStr);
      expect(url.hostname).toBe(MARKETPLACE_HOST);
      expect(url.searchParams.get('target')).toBe('notepadxx_window');
      expect(url.searchParams.get('referrer')).toBe(returnUrl);
      expect(url.searchParams.get('token')).toBe(token);
      expect(url.searchParams.get('useHash')).toBe('true');
      expect(url.searchParams.get('theme')).toBe('light');

      const darkUrlStr = buildExcalidrawMarketplaceUrl(returnUrl, token, 'dark');
      const darkUrl = new URL(darkUrlStr);
      expect(darkUrl.searchParams.get('theme')).toBe('dark');
    });

    it('normalizes stencil elements: unlocks locked shapes, defaults angle, deletes undefined containerId on non-text elements', () => {
      const rawElements = [
        {
          id: 'raw-box',
          type: 'rectangle',
          x: 10,
          y: 20,
          width: 100,
          height: 60,
          locked: true, // Community stencil with locked: true
          containerId: undefined, // Must NOT leak as own property
          angle: undefined, // Must default to 0 (never NaN or undefined)
        },
        {
          id: 'raw-legacy-draw',
          type: 'draw', // Legacy Excalidraw v1 element
          x: 5,
          y: 5,
          width: 50,
          height: 50,
          strokeSharpness: 'round',
        },
        {
          id: 'raw-text',
          type: 'text',
          text: 'Hello World',
          containerId: 'raw-box',
          x: 20,
          y: 30,
        },
      ];

      const normalized = normalizeStencilElements(rawElements);
      expect(normalized).toHaveLength(3);

      // Box shape checks
      expect(normalized[0].locked).toBe(false);
      expect(normalized[0].isDeleted).toBe(false);
      expect(normalized[0].angle).toBe(0);
      expect(normalized[0].roundness).toBeNull();
      expect('containerId' in normalized[0]).toBe(false); // Deleted so isBoundToContainer returns false!

      // Legacy draw converted to line
      expect(normalized[1].type).toBe('line');
      expect(normalized[1].locked).toBe(false);
      expect(normalized[1].roundness).toEqual({ type: 3 });

      // Text element preserved with containerId
      expect(normalized[2].type).toBe('text');
      expect(normalized[2].locked).toBe(false);
      expect(normalized[2].containerId).toBe('raw-box');
      expect(normalized[2].originalText).toBe('Hello World');
    });

    it('prepares stencil elements for insert: remaps IDs, groups, bindings, centers at target, and populates selectedGroupIds', () => {
      const rawElements = [
        {
          id: 'orig-rect',
          type: 'rectangle',
          x: 0,
          y: 0,
          width: 200,
          height: 100,
          groupIds: ['grp-1'],
        },
        {
          id: 'orig-text',
          type: 'text',
          x: 50,
          y: 40,
          width: 100,
          height: 20,
          text: 'Inside Box',
          containerId: 'orig-rect',
          groupIds: ['grp-1'],
        },
        {
          id: 'orig-arrow',
          type: 'arrow',
          x: 200,
          y: 50,
          width: 100,
          height: 0,
          points: [[0, 0], [100, 0]],
          startBinding: { elementId: 'orig-rect', focus: 0.1, gap: 1 },
          endBinding: null,
        },
      ];

      const targetCenter = { x: 500, y: 400 };
      const prepared = prepareStencilElementsForInsert(rawElements, targetCenter, 0);

      expect(prepared.elements).toHaveLength(3);

      const [newRect, newText, newArrow] = prepared.elements;

      // IDs must be remapped
      expect(newRect.id).not.toBe('orig-rect');
      expect(newText.id).not.toBe('orig-text');
      expect(newArrow.id).not.toBe('orig-arrow');

      // Container binding on text must point to the new rect ID
      expect(newText.containerId).toBe(newRect.id);

      // Arrow startBinding must point to the new rect ID
      expect((newArrow.startBinding as { elementId: string }).elementId).toBe(newRect.id);

      // Group IDs must be remapped identically across grouped members
      const rectGroupIds = newRect.groupIds as string[];
      const textGroupIds = newText.groupIds as string[];
      expect(rectGroupIds).toHaveLength(1);
      expect(textGroupIds).toHaveLength(1);
      expect(rectGroupIds[0]).toBe(textGroupIds[0]);
      expect(rectGroupIds[0]).not.toBe('grp-1');

      // Multi-element group must be marked in selectedGroupIds
      const newGroupId = rectGroupIds[0];
      expect(prepared.selectedGroupIds[newGroupId]).toBe(true);

      // Bound text element should NOT be in selectedElementIds (container rect is selected)
      expect(prepared.selectedElementIds[newRect.id as string]).toBe(true);
      expect(prepared.selectedElementIds[newText.id as string]).toBeUndefined();
      expect(prepared.selectedElementIds[newArrow.id as string]).toBe(true);

      // Elements must be centered around targetCenter (500, 400)
      const bbox = computeElementsBoundingBox(prepared.elements);
      const bboxCenterX = bbox.minX + bbox.width / 2;
      const bboxCenterY = bbox.minY + bbox.height / 2;
      expect(Math.round(bboxCenterX)).toBe(500);
      expect(Math.round(bboxCenterY)).toBe(400);

      // Elements must all be unlocked
      expect(newRect.locked).toBe(false);
      expect(newText.locked).toBe(false);
      expect(newArrow.locked).toBe(false);
    });
  });

  describe('Official Excalidraw Marketplace Catalog, Install & Unified Search', () => {
    it('exports expected marketplace catalog URL and library-updated event constants', () => {
      expect(EXCALIDRAW_MARKETPLACE_CATALOG_URL).toBe(
        'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries.json'
      );
      expect(LIBRARY_UPDATED_EVENT).toBe('notepadxx:library-updated');
    });

    it('fetches, validates, and caches the marketplace catalog in memory unless forceRefresh is true', async () => {
      const mockCatalog = [
        {
          name: 'AWS Architecture Icons',
          description: 'Official AWS cloud icons',
          source: 'childishgirl/aws-architecture-icons.excalidrawlib',
          authors: [{ name: 'childishgirl', url: 'https://github.com/childishgirl' }],
          itemNames: ['EC2', 'S3', 'Lambda'],
        },
        {
          name: 'Invalid Traversal Entry',
          description: 'Should be filtered out',
          source: '../etc/passwd',
          authors: [],
          itemNames: [],
        },
        {
          name: '',
          source: 'user/missing-name.excalidrawlib',
        },
      ];

      const fetchImpl = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => mockCatalog,
      })) as unknown as typeof fetch;

      const first = await fetchExcalidrawMarketplaceCatalog({ fetchImpl });
      expect(first.online).toBe(true);
      expect(first.cached).toBe(false);
      expect(first.items).toHaveLength(1);
      expect(first.items[0]).toMatchObject({
        name: 'AWS Architecture Icons',
        description: 'Official AWS cloud icons',
        source: 'childishgirl/aws-architecture-icons.excalidrawlib',
        libraryUrl:
          'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/childishgirl/aws-architecture-icons.excalidrawlib',
        itemNames: ['EC2', 'S3', 'Lambda'],
      });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl).toHaveBeenCalledWith(
        EXCALIDRAW_MARKETPLACE_CATALOG_URL,
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );

      // Second call uses session memory cache
      const second = await fetchExcalidrawMarketplaceCatalog({ fetchImpl });
      expect(second.online).toBe(true);
      expect(second.cached).toBe(true);
      expect(second.items).toHaveLength(1);
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      // forceRefresh bypasses cache
      const refreshed = await fetchExcalidrawMarketplaceCatalog({
        fetchImpl,
        forceRefresh: true,
      });
      expect(refreshed.online).toBe(true);
      expect(refreshed.cached).toBe(false);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('returns { online: false, items: [], error } gracefully on network failure or HTTP error', async () => {
      const failingFetch = vi.fn(async () => {
        throw new TypeError('Network unreachable');
      }) as unknown as typeof fetch;

      const offlineRes = await fetchExcalidrawMarketplaceCatalog({ fetchImpl: failingFetch });
      expect(offlineRes).toEqual({
        online: false,
        items: [],
        error: 'Network unreachable',
      });

      const httpErrFetch = vi.fn(async () => ({
        ok: false,
        status: 503,
      })) as unknown as typeof fetch;

      const httpRes = await fetchExcalidrawMarketplaceCatalog({ fetchImpl: httpErrFetch });
      expect(httpRes.online).toBe(false);
      expect(httpRes.items).toEqual([]);
      expect(httpRes.error).toContain('503');
    });

    it('installOfficialMarketplaceLibrary rejects non-official hosts and traversal URLs without calling fetch', async () => {
      const fetchImpl = vi.fn() as unknown as typeof fetch;
      const rejectedUrls = [
        'https://evil.example.com/libraries/aws.excalidrawlib',
        'https://raw.githubusercontent.com/attacker/repo/main/aws.excalidrawlib',
        'https://libraries.excalidraw.com/libraries/../secret.excalidrawlib',
        'https://libraries.excalidraw.com/libraries/%2e%2e/%2e%2e/passwd',
        'http://libraries.excalidraw.com/libraries/user/lib.excalidrawlib',
        'https://user:pass@libraries.excalidraw.com/libraries/user/lib.excalidrawlib',
        'https://libraries.excalidraw.com:8443/libraries/user/lib.excalidrawlib',
        'https://libraries.excalidraw.com/libraries/user/lib.excalidrawlib?redirect=evil',
        'https://libraries.excalidraw.com/libraries/user/lib.excalidrawlib#frag',
        'javascript:alert(1)',
      ];

      for (const badUrl of rejectedUrls) {
        await expect(
          installOfficialMarketplaceLibrary(badUrl, { fetchImpl })
        ).rejects.toThrow(/Invalid official Excalidraw marketplace library URL/);
      }
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('installOfficialMarketplaceLibrary fetches, merges, persists, and dispatches LIBRARY_UPDATED_EVENT', async () => {
      const starter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
      await saveExcalidrawLibrary(starter);

      const libPayload = JSON.stringify({
        type: 'excalidrawlib',
        version: 2,
        libraryItems: [
          {
            id: 'aws-ec2-item',
            status: 'published',
            name: 'EC2 Instance',
            elements: [
              { id: 'r1', type: 'rectangle', x: 0, y: 0, width: 80, height: 50, text: 'EC2' },
            ],
          },
          {
            id: 'aws-lambda-item',
            status: 'published',
            name: 'Lambda Function',
            elements: [
              { id: 'r2', type: 'rectangle', x: 0, y: 0, width: 90, height: 60, text: 'Lambda' },
            ],
          },
        ],
      });

      const fetchImpl = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': String(libPayload.length) }),
        text: async () => libPayload,
      })) as unknown as typeof fetch;

      const eventListener = vi.fn();
      window.addEventListener(LIBRARY_UPDATED_EVENT, eventListener);

      try {
        const sourceUrl =
          'https://libraries.excalidraw.com/libraries/childishgirl/aws-architecture-icons.excalidrawlib';
        const result = await installOfficialMarketplaceLibrary(sourceUrl, {
          category: 'AWS',
          fetchImpl,
        });

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(fetchImpl).toHaveBeenCalledWith(
          'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/childishgirl/aws-architecture-icons.excalidrawlib',
          expect.objectContaining({ signal: expect.any(AbortSignal) })
        );
        expect(result.libraryUrl).toBe(sourceUrl);
        expect(result.normalizedUrl).toBe(
          'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/childishgirl/aws-architecture-icons.excalidrawlib'
        );
        expect(result.category).toBe('AWS');
        expect(result.addedCount).toBe(2);
        expect(result.totalLibraryItems).toBe(starter.length + 2);
        expect(result.addedStencils).toEqual([
          { id: 'aws-ec2-item', name: 'EC2 Instance', category: 'AWS' },
          { id: 'aws-lambda-item', name: 'Lambda Function', category: 'AWS' },
        ]);

        const stored = await loadExcalidrawLibrary();
        expect(stored).toHaveLength(starter.length + 2);
        expect(stored.some((item) => item.id === 'aws-ec2-item')).toBe(true);
        expect(eventListener).toHaveBeenCalledTimes(1);

        // Re-installing the exact same library deduplicates cleanly
        const secondInstall = await installOfficialMarketplaceLibrary(sourceUrl, {
          category: 'AWS',
          fetchImpl,
        });
        expect(secondInstall.addedCount).toBe(0);
        expect(secondInstall.addedStencils).toEqual([]);
        expect(secondInstall.totalLibraryItems).toBe(starter.length + 2);
      } finally {
        window.removeEventListener(LIBRARY_UPDATED_EVENT, eventListener);
      }
    });

    it('installOfficialMarketplaceLibrary rejects payloads exceeding maxBytes', async () => {
      const hugePayload = JSON.stringify({
        type: 'excalidrawlib',
        version: 2,
        libraryItems: [],
        padding: 'x'.repeat(500),
      });
      const fetchImpl = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => hugePayload,
      })) as unknown as typeof fetch;

      await expect(
        installOfficialMarketplaceLibrary(
          'https://libraries.excalidraw.com/libraries/user/huge.excalidrawlib',
          { fetchImpl, maxBytes: 128 }
        )
      ).rejects.toThrow(/exceeds maximum allowed size/);
    });

    it('installOfficialMarketplaceLibrary aborts streaming ReadableStream bodies above maxBytes without Content-Length and blocks redirect SSRF', async () => {
      let pulls = 0;
      let cancelled = false;
      const chunk = new Uint8Array(64).fill(120); // 'x'
      const stream = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            pulls += 1;
            controller.enqueue(chunk);
          },
          cancel() {
            cancelled = true;
          },
        },
        { highWaterMark: 0 }
      );

      const streamingFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(), // no Content-Length header
        body: stream,
      })) as unknown as typeof fetch;

      await expect(
        installOfficialMarketplaceLibrary(
          'https://libraries.excalidraw.com/libraries/user/stream-huge.excalidrawlib',
          { fetchImpl: streamingFetch, maxBytes: 100 }
        )
      ).rejects.toThrow(/exceeds maximum allowed size/);
      expect(pulls).toBe(2); // 64 -> ok, 128 > 100 -> abort immediately
      expect(cancelled).toBe(true);

      const redirectFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        url: 'https://evil.attacker.example/payload.json',
        headers: new Headers(),
        text: async () => '{"libraryItems":[]}',
      })) as unknown as typeof fetch;

      await expect(
        installOfficialMarketplaceLibrary(
          'https://libraries.excalidraw.com/libraries/user/redir.excalidrawlib',
          { fetchImpl: redirectFetch }
        )
      ).rejects.toThrow(/disallowed host/);
    });

    it('parseExcalidrawLibraryJson strips __proto__, constructor, and prototype keys', () => {
      const maliciousJson =
        '{"type":"excalidrawlib","version":2,"__proto__":{"polluted":true},"libraryItems":[{' +
        '"id":"safe-1","name":"Box","__proto__":{"pollutedItem":true},"constructor":{"bad":1},"prototype":{"bad":2},' +
        '"elements":[{"id":"r1","type":"rectangle","x":0,"y":0,"width":50,"height":50,"__proto__":{"pollutedEl":true},"customData":{"__proto__":{"pollutedCustom":true},"ok":true}}]' +
        '}]}';

      const items = parseExcalidrawLibraryJson(maliciousJson, 'aws.excalidrawlib');
      expect(items).toHaveLength(1);
      const item = items[0] as unknown as Record<string, unknown>;
      expect(Object.hasOwn(item, '__proto__')).toBe(false);
      expect(Object.hasOwn(item, 'constructor')).toBe(false);
      expect(Object.hasOwn(item, 'prototype')).toBe(false);
      const el = (item.elements as Array<Record<string, unknown>>)[0];
      expect(Object.hasOwn(el, '__proto__')).toBe(false);
      expect(Object.hasOwn(el.customData as Record<string, unknown>, '__proto__')).toBe(false);
      expect(({} as Record<string, unknown>).polluted).toBeUndefined();
      expect(({} as Record<string, unknown>).pollutedItem).toBeUndefined();
      expect(({} as Record<string, unknown>).pollutedEl).toBeUndefined();
      expect(({} as Record<string, unknown>).pollutedCustom).toBeUndefined();
    });

    it('searchLocalAndMarketplaceStencils combines ready local stencils, marks installed vs available marketplace packs, and handles offline fallback', async () => {
      const starterItems = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
      const localItems = [
        ...starterItems,
        {
          id: 'imp-stick-1',
          status: 'published',
          name: '[Stick Figures] Running Person',
          category: 'Stick Figures',
          tier: 'imported',
          elements: [{ id: 's1', type: 'ellipse', x: 0, y: 0, width: 30, height: 30 }],
        },
      ] as unknown as LibraryItems;

      const catalog = {
        online: true,
        items: [
          {
            name: 'Stick Figures',
            description: 'Hand-drawn people',
            source: 'youritjang/stick-figures.excalidrawlib',
            libraryUrl:
              'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/youritjang/stick-figures.excalidrawlib',
            authors: [{ name: 'youritjang' }],
            itemNames: ['Running Person', 'Standing Person'],
          },
          {
            name: 'AWS Architecture Icons',
            description: 'Cloud infrastructure icons',
            source: 'childishgirl/aws-architecture-icons.excalidrawlib',
            libraryUrl:
              'https://raw.githubusercontent.com/excalidraw/excalidraw-libraries/main/libraries/childishgirl/aws-architecture-icons.excalidrawlib',
            authors: [{ name: 'childishgirl' }],
            itemNames: ['EC2', 'Lambda'],
          },
        ],
      };

      // Query matching both local starter/imported and marketplace packs
      const allStick = await searchLocalAndMarketplaceStencils(
        { query: 'Stick', source: 'all', limit: 20 },
        { localItems, starterItems, catalog }
      );
      expect(allStick.online).toBe(true);
      expect(allStick.items).toEqual([
        expect.objectContaining({
          source: 'local',
          id: 'imp-stick-1',
          name: 'Running Person',
          category: 'Stick Figures',
          tier: 'imported',
          ready: true,
          status: 'installed',
        }),
        expect.objectContaining({
          source: 'marketplace',
          name: 'Stick Figures',
          ready: true,
          status: 'installed',
        }),
      ]);

      // Marketplace-only query for uninstalled AWS pack
      const awsMarketplace = await searchLocalAndMarketplaceStencils(
        { query: 'Lambda', source: 'marketplace', limit: 10 },
        { localItems, starterItems, catalog }
      );
      expect(awsMarketplace.items).toEqual([
        expect.objectContaining({
          source: 'marketplace',
          name: 'AWS Architecture Icons',
          ready: false,
          status: 'available_to_install',
        }),
      ]);

      // Local-only query does not fetch catalog and returns ready starter items
      const fetchCatalogSpy = vi.fn();
      const localOnly = await searchLocalAndMarketplaceStencils(
        { query: 'API Gateway', source: 'local', limit: 5 },
        { localItems, starterItems, fetchCatalog: fetchCatalogSpy }
      );
      expect(fetchCatalogSpy).not.toHaveBeenCalled();
      expect(localOnly.items.length).toBeGreaterThanOrEqual(1);
      expect(localOnly.items[0]).toMatchObject({
        source: 'local',
        tier: 'starter',
        ready: true,
        status: 'installed',
      });

      // Offline fallback still returns ready local stencils
      const offlineSearch = await searchLocalAndMarketplaceStencils(
        { query: 'Database', source: 'all', limit: 20 },
        {
          localItems,
          starterItems,
          catalog: { online: false, items: [], error: 'Offline' },
        }
      );
      expect(offlineSearch.online).toBe(false);
      expect(offlineSearch.error).toBe('Offline');
      expect(offlineSearch.items.length).toBeGreaterThanOrEqual(1);
      expect(offlineSearch.items.every((item) => item.source === 'local' && item.ready)).toBe(true);
    });
  });
});
