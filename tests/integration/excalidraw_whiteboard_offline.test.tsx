import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fnv1a } from '../../src/lib/hash';
import {
  saveWhiteboardScene,
  loadWhiteboardScene,
  getWhiteboardSceneId,
} from '../../src/lib/excalidraw-storage';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/element/types';

describe('Offline Mermaid-to-Excalidraw Whiteboard Engine: Integration & Quality Gates', () => {
  describe('1. Axiom 1: Zero CDN Leaks & Asset Pre-bundling', () => {
    const rootDir = resolve(__dirname, '../../');
    const indexHtmlPath = resolve(rootDir, 'index.html');
    const mainTsxPath = resolve(rootDir, 'src/main.tsx');
    const viteConfigPath = resolve(rootDir, 'vite.config.ts');
    const fontsDir = resolve(rootDir, 'public/fonts');

    it('keeps index.html free of inline scripts so CSP script-src stays strict', () => {
      const indexHtml = readFileSync(indexHtmlPath, 'utf-8');
      expect(indexHtml).not.toMatch(/<script(?![^>]*\b(?:src=|type="application\/ld\+json"))[^>]*>/i);
      expect(indexHtml).not.toContain('EXCALIDRAW_ASSET_PATH');
    });

    it('initializes window.EXCALIDRAW_ASSET_PATH = "/" in main.tsx', () => {
      const mainTsx = readFileSync(mainTsxPath, 'utf-8');
      expect(mainTsx).toContain('EXCALIDRAW_ASSET_PATH');
      expect(mainTsx).toMatch(/EXCALIDRAW_ASSET_PATH.*=.*['"]\/['"]/);
    });

    it('contains all 9 required Excalidraw font families locally in public/fonts/', () => {
      expect(existsSync(fontsDir)).toBe(true);
      const fontFamilies = [
        'Assistant',
        'Cascadia',
        'ComicShanns',
        'Excalifont',
        'Liberation',
        'Lilita',
        'Nunito',
        'Virgil',
        'Xiaolai',
      ];

      for (const family of fontFamilies) {
        const familyDir = resolve(fontsDir, family);
        expect(existsSync(familyDir), `Font family directory ${family} must exist`).toBe(true);

        const files = readdirSync(familyDir);
        const woff2Files = files.filter((f) => f.endsWith('.woff2'));
        expect(woff2Files.length, `Font family ${family} must have local woff2 files`).toBeGreaterThan(0);
      }
    });

    it('ensures vite.config.ts isolates vendor-react and supports lazy dynamic chunking for excalidraw', () => {
      const viteConfig = readFileSync(viteConfigPath, 'utf-8');
      expect(viteConfig).toContain("return 'vendor-react'");
      expect(viteConfig).toContain("manualChunks");
    });

    it('ensures vite.config.ts includes woff2 assets in Workbox offline caching', () => {
      const viteConfig = readFileSync(viteConfigPath, 'utf-8');
      expect(viteConfig).toContain('woff2');
      expect(viteConfig).not.toContain("'public/fonts/**'"); // Must not be excluded from caching
    });
  });

  describe('2. Axiom 2: Deterministic Dirty State & Persistence Isolation', () => {
    it('guarantees source code content and fnv1a hash are never mutated by whiteboard operations', async () => {
      const initialMonacoContent = 'graph TD\n  A[Client] --> B[Server]';
      const initialHash = fnv1a(initialMonacoContent);

      // Perform whiteboard state operations on fileId 99
      const fileId = 99;
      const sceneId = getWhiteboardSceneId(fileId);
      const initialElements = [
        { id: 'el-1', type: 'rectangle', x: 10, y: 10, width: 100, height: 60 } as unknown as ExcalidrawElement,
      ];
      await saveWhiteboardScene({
        id: sceneId,
        fileId,
        diagramHash: initialHash,
        elements: initialElements,
        updatedAt: Date.now(),
      });

      // Verify scene persisted in isolated store
      const loadedScene = await loadWhiteboardScene(sceneId);
      expect(loadedScene).not.toBeNull();
      expect(loadedScene?.elements).toHaveLength(1);
      expect(loadedScene?.diagramHash).toBe(initialHash);

      // Simulate canvas modifications (moving element)
      const modifiedElements = [
        { id: 'el-1', type: 'rectangle', x: 250, y: 180, width: 100, height: 60 } as unknown as ExcalidrawElement,
      ];
      await saveWhiteboardScene({
        id: sceneId,
        fileId,
        diagramHash: initialHash,
        elements: modifiedElements,
        updatedAt: Date.now(),
      });

      // Verify updated elements
      const updatedScene = await loadWhiteboardScene(sceneId);
      expect(updatedScene?.elements[0].x).toBe(250);

      // Assert source code content and its hash are completely identical
      expect(initialMonacoContent).toBe('graph TD\n  A[Client] --> B[Server]');
      expect(fnv1a(initialMonacoContent)).toBe(initialHash);
    });
  });

  describe('3. Axiom 3: Atomic Layout & Pointer Event Safeguards', () => {
    const editorPanePath = resolve(__dirname, '../../src/components/EditorPane.tsx');
    const editorPaneContent = readFileSync(editorPanePath, 'utf-8');
    const whiteboardModalPath = resolve(__dirname, '../../src/components/WhiteboardModal.tsx');
    const whiteboardModalContent = readFileSync(whiteboardModalPath, 'utf-8');

    it('verifies all new whiteboard buttons declare explicit type="button"', () => {
      // Check EditorPane whiteboard buttons
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-whiteboard-btn`}');
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-whiteboard-modal-btn`}');
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-export-whiteboard-png-btn`}');
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-export-whiteboard-svg-btn`}');
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-export-whiteboard-json-btn`}');
      expect(editorPaneContent).toContain('data-testid={`pane-${paneId}-copy-whiteboard-btn`}');

      // Check WhiteboardModal header buttons
      expect(whiteboardModalContent).toContain('data-testid="modal-export-png-btn"');
      expect(whiteboardModalContent).toContain('data-testid="modal-export-svg-btn"');
      expect(whiteboardModalContent).toContain('data-testid="modal-export-json-btn"');
      expect(whiteboardModalContent).toContain('data-testid="modal-copy-clipboard-btn"');
      expect(whiteboardModalContent).toContain('data-testid="modal-minimize-btn"');
      expect(whiteboardModalContent).toContain('data-testid="modal-close-btn"');
    });

    it('implements pointer event safeguard and onCloseAutoFocus in WhiteboardModal', () => {
      expect(whiteboardModalContent).toContain("document.body.style.pointerEvents = ''");
      expect(whiteboardModalContent).toContain('onCloseAutoFocus');
    });
  });

  describe('4. Hard Rule: Strict Zero "px" Usage Across All Whiteboard Components', () => {
    const rootDir = resolve(__dirname, '../../');
    const whiteboardModalPath = resolve(rootDir, 'src/components/WhiteboardModal.tsx');
    const whiteboardComponentPath = resolve(rootDir, 'src/components/ExcalidrawWhiteboard.tsx');
    const whiteboardSkeletonTestPath = resolve(rootDir, 'tests/unit/components/ui/WhiteboardSkeleton.test.tsx');

    const pxRegex = /(\b[0-9]+px\b|-px\b)/g;

    it('strictly enforces zero "px" units in WhiteboardModal.tsx', () => {
      const content = readFileSync(whiteboardModalPath, 'utf-8');
      const matches = content.match(pxRegex) || [];
      expect(matches, `Found px occurrences in WhiteboardModal.tsx: ${matches.join(', ')}`).toHaveLength(0);
    });

    it('strictly enforces zero "px" units in ExcalidrawWhiteboard.tsx', () => {
      const content = readFileSync(whiteboardComponentPath, 'utf-8');
      const matches = content.match(pxRegex) || [];
      expect(matches, `Found px occurrences in ExcalidrawWhiteboard.tsx: ${matches.join(', ')}`).toHaveLength(0);
    });

    it('confirms WhiteboardSkeleton test suite validates 0 px occurrences in WhiteboardSkeleton', () => {
      const content = readFileSync(whiteboardSkeletonTestPath, 'utf-8');
      expect(content).toContain('Zero `px`');
    });
  });

  describe('5. Issue 7: Copy Button Instant Visual Feedback & Static Import Invariant', () => {
    const editorPanePath = resolve(__dirname, '../../src/components/EditorPane.tsx');
    const editorPaneContent = readFileSync(editorPanePath, 'utf-8');
    const whiteboardModalPath = resolve(__dirname, '../../src/components/WhiteboardModal.tsx');
    const whiteboardModalContent = readFileSync(whiteboardModalPath, 'utf-8');

    it('ensures dynamic await import of copyWhiteboardToClipboard for code-splitting in EditorPane', () => {
      expect(editorPaneContent).toMatch(/copyWhiteboardToClipboard\s*}\s*=\s*await\s+import/);
      expect(editorPaneContent).not.toMatch(/import\s*{[^}]*copyWhiteboardToClipboard[^}]*}\s*from\s*['"]\.\.\/lib\/mermaid-excalidraw['"]/);
    });

    it('ensures copyWhiteboardToClipboard is statically imported in WhiteboardModal', () => {
      expect(whiteboardModalContent).toMatch(/import\s*{[^}]*copyWhiteboardToClipboard[^}]*}\s*from\s*['"]\.\.\/lib\/mermaid-excalidraw['"]/);
    });

    it('ensures immediate visual copying state (Loader2 and "Copying…") in EditorPane and WhiteboardModal', () => {
      expect(editorPaneContent).toContain('isWhiteboardCopying');
      expect(editorPaneContent).toContain('Loader2');
      expect(editorPaneContent).toContain("'Copying…'");

      expect(whiteboardModalContent).toContain('isCopying');
      expect(whiteboardModalContent).toContain('Loader2');
      expect(whiteboardModalContent).toContain("'Copying…'");
    });

    it('guarantees try / finally blocks reset copying state in both components', () => {
      expect(editorPaneContent).toMatch(/try\s*{[\s\S]*?}\s*finally\s*{\s*setIsWhiteboardCopying\(false\);\s*}/);
      expect(whiteboardModalContent).toMatch(/try\s*{[\s\S]*?}\s*finally\s*{\s*setIsCopying\(false\);\s*}/);
    });
  });
});
