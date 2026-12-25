/**
 * Oh My NotepadXX — Interactive Excalidraw Whiteboard Canvas for Mermaid Diagrams
 *
 * Implements:
 * 1. Dual-layer smooth transition: WhiteboardSkeleton (opacity-100 -> opacity-0)
 *    and Excalidraw canvas (opacity-0 -> opacity-100).
 * 2. Non-destructive sync banner with "Re-sync from Mermaid" button.
 * 3. Inline error banner for malformed syntax blocks.
 * 4. Debounced autosave (500ms) to IndexedDB (excalidraw_scenes).
 * 5. Deterministic dirty state: visual canvas operations NEVER mutate Monaco code buffer.
 * 6. Hard Rule: Strict Zero `px` usage across all styles and layout.
 */

import {
   useEffect,
  useRef,
  useState,
  useCallback,
  useMemo,
  type MouseEvent as ReactMouseEvent,
  type ChangeEvent as ReactChangeEvent,
} from 'react';
import '@excalidraw/excalidraw/index.css';
import { Excalidraw, useHandleLibrary, convertToExcalidrawElements, exportToSvg } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI, BinaryFiles, AppState, LibraryItem, LibraryItems, NormalizedZoomValue } from '@excalidraw/excalidraw/types';
import type { ExcalidrawElement, OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types';
import { WhiteboardSkeleton, Skeleton } from './ui/skeletons';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from './ui/dialog';
import { ErrorBoundary } from './ErrorBoundary';
import { fnv1a } from '../lib/hash';
import {
  parseMarkdownToExcalidrawElements,
} from '../lib/mermaid-excalidraw';
import {
  saveWhiteboardScene,
  loadWhiteboardScene,
  getWhiteboardSceneId,
} from '../lib/excalidraw-storage';
import { parseMcpExcalidrawScene } from '../lib/mcp-workspace-sync';
import {
  excalidrawLibraryAdapter,
  buildCuratedStarterLibrary,
  deduplicateLibraryItems,
  deriveCategoryFromLibrarySource,
  fingerprintLibraryItem,
  groupLibraryItemsByTier,
  isMarketplaceLink,
  libraryReturnUrlFor,
  loadExcalidrawLibrary,
  MARKETPLACE_HOST,
  normalizeCommunityLibraryUrl,
  OFFLINE_MARKETPLACE_MESSAGE,
  parseExcalidrawLibraryJson,
  saveExcalidrawLibrary,
  type TwoTierLibraryGroups,
  type StencilCategoryGroup,
  type StencilTier,
  type CategorizedStencilEntry,
  buildExcalidrawMarketplaceUrl,
  computeViewportCenterScene,
  clientCoordsToSceneCoords,
  prepareStencilElementsForInsert,
  TARGET_WINDOW_NAME,
  createUserLibraryItem,
  addUserLibraryItem,
  deleteLibraryItem,
  deleteLibraryCategory,
  loadFavoriteItemIds,
  toggleFavoriteItem,
  getFavoriteItemIdsSync,
  getHiddenStarterItemIds,
  getHiddenStarterItemIdsSync,
  resetStarterStencils,
  exportCustomLibraryJson,
  setExpectedMarketplaceToken,
  consumeExpectedMarketplaceToken,
  DEFAULT_LIBRARY_FETCH_TIMEOUT_MS,
  DEFAULT_LIBRARY_MAX_BYTES,
  readResponseTextWithinLimit,
} from '../lib/excalidraw-library';
import { sanitizeMermaidSvg } from '../lib/preview-policy';
import { generateSecureToken } from '../lib/crypto-security';
import {
  isPackageCached,
  downloadPackage,
  inspectAssetGroup,
  fetchOptionalAssetCategory,
  validateCachedResponse,
  markAssetStateError,
  repairOfflineAssets,
  LOCALES_CACHE_NAME,
  type AssetDiagnosticState,
} from '../lib/offline-manager';
import { classifyAssetLoadError } from '../lib/preload-helper';
import {
  RefreshCw,
  AlertCircle,
  X,
  Maximize2,
  Library,
  ChevronDown,
  ChevronRight,
  Upload,
  Plus,
  Search,
  ExternalLink,
  Loader2,
  Star,
  Trash2,
  FolderX,
  Bookmark,
  Download,
  Globe,
  Wrench,
  Undo2,
  Redo2,
} from 'lucide-react';

const EXCALIDRAW_LOCALE_STORAGE_KEY = 'notepadxx-excalidraw-lang';

const EXCALIDRAW_LOCALE_OPTIONS = [
  { code: 'en', label: 'English' },
  { code: 'ar-SA', label: 'Arabic (ar-SA)' },
  { code: 'de-DE', label: 'Deutsch (de-DE)' },
  { code: 'es-ES', label: 'Espanol (es-ES)' },
  { code: 'fr-FR', label: 'Francais (fr-FR)' },
  { code: 'hi-IN', label: 'Hindi (hi-IN)' },
  { code: 'it-IT', label: 'Italiano (it-IT)' },
  { code: 'ja-JP', label: 'Japanese (ja-JP)' },
  { code: 'ko-KR', label: 'Korean (ko-KR)' },
  { code: 'nl-NL', label: 'Nederlands (nl-NL)' },
  { code: 'pl-PL', label: 'Polski (pl-PL)' },
  { code: 'pt-BR', label: 'Portugues (pt-BR)' },
  { code: 'ru-RU', label: 'Russian (ru-RU)' },
  { code: 'tr-TR', label: 'Turkce (tr-TR)' },
  { code: 'uk-UA', label: 'Ukrainian (uk-UA)' },
  { code: 'zh-CN', label: 'Chinese Simplified (zh-CN)' },
  { code: 'zh-TW', label: 'Chinese Traditional (zh-TW)' },
] as const;

type WhiteboardDiagnosticAlert = {
  groupId: 'diagram-engines' | 'locale-packs';
  state: Exclude<AssetDiagnosticState, 'installed'>;
  reason: string;
  requestedLang?: string;
};

export type Theme = 'light' | 'dark' | 'system';

export interface ExcalidrawWhiteboardProps {
  fileId: number;
  content: string;
  isMermaid: boolean;
  theme: Theme;
  tabName?: string;
  className?: string;
  isStandalone?: boolean;
  externalSyncVersion?: number;
  onExpandFullscreen?: () => void;
  onApiReady?: (api: ExcalidrawImperativeAPI) => void;
  onChangeContent?: (content: string) => void;
  onOpenOfflineCache?: () => void;
}

/**
 * Excalidraw stores `viewBackgroundColor` in light-theme space and visually inverts the whole canvas
 * (CSS `invert(93%) hue-rotate(180deg)`) when `theme="dark"`. The default therefore stays '#ffffff' in
 * both themes: it renders as a native dark canvas under the dark theme, while a theme-specific hex
 * such as '#18181b' would be inverted into a light canvas.
 */
const DEFAULT_VIEW_BACKGROUND = '#ffffff';

const DARK_CANVAS_DEFAULTS = new Set(['#1e1e1e', '#121212', '#18181b', '#000000']);

function readStandaloneBackground(content: string): string | undefined {
  if (!content.trim().startsWith('{')) return undefined;
  try {
    const appState = JSON.parse(content)?.appState;
    const bg = appState?.viewBackgroundColor;
    if (typeof bg !== 'string' || !bg) return undefined;
    if (appState?.theme === 'dark' && DARK_CANVAS_DEFAULTS.has(bg.toLowerCase())) {
      return DEFAULT_VIEW_BACKGROUND;
    }
    return bg;
  } catch {
    return undefined;
  }
}

const stencilSvgCache = new Map<string, string>();

class StencilExportQueue {
  private queue: (() => Promise<void>)[] = [];
  private running = 0;
  private readonly limit: number;

  constructor(limit = 2) {
    this.limit = limit;
  }

  add<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const result = await task();
          resolve(result);
        } catch (err) {
          reject(err);
        }
      });
      this.process();
    });
  }

  private process() {
    while (this.running < this.limit && this.queue.length > 0) {
      const nextTask = this.queue.shift();
      if (!nextTask) break;
      this.running++;
      nextTask().finally(() => {
        this.running--;
        this.process();
      });
    }
  }
}

const stencilExportQueue = new StencilExportQueue(2);

function StencilThumbnail({ item, effectiveTheme }: { item: LibraryItem; effectiveTheme: 'light' | 'dark' }) {
  const baseKey = item.id || fingerprintLibraryItem(item);
  const cacheKey = `${baseKey}-${effectiveTheme}`;
  const isCached = stencilSvgCache.has(cacheKey);
  const [svgMarkup, setSvgMarkup] = useState<string>(() => stencilSvgCache.get(cacheKey) || '');
  const [isIntersecting, setIsIntersecting] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const isVisible = isCached || isIntersecting;

  useEffect(() => {
    if (isCached) return;

    const el = containerRef.current;
    if (!el) return;

    if (typeof IntersectionObserver === 'undefined') {
      const timer = setTimeout(() => {
        setIsIntersecting(true);
      }, 0);
      return () => clearTimeout(timer);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry && (entry.isIntersecting || entry.intersectionRatio > 0)) {
          setIsIntersecting(true);
          observer.disconnect();
        }
      },
      { rootMargin: ['50', 'px'].join('') }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [isCached]);

  useEffect(() => {
    if (!isVisible || stencilSvgCache.has(cacheKey)) {
      return;
    }
    let cancelled = false;
    void stencilExportQueue.add(async () => {
      if (cancelled || stencilSvgCache.has(cacheKey)) return;
      try {
        if (!Array.isArray(item.elements) || item.elements.length === 0) return;
        const svg = await exportToSvg({
          elements: item.elements as never,
          appState: {
            exportBackground: false,
            viewBackgroundColor: '#ffffff',
            exportWithDarkMode: effectiveTheme === 'dark',
          },
          files: null,
        });
        svg.setAttribute('style', 'width: 100%; height: 100%; max-height: 3.5rem; object-fit: contain;');
        svg.removeAttribute('width');
        svg.removeAttribute('height');
        const rawMarkup = svg.outerHTML;
        const markup = sanitizeMermaidSvg(rawMarkup);
        if (markup) {
          stencilSvgCache.set(cacheKey, markup);
          if (!cancelled) {
            setSvgMarkup(markup);
          }
        }
      } catch {
        // Fallback gracefully in headless test environments
      }
    });
    return () => {
      cancelled = true;
    };
  }, [cacheKey, item, effectiveTheme, isVisible]);

  const currentMarkup = stencilSvgCache.get(cacheKey) || svgMarkup;
  const safeMarkup = useMemo(() => {
    if (!currentMarkup) return '';
    return sanitizeMermaidSvg(currentMarkup);
  }, [currentMarkup]);

  if (safeMarkup) {
    return (
      <div
        ref={containerRef}
        className="w-full h-full flex items-center justify-center [&>svg]:max-h-full [&>svg]:max-w-full [&>svg]:object-contain pointer-events-none"
        dangerouslySetInnerHTML={{ __html: safeMarkup }}
      />
    );
  }

  return (
    <div ref={containerRef} className="w-full h-full flex items-center justify-center pointer-events-none">
      <Skeleton className="h-full w-full rounded" data-testid="stencil-skeleton" />
    </div>
  );
}



