import { describe, it, expect, vi } from 'vitest';
import type { Plugin } from 'vite';
import type { VitePWAOptions } from 'vite-plugin-pwa';

const { setCapturedPwaOptions, getCapturedPwaOptions } = vi.hoisted(() => {
  let captured: Partial<VitePWAOptions> | undefined;
  return {
    setCapturedPwaOptions: (opts: Partial<VitePWAOptions>) => {
      captured = opts;
    },
    getCapturedPwaOptions: () => captured,
  };
});

vi.mock('vite-plugin-pwa', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vite-plugin-pwa')>();
  return {
    ...actual,
    VitePWA: (userOptions?: Partial<VitePWAOptions>) => {
      if (userOptions) setCapturedPwaOptions(userOptions);
      return actual.VitePWA(userOptions);
    },
  };
});

import viteConfig from '../../../vite.config';

const TEST_BUNDLE_FILES = [
  'assets/HtmlPreview-DW-WWAVT.js',
  'assets/Preview-ab-CD-12345678.js',
  'assets/MermaidView-fr-FR-hash.css',
  'assets/en-US-DW-WWAVT.js',
  'assets/fr-FR-DW-WWAVT.js',
  'assets/zh-CN-12345678.js',
  'de-DE-abcdef12.js',
];

function getPlugins(): Plugin[] {
  const raw = (viteConfig as { plugins?: unknown[] }).plugins ?? [];
  return raw.flat(Infinity).filter((p): p is Plugin => Boolean(p && typeof p === 'object' && 'name' in p));
}

describe('PWA locale precache filter', () => {
  it('keeps chunk hash collisions and en-US in pwa-safety.js while excluding only real non-default locale JS packs', () => {
    const safetyPlugin = getPlugins().find((p) => p.name === 'notepadxx-pwa-safety');
    expect(safetyPlugin).toBeDefined();

    const emitted: Record<string, string> = {};
    const bundle = Object.fromEntries(TEST_BUNDLE_FILES.map((fileName) => [fileName, { fileName }]));

    const hook = safetyPlugin!.generateBundle;
    const generateBundle = typeof hook === 'function' ? hook : hook?.handler;
    expect(generateBundle).toBeTypeOf('function');

    generateBundle!.call(
      {
        emitFile: (file: { fileName: string; source: string }) => {
          emitted[file.fileName] = file.source;
        },
      } as never,
      {} as never,
      bundle as never,
      false,
    );

    const pwaSafetySource = emitted['pwa-safety.js'];
    expect(pwaSafetySource).toBeDefined();
    const requiredMatch = pwaSafetySource.match(/const notepadRequiredAssets = (\[.*?\]);/);
    expect(requiredMatch).not.toBeNull();
    const notepadRequiredAssets = JSON.parse(requiredMatch![1]) as string[];

    expect(notepadRequiredAssets).toContain('assets/HtmlPreview-DW-WWAVT.js');
    expect(notepadRequiredAssets).toContain('assets/Preview-ab-CD-12345678.js');
    expect(notepadRequiredAssets).toContain('assets/MermaidView-fr-FR-hash.css');
    expect(notepadRequiredAssets).toContain('assets/en-US-DW-WWAVT.js');

    expect(notepadRequiredAssets).not.toContain('assets/fr-FR-DW-WWAVT.js');
    expect(notepadRequiredAssets).not.toContain('assets/zh-CN-12345678.js');
    expect(notepadRequiredAssets).not.toContain('de-DE-abcdef12.js');

    const optionalAssets = JSON.parse(emitted['optional-assets.json']) as {
      categories: { 'locale-packs': string[] };
    };
    const localePacks = optionalAssets.categories['locale-packs'];

    expect(localePacks).not.toContain('/assets/HtmlPreview-DW-WWAVT.js');
    expect(localePacks).not.toContain('/assets/Preview-ab-CD-12345678.js');
    expect(localePacks).not.toContain('/assets/MermaidView-fr-FR-hash.css');
    expect(localePacks).not.toContain('/assets/en-US-DW-WWAVT.js');

    expect(localePacks).toEqual([
      '/assets/fr-FR-DW-WWAVT.js',
      '/assets/zh-CN-12345678.js',
      '/de-DE-abcdef12.js',
    ]);
  });

  it('keeps chunk hash collisions and en-US in Workbox manifestTransforms while excluding only non-default locale JS packs', async () => {
    const pwaPlugin = getPlugins().find((p) => p.name === 'vite-plugin-pwa');
    expect(pwaPlugin).toBeDefined();

    const pwaOptions = getCapturedPwaOptions();
    const transforms = pwaOptions?.workbox?.manifestTransforms;
    expect(transforms).toBeDefined();
    expect(transforms!.length).toBeGreaterThan(0);

    let entries: Array<{ url: string; revision: string | null; size: number }> = TEST_BUNDLE_FILES.map((url) => ({
      url,
      revision: 'abc12345',
      size: 1024,
    }));
    for (const transform of transforms!) {
      const result = await transform(entries);
      entries = result.manifest;
    }

    const keptUrls = entries.map((entry) => entry.url);

    expect(keptUrls).toContain('assets/HtmlPreview-DW-WWAVT.js');
    expect(keptUrls).toContain('assets/Preview-ab-CD-12345678.js');
    expect(keptUrls).toContain('assets/MermaidView-fr-FR-hash.css');
    expect(keptUrls).toContain('assets/en-US-DW-WWAVT.js');

    expect(keptUrls).not.toContain('assets/fr-FR-DW-WWAVT.js');
    expect(keptUrls).not.toContain('assets/zh-CN-12345678.js');
    expect(keptUrls).not.toContain('de-DE-abcdef12.js');
  });
});
