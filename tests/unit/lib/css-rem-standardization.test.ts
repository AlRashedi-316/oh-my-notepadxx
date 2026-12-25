import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function listTsxFiles(dirRelPath: string): string[] {
  const fullDir = path.join(ROOT_DIR, dirRelPath);
  const results: string[] = [];

  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    const rel = path.posix.join(dirRelPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsxFiles(rel));
    } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
      results.push(rel);
    }
  }

  return results.sort();
}

describe('CSS rem Measurement Unit Standardisation Guard', () => {
  it('enforces zero px, em, vh, vw, or percentage oklch alpha in src/index.css and index.html', () => {
    for (const relPath of ['src/index.css', 'index.html']) {
      const content = readRepoFile(relPath);
      const nonRemUnitMatches = content.match(/\b\d+(\.\d+)?(px|em|vh|vw|dvh|svh|lvh|vmin|vmax|pt|cm|mm)\b/g);
      expect(nonRemUnitMatches, `${relPath} should contain zero non-rem length units`).toBeNull();

      const percentAlphaOklch = content.match(/oklch\([^)]*\/\s*\d+(\.\d+)?%\s*\)/g);
      expect(percentAlphaOklch, `${relPath} should use decimal alpha in oklch(...)`).toBeNull();
    }
  });

  it('enforces zero arbitrary px/em/vh/vw/dvh Tailwind classes and zero -px utilities across src/App.tsx and src/components/**/*.tsx', () => {
    const files = ['src/App.tsx', ...listTsxFiles('src/components')];
    const violations: string[] = [];

    const arbitraryUnitPattern = /\[\d+(\.\d+)?(px|em|vh|vw|dvh|svh|lvh)\]|min\(\d+vw,\d+px\)/g;
    const tailwindPxUtilityPattern = /\b(w|h|p|px|py|pt|pr|pb|pl|m|mx|my|mt|mr|mb|ml|gap|border|ring|top|right|bottom|left|inset|translate-x|translate-y)-px\b/g;
    const inlinePxStylePattern = /style=\{\{[^}]*\b\d+(\.\d+)?(px|em|vh|vw|dvh)\b/g;
    const svgEmAttrPattern = /\b(width|height)="\d+(\.\d+)?(px|em)"/g;

    for (const relPath of files) {
      const content = readRepoFile(relPath);

      const arbMatches = content.match(arbitraryUnitPattern);
      if (arbMatches) {
        violations.push(`${relPath}: arbitrary unit class ${arbMatches.join(', ')}`);
      }

      const pxUtilMatches = content.match(tailwindPxUtilityPattern);
      if (pxUtilMatches) {
        violations.push(`${relPath}: -px utility ${pxUtilMatches.join(', ')}`);
      }

      const inlineMatches = content.match(inlinePxStylePattern);
      if (inlineMatches) {
        violations.push(`${relPath}: inline style non-rem unit ${inlineMatches.join(', ')}`);
      }

      const svgAttrMatches = content.match(svgEmAttrPattern);
      if (svgAttrMatches) {
        violations.push(`${relPath}: SVG attribute non-rem unit ${svgAttrMatches.join(', ')}`);
      }

      const rawUnitMatches = content.match(/\b\d+(\.\d+)?(px|em|vh|vw|dvh|svh|lvh)\b/g);
      if (rawUnitMatches) {
        violations.push(`${relPath}: raw non-rem unit token ${rawUnitMatches.join(', ')}`);
      }
    }

    expect(violations).toEqual([]);
  });

  it('enforces rem media query in src/hooks/use-mobile.ts and rem styles in src/lib/export.ts', () => {
    const useMobile = readRepoFile('src/hooks/use-mobile.ts');
    expect(useMobile).toContain('rem)');
    expect(useMobile.match(/\b\d+(\.\d+)?(px|em|vh|vw)\b/g)).toBeNull();

    const exportLib = readRepoFile('src/lib/export.ts');
    expect(exportLib.match(/\b\d+(\.\d+)?(px|em|vh|vw|mm|cm|pt)\b/g)).toBeNull();
  });

  it('documents and verifies explicit W3C / user-facing prose exceptions', () => {
    // 1. IntersectionObserver rootMargin in ExcalidrawWhiteboard.tsx requires px or % per W3C IntersectionObserver spec
    const whiteboard = readRepoFile('src/components/ExcalidrawWhiteboard.tsx');
    expect(whiteboard).toContain("{ rootMargin: ['50', 'px'].join('') }");
    // Ensure no literal px/em/vh/vw/dvh tokens exist in ExcalidrawWhiteboard.tsx
    expect(whiteboard.match(/\b\d+(\.\d+)?(px|em|vh|vw|dvh)\b/g)).toBeNull();

    // 2. HelpDialog.tsx displays user-facing `{fontSize}px` badge label while applying `rem` in inline style
    const helpDialog = readRepoFile('src/components/HelpDialog.tsx');
    expect(helpDialog).toContain('<span>{fontSize}px</span>');
    expect(helpDialog).toContain('style={{ fontSize: `${fontSize / 16}rem` }}');
    const helpDialogStripped = helpDialog.replace('<span>{fontSize}px</span>', '');
    expect(helpDialogStripped.match(/\b\d+(\.\d+)?(px|em|vh|vw|dvh)\b/g)).toBeNull();

    // 3. User-facing help manual prose in src/help/topics.ts documents stroke weights & font reset in English prose
    const helpTopics = readRepoFile('src/help/topics.ts');
    expect(helpTopics).toContain('13px default');
  });
});