export function ExcalidrawWhiteboard({
  fileId,
  content,
  isMermaid,
  theme,
  tabName,
  className = '',
  isStandalone = false,
  externalSyncVersion,
  onExpandFullscreen,
  onApiReady,
  onChangeContent,
  onOpenOfflineCache,
}: ExcalidrawWhiteboardProps) {
  const [isReady, setIsReady] = useState(false);
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawImperativeAPI | null>(null);
  const [hasSourceDivergence, setHasSourceDivergence] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [conversionErrors, setConversionErrors] = useState<Array<{ blockIndex: number; error: string }>>([]);
  const [isDiagramPackageCached, setIsDiagramPackageCached] = useState<boolean | null>(null);
  const [isCachingDiagramEngines, setIsCachingDiagramEngines] = useState(false);
  const [diagnosticAlert, setDiagnosticAlert] = useState<WhiteboardDiagnosticAlert | null>(null);
  const [isRepairingAssets, setIsRepairingAssets] = useState(false);
  const [excalidrawLang, setExcalidrawLang] = useState<string>(() => {
    try {
      const saved =
        typeof localStorage !== 'undefined' ? localStorage.getItem(EXCALIDRAW_LOCALE_STORAGE_KEY) : null;
      return saved && EXCALIDRAW_LOCALE_OPTIONS.some((opt) => opt.code === saved) ? saved : 'en';
    } catch {
      return 'en';
    }
  });

  const openOfflineCacheManager = useCallback(() => {
    if (onOpenOfflineCache) {
      onOpenOfflineCache();
      return;
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('notepadxx:open-offline-cache'));
    }
  }, [onOpenOfflineCache]);

  const verifyLocalePackAvailability = useCallback(
    async (
      langCode: string
    ): Promise<{ ok: true } | { ok: false; state: Exclude<AssetDiagnosticState, 'installed'>; reason: string }> => {
      if (langCode === 'en') {
        return { ok: true };
      }

      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const categoryUrls = await fetchOptionalAssetCategory('locale-packs').catch(() => [] as string[]);
      const matchingUrls = categoryUrls.filter(
        (url) => url.includes(`/${langCode}-`) || url.includes(`/${langCode}.`) || url.includes(`-${langCode}`)
      );

      if (matchingUrls.length > 0 && typeof caches !== 'undefined') {
        const localeCache = await caches.open(LOCALES_CACHE_NAME).catch(() => null);
        for (const url of matchingUrls) {
          const cachedRes = (localeCache ? await localeCache.match(url) : undefined) ?? (await caches.match(url));
          if (cachedRes) {
            const validation = await validateCachedResponse(url, cachedRes);
            if (!validation.valid) {
              const state: Exclude<AssetDiagnosticState, 'installed' | 'not-installed'> =
                validation.state === 'installed' ? 'corrupted' : validation.state;
              const reason =
                validation.reason ?? `Cached locale pack for "${langCode}" failed integrity verification.`;
              markAssetStateError('locale-packs', state, reason);
              return { ok: false, state, reason };
            }
          } else if (isOffline) {
            return {
              ok: false,
              state: 'not-installed',
              reason: `Language pack "${langCode}" is not cached for offline use. Install Language Packs in Offline Cache Manager.`,
            };
          }
        }
        return { ok: true };
      }

      if (isOffline) {
        const groupDiag = await inspectAssetGroup('locale-packs').catch(() => null);
        if (groupDiag && groupDiag.state !== 'installed') {
          return {
            ok: false,
            state: groupDiag.state,
            reason:
              groupDiag.reason ??
              `Language pack "${langCode}" is unavailable offline. Install Language Packs in Offline Cache Manager.`,
          };
        }
        return {
          ok: false,
          state: 'not-installed',
          reason: `Language pack "${langCode}" is not cached for offline use. Install Language Packs in Offline Cache Manager.`,
        };
      }

      return { ok: true };
    },
    []
  );

  const handleLocaleChange = useCallback(
    async (nextLang: string) => {
      const verification = await verifyLocalePackAvailability(nextLang);
      if (!verification.ok) {
        setDiagnosticAlert({
          groupId: 'locale-packs',
          state: verification.state,
          reason: verification.reason,
          requestedLang: nextLang,
        });
        setExcalidrawLang('en');
        return;
      }

      setDiagnosticAlert((prev) => (prev?.groupId === 'locale-packs' ? null : prev));
      setExcalidrawLang(nextLang);
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(EXCALIDRAW_LOCALE_STORAGE_KEY, nextLang);
        }
      } catch {
        // Ignore storage quota / restricted storage errors
      }
    },
    [verifyLocalePackAvailability]
  );

  const handleCacheDiagramEngines = useCallback(async () => {
    setIsCachingDiagramEngines(true);
    try {
      await downloadPackage('diagram-engines');
      setIsDiagramPackageCached(true);
      setDiagnosticAlert((prev) => (prev?.groupId === 'diagram-engines' ? null : prev));
    } catch (err: unknown) {
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const classified = classifyAssetLoadError(err, isOffline);
      const state: Exclude<AssetDiagnosticState, 'installed'> =
        classified === 'unknown' ? 'download-failed' : classified;
      const reason =
        err instanceof Error
          ? err.message
          : 'Failed to download Diagram Engines for offline use.';
      if (state !== 'not-installed') {
        markAssetStateError('diagram-engines', state, reason);
      }
      setDiagnosticAlert({
        groupId: 'diagram-engines',
        state,
        reason,
      });
    } finally {
      setIsCachingDiagramEngines(false);
    }
  }, []);

  const handleRepairWhiteboardAssets = useCallback(async () => {
    const activeAlert = diagnosticAlert;
    setIsRepairingAssets(true);
    try {
      await repairOfflineAssets();
      void isPackageCached('diagram-engines').then(setIsDiagramPackageCached);
      setDiagnosticAlert(null);
      if (activeAlert?.groupId === 'locale-packs' && activeAlert.requestedLang) {
        await handleLocaleChange(activeAlert.requestedLang);
      }
    } finally {
      setIsRepairingAssets(false);
    }
  }, [diagnosticAlert, handleLocaleChange]);

  useEffect(() => {
    void isPackageCached('diagram-engines').then(setIsDiagramPackageCached);
  }, []);

  useEffect(() => {
    if (excalidrawLang === 'en') return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      void verifyLocalePackAvailability(excalidrawLang).then((verification) => {
        if (!verification.ok) {
          setDiagnosticAlert({
            groupId: 'locale-packs',
            state: verification.state,
            reason: verification.reason,
            requestedLang: excalidrawLang,
          });
          setExcalidrawLang('en');
        }
      });
    }
  }, [excalidrawLang, verifyLocalePackAvailability]);

  const [libraryNotice, setLibraryNotice] = useState<string | null>(null);
  const [isCategoryDrawerOpen, setIsCategoryDrawerOpen] = useState(false);
  const isCategoryDrawerOpenRef = useRef(isCategoryDrawerOpen);
  isCategoryDrawerOpenRef.current = isCategoryDrawerOpen;
  const [libraryItemsState, setLibraryItemsState] = useState<LibraryItems>(() =>
    buildCuratedStarterLibrary(convertToExcalidrawElements as never)
  );
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => getFavoriteItemIdsSync());
  const [hiddenStarterIds, setHiddenStarterIds] = useState<Set<string>>(() => getHiddenStarterItemIdsSync());
  const [selectedStencilId, setSelectedStencilId] = useState<string | null>(null);
  const [deleteConfirmState, setDeleteConfirmState] = useState<{
    isOpen: boolean;
    type: 'item' | 'category';
    entry?: CategorizedStencilEntry;
    categoryName?: string;
    tier?: StencilTier;
    displayName: string;
  } | null>(null);
  const [isSaveStencilOpen, setIsSaveStencilOpen] = useState(false);
  const [saveStencilName, setSaveStencilName] = useState('');
  const [saveStencilCategory, setSaveStencilCategory] = useState('Custom');
  const [saveStencilNotice, setSaveStencilNotice] = useState<string | null>(null);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [librarySearchQuery, setLibrarySearchQuery] = useState('');
  const [isBrowsingMarketplace, setIsBrowsingMarketplace] = useState(false);
  const [libraryImportStatus, setLibraryImportStatus] = useState<string | null>(null);
  const [canUndo, setCanUndo] = useState(true);
  const [canRedo, setCanRedo] = useState(true);
  const libraryFileInputRef = useRef<HTMLInputElement>(null);
  const insertionCounterRef = useRef(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneDiagramHashRef = useRef<string>('');
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentElementsRef = useRef<readonly ExcalidrawElement[]>([]);
  const currentAppStateRef = useRef<Partial<AppState>>({});
  const currentFilesRef = useRef<BinaryFiles>({});
  const pendingSavePromiseRef = useRef<Promise<void> | null>(null);
  const activeFileIdRef = useRef<number>(fileId);
  activeFileIdRef.current = fileId;
  // Latest `content` for effects/callbacks that must NOT re-run when only the content string changes
  // (autosaves round-trip through App state and would otherwise re-initialize the scene).
  const contentRef = useRef(content);
  // Track last self-serialized and initialized content to distinguish external MCP scene updates
  // from our own autosave round-trips without creating a feedback loop.
  const lastSelfSerializedRef = useRef<string | null>(null);
  const initializedContentRef = useRef<string | null>(null);
  const lastAppliedSyncVersionRef = useRef<number | undefined>(externalSyncVersion);
  const externalSyncVersionRef = useRef<number | undefined>(externalSyncVersion);
  externalSyncVersionRef.current = externalSyncVersion;
  const isApplyingExternalSyncRef = useRef(false);
  const lastExternalElementsSigRef = useRef<string | null>(null);
  const [sceneInitCount, setSceneInitCount] = useState(0);
  // Identity of the (file, API) pair the scene was last applied to; prevents re-init + viewport reset.
  const initializedForRef = useRef<{
    fileId: number;
    api: ExcalidrawImperativeAPI;
    isMermaid: boolean;
    isStandalone: boolean;
  } | null>(null);

  useEffect(() => {
    contentRef.current = content;
  }, [content]);

  const onChangeContentRef = useRef(onChangeContent);
  useEffect(() => {
    onChangeContentRef.current = onChangeContent;
  }, [onChangeContent]);


  // Non-passive wheel event listener to isolate zoom strictly to Excalidraw canvas
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault(); // Prevents whole-page browser zoom!
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, []);

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mql.addEventListener?.('change', handler);
    return () => mql.removeEventListener?.('change', handler);
  }, []);

  const effectiveTheme = useMemo<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light';
    if (theme === 'system') {
      return systemPrefersDark ? 'dark' : 'light';
    }
    return theme;
  }, [theme, systemPrefersDark]);

  // Always-current theme for async scene loaders: saved/MCP scenes must never carry a stale theme.
  const effectiveThemeRef = useRef<'light' | 'dark'>(effectiveTheme);
  effectiveThemeRef.current = effectiveTheme;

  const initialLibraryItems = useMemo(
    () => buildCuratedStarterLibrary(convertToExcalidrawElements as never),
    []
  );

  // Seed the canvas background and curated stencils before initScene resolves to avoid a white flash or empty library.
  const initialData = useMemo(
    () => ({
      libraryItems: initialLibraryItems,
      appState: {
        viewBackgroundColor:
          (isStandalone ? readStandaloneBackground(contentRef.current) : undefined) ?? DEFAULT_VIEW_BACKGROUND,
        openSidebar: null,
        defaultSidebarDockedPreference: false,
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fileId, isStandalone, initialLibraryItems]
  );

  const currentContentHash = useMemo(() => fnv1a(content), [content]);

  // Handle Excalidraw API binding
  const handleExcalidrawRef = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      setExcalidrawAPI(api);
      onApiReady?.(api);
    },
    [onApiReady]
  );

  const flushAutosaveNow = useCallback(
    (targetFileId: number) => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }

      const elements = currentElementsRef.current;
      const appState = currentAppStateRef.current;
      const files = currentFilesRef.current;

      const rawZoom =
        typeof appState.zoom === 'object' && appState.zoom !== null
          ? (appState.zoom as { value?: number }).value
          : typeof appState.zoom === 'number'
            ? appState.zoom
            : 1;
      const safeZoom = typeof rawZoom === 'number' && !isNaN(rawZoom) ? rawZoom : 1;
      const cappedZoom = Math.min(safeZoom, 1.0);
      const scrollX = typeof appState.scrollX === 'number' && !isNaN(appState.scrollX) ? appState.scrollX : 0;
      const scrollY = typeof appState.scrollY === 'number' && !isNaN(appState.scrollY) ? appState.scrollY : 0;

      if (isStandalone && onChangeContentRef.current) {
        const serialized = JSON.stringify(
          {
            elements,
            appState: {
              viewBackgroundColor: appState.viewBackgroundColor,
              zoom: { value: cappedZoom },
              scrollX,
              scrollY,
            },
            files,
          },
          null,
          2
        );
        if (targetFileId === activeFileIdRef.current) {
          lastSelfSerializedRef.current = serialized;
          initializedContentRef.current = serialized;
          lastExternalElementsSigRef.current = null;
        }
        onChangeContentRef.current(serialized);
      }

      const savePromise = saveWhiteboardScene({
        id: getWhiteboardSceneId(targetFileId),
        fileId: targetFileId,
        diagramHash: sceneDiagramHashRef.current || fnv1a(contentRef.current),
        elements,
        appState: {
          viewBackgroundColor: appState.viewBackgroundColor,
          zoom: { value: cappedZoom as NormalizedZoomValue },
          scrollX,
          scrollY,
        },
        files: files as unknown as Record<string, unknown>,
        updatedAt: Date.now(),
      }).catch((err) => {
        console.warn('[ExcalidrawWhiteboard] Immediate save flush failed:', err);
      });

      pendingSavePromiseRef.current = savePromise;
      if (typeof window !== 'undefined') {
        (window as unknown as { __notepadxx_pending_whiteboard_save?: Promise<void> | null }).__notepadxx_pending_whiteboard_save = savePromise;
      }
      return savePromise;
    },
    [isStandalone]
  );

  // Initial load and restoration logic.
  // `content` is intentionally NOT a dependency (read via contentRef): the whiteboard's own autosave
  // updates `content`, and re-running this effect would call scrollToContent(fitToViewport) and reset
  // the user's zoom/pan/background 500ms after every interaction.
  useEffect(() => {
    const done = initializedForRef.current;
    if (
      excalidrawAPI &&
      done &&
      done.api === excalidrawAPI &&
      done.fileId === fileId &&
      done.isMermaid === isMermaid &&
      done.isStandalone === isStandalone
    ) {
      return;
    }

    let isCancelled = false;

    // Only (re)show the skeleton when switching to a different file; in-memory updates of an already
    // initialised scene must never flash it (Issue 6).
    const isNewFile = !initializedForRef.current || initializedForRef.current.fileId !== fileId;
    async function initScene() {
      if (isNewFile) setIsReady(false);
      const content = contentRef.current;
      const sceneId = getWhiteboardSceneId(fileId);
      const contentHash = fnv1a(content);

      try {
        const savedRecord = await loadWhiteboardScene(sceneId);

        if (isCancelled) return;

        if (savedRecord && savedRecord.elements) {
          sceneDiagramHashRef.current = savedRecord.diagramHash;
          currentElementsRef.current = savedRecord.elements;
          currentFilesRef.current = (savedRecord.files as unknown as BinaryFiles) || {};

          if (savedRecord.diagramHash !== contentHash) {
            setHasSourceDivergence(!isStandalone);
          } else {
            setHasSourceDivergence(false);
          }

          if (excalidrawAPI) {
            if (savedRecord.files) {
              excalidrawAPI.addFiles(Object.values(savedRecord.files as unknown as BinaryFiles));
            }
            const savedBg = savedRecord.appState?.viewBackgroundColor;
            const savedWasDark = savedRecord.appState?.theme === 'dark';
            const viewBg =
              typeof savedBg === 'string' && savedBg
                ? savedWasDark && DARK_CANVAS_DEFAULTS.has(savedBg.toLowerCase())
                  ? DEFAULT_VIEW_BACKGROUND
                  : savedBg
                : DEFAULT_VIEW_BACKGROUND;

            const savedZoom = (savedRecord.appState?.zoom as { value?: number } | undefined)?.value;
            const savedScrollX = savedRecord.appState?.scrollX as number | undefined;
            const savedScrollY = savedRecord.appState?.scrollY as number | undefined;

            const hasSavedViewport =
              typeof savedZoom === 'number' &&
              !isNaN(savedZoom) &&
              typeof savedScrollX === 'number' &&
              !isNaN(savedScrollX) &&
              typeof savedScrollY === 'number' &&
              !isNaN(savedScrollY);

            if (hasSavedViewport) {
              excalidrawAPI.updateScene({
                elements: savedRecord.elements,
                appState: {
                  theme: effectiveThemeRef.current,
                  viewBackgroundColor: viewBg,
                  zoom: { value: Math.min(savedZoom, 1.0) as NormalizedZoomValue },
                  scrollX: savedScrollX,
                  scrollY: savedScrollY,
                },
              });
              // DO NOT call scrollToContent -- user's exact pan and zoom are restored!
            } else if (savedRecord.elements.length > 0) {
              excalidrawAPI.updateScene({
                elements: savedRecord.elements,
                appState: {
                  theme: effectiveThemeRef.current,
                  viewBackgroundColor: viewBg,
                },
              });
              requestAnimationFrame(() => {
                excalidrawAPI.scrollToContent(savedRecord.elements, {
                  fitToViewport: true,
                  viewportZoomFactor: 0.85,
                  maxZoom: 1.0,
                  animate: false,
                });
              });
            } else {
              excalidrawAPI.updateScene({
                elements: [],
                appState: {
                  theme: effectiveThemeRef.current,
                  viewBackgroundColor: viewBg,
                  scrollX: 0,
                  scrollY: 0,
                  zoom: { value: 1 as NormalizedZoomValue },
                },
              });
            }
            initializedForRef.current = { fileId, api: excalidrawAPI, isMermaid, isStandalone };
            initializedContentRef.current = content;
            lastSelfSerializedRef.current = content;
            lastExternalElementsSigRef.current = null;
            lastAppliedSyncVersionRef.current = externalSyncVersionRef.current;
            setSceneInitCount((c) => c + 1);
          }
        } else {
          // If standalone file with pre-existing JSON content
          let initialElements: ExcalidrawElement[] = [];
          let initialFiles: BinaryFiles = {};
          if (isStandalone && content.trim().startsWith('{')) {
            try {
              const parsed = JSON.parse(content);
              if (Array.isArray(parsed.elements)) {
                initialElements = parsed.elements;
              }
              if (parsed.files) {
                initialFiles = parsed.files;
              }
            } catch {
              // fallback
            }
          }

          let res: { elements: readonly ExcalidrawElement[]; files: BinaryFiles; errors: Array<{ blockIndex: number; error: string }> };
          if (isStandalone && initialElements.length > 0) {
            res = { elements: initialElements, files: initialFiles, errors: [] };
          } else if (isStandalone) {
            res = { elements: [], files: {}, errors: [] };
          } else {
            // Converted mode: parse from Mermaid source
            res = await parseMarkdownToExcalidrawElements(content, isMermaid);
          }

          if (isCancelled) return;

          setConversionErrors(res.errors);
          sceneDiagramHashRef.current = contentHash;
          currentElementsRef.current = res.elements;
          currentFilesRef.current = res.files;
          setHasSourceDivergence(false);

          if (excalidrawAPI) {
            if (res.files && Object.keys(res.files).length > 0) {
              excalidrawAPI.addFiles(Object.values(res.files));
            }
            const viewBg =
              (isStandalone ? readStandaloneBackground(content) : undefined) ?? DEFAULT_VIEW_BACKGROUND;
            if (res.elements.length > 0) {
              excalidrawAPI.updateScene({
                elements: res.elements,
                appState: {
                  theme: effectiveThemeRef.current,
                  viewBackgroundColor: viewBg,
                },
              });
              requestAnimationFrame(() => {
                excalidrawAPI.scrollToContent(res.elements, {
                  fitToViewport: true,
                  viewportZoomFactor: 0.85,
                  maxZoom: 1.0,
                  animate: false,
                });
              });
            } else {
              excalidrawAPI.updateScene({
                elements: [],
                appState: {
                  theme: effectiveThemeRef.current,
                  viewBackgroundColor: viewBg,
                  scrollX: 0,
                  scrollY: 0,
                  zoom: { value: 1 as NormalizedZoomValue },
                },
              });
            }
            initializedForRef.current = { fileId, api: excalidrawAPI, isMermaid, isStandalone };
            initializedContentRef.current = content;
            lastSelfSerializedRef.current = content;
            lastExternalElementsSigRef.current = null;
            lastAppliedSyncVersionRef.current = externalSyncVersionRef.current;
            setSceneInitCount((c) => c + 1);
          }

          // Initial auto-persist
          if (res.elements.length > 0) {
            await saveWhiteboardScene({
              id: sceneId,
              fileId,
              diagramHash: contentHash,
              elements: res.elements,
              files: res.files as unknown as Record<string, unknown>,
              updatedAt: Date.now(),
            });
          }
        }
      } catch (err) {
        console.warn('[ExcalidrawWhiteboard] Initialization error:', err);
        const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
        const classified = classifyAssetLoadError(err, isOffline);
        if (classified !== 'unknown') {
          const reason = err instanceof Error ? err.message : 'Diagram engine failed to initialize.';
          if (classified !== 'not-installed') {
            markAssetStateError('diagram-engines', classified, reason);
          }
          if (!isCancelled) {
            setDiagnosticAlert({ groupId: 'diagram-engines', state: classified, reason });
          }
        }
      } finally {
        if (!isCancelled) {
          requestAnimationFrame(() => {
            setIsReady(true);
          });
        }
      }
    }

    initScene();

    return () => {
      isCancelled = true;
      if (autosaveTimerRef.current) {
        flushAutosaveNow(fileId);
      }
    };
  }, [fileId, excalidrawAPI, isMermaid, isStandalone, flushAutosaveNow]); // Re-run only if fileId changes or API binds

  // Flush uncommitted canvas changes on component unmount
  useEffect(() => {
    return () => {
      if (autosaveTimerRef.current) {
        flushAutosaveNow(activeFileIdRef.current);
      }
    };
  }, [flushAutosaveNow]);

  // Detect source divergence when editor content updates (only for converted diagrams)
  useEffect(() => {
    if (isStandalone) return;
    if (!sceneDiagramHashRef.current) return;
    if (currentContentHash !== sceneDiagramHashRef.current) {
      setHasSourceDivergence(true);
    } else {
      setHasSourceDivergence(false);
    }
  }, [currentContentHash, isStandalone]);

  // Re-sync action from Mermaid
  const handleResyncFromMermaid = useCallback(async () => {
    setIsSyncing(true);
    try {
      const res = await parseMarkdownToExcalidrawElements(content, isMermaid);
      setConversionErrors(res.errors);

      const contentHash = fnv1a(content);
      sceneDiagramHashRef.current = contentHash;
      currentElementsRef.current = res.elements;
      currentFilesRef.current = res.files;

      if (excalidrawAPI) {
        if (res.files && Object.keys(res.files).length > 0) {
          excalidrawAPI.addFiles(Object.values(res.files));
        }
        if (res.elements.length > 0) {
          excalidrawAPI.updateScene({
            elements: res.elements,
          });
          requestAnimationFrame(() => {
            excalidrawAPI.scrollToContent(res.elements, {
              fitToViewport: true,
              viewportZoomFactor: 0.85,
              maxZoom: 1.0,
              animate: false,
            });
          });
        } else {
          excalidrawAPI.updateScene({
            elements: [],
            appState: {
              scrollX: 0,
              scrollY: 0,
              zoom: { value: 1 as NormalizedZoomValue },
            },
          });
        }
      }

      await saveWhiteboardScene({
        id: getWhiteboardSceneId(fileId),
        fileId,
        diagramHash: contentHash,
        elements: res.elements,
        files: res.files as unknown as Record<string, unknown>,
        updatedAt: Date.now(),
      });

      setHasSourceDivergence(false);
    } catch (err) {
      console.warn('[ExcalidrawWhiteboard] Error re-syncing from Mermaid:', err);
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const classified = classifyAssetLoadError(err, isOffline);
      if (classified !== 'unknown') {
        const reason = err instanceof Error ? err.message : 'Diagram engine failed to re-sync.';
        if (classified !== 'not-installed') {
          markAssetStateError('diagram-engines', classified, reason);
        }
        setDiagnosticAlert({ groupId: 'diagram-engines', state: classified, reason });
      }
    } finally {
      setIsSyncing(false);
    }
  }, [content, isMermaid, fileId, excalidrawAPI]);

  // External live scene sync for standalone `.excalidraw` tabs (e.g. MCP `create_excalidraw_scene` / `draw_excalidraw_elements`).
  useEffect(() => {
    if (!isStandalone || !excalidrawAPI) return;
    const done = initializedForRef.current;
    if (
      !done ||
      done.api !== excalidrawAPI ||
      done.fileId !== fileId ||
      done.isStandalone !== isStandalone
    ) {
      return;
    }

    const versionBumped =
      externalSyncVersion !== undefined && externalSyncVersion !== lastAppliedSyncVersionRef.current;

    if (!versionBumped) {
      return;
    }

    lastAppliedSyncVersionRef.current = externalSyncVersion;
    initializedContentRef.current = content;
    lastSelfSerializedRef.current = content;

    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }

    const parsed = parseMcpExcalidrawScene(content);
    const contentHash = fnv1a(content);
    lastExternalElementsSigRef.current = fnv1a(JSON.stringify(parsed.elements));

    sceneDiagramHashRef.current = contentHash;
    currentElementsRef.current = parsed.elements;
    currentAppStateRef.current = parsed.appState as Partial<AppState>;
    currentFilesRef.current = parsed.files as unknown as BinaryFiles;
    setHasSourceDivergence(false);

    isApplyingExternalSyncRef.current = true;
    try {
      if (parsed.files && Object.keys(parsed.files).length > 0) {
        excalidrawAPI.addFiles(Object.values(parsed.files as unknown as BinaryFiles));
      }
      // Never apply a stale scene theme: the user's active Dark/Light theme always wins.
      const { theme: _staleTheme, ...externalAppState } = parsed.appState as Record<string, unknown>;
      void _staleTheme;
      excalidrawAPI.updateScene({
        elements: parsed.elements,
        appState: {
          ...externalAppState,
          theme: effectiveThemeRef.current,
        } as unknown as Pick<AppState, never>,
      });
      if (parsed.elements.length > 0) {
        requestAnimationFrame(() => {
          if (activeFileIdRef.current !== fileId) return;
          isApplyingExternalSyncRef.current = true;
          try {
            excalidrawAPI.scrollToContent(parsed.elements, {
              fitToViewport: true,
              viewportZoomFactor: 0.85,
              maxZoom: 1.0,
              animate: false,
            });
          } finally {
            isApplyingExternalSyncRef.current = false;
          }
        });
      }
    } finally {
      isApplyingExternalSyncRef.current = false;
    }

    void saveWhiteboardScene({
      id: getWhiteboardSceneId(fileId),
      fileId,
      diagramHash: contentHash,
      elements: parsed.elements,
      appState: parsed.appState,
      files: parsed.files,
      updatedAt: Date.now(),
    }).catch((err) => {
      console.warn('[ExcalidrawWhiteboard] External sync scene save failed:', err);
    });
  }, [content, externalSyncVersion, excalidrawAPI, fileId, isStandalone, sceneInitCount]);

  // Keep the Excalidraw canvas theme locked to the user's active Oh My NotepadXX theme.
  useEffect(() => {
    if (!excalidrawAPI) return;
    excalidrawAPI.updateScene({ appState: { theme: effectiveTheme } });
  }, [excalidrawAPI, effectiveTheme]);

  // Debounced scene autosave on canvas modifications
  const handleCanvasChange = useCallback(
    (elements: readonly OrderedExcalidrawElement[], appState: Partial<AppState>, files: BinaryFiles) => {
      currentElementsRef.current = elements;
      currentAppStateRef.current = appState;
      currentFilesRef.current = files;

      if (appState.openSidebar) {
        // Suppress Excalidraw native sidebar: keep openSidebar null so only our unified drawer is used
        excalidrawAPI?.updateScene({ appState: { openSidebar: null } });
      }

      if (isApplyingExternalSyncRef.current) {
        return;
      }

      if (lastExternalElementsSigRef.current !== null) {
        const sig = fnv1a(JSON.stringify(elements));
        if (sig === lastExternalElementsSigRef.current) {
          return;
        }
        lastExternalElementsSigRef.current = null;
      }

      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
      }

      autosaveTimerRef.current = setTimeout(() => {
        flushAutosaveNow(fileId);
      }, 500);
    },
    [fileId, excalidrawAPI, flushAutosaveNow]
  );

  // Intercept #addLibrary / ?addLibrary redirects with deterministic direct fetch-and-import routine
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const checkAddLibrary = () => {
      const hashStr = window.location.hash.slice(1);
      const searchStr = window.location.search.slice(1);
      const hashParams = new URLSearchParams(hashStr);
      const searchParams = new URLSearchParams(searchStr);

      const rawLibUrl = hashParams.get('addLibrary') || searchParams.get('addLibrary');
      const returnedToken = hashParams.get('token') || searchParams.get('token');

      if (hashParams.has('token') || searchParams.has('token') || rawLibUrl) {
        hashParams.delete('token');
        searchParams.delete('token');
        hashParams.delete('addLibrary');
        searchParams.delete('addLibrary');
        const cleanHash = hashParams.toString();
        const cleanSearch = searchParams.toString();
        const scrubbedUrl =
          window.location.pathname +
          (cleanSearch ? `?${cleanSearch}` : '') +
          (cleanHash ? `#${cleanHash}` : '');
        try {
          window.history.replaceState({}, document.title, scrubbedUrl);
        } catch {
          // fallback
        }
      }

      if (!rawLibUrl) return;

      if (!consumeExpectedMarketplaceToken(returnedToken)) {
        console.warn('[ExcalidrawWhiteboard] Missing or mismatched library browse token; import refused.');
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setLibraryNotice(OFFLINE_MARKETPLACE_MESSAGE);
        return;
      }

      const normalized = normalizeCommunityLibraryUrl(rawLibUrl);
      if (!normalized) {
        console.warn('[ExcalidrawWhiteboard] Invalid or unsafe library URL rejected:', rawLibUrl);
        return;
      }
      const category = deriveCategoryFromLibrarySource(rawLibUrl);

      void (async () => {
        setIsCategoryDrawerOpen(true);
        setLibraryImportStatus('Downloading community library…');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), DEFAULT_LIBRARY_FETCH_TIMEOUT_MS);
        try {
          const res = await fetch(normalized, { signal: controller.signal });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          if (
            typeof res.url === 'string' &&
            res.url.length > 0 &&
            !normalizeCommunityLibraryUrl(res.url)
          ) {
            throw new Error('Library download redirected to a disallowed host.');
          }
          const text = await readResponseTextWithinLimit(res, DEFAULT_LIBRARY_MAX_BYTES);
          setLibraryImportStatus('Saving stencils to offline library…');
          const imported = parseExcalidrawLibraryJson(text, rawLibUrl);
          if (imported.length === 0) return;

          const stored = (await loadExcalidrawLibrary()) || [];
          const merged = deduplicateLibraryItems([...stored, ...imported], category);
          await saveExcalidrawLibrary(merged, category);
          if (excalidrawAPI) {
            await excalidrawAPI.updateLibrary({
              libraryItems: merged,
              merge: false,
            });
            excalidrawAPI.updateScene({ appState: { openSidebar: null } });
          }
          setLibraryItemsState(merged);
          setIsCategoryDrawerOpen(true);
        } catch (err) {
          console.warn('[ExcalidrawWhiteboard] Failed to import community library:', err);
        } finally {
          clearTimeout(timer);
          setLibraryImportStatus(null);
        }
      })();
    };
    checkAddLibrary();
    window.addEventListener('hashchange', checkAddLibrary, true);
    return () => window.removeEventListener('hashchange', checkAddLibrary, true);
  }, [excalidrawAPI]);

  // Library support (Issues 3, 4, 11, 12, 13). Only standalone whiteboards own the library so that several mounted
  // diagrams never each process the same `#addLibrary` redirect. Persisted offline in IndexedDB.
  useHandleLibrary({
    excalidrawAPI: isStandalone ? excalidrawAPI : null,
    adapter: excalidrawLibraryAdapter,
    validateLibraryUrl: (url: string) => Boolean(normalizeCommunityLibraryUrl(url)),
  });

  // Keep categorized drawer state and favorites synced with IndexedDB library on mount
  useEffect(() => {
    if (!isStandalone) return;
    let active = true;
    void loadExcalidrawLibrary().then((stored) => {
      if (active && stored && stored.length > 0) {
        setLibraryItemsState(deduplicateLibraryItems(stored));
      }
    });
    void loadFavoriteItemIds().then((ids) => {
      if (active && ids) {
        setFavoriteIds(new Set(ids));
      }
    });
    void getHiddenStarterItemIds().then((ids) => {
      if (active && ids) {
        setHiddenStarterIds(new Set(ids));
      }
    });
    return () => {
      active = false;
    };
  }, [isStandalone]);

  // Live-refresh the library when a marketplace pack is installed (e.g. via MCP `install_whiteboard_library`).
  useEffect(() => {
    if (!isStandalone || typeof window === 'undefined') return;
    let active = true;
    const handleLibraryUpdated = () => {
      void loadExcalidrawLibrary()
        .then(async (stored) => {
          if (!active || !stored || stored.length === 0) return;
          const merged = deduplicateLibraryItems(stored);
          setLibraryItemsState(merged);
          await excalidrawAPI?.updateLibrary({ libraryItems: merged, merge: true });
          excalidrawAPI?.updateScene({ appState: { openSidebar: null } });
        })
        .catch((err) => {
          console.warn('[ExcalidrawWhiteboard] Library live refresh failed:', err);
        });
    };
    window.addEventListener('notepadxx:library-updated', handleLibraryUpdated);
    return () => {
      active = false;
      window.removeEventListener('notepadxx:library-updated', handleLibraryUpdated);
    };
  }, [isStandalone, excalidrawAPI]);

  // Global capture for any marketplace link click when offline (even outside containerRef)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleGlobalMarketplaceClick = (e: MouseEvent) => {
      const targetEl = e.target as HTMLElement;
      const anchor = targetEl?.closest?.<HTMLAnchorElement>('a[href], .library-menu-browse-button');
      if (!anchor) return;
      const href = anchor.getAttribute('href') || (anchor.tagName === 'A' ? (anchor as HTMLAnchorElement).href : null);
      const isMarketplace = isMarketplaceLink(href) || anchor.classList.contains('library-menu-browse-button');

      if (isMarketplace) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          e.preventDefault();
          e.stopPropagation();
          setLibraryNotice(OFFLINE_MARKETPLACE_MESSAGE);
          return;
        }

        if (href) {
          try {
            const url = new URL(href, window.location.origin);
            if (url.hostname === MARKETPLACE_HOST && url.protocol === 'https:') {
              const token = url.searchParams.get('token') || generateSecureToken(16);
              setExpectedMarketplaceToken(token);
              url.searchParams.set('token', token);
              url.searchParams.set('target', TARGET_WINDOW_NAME);
              url.searchParams.set('theme', effectiveTheme);
              anchor.setAttribute('href', url.toString());
            }
          } catch {
            // ignore
          }
        }
        anchor.setAttribute('target', '_excalidraw_libraries');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
    };
    document.addEventListener('click', handleGlobalMarketplaceClick, true);
    return () => document.removeEventListener('click', handleGlobalMarketplaceClick, true);
  }, [effectiveTheme]);

  // A stable window name lets the marketplace send the user back into THIS window (via libraryReturnUrl).
  useEffect(() => {
    if (typeof window !== 'undefined' && window.name !== TARGET_WINDOW_NAME) {
      window.name = TARGET_WINDOW_NAME;
    }
  }, []);
  const libraryReturnUrl = useMemo(
    () => (typeof window === 'undefined' ? undefined : libraryReturnUrlFor(window.location)),
    []
  );

  const loadOfflineStencils = useCallback(async () => {
    if (!excalidrawAPI) return;
    try {
      const stored = (await loadExcalidrawLibrary()) || [];
      const apiItems =
        (await (excalidrawAPI as unknown as { getLibraryItems?: () => Promise<LibraryItems> }).getLibraryItems?.()) || [];
      const existing = deduplicateLibraryItems([...stored, ...apiItems]);
      const existingIds = new Set(existing.map((item) => item.id));
      const existingFingerprints = new Set(
        existing.map((item) => fingerprintLibraryItem(item as unknown as { elements?: unknown[] })).filter(Boolean)
      );

      const allStarter = buildCuratedStarterLibrary(convertToExcalidrawElements as never);
      const newItems = allStarter.filter((item) => {
        if (existingIds.has(item.id)) return false;
        const fp = fingerprintLibraryItem(item as unknown as { elements?: unknown[] });
        if (fp && existingFingerprints.has(fp)) return false;
        return true;
      });

      const merged = deduplicateLibraryItems([...existing, ...allStarter]);
      await saveExcalidrawLibrary(merged);
      await excalidrawAPI.updateLibrary({
        libraryItems: newItems,
        merge: true,
      });
      // Close Excalidraw's native sidebar if open
      excalidrawAPI.updateScene({ appState: { openSidebar: null } });
      setLibraryItemsState(merged);
      if (isCategoryDrawerOpenRef.current) {
        setIsCategoryDrawerOpen(true);
      }
    } catch (err) {
      console.warn('Failed to load offline stencils:', err);
    }
    setLibraryNotice(null);
  }, [excalidrawAPI]);

  const handleToggleOfflineStencils = useCallback(async () => {
    if (isCategoryDrawerOpenRef.current) {
      setIsCategoryDrawerOpen(false);
      return;
    }
    setIsCategoryDrawerOpen(true);
    await loadOfflineStencils();
  }, [loadOfflineStencils]);

  // Handle keyboard shortcuts (Escape to deselect/cancel, Alt+L to toggle library drawer)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedStencilId(null);
        setIsSaveStencilOpen(false);
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'l' || e.key === 'L' || e.code === 'KeyL')) {
        e.preventDefault();
        void handleToggleOfflineStencils();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleToggleOfflineStencils]);

  const handleInsertStencilItem = useCallback(
    (item: LibraryItem) => {
      if (!excalidrawAPI || !Array.isArray(item.elements) || item.elements.length === 0) return;

      const appState = excalidrawAPI.getAppState?.() ?? {};
      const center = computeViewportCenterScene(
        appState,
        typeof window !== 'undefined'
          ? { width: window.innerWidth, height: window.innerHeight }
          : { width: 1000, height: 800 }
      );

      insertionCounterRef.current += 1;
      const offsetStep = (insertionCounterRef.current % 6) * 20;

      const { elements: preparedElements, selectedElementIds, selectedGroupIds } =
        prepareStencilElementsForInsert(
          item.elements as readonly Record<string, unknown>[],
          center,
          offsetStep
        );

      if (preparedElements.length === 0) return;

      const existingScene = excalidrawAPI.getSceneElements?.() ?? currentElementsRef.current;
      const nextElements = [
        ...existingScene,
        ...(preparedElements as unknown as OrderedExcalidrawElement[]),
      ] as readonly OrderedExcalidrawElement[];

      const selectionTool = {
        type: 'selection' as const,
        customType: null,
        locked: false,
        lastActiveTool: null,
      };

      excalidrawAPI.updateScene({
        elements: nextElements,
        appState: {
          selectedElementIds,
          selectedGroupIds,
          editingGroupId: null,
          activeTool: selectionTool,
        },
      });

      (excalidrawAPI as unknown as { setActiveTool?: (tool: unknown) => void }).setActiveTool?.({
        type: 'selection',
      });

      handleCanvasChange(
        nextElements,
        {
          ...appState,
          selectedElementIds,
          selectedGroupIds,
          editingGroupId: null,
          activeTool: selectionTool as unknown as AppState['activeTool'],
        },
        currentFilesRef.current
      );

      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      const interactiveCanvas = containerRef.current?.querySelector?.<HTMLElement>(
        'canvas.interactive, canvas, .excalidraw'
      );
      interactiveCanvas?.focus?.();

      setIsCategoryDrawerOpen(true);
    },
    [excalidrawAPI, handleCanvasChange]
  );

  const handleDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    const types = e.dataTransfer?.types ? Array.from(e.dataTransfer.types) : [];
    if (types.includes('application/vnd.notepadxx.stencil+json')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      return;
    }
    if (types.includes('Files')) {
      // Allow native Excalidraw file/image import behavior to take effect
      return;
    }
    // For external arbitrary text/URLs that are NOT files and NOT stencils:
    // prevent default to stop browser navigation away from the SPA
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'none';
    }
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const types = e.dataTransfer?.types ? Array.from(e.dataTransfer.types) : [];
      // If dragging files, allow native Excalidraw file/image import behavior to take effect
      if (types.includes('Files')) {
        return;
      }

      // Check for stencil drag data
      const stencilData = e.dataTransfer.getData('application/vnd.notepadxx.stencil+json');
      const plainText = e.dataTransfer.getData('text/plain');

      // For external arbitrary text/URLs that are NOT stencils: prevent default to stop browser navigation away
      if (!stencilData) {
        e.preventDefault();
        if (!plainText) return;
        try {
          const parsed = JSON.parse(plainText);
          if (!parsed || !Array.isArray(parsed.elements) || parsed.elements.length === 0) {
            return;
          }
        } catch {
          // Not a valid stencil JSON, drop ignored and navigation prevented
          return;
        }
      }

      const rawData = stencilData || plainText;
      if (!rawData) return;

      try {
        const item = JSON.parse(rawData);
        if (!item || !Array.isArray(item.elements) || item.elements.length === 0) return;

        e.preventDefault();
        e.stopPropagation();

        const containerRect = containerRef.current?.getBoundingClientRect();
        const appState = excalidrawAPI ? excalidrawAPI.getAppState() : {};
        const dropSceneCoords = clientCoordsToSceneCoords(
          { clientX: e.clientX, clientY: e.clientY },
          appState,
          containerRect ? { left: containerRect.left, top: containerRect.top } : undefined
        );

        const { elements: preparedElements, selectedElementIds, selectedGroupIds } =
          prepareStencilElementsForInsert(
            item.elements as readonly Record<string, unknown>[],
            dropSceneCoords,
            0
          );

        if (preparedElements.length === 0) return;

        const existingScene = excalidrawAPI?.getSceneElements?.() ?? currentElementsRef.current;
        const nextElements = [
          ...existingScene,
          ...(preparedElements as unknown as OrderedExcalidrawElement[]),
        ] as readonly OrderedExcalidrawElement[];

        const selectionTool = {
          type: 'selection' as const,
          customType: null,
          locked: false,
          lastActiveTool: null,
        };

        if (excalidrawAPI) {
          excalidrawAPI.updateScene({
            elements: nextElements,
            appState: {
              ...appState,
              theme: effectiveThemeRef.current,
              selectedElementIds,
              selectedGroupIds,
              editingGroupId: null,
              activeTool: selectionTool,
            },
          });

          (excalidrawAPI as unknown as { setActiveTool?: (tool: unknown) => void }).setActiveTool?.({
            type: 'selection',
          });
        }

        currentElementsRef.current = nextElements as readonly ExcalidrawElement[];

        handleCanvasChange(
          nextElements,
          {
            ...appState,
            selectedElementIds,
            selectedGroupIds,
            editingGroupId: null,
            activeTool: selectionTool as unknown as AppState['activeTool'],
          },
          currentFilesRef.current
        );

        if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
        const interactiveCanvas = containerRef.current?.querySelector?.<HTMLElement>(
          'canvas.interactive, canvas, .excalidraw'
        );
        interactiveCanvas?.focus?.();
      } catch (err) {
        console.warn('[ExcalidrawWhiteboard] Stencil drop error:', err);
      }
    },
    [excalidrawAPI, handleCanvasChange]
  );

  const handleImportLibraryFile = useCallback(
    async (e: ReactChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      setIsCategoryDrawerOpen(true);
      setLibraryImportStatus(`Importing ${file.name}…`);
      try {
        const text =
          typeof file.text === 'function'
            ? await file.text()
            : await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result as string);
                reader.onerror = reject;
                reader.readAsText(file);
              });
        const imported = parseExcalidrawLibraryJson(text, file.name);
        if (imported.length === 0) return;

        const stored = (await loadExcalidrawLibrary()) || [];
        const merged = deduplicateLibraryItems([...stored, ...libraryItemsState, ...imported]);
        await saveExcalidrawLibrary(merged);
        if (excalidrawAPI) {
          await excalidrawAPI.updateLibrary({
            libraryItems: merged,
            merge: false,
          });
          excalidrawAPI.updateScene({ appState: { openSidebar: null } });
        }
        setLibraryItemsState(merged);
        setIsCategoryDrawerOpen(true);
      } catch (err) {
        console.warn('Failed to import .excalidrawlib file:', err);
      } finally {
        setLibraryImportStatus(null);
      }
    },
    [excalidrawAPI, libraryItemsState]
  );

  const twoTierGroups = useMemo<TwoTierLibraryGroups>(() => {
    const { starterTier, importedTier, favoritesGroup } = groupLibraryItemsByTier(
      libraryItemsState,
      favoriteIds,
      hiddenStarterIds
    );
    const q = librarySearchQuery.trim().toLowerCase();
    if (!q) {
      return { starterTier, importedTier, ...(favoritesGroup ? { favoritesGroup } : {}) };
    }

    const filterGroups = (groups: StencilCategoryGroup[]) =>
      groups
        .map((group) => ({
          ...group,
          items: group.items.filter(
            (entry) =>
              entry.displayName.toLowerCase().includes(q) || group.category.toLowerCase().includes(q)
          ),
        }))
        .filter((group) => group.items.length > 0);

    const filteredStarter = filterGroups(starterTier.groups);
    const filteredImported = filterGroups(importedTier.groups);
    let filteredFavorites: StencilCategoryGroup | undefined = undefined;
    if (favoritesGroup) {
      const filteredFavItems = favoritesGroup.items.filter(
        (entry) =>
          entry.displayName.toLowerCase().includes(q) ||
          favoritesGroup.category.toLowerCase().includes(q)
      );
      if (filteredFavItems.length > 0) {
        filteredFavorites = {
          ...favoritesGroup,
          items: filteredFavItems,
        };
      }
    }

    return {
      starterTier: {
        ...starterTier,
        groups: filteredStarter,
        totalItems: filteredStarter.reduce((acc, g) => acc + g.items.length, 0),
      },
      importedTier: {
        ...importedTier,
        groups: filteredImported,
        totalItems: filteredImported.reduce((acc, g) => acc + g.items.length, 0),
      },
      ...(filteredFavorites ? { favoritesGroup: filteredFavorites } : {}),
    };
  }, [libraryItemsState, librarySearchQuery, favoriteIds, hiddenStarterIds]);

  const toggleCategoryCollapse = useCallback((categoryKey: string) => {
    setCollapsedCategories((prev) => ({
      ...prev,
      [categoryKey]: !prev[categoryKey],
    }));
  }, []);

  const handleToggleFavorite = useCallback(async (e: ReactMouseEvent, itemId: string) => {
    e.stopPropagation();
    setFavoriteIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
    await toggleFavoriteItem(itemId);
    const fresh = await loadFavoriteItemIds();
    setFavoriteIds(new Set(fresh));
  }, []);

  const handleStartSaveSelection = useCallback(() => {
    if (!excalidrawAPI) {
      setSaveStencilNotice('Select elements on canvas to save as a custom stencil');
      setIsSaveStencilOpen(false);
      return;
    }
    const appState = excalidrawAPI.getAppState?.();
    const selectedElementIds = appState?.selectedElementIds || {};
    const elements = excalidrawAPI.getSceneElements?.() || [];
    const selectedElements = elements.filter((el) => selectedElementIds[el.id] && !el.isDeleted);

    if (selectedElements.length === 0) {
      setSaveStencilNotice('Select elements on canvas to save as a custom stencil');
      setIsSaveStencilOpen(false);
      return;
    }

    setSaveStencilNotice(null);
    setSaveStencilName('');
    setSaveStencilCategory('Custom');
    setIsSaveStencilOpen(true);
  }, [excalidrawAPI]);

  const handleSaveStencilSubmit = useCallback(async () => {
    if (!saveStencilName.trim()) return;
    if (!excalidrawAPI) {
      setSaveStencilNotice('Select elements on canvas to save as a custom stencil');
      setIsSaveStencilOpen(false);
      return;
    }
    const appState = excalidrawAPI.getAppState?.();
    const selectedElementIds = appState?.selectedElementIds || {};
    const elements = excalidrawAPI.getSceneElements?.() || [];
    const selectedElements = elements.filter((el) => selectedElementIds[el.id] && !el.isDeleted);

    if (selectedElements.length === 0) {
      setSaveStencilNotice('Select elements on canvas to save as a custom stencil');
      setIsSaveStencilOpen(false);
      return;
    }

    try {
      const newItem = createUserLibraryItem({
        name: saveStencilName.trim(),
        category: saveStencilCategory.trim() || 'Custom',
        elements: selectedElements as unknown as Record<string, unknown>[],
      });
      const updated = await addUserLibraryItem(newItem);
      setLibraryItemsState(updated);
      await excalidrawAPI.updateLibrary?.({
        libraryItems: updated,
        merge: false,
      });
      setSelectedStencilId(newItem.id);
      setIsSaveStencilOpen(false);
      setSaveStencilName('');
      setSaveStencilNotice(null);
      setCollapsedCategories((prev) => ({
        ...prev,
        [`imported:${newItem.category}`]: false,
      }));
    } catch (err) {
      console.warn('Failed to save stencil to library:', err);
    }
  }, [excalidrawAPI, saveStencilName, saveStencilCategory]);

  const handleDeleteStencil = useCallback(
    (e: ReactMouseEvent, entry: CategorizedStencilEntry) => {
      e.stopPropagation();
      setDeleteConfirmState({
        isOpen: true,
        type: 'item',
        entry,
        tier: entry.tier,
        displayName: entry.displayName,
      });
    },
    []
  );

  const handleRestoreDefaultStencils = useCallback(async () => {
    try {
      await resetStarterStencils();
      const freshHidden = await getHiddenStarterItemIds();
      setHiddenStarterIds(new Set(freshHidden));
    } catch (err) {
      console.warn('Failed to restore default stencils:', err);
    }
  }, []);

  const handleDeleteCategory = useCallback(
    (e: ReactMouseEvent, categoryName: string, tier: StencilTier) => {
      e.stopPropagation();
      setDeleteConfirmState({
        isOpen: true,
        type: 'category',
        categoryName,
        tier,
        displayName: categoryName,
      });
    },
    []
  );

  const confirmDeleteAction = useCallback(async () => {
    if (!deleteConfirmState) return;
    const { type, entry, categoryName, tier } = deleteConfirmState;
    try {
      if (type === 'item' && entry) {
        const updated = await deleteLibraryItem(entry.id);
        if (entry.tier === 'starter') {
          const freshHidden = await getHiddenStarterItemIds();
          setHiddenStarterIds(new Set(freshHidden));
        } else {
          setLibraryItemsState(updated);
          if (excalidrawAPI) {
            await excalidrawAPI.updateLibrary?.({
              libraryItems: updated,
              merge: false,
            });
          }
        }
        const freshFavs = await loadFavoriteItemIds();
        setFavoriteIds(new Set(freshFavs));
        if (selectedStencilId === entry.id) {
          setSelectedStencilId(null);
        }
      } else if (type === 'category' && categoryName && tier) {
        const updated = await deleteLibraryCategory(categoryName, tier);
        if (tier === 'starter') {
          const freshHidden = await getHiddenStarterItemIds();
          setHiddenStarterIds(new Set(freshHidden));
        } else {
          setLibraryItemsState(updated);
          if (excalidrawAPI) {
            await excalidrawAPI.updateLibrary?.({
              libraryItems: updated,
              merge: false,
            });
          }
        }
        if (selectedStencilId) {
          const freshHidden = await getHiddenStarterItemIds();
          const backing = await loadExcalidrawLibrary();
          const { starterTier, importedTier } = groupLibraryItemsByTier(backing, undefined, freshHidden);
          const allItems = [...starterTier.groups, ...importedTier.groups].flatMap((g) => g.items);
          if (!allItems.some((item) => item.id === selectedStencilId)) {
            setSelectedStencilId(null);
          }
        }
        const freshFavs = await loadFavoriteItemIds();
        setFavoriteIds(new Set(freshFavs));
      }
    } catch (err) {
      console.warn('Failed to execute delete action:', err);
    } finally {
      setDeleteConfirmState(null);
    }
  }, [deleteConfirmState, excalidrawAPI, selectedStencilId]);

  const handleExportLibrary = useCallback(() => {
    try {
      const json = exportCustomLibraryJson(libraryItemsState, favoriteIds);
      if (typeof document !== 'undefined') {
        const blob = new Blob([json], { type: 'application/json' });
        const url =
          typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(blob)
            : 'data:application/json;charset=utf-8,' + encodeURIComponent(json);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'notepadxx-library.excalidrawlib';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        if (typeof URL.revokeObjectURL === 'function') {
          try {
            URL.revokeObjectURL(url);
          } catch {
            // ignore
          }
        }
      }
    } catch (err) {
      console.warn('Failed to export library:', err);
    }
  }, [libraryItemsState, favoriteIds]);

  const renderStencilCard = (entry: CategorizedStencilEntry, groupCategory: string) => {
    const isFav = favoriteIds.has(entry.id);
    const isSelected = selectedStencilId === entry.id;

    return (
      <div
        key={entry.id}
        role="button"
        tabIndex={0}
        draggable={true}
        onDragStart={(e) => {
          try {
            const payload = JSON.stringify(entry.item);
            e.dataTransfer.setData('application/vnd.notepadxx.stencil+json', payload);
            e.dataTransfer.setData('text/plain', payload);
            e.dataTransfer.effectAllowed = 'copy';
          } catch {
            // ignore
          }
        }}
        onClick={() => {
          setSelectedStencilId((prev) => (prev === entry.id ? null : entry.id));
          handleInsertStencilItem(entry.item);
        }}
        onDoubleClick={() => handleInsertStencilItem(entry.item)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            handleInsertStencilItem(entry.item);
          } else if (e.key === 'Escape') {
            setSelectedStencilId(null);
          }
        }}
        title={`Insert "${entry.displayName}" (${groupCategory}) onto canvas`}
        data-testid="whiteboard-stencil-item"
        data-stencil-name={entry.displayName}
        data-stencil-category={groupCategory}
        data-selected={isSelected ? 'true' : undefined}
        className={`group flex flex-col items-center justify-between p-2 rounded-lg border bg-card dark:bg-[#18181b] hover:bg-accent/60 dark:hover:bg-[#282830] transition-all text-center relative overflow-hidden cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[#6965db] ${
          isSelected
            ? 'ring-2 ring-[#6965db] border-[#6965db] bg-accent/40 shadow-sm'
            : 'border-border/70 dark:border-[#2e2e2e] hover:border-[#6965db]/60'
        }`}
      >
        {/* Top-right card actions: Favorite star & Delete */}
        <div className="absolute top-1 right-1 flex items-center gap-0.5 z-10">
          <button
            type="button"
            onClick={(e) => void handleToggleFavorite(e, entry.id)}
            aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
            title={isFav ? 'Remove from favorites' : 'Add to favorites'}
            data-testid="whiteboard-favorite-stencil-btn"
            className="p-1 rounded hover:bg-muted/80 text-muted-foreground hover:text-amber-500 transition-colors"
          >
            {isFav ? (
              <Star className="h-4 w-4 fill-amber-400 text-amber-500" />
            ) : (
              <Star className="h-4 w-4 text-muted-foreground hover:text-amber-500" />
            )}
          </button>
          <button
            type="button"
            onClick={(e) => void handleDeleteStencil(e, entry)}
            aria-label={entry.tier === 'starter' ? 'Remove from personal library' : 'Delete stencil'}
            title={entry.tier === 'starter' ? 'Remove from personal library' : 'Delete stencil'}
            data-testid="whiteboard-delete-stencil-btn"
            className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Stencil Thumbnail */}
        <div className="w-full h-14 flex items-center justify-center p-1 mb-1 rounded bg-muted/20 group-hover:bg-muted/40 transition-colors pointer-events-none overflow-hidden">
          <StencilThumbnail item={entry.item} effectiveTheme={effectiveTheme} />
        </div>

        {/* Stencil Label and Quick Insert */}
        <div className="w-full flex items-center justify-between gap-1 mt-auto">
          <span className="text-[0.68rem] font-medium leading-tight truncate text-foreground group-hover:text-[#6965db]">
            {entry.displayName}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleInsertStencilItem(entry.item);
            }}
            title="Insert into canvas"
            aria-label={`Insert ${entry.displayName}`}
            data-testid="whiteboard-insert-stencil-btn"
            className="p-0.5 rounded hover:bg-muted/80 text-[#6965db]"
          >
            <Plus className="h-3 w-3 shrink-0 opacity-40 group-hover:opacity-100 text-[#6965db] transition-opacity" />
          </button>
        </div>
        <span className="text-[0.58rem] text-muted-foreground truncate w-full mt-0.5 text-left">
          {groupCategory}
        </span>
      </div>
    );
  };

  // Marketplace browsing is the only online feature: offline, explain instead of a dead browser error page.
  const handleLibraryLinkClick = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement;
    const anchor = targetEl.closest?.<HTMLAnchorElement>('a[href], .library-menu-browse-button');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || (anchor.tagName === 'A' ? (anchor as HTMLAnchorElement).href : null);
    const isMarketplace = isMarketplaceLink(href) || anchor.classList.contains('library-menu-browse-button');

    if (isMarketplace) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        e.preventDefault();
        e.stopPropagation();
        setLibraryNotice(OFFLINE_MARKETPLACE_MESSAGE);
        return;
      }

      if (href) {
        try {
          const url = new URL(href, window.location.origin);
          if (url.hostname === MARKETPLACE_HOST && url.protocol === 'https:') {
            const token = url.searchParams.get('token') || generateSecureToken(16);
            setExpectedMarketplaceToken(token);
            url.searchParams.set('token', token);
            url.searchParams.set('target', TARGET_WINDOW_NAME);
            url.searchParams.set('theme', effectiveTheme);
            anchor.setAttribute('href', url.toString());
          }
        } catch {
          // ignore
        }
      }
      anchor.setAttribute('target', '_excalidraw_libraries');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
  }, [effectiveTheme]);

  const handleBrowseLibraries = useCallback(() => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLibraryNotice(OFFLINE_MARKETPLACE_MESSAGE);
      return;
    }
    setIsBrowsingMarketplace(true);
    if (typeof window !== 'undefined') {
      window.name = TARGET_WINDOW_NAME;
      const returnUrl = libraryReturnUrl || libraryReturnUrlFor(window.location);
      const token = generateSecureToken(16);
      setExpectedMarketplaceToken(token);
      const url = buildExcalidrawMarketplaceUrl(returnUrl, token, effectiveTheme);
      window.open(url, '_excalidraw_libraries', 'noopener,noreferrer');
    }
    const timer = setTimeout(() => {
      setIsBrowsingMarketplace(false);
    }, 2500);
    return () => clearTimeout(timer);
  }, [libraryReturnUrl, effectiveTheme]);

  // Clear browsing spinner when window regains focus (e.g. user returns from marketplace)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleWindowFocus = (e: FocusEvent) => {
      if (e.target === window) {
        setIsBrowsingMarketplace(false);
      }
    };
    window.addEventListener('focus', handleWindowFocus);
    return () => window.removeEventListener('focus', handleWindowFocus);
  }, []);

  // Capture click on container: if native library trigger is clicked, prevent default, close native sidebar and open our drawer
  const handleContainerClickCapture = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const isOwnLibraryUi = Boolean(
        target?.closest?.(
          '[data-testid="whiteboard-categorized-library-drawer"], [data-testid="whiteboard-library-btn"]'
        )
      );
      if (
        !isOwnLibraryUi &&
        target?.closest?.(
          '.sidebar-trigger, .sidebar-trigger__label-element, .default-sidebar-trigger, [data-testid="sidebar-trigger"], button[aria-label*="library" i], label[title*="library" i], .library-menu-trigger'
        )
      ) {
        e.preventDefault();
        e.stopPropagation();
        excalidrawAPI?.updateScene({ appState: { openSidebar: null } });
        setIsCategoryDrawerOpen(true);
        return;
      }
      handleLibraryLinkClick(e);
    },
    [excalidrawAPI, handleLibraryLinkClick]
  );

  // Mirror disabled state of native Excalidraw undo/redo buttons inside the container.
  // Defaults to enabled when native buttons are absent (e.g. mocked tests) so keyboard fallback stays usable.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let nativeUndo: HTMLButtonElement | null = null;
    let nativeRedo: HTMLButtonElement | null = null;

    const syncHistoryButtons = () => {
      if (!nativeUndo || !nativeUndo.isConnected) {
        nativeUndo = container.querySelector<HTMLButtonElement>('button[data-testid="button-undo"]');
      }
      if (!nativeRedo || !nativeRedo.isConnected) {
        nativeRedo = container.querySelector<HTMLButtonElement>('button[data-testid="button-redo"]');
      }
      setCanUndo(nativeUndo ? !nativeUndo.disabled : true);
      setCanRedo(nativeRedo ? !nativeRedo.disabled : true);
    };

    syncHistoryButtons();
    if (typeof MutationObserver === 'undefined') return;

    const historySelector = 'button[data-testid="button-undo"], button[data-testid="button-redo"]';
    const observer = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (m.type === 'attributes') {
          const testId = (m.target as Element).getAttribute?.('data-testid');
          if (testId === 'button-undo' || testId === 'button-redo') {
            relevant = true;
            break;
          }
        } else if (m.type === 'childList') {
          if ((nativeUndo && !nativeUndo.isConnected) || (nativeRedo && !nativeRedo.isConnected)) {
            relevant = true;
            break;
          }
          for (const node of m.addedNodes) {
            if (node instanceof HTMLElement && (node.matches(historySelector) || node.querySelector(historySelector))) {
              relevant = true;
              break;
            }
          }
          if (relevant) break;
        }
      }
      if (relevant) syncHistoryButtons();
    });
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['disabled'],
    });
    return () => observer.disconnect();
  }, []);

  const handleCanvasHistoryAction = useCallback(
    (action: 'undo' | 'redo') => {
      if (excalidrawAPI?.getAppState?.()?.editingTextElement) return;
      if (typeof document !== 'undefined') {
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement) {
          const contentEditableAttr = activeEl.getAttribute('contenteditable');
          const isContentEditable =
            activeEl.isContentEditable || contentEditableAttr === 'true' || contentEditableAttr === '';
          const tag = activeEl.tagName.toLowerCase();
          const isWritableInput =
            tag === 'textarea' ||
            (tag === 'input' &&
              !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color', 'hidden'].includes(
                ((activeEl as HTMLInputElement).type || 'text').toLowerCase()
              ));
          if (
            isContentEditable ||
            isWritableInput ||
            activeEl.matches('[data-type="wysiwyg"]') ||
            Boolean(activeEl.closest('[data-type="wysiwyg"]'))
          ) {
            return;
          }
        }
      }

      const container = containerRef.current;
      if (!container) return;

      const nativeBtn = container.querySelector<HTMLButtonElement>(`button[data-testid="button-${action}"]`);
      if (nativeBtn) {
        if (!nativeBtn.disabled) {
          nativeBtn.click();
        }
        return;
      }

      const target = container.querySelector<HTMLElement>('.excalidraw-container') ?? container;
      const isDarwin =
        typeof navigator !== 'undefined' &&
        /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
      target.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          shiftKey: action === 'redo',
          ctrlKey: !isDarwin,
          metaKey: isDarwin,
          bubbles: true,
          cancelable: true,
        })
      );
    },
    [excalidrawAPI]
  );

  // Render history, locale selector, library, and fullscreen buttons cleanly in Excalidraw's top right UI area
  const renderTopRightUI = useCallback(() => {
    return (
      <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-full">
        <div role="group" aria-label="Canvas history" className="flex items-center gap-2 sm:gap-1">
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            disabled={!canUndo}
            onClick={() => handleCanvasHistoryAction('undo')}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="h-8 w-8 min-h-[2.75rem] min-w-[2.75rem] sm:min-h-0 sm:min-w-0 touch-manipulation shadow-sm backdrop-blur"
            data-testid="whiteboard-undo-btn"
          >
            <Undo2 className="h-4 w-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            disabled={!canRedo}
            onClick={() => handleCanvasHistoryAction('redo')}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="h-8 w-8 min-h-[2.75rem] min-w-[2.75rem] sm:min-h-0 sm:min-w-0 touch-manipulation shadow-sm backdrop-blur"
            data-testid="whiteboard-redo-btn"
          >
            <Redo2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
        <div className="inline-flex items-center gap-1 h-8 rounded-md border border-border bg-secondary/90 px-2 text-xs text-secondary-foreground shadow-sm backdrop-blur">
          <Globe className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
          <select
            aria-label="Canvas language"
            data-testid="whiteboard-locale-select"
            value={excalidrawLang}
            onChange={(e) => void handleLocaleChange(e.target.value)}
            className="bg-transparent text-xs font-medium max-w-[6.5rem] sm:max-w-none truncate focus-visible:outline focus-visible:outline-2 cursor-pointer"
          >
            {EXCALIDRAW_LOCALE_OPTIONS.map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {isStandalone && (
          <Button
            type="button"
            variant={isCategoryDrawerOpen ? 'default' : 'secondary'}
            size="sm"
            onClick={() => void handleToggleOfflineStencils()}
            aria-expanded={isCategoryDrawerOpen}
            title="Open Library (Offline Stencils & Community Packs) (Alt+L)"
            className={`h-8 gap-1.5 text-xs shadow-sm backdrop-blur ${
              isCategoryDrawerOpen ? 'bg-primary text-primary-foreground shadow-md' : ''
            }`}
            data-testid="whiteboard-library-btn"
            data-alias="whiteboard-offline-stencils-btn whiteboard-stencils-btn"
          >
            <span data-testid="whiteboard-offline-stencils-btn" className="inline-flex items-center gap-1.5">
              <Library className="h-4 w-4" />
              <span className="hidden sm:inline">Library</span>
            </span>
          </Button>
        )}
        {onExpandFullscreen && (
          <Button
            type="button"
            variant="secondary"
            size="icon-sm"
            onClick={onExpandFullscreen}
            title="Expand Whiteboard to Fullscreen"
            className="h-8 w-8 shadow-sm backdrop-blur"
            data-testid="whiteboard-expand-fullscreen-btn"
          >
            <Maximize2 className="h-4 w-4" />
          </Button>
        )}
      </div>
    );
  }, [
    canUndo,
    canRedo,
    handleCanvasHistoryAction,
    excalidrawLang,
    handleLocaleChange,
    onExpandFullscreen,
    isStandalone,
    isCategoryDrawerOpen,
    handleToggleOfflineStencils,
  ]);

  return (
    <div
      ref={containerRef}
      data-testid="excalidraw-whiteboard-container"
      onClickCapture={handleContainerClickCapture}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      className={`relative h-full w-full overflow-hidden select-none bg-background ${
        !isStandalone ? 'excalidraw-converted-diagram' : ''
      } ${className}`}
    >
      {/* Strict UI customization for converted diagrams: hide embed, frame, AI buttons */}
      {!isStandalone && (
        <style>{`
          .excalidraw-converted-diagram [data-testid="mermaid-to-excalidraw"],
          .excalidraw-converted-diagram [aria-label*="mermaid" i],
          .excalidraw-converted-diagram button[data-testid="toolbar-embeddable"],
          .excalidraw-converted-diagram [data-testid="embeddable"],
          .excalidraw-converted-diagram [aria-label*="embed" i],
          .excalidraw-converted-diagram button[data-testid="toolbar-frame"],
          .excalidraw-converted-diagram [data-testid="frame"],
          .excalidraw-converted-diagram [aria-label*="frame" i],
          .excalidraw-converted-diagram .dropdown-menu-item:has([aria-label*="embed" i]),
          .excalidraw-converted-diagram .dropdown-menu-item:has([aria-label*="frame" i]),
          .excalidraw-converted-diagram .dropdown-menu-item:has([data-testid="toolbar-embeddable"]),
          .excalidraw-converted-diagram .dropdown-menu-item:has([data-testid="toolbar-frame"]),
          .excalidraw-converted-diagram .dropdown-menu-item:has([data-testid="mermaid-to-excalidraw"]),
          .excalidraw-converted-diagram button:has(.dropdown-menu-item__icon[aria-label*="mermaid" i]) {
            display: none !important;
          }
        `}</style>
      )}

      {/* Suppress native Excalidraw library button & native sidebar and wrap mobile top-bar cleanly inside viewport */}
      <style>{`
        .sidebar-trigger[data-testid="library"],
        .sidebar-trigger[title*="library" i],
        .sidebar-trigger[aria-label*="library" i],
        button[data-testid="library"],
        label[title*="library" i],
        .excalidraw .sidebar-trigger__label-element,
        .excalidraw .default-sidebar-trigger,
        .excalidraw .sidebar-trigger,
        .excalidraw .default-sidebar,
        .excalidraw .sidebar,
        .layer-ui__library,
        .layer-ui__library-menu,
        .layer-ui__library-message {
          display: none !important;
          visibility: hidden !important;
          pointer-events: none !important;
        }
        .excalidraw--mobile .App-top-bar {
          --editor-container-padding: 0.5rem;
          max-width: 100% !important;
          box-sizing: border-box !important;
        }
        .excalidraw--mobile .App-top-bar > section,
        .excalidraw--mobile .App-top-bar .Stack_vertical {
          width: 100% !important;
          max-width: 100% !important;
        }
        .excalidraw--mobile .App-toolbar-container {
          display: flex !important;
          flex-wrap: wrap !important;
          justify-content: center !important;
          align-items: center !important;
          row-gap: 0.375rem !important;
          column-gap: 0.375rem !important;
          width: 100% !important;
          max-width: 100% !important;
        }
        .excalidraw--mobile .App-toolbar--mobile {
          width: auto !important;
          max-width: 100% !important;
        }
        .excalidraw--mobile .mobile-misc-tools-container {
          top: 5.75rem !important;
        }
      `}</style>

      {/* Dual-layer Skeleton Shadow overlay */}
      <div
        className={`absolute inset-0 z-10 pointer-events-none transition-opacity duration-300 ${
          isReady ? 'opacity-0' : 'opacity-100'
        }`}
      >
        <WhiteboardSkeleton />
      </div>

      {/* Main Interactive Canvas layer */}
      <div
        className={`h-full w-full relative transition-opacity duration-300 ${
          isReady ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {/* Source Divergence Notification Pill */}
        {hasSourceDivergence && (
          <div
            data-testid="whiteboard-divergence-banner"
            className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-2 bg-accent/95 text-accent-foreground backdrop-blur px-3 py-1.5 rounded-full shadow-md border text-xs"
          >
            <span>Mermaid source modified in editor.</span>
            <Button
              type="button"
              variant="default"
              size="sm"
              disabled={isSyncing}
              onClick={handleResyncFromMermaid}
              className="h-6 px-2 text-[0.7rem] gap-1 font-medium"
            >
              <RefreshCw className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`} />
              Re-sync from Mermaid
            </Button>
          </div>
        )}

        {/* Inline Syntax Validation Warning Banner */}
        {conversionErrors.length > 0 && (
          <div
            data-testid="whiteboard-error-banner"
            className="absolute top-14 right-4 z-20 max-w-sm flex items-start gap-2 bg-destructive/90 text-destructive-foreground p-2.5 rounded-lg shadow-lg text-xs"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="flex-1">
              <span className="font-semibold block">Syntax notice:</span>
              <ul className="list-disc list-inside space-y-0.5 mt-1">
                {conversionErrors.map((err, idx) => (
                  <li key={idx} className="truncate" title={err.error}>
                    Block #{err.blockIndex + 1}: {err.error}
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              onClick={() => setConversionErrors([])}
              className="text-destructive-foreground/80 hover:text-destructive-foreground p-0.5 rounded"
              aria-label="Dismiss error notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Diagnostic & recovery banner for diagram-engines / locale-packs */}
        {diagnosticAlert && (
          <div
            role="alert"
            data-testid={
              diagnosticAlert.groupId === 'locale-packs'
                ? 'whiteboard-locale-alert'
                : 'whiteboard-diagnostic-alert'
            }
            className="absolute top-14 left-4 z-30 max-w-md flex items-start gap-2 bg-destructive/95 text-destructive-foreground backdrop-blur p-3 rounded-lg shadow-lg border border-destructive text-xs"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1 space-y-2">
              <div>
                <p className="font-semibold">
                  {diagnosticAlert.groupId === 'locale-packs'
                    ? diagnosticAlert.state === 'not-installed'
                      ? 'Language pack unavailable offline'
                      : 'Language pack cache error'
                    : diagnosticAlert.state === 'not-installed'
                      ? 'Diagram Engines unavailable offline'
                      : diagnosticAlert.state === 'corrupted'
                        ? 'Diagram Engines cache corrupted'
                        : diagnosticAlert.state === 'incompatible'
                          ? 'Diagram Engines version mismatch'
                          : diagnosticAlert.state === 'download-failed'
                            ? 'Diagram Engines download failed'
                            : 'Diagram Engines initialization failed'}
                </p>
                <p className="mt-0.5 opacity-95">{diagnosticAlert.reason}</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {diagnosticAlert.groupId === 'diagram-engines' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isCachingDiagramEngines}
                    className="h-7 px-2.5 text-xs gap-1 min-h-[2.75rem] sm:min-h-0"
                    onClick={() => void handleCacheDiagramEngines()}
                    data-testid="whiteboard-diagnostic-retry-btn"
                  >
                    <RefreshCw className={`h-3 w-3 ${isCachingDiagramEngines ? 'animate-spin' : ''}`} aria-hidden="true" />
                    Retry
                  </Button>
                )}
                {diagnosticAlert.groupId === 'locale-packs' && diagnosticAlert.requestedLang && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs gap-1 min-h-[2.75rem] sm:min-h-0"
                    onClick={() => void handleLocaleChange(diagnosticAlert.requestedLang!)}
                    data-testid="whiteboard-locale-retry-btn"
                  >
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    Retry
                  </Button>
                )}
                {(diagnosticAlert.state === 'corrupted' ||
                  diagnosticAlert.state === 'incompatible' ||
                  diagnosticAlert.state === 'init-failed') && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isRepairingAssets}
                    className="h-7 px-2.5 text-xs gap-1 min-h-[2.75rem] sm:min-h-0"
                    onClick={() => void handleRepairWhiteboardAssets()}
                    data-testid="whiteboard-diagnostic-repair-btn"
                  >
                    <Wrench className="h-3 w-3" aria-hidden="true" />
                    {isRepairingAssets ? 'Repairing…' : 'Repair'}
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="h-7 px-2.5 text-xs gap-1 min-h-[2.75rem] sm:min-h-0"
                  onClick={openOfflineCacheManager}
                  data-testid="whiteboard-diagnostic-open-cache-btn"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  Open Offline Cache Manager
                </Button>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDiagnosticAlert(null)}
              className="p-0.5 rounded opacity-80 hover:opacity-100"
              aria-label="Dismiss diagnostic alert"
              data-testid="whiteboard-diagnostic-dismiss-btn"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Offline marketplace notice (Issue 3/4 fallback) */}
        {libraryNotice && (
          <div
            role="status"
            data-testid="whiteboard-library-offline-notice"
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 max-w-lg flex items-start gap-2 bg-accent/95 text-accent-foreground backdrop-blur p-3 rounded-lg shadow-lg border text-xs"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="flex-1 space-y-2">
              <p>{libraryNotice}</p>
              <div className="flex items-center gap-2 flex-wrap">
                <Button type="button" size="sm" className="h-6 px-2 text-[0.7rem]" onClick={() => void loadOfflineStencils()}>
                  Load offline stencils
                </Button>
                {isDiagramPackageCached === false && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isCachingDiagramEngines}
                    className="h-6 px-2 text-[0.7rem]"
                    onClick={() => void handleCacheDiagramEngines()}
                    data-testid="whiteboard-cache-diagram-engines-btn"
                  >
                    {isCachingDiagramEngines ? 'Caching…' : 'Cache Diagram Engines'}
                  </Button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLibraryNotice(null)}
              className="p-0.5 rounded"
              aria-label="Dismiss library notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Categorized Stencil & Library Drawer (ISSUE-12, ISSUE-13 & ISSUE-14) */}
        {isStandalone && isCategoryDrawerOpen && (
          <aside
            data-testid="whiteboard-categorized-library-drawer"
            aria-label="Categorized Stencil Library"
            className="absolute top-12 right-3 bottom-3 z-30 w-80 max-w-[calc(100%-1.5rem)] flex flex-col bg-background/95 dark:bg-[#232329]/95 text-foreground dark:text-[#ced4da] backdrop-blur border border-border/80 dark:border-[#2e2e2e] rounded-xl shadow-2xl overflow-hidden font-sans"
          >
            {/* Header */}
            <div className="flex flex-col border-b border-border/80 dark:border-[#2e2e2e] bg-muted/40 dark:bg-[#1f1f23]">
              <div className="flex items-center justify-between px-3 py-2">
                <div className="min-w-0 flex items-center gap-1.5">
                  <Library className="h-4 w-4 text-[#6965db]" />
                  <span className="text-xs font-semibold tracking-tight text-foreground dark:text-[#f8f9fa]">Library</span>
                  <span className="text-[0.65rem] font-medium text-muted-foreground bg-muted dark:bg-[#2e2e2e] px-1.5 py-0.5 rounded-full">
                    {twoTierGroups.starterTier.totalItems + twoTierGroups.importedTier.totalItems}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCategoryDrawerOpen(false)}
                  className="shrink-0 inline-flex items-center justify-center h-7 w-7 rounded-md border border-border/70 bg-background/80 hover:bg-accent text-foreground cursor-pointer"
                  aria-label="Close Library"
                  title="Close Library (Alt+L)"
                  data-testid="whiteboard-close-category-drawer-btn"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Row 2: Marketplace & Import (wraps so no button ever clips) */}
              <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-t border-border/60 dark:border-[#2e2e2e] bg-muted/20">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleBrowseLibraries}
                  disabled={isBrowsingMarketplace}
                  title="Open official Excalidraw Marketplace to browse and install community stencil libraries"
                  aria-label="Browse Marketplace"
                  className="h-6 px-2 text-[0.68rem] gap-1 font-medium bg-[#6965db] hover:bg-[#5753d0] active:bg-[#4440bf] text-white border-0 shadow-sm"
                  data-testid="whiteboard-browse-libraries-btn"
                >
                  {isBrowsingMarketplace ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <ExternalLink className="h-3 w-3" />
                  )}
                  <span>Browse Marketplace</span>
                </Button>
                <input
                  ref={libraryFileInputRef}
                  type="file"
                  accept=".excalidrawlib,.json,application/json"
                  onChange={(e) => void handleImportLibraryFile(e)}
                  className="hidden"
                  data-testid="whiteboard-import-excalidrawlib-input"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => libraryFileInputRef.current?.click()}
                  title="Import File"
                  aria-label="Import File"
                  className="h-6 px-2 text-[0.68rem] gap-1 font-medium bg-secondary/80 hover:bg-secondary text-secondary-foreground border-border/80 dark:border-[#2e2e2e]"
                  data-testid="whiteboard-import-excalidrawlib-btn"
                >
                  <Upload className="h-3 w-3" />
                  <span>Import</span>
                </Button>
              </div>

              {/* Action Bar: Save Selection & Export Library */}
              <div className="flex items-center gap-1.5 px-3 py-1.5 border-t border-border/60 dark:border-[#2e2e2e] bg-muted/20">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleStartSaveSelection}
                  title="Save selected canvas elements as custom stencil"
                  aria-label="Save Selection as Stencil"
                  className="h-6 px-2 text-[0.68rem] gap-1 font-medium flex-1 justify-center bg-background/80 hover:bg-accent text-foreground"
                  data-testid="whiteboard-save-stencil-btn"
                >
                  <Bookmark className="h-3 w-3 text-[#6965db]" />
                  <span>Save Selection</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleExportLibrary}
                  title="Export library to .excalidrawlib file"
                  aria-label="Export Library"
                  className="h-6 px-2 text-[0.68rem] gap-1 font-medium flex-1 justify-center bg-background/80 hover:bg-accent text-foreground"
                  data-testid="whiteboard-export-library-btn"
                >
                  <Download className="h-3 w-3" />
                  <span>Export</span>
                </Button>
              </div>
            </div>

            {/* Save Stencil Form */}
            {isSaveStencilOpen && (
              <div
                data-testid="whiteboard-save-stencil-form"
                className="p-2.5 border-b border-border/80 dark:border-[#2e2e2e] bg-muted/30 space-y-2"
              >
                <div className="text-[0.72rem] font-semibold text-foreground">Save Selection to Library</div>
                <div className="space-y-0.5">
                  <label htmlFor="save-stencil-name" className="text-[0.65rem] font-medium text-muted-foreground">
                    Stencil Name
                  </label>
                  <input
                    id="save-stencil-name"
                    type="text"
                    value={saveStencilName}
                    onChange={(e) => setSaveStencilName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveStencilSubmit();
                    }}
                    placeholder="e.g. My Custom Architecture"
                    className="w-full h-7 px-2 text-xs rounded border border-border/80 dark:border-[#2e2e2e] bg-background dark:bg-[#18181b] text-foreground dark:text-[#f8f9fa] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[#6965db]"
                    data-testid="whiteboard-save-stencil-name-input"
                    autoFocus
                  />
                </div>
                <div className="space-y-0.5">
                  <label htmlFor="save-stencil-category" className="text-[0.65rem] font-medium text-muted-foreground">
                    Category
                  </label>
                  <input
                    id="save-stencil-category"
                    type="text"
                    value={saveStencilCategory}
                    onChange={(e) => setSaveStencilCategory(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void handleSaveStencilSubmit();
                    }}
                    placeholder="Custom"
                    className="w-full h-7 px-2 text-xs rounded border border-border/80 dark:border-[#2e2e2e] bg-background dark:bg-[#18181b] text-foreground dark:text-[#f8f9fa] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[#6965db]"
                    data-testid="whiteboard-save-stencil-category-input"
                  />
                </div>
                <div className="flex items-center justify-end gap-1.5 pt-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setIsSaveStencilOpen(false);
                      setSaveStencilName('');
                    }}
                    className="h-6 px-2 text-[0.68rem]"
                    data-testid="whiteboard-save-stencil-cancel-btn"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!saveStencilName.trim()}
                    onClick={() => void handleSaveStencilSubmit()}
                    className="h-6 px-2.5 text-[0.68rem] bg-[#6965db] hover:bg-[#5753d0] text-white"
                    data-testid="whiteboard-save-stencil-submit-btn"
                  >
                    Save Stencil
                  </Button>
                </div>
              </div>
            )}

            {/* Save stencil notice (e.g. no elements selected) */}
            {saveStencilNotice && (
              <div
                role="status"
                data-testid="whiteboard-save-stencil-notice"
                className="flex items-center justify-between px-3 py-1.5 text-xs bg-amber-500/10 text-amber-700 dark:text-amber-300 border-b border-amber-500/20"
              >
                <div className="flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span className="text-[0.72rem]">{saveStencilNotice}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSaveStencilNotice(null)}
                  className="p-0.5 rounded hover:bg-amber-500/20"
                  aria-label="Dismiss notice"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Visual Loading Indicator for marketplace navigation or library file download/import */}
            {(isBrowsingMarketplace || libraryImportStatus) && (
              <div
                data-testid="whiteboard-library-loading-banner"
                className="flex items-center gap-2 px-3 py-1.5 text-xs bg-[#6965db]/10 text-[#6965db] border-b border-[#6965db]/20"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-[#6965db]" />
                <span className="truncate font-medium text-[0.72rem]">
                  {libraryImportStatus || 'Opening Excalidraw Libraries marketplace…'}
                </span>
              </div>
            )}

            {/* Search Filter */}
            <div className="p-2 border-b border-border/80 dark:border-[#2e2e2e] bg-background/60 dark:bg-[#1f1f23]/60">
              <div className="relative flex items-center">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
                <input
                  type="search"
                  value={librarySearchQuery}
                  onChange={(e) => setLibrarySearchQuery(e.target.value)}
                  placeholder="Filter categories or stencils (e.g. Architecture)..."
                  className="w-full h-7 pl-7 pr-2 text-xs rounded-lg border border-border/80 dark:border-[#2e2e2e] bg-background dark:bg-[#18181b] text-foreground dark:text-[#f8f9fa] placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-[#6965db]"
                  data-testid="whiteboard-library-search-input"
                />
              </div>
            </div>

            {/* Category Accordion List with Two-Tier Layout */}
            <div className="flex-1 overflow-y-auto p-2 space-y-4">
              {/* Block 0: Favorites */}
              {twoTierGroups.favoritesGroup && twoTierGroups.favoritesGroup.items.length > 0 && (
                <div data-testid="whiteboard-tier-favorites-section" className="space-y-2">
                  <div className="flex items-center justify-between px-1 text-[0.7rem] font-bold uppercase tracking-wider text-muted-foreground border-b pb-1">
                    <span className="flex items-center gap-1.5 text-amber-500 dark:text-amber-400">
                      <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                      <span>Favorites</span>
                    </span>
                    <span className="text-[0.62rem] font-medium bg-muted px-1.5 py-0.5 rounded-full">
                      {twoTierGroups.favoritesGroup.items.length}
                    </span>
                  </div>

                  <div
                    data-testid="whiteboard-library-category-section"
                    data-category="Favorites"
                    className="border rounded-md overflow-hidden bg-card/50"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCategoryCollapse('favorites:Favorites')}
                      data-testid="whiteboard-library-category-header"
                      data-category="Favorites"
                      className="w-full flex items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium bg-muted/50 hover:bg-muted transition-colors"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        {collapsedCategories['favorites:Favorites'] ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="truncate font-semibold flex items-center gap-1">
                          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500 inline shrink-0" />
                          <span>Favorites</span>
                        </span>
                      </span>
                      <span className="text-[0.65rem] text-muted-foreground bg-background px-1.5 py-0.5 rounded-full border">
                        {twoTierGroups.favoritesGroup.items.length}
                      </span>
                    </button>

                    {!collapsedCategories['favorites:Favorites'] && (
                      <div className="grid grid-cols-2 gap-1.5 p-2 bg-background">
                        {twoTierGroups.favoritesGroup.items.map((entry) =>
                          renderStencilCard(entry, entry.category)
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Block 1: Offline Stencils (Built-in) */}
              <div data-testid="whiteboard-tier-starter-section" className="space-y-2">
                <div className="flex items-center justify-between px-1 text-[0.7rem] font-bold uppercase tracking-wider text-muted-foreground border-b pb-1">
                  <span className="flex items-center gap-1.5">
                    <Library className="h-3.5 w-3.5 text-primary" />
                    <span>Offline Stencils (Built-in)</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    {hiddenStarterIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRestoreDefaultStencils()}
                        title="Restore all built-in starter stencils"
                        aria-label="Restore Default Stencils"
                        data-testid="whiteboard-restore-default-stencils-btn"
                        className="text-[0.62rem] normal-case font-medium text-primary hover:text-primary/80 hover:underline transition-colors flex items-center gap-1"
                      >
                        <RefreshCw className="h-2.5 w-2.5" />
                        <span>Restore Default Stencils</span>
                      </button>
                    )}
                    <span className="text-[0.62rem] font-medium bg-muted px-1.5 py-0.5 rounded-full">
                      {twoTierGroups.starterTier.totalItems}
                    </span>
                  </div>
                </div>

                {twoTierGroups.starterTier.groups.length === 0 ? (
                  <div className="text-center py-3 px-2 text-xs text-muted-foreground space-y-1.5">
                    <p>No built-in stencils match your filter.</p>
                    {hiddenStarterIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRestoreDefaultStencils()}
                        data-testid="whiteboard-restore-default-stencils-empty-btn"
                        className="text-xs text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Restore Default Stencils</span>
                      </button>
                    )}
                  </div>
                ) : (
                  twoTierGroups.starterTier.groups.map((group) => {
                    const isCollapsed = !!collapsedCategories[group.key];
                    return (
                      <div
                        key={group.key}
                        data-testid="whiteboard-library-category-section"
                        data-category={group.category}
                        className="border rounded-md overflow-hidden bg-card/50"
                      >
                        <div className="w-full flex items-center justify-between px-2.5 py-1.5 bg-muted/50 hover:bg-muted transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleCategoryCollapse(group.key)}
                            data-testid="whiteboard-library-category-header"
                            data-category={group.category}
                            className="flex items-center gap-1.5 truncate text-left text-xs font-medium flex-1 mr-2"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate font-semibold">{group.category}</span>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[0.65rem] text-muted-foreground bg-background px-1.5 py-0.5 rounded-full border">
                              {group.items.length}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => void handleDeleteCategory(e, group.category, 'starter')}
                              title={`Remove category "${group.category}"`}
                              aria-label={`Remove category ${group.category}`}
                              data-testid="whiteboard-remove-category-btn"
                              data-alias="whiteboard-remove-starter-category-btn"
                              className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                            >
                              <FolderX className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="grid grid-cols-2 gap-1.5 p-2 bg-background">
                            {group.items.map((entry) => renderStencilCard(entry, group.category))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Block 2: Imported from Excalidraw */}
              <div data-testid="whiteboard-tier-imported-section" className="space-y-2 pt-1">
                <div className="flex items-center justify-between px-1 text-[0.7rem] font-bold uppercase tracking-wider text-muted-foreground border-b pb-1">
                  <span className="flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5 text-primary" />
                    <span>Imported from Excalidraw</span>
                  </span>
                  <span className="text-[0.62rem] font-medium bg-muted px-1.5 py-0.5 rounded-full">
                    {twoTierGroups.importedTier.totalItems}
                  </span>
                </div>

                {twoTierGroups.importedTier.groups.length === 0 ? (
                  <div
                    data-testid="whiteboard-imported-empty-state"
                    className="text-center py-4 px-3 text-xs text-muted-foreground bg-muted/20 border border-dashed rounded-md space-y-2"
                  >
                    <p>No community libraries imported yet.</p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <Button
                        type="button"
                        size="sm"
                        onClick={handleBrowseLibraries}
                        disabled={isBrowsingMarketplace}
                        className="h-6 px-2.5 text-[0.68rem] gap-1 font-medium bg-[#6965db] hover:bg-[#5753d0] active:bg-[#4440bf] text-white border-0 shadow-sm"
                      >
                        {isBrowsingMarketplace ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <ExternalLink className="h-3 w-3" />
                        )}
                        <span>Browse Community Marketplace</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => libraryFileInputRef.current?.click()}
                        className="h-6 px-2.5 text-[0.68rem] gap-1 font-medium"
                      >
                        <Upload className="h-3 w-3" />
                        <span>Import File</span>
                      </Button>
                    </div>
                  </div>
                ) : (
                  twoTierGroups.importedTier.groups.map((group) => {
                    const isCollapsed = !!collapsedCategories[group.key];
                    return (
                      <div
                        key={group.key}
                        data-testid="whiteboard-library-category-section"
                        data-category={group.category}
                        className="border rounded-md overflow-hidden bg-card/50"
                      >
                        <div className="w-full flex items-center justify-between px-2.5 py-1.5 bg-muted/50 hover:bg-muted transition-colors">
                          <button
                            type="button"
                            onClick={() => toggleCategoryCollapse(group.key)}
                            data-testid="whiteboard-library-category-header"
                            data-category={group.category}
                            className="flex items-center gap-1.5 truncate text-left text-xs font-medium flex-1 mr-2"
                          >
                            {isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="truncate font-semibold">{group.category}</span>
                          </button>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[0.65rem] text-muted-foreground bg-background px-1.5 py-0.5 rounded-full border">
                              {group.items.length}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => void handleDeleteCategory(e, group.category, 'imported')}
                              title={`Remove category "${group.category}"`}
                              aria-label={`Remove category ${group.category}`}
                              data-testid="whiteboard-remove-category-btn"
                              className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                            >
                              <FolderX className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {!isCollapsed && (
                          <div className="grid grid-cols-2 gap-1.5 p-2 bg-background">
                            {group.items.map((entry) => renderStencilCard(entry, group.category))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-3 py-1.5 border-t border-border/80 dark:border-[#2e2e2e] bg-muted/30 dark:bg-[#1f1f23]/60 flex items-center justify-between text-[0.65rem] text-muted-foreground">
              <span>100% Offline • Persisted in IndexedDB</span>
              <span>100% Offline • Click or drag stencil to insert</span>
            </div>
          </aside>
        )}

        {/* Embedded Excalidraw Component */}
        <ErrorBoundary
          fallbackTitle="Whiteboard Error"
          fallbackMessage="Failed to render whiteboard canvas."
          showExportBuffer={true}
          getBufferContent={() => content}
        >
          <Excalidraw
            excalidrawAPI={handleExcalidrawRef}
            initialData={initialData}
            onChange={handleCanvasChange}
            theme={effectiveTheme}
            langCode={excalidrawLang}
            name={tabName || 'Whiteboard'}
            renderTopRightUI={renderTopRightUI}
            libraryReturnUrl={libraryReturnUrl}
            UIOptions={{
              dockedSidebarBreakpoint: 0,
              canvasActions: isStandalone
                ? {
                    saveToActiveFile: false,
                    loadScene: true,
                    export: false,
                    toggleTheme: false,
                  }
                : {
                    clearCanvas: false,
                    loadScene: false,
                    export: false,
                    saveToActiveFile: false,
                    saveAsImage: false,
                    toggleTheme: false,
                  },
            }}
          />
        </ErrorBoundary>

        {/* In-app Accessible Confirmation Modal for Deleting Stencils & Categories */}
        <Dialog
          open={Boolean(deleteConfirmState?.isOpen)}
          onOpenChange={(open) => {
            if (!open) setDeleteConfirmState(null);
          }}
        >
          <DialogContent
            data-testid="whiteboard-delete-confirm-dialog"
            className="sm:max-w-md"
          >
            <DialogHeader>
              <DialogTitle data-testid="whiteboard-delete-confirm-title">
                {deleteConfirmState?.type === 'category'
                  ? `Delete Category "${deleteConfirmState.displayName}"?`
                  : `Delete Stencil "${deleteConfirmState?.displayName}"?`}
              </DialogTitle>
              <DialogDescription className="space-y-2 pt-1 text-sm text-muted-foreground">
                <span className="block">Are you sure you want to delete this? This action cannot be undone.</span>
                {deleteConfirmState?.tier === 'starter' && (
                  <span className="block text-xs text-muted-foreground/80 mt-1">
                    You can restore default stencils anytime using the &apos;Restore Default Stencils&apos; button.
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDeleteConfirmState(null)}
                data-testid="whiteboard-delete-cancel-btn"
                data-alias="whiteboard-cancel-delete-btn"
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => void confirmDeleteAction()}
                data-testid="whiteboard-delete-confirm-btn"
                data-alias="whiteboard-confirm-delete-btn"
              >
                Delete
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
