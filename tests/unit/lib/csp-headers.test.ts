import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../../..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function parseCspDirectives(policy: string): Map<string, string> {
  const directives = new Map<string, string>();
  for (const rawPart of policy.split(';')) {
    const part = rawPart.trim();
    if (!part) continue;
    const spaceIndex = part.indexOf(' ');
    if (spaceIndex === -1) {
      directives.set(part, '');
    } else {
      directives.set(part.slice(0, spaceIndex), part.slice(spaceIndex + 1).trim());
    }
  }
  return directives;
}

function parseHeadersFile(content: string): Map<string, Map<string, string>> {
  const routes = new Map<string, Map<string, string>>();
  let currentHeaders: Map<string, string> | null = null;

  for (const rawLine of content.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;

    if (!/^\s/.test(rawLine)) {
      currentHeaders = new Map<string, string>();
      routes.set(rawLine.trim(), currentHeaders);
      continue;
    }

    const colonIndex = rawLine.indexOf(':');
    if (currentHeaders && colonIndex !== -1) {
      const name = rawLine.slice(0, colonIndex).trim();
      const value = rawLine.slice(colonIndex + 1).trim();
      currentHeaders.set(name, value);
    }
  }

  return routes;
}

describe('Parent-Shell CSP & Edge Security Headers', () => {
  it('enforces hardened meta CSP directives in index.html without blocking HtmlPreview srcdoc Interactive Mode', () => {
    const html = readRepoFile('index.html');
    const metaMatch = html.match(
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"\s*\/>/i,
    );

    expect(metaMatch, 'index.html must declare a Content-Security-Policy meta tag').not.toBeNull();
    const directives = parseCspDirectives(metaMatch![1]);

    expect(directives.get('frame-src')).toBe("'none'");
    expect(directives.get('font-src')).toBe("'self' data:");
    expect(directives.get('object-src')).toBe("'none'");
    expect(directives.get('base-uri')).toBe("'self'");
    expect(directives.get('worker-src')).toBe("'self' blob:");
    expect(directives.get('form-action')).toBe("'none'");

    // CSP3 about:srcdoc inherits parent meta CSP, so a parent script-src breaks HtmlPreview Interactive Mode.
    expect(directives.has('script-src')).toBe(false);
  });

  it('enforces hardened edge CSP and preserves required security and cache headers in public/_headers', () => {
    const routes = parseHeadersFile(readRepoFile('public/_headers'));

    const globalHeaders = routes.get('/*');
    expect(globalHeaders, 'public/_headers must define a /* route block').toBeDefined();

    const edgeCsp = globalHeaders!.get('Content-Security-Policy');
    expect(edgeCsp).toBe(
      "frame-ancestors 'none'; frame-src 'none'; font-src 'self' data:; object-src 'none'; base-uri 'self'; worker-src 'self' blob:; form-action 'none';",
    );

    // A blanket /* script-src attaches to /assets/transformation.worker-*.js and Excalidraw subset-worker in Cloudflare production.
    const edgeDirectives = parseCspDirectives(edgeCsp!);
    expect(edgeDirectives.has('script-src')).toBe(false);

    expect(globalHeaders!.get('X-Frame-Options')).toBe('DENY');
    expect(globalHeaders!.get('X-Content-Type-Options')).toBe('nosniff');
    expect(globalHeaders!.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(globalHeaders!.get('Permissions-Policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
    expect(globalHeaders!.get('Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains',
    );

    const versionHeaders = routes.get('/version.json');
    expect(versionHeaders, 'public/_headers must define a /version.json route block').toBeDefined();
    expect(versionHeaders!.get('Cache-Control')).toBe('no-cache, no-store, must-revalidate');
  });
});
