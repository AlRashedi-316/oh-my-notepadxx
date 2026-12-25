/** Resource policy shared by Markdown, sanitized diagrams and sandboxed HTML. */
import DOMPurify from 'dompurify';

export interface PreviewPolicyOptions {
  allowExternalResources?: boolean;
  sourceLines?: boolean;
}

export interface HtmlPreviewPolicyOptions extends PreviewPolicyOptions {
  allowScripts?: boolean;
}

export interface MarkdownPreviewSnapshot {
  readonly content: string;
  readonly theme: string;
  readonly allowExternalResources: boolean;
  readonly generation: number;
  readonly html: string;
  readonly errors: readonly string[];
}

const completedMarkdownPreviews = new WeakMap<HTMLElement, MarkdownPreviewSnapshot>();

export function clearCompletedMarkdownPreviewSnapshot(container: HTMLElement): void {
  completedMarkdownPreviews.delete(container);
}

/** Renderer-only publication: the HTML consists of sanitized markup + trusted highlighting. */
export function publishCompletedMarkdownPreviewSnapshot(container: HTMLElement, snapshot: MarkdownPreviewSnapshot): void {
  completedMarkdownPreviews.set(container, Object.freeze({ ...snapshot, errors: Object.freeze([...snapshot.errors]) }));
}

/** Read-only export contract: never return an unfinished or differently configured document. */
export function getCompletedMarkdownPreviewSnapshot(container: HTMLElement, expected: {
  content: string; theme: string; allowExternalResources: boolean; generation?: number;
}): MarkdownPreviewSnapshot | undefined {
  if (!container.isConnected) return undefined;
  const snapshot = completedMarkdownPreviews.get(container);
  if (!snapshot || snapshot.content !== expected.content || snapshot.theme !== expected.theme ||
      snapshot.allowExternalResources !== expected.allowExternalResources ||
      (expected.generation !== undefined && snapshot.generation !== expected.generation)) return undefined;
  return snapshot;
}

// This immutable, data-free bridge is the ONLY script authorized in static mode.
// Never interpolate document content or evaluate received messages in this code.
export const HTML_SCROLL_BRIDGE = `(() => {
  const send = () => {
    const root = document.scrollingElement || document.documentElement;
    parent.postMessage({ type: 'notepadxx-preview-scroll', scrollTop: root.scrollTop,
      scrollHeight: root.scrollHeight, clientHeight: innerHeight }, '*');
  };
  addEventListener('scroll', send, { passive: true });
  addEventListener('load', send);
  addEventListener('message', (event) => {
    if (event.source !== parent || !event.data || event.data.type !== 'notepadxx-preview-set-scroll') return;
    const ratio = event.data.ratio;
    if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0 || ratio > 1) return;
    const root = document.scrollingElement || document.documentElement;
    scrollTo(0, ratio * Math.max(0, root.scrollHeight - innerHeight));
  });
  document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href) return;
    if (href.startsWith('#')) return;
    e.preventDefault();
    if (/^https?:\\/\\//i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
    } else {
      parent.postMessage({ type: 'notepadxx-preview-navigate', href }, '*');
    }
  }, true);
  if (typeof ResizeObserver === 'function') new ResizeObserver(send).observe(document.documentElement);
  send();
})();`;

export const HTML_SCROLL_BRIDGE_HASH = 'sha256-9YQ43gvnlMSfjwrIeT5y4WWNCRZcxegQCDAjrMaALW4=';

/** Document config must not override strict security or inject CSS during rendering. */
export function prepareMermaidSource(source: string): string {
  const code = source.trim().replace(/^---\s*\n[\s\S]*?\n---\s*\n/, '').replace(/%%\{[\s\S]*?\}%%/g, '');
  if (/url\s*\(|(?:image-set|image|src)\s*\(|@import/i.test(code) || /(?:^|[;\n])\s*(?:style|classDef)\b[^\n]*(?:\\|\/\*|@)/im.test(code)) {
    throw new Error('External or escaped CSS resources are not supported in diagrams.');
  }
  return code;
}

/** Mermaid image shapes load during render, BEFORE output SVG can be sanitized. */
export function assertMermaidImagePolicy(nodes: Iterable<{ img?: string }>, options: PreviewPolicyOptions = {}): void {
  for (const node of nodes) {
    if (node.img && !isRasterImageData(node.img) && !(options.allowExternalResources && isExternalDocumentUrl(node.img))) {
      throw new Error('Diagram image resource blocked; use embedded raster images or explicitly allow external document resources.');
    }
  }
}

export function isLocalFragment(value: string): boolean {
  return /^#[^\s]*$/.test(value.trim());
}

export { matchesPreviewWorkspaceFile } from './preview-paths';

export function isExternalDocumentUrl(value: string): boolean {
  // Relative/disk assets have no file-system base in a srcdoc/imported note.
  return /^(?:https?:\/\/|mailto:|tel:)[^\s]+$/i.test(value.trim());
}

export function isRasterImageData(value: string): boolean {
  return /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon);base64,[a-z\d+/=\s]+$/i.test(value);
}

/**
 * Validates inline style attributes and <style> block text content.
 * Allows safe internal SVG fragment references (url(#...)) while strictly
 * rejecting external URLs, @import rules, comments, backslash escapes,
 * and non-standard image functions.
 */
export function isSafeCss(css: string): boolean {
  // Strictly reject backslash escapes, comments, @import, and alternative image loaders
  if (/\\|\/\*|@import|(?:image-set|image|src)\s*\(/i.test(css)) {
    return false;
  }
  // Strip all valid internal fragment references: url(#id), url('#id'), url("#id")
  const stripped = css.replace(/url\s*\(\s*["']?#[\w:.-]+["']?\s*\)/gi, '');
  // If any url(...) remains (external URL, data:, relative path, malformed), reject
  if (/url\s*\(/i.test(stripped)) {
    return false;
  }
  return true;
}

/** Filter only inert, already DOMPurify-sanitized markup before live insertion. */
export function filterPreviewResources(root: ParentNode, options: PreviewPolicyOptions = {}): void {
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const value = attr.value.trim();
      if (['srcset', 'ping', 'poster', 'background', 'action', 'formaction'].includes(name)) {
        el.removeAttribute(attr.name);
      } else if (['src', 'href', 'xlink:href'].includes(name)) {
        const image = (el.localName === 'img' && name === 'src') || (el.localName === 'image' && ['href', 'xlink:href'].includes(name));
        const safeImage = image ? sanitizeEmbeddedImage(value) : undefined;
        const external = options.allowExternalResources && isExternalDocumentUrl(value);
        if (safeImage) el.setAttribute(attr.name, safeImage);
        else if (!(isLocalFragment(value) && !image) && !external) el.removeAttribute(attr.name);
      } else if (name === 'style') {
        // Mermaid needs presentation styles, never external URLs or CSS imports.
        if (!isSafeCss(value)) el.removeAttribute(attr.name);
      } else if (['fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker-start', 'marker-mid', 'marker-end', 'cursor'].includes(name) && /\\|\/\*/.test(value)) {
        el.removeAttribute(attr.name);
      } else if (/url\s*\(/i.test(value) && !/^url\(\s*["']?#[\w:.-]+["']?\s*\)$/i.test(value)) {
        el.removeAttribute(attr.name);
      }
    }
    if (el.localName === 'a') {
      el.setAttribute('rel', 'noopener noreferrer');
      el.setAttribute('target', isLocalFragment(el.getAttribute('href') || '') ? '_self' : '_blank');
    }
  });
  root.querySelectorAll('style').forEach((el) => {
    if (!isSafeCss(el.textContent || '')) el.remove();
  });
}

export function sanitizeMermaidSvg(svg: string, options: PreviewPolicyOptions = {}): string {
  if (!DOMPurify.isSupported || typeof document === 'undefined') return '';
  const clean = DOMPurify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['#comment'],
    FORBID_TAGS: ['foreignObject', 'script', 'a', 'animate', 'animateMotion', 'animateTransform', 'set'],
  });
  const template = document.createElement('template');
  template.innerHTML = clean;
  filterPreviewResources(template.content, options);
  return template.innerHTML;
}

export function sanitizeEmbeddedImage(value: string): string | undefined {
  if (isRasterImageData(value)) return value;
  const svg = value.match(/^data:image\/svg\+xml(?:;charset=utf-8)?(;base64)?,(.*)$/is);
  if (!svg || !DOMPurify.isSupported || typeof document === 'undefined') return undefined;
  try {
    const decoded = svg[1] ? atob(svg[2]) : decodeURIComponent(svg[2]);
    const clean = sanitizeMermaidSvg(decoded);
    if (!clean.includes('<svg')) return undefined;
    return `data:image/svg+xml,${encodeURIComponent(clean)}`;
  } catch {
    return undefined;
  }
}

export function htmlPreviewCsp(options: HtmlPreviewPolicyOptions = {}): string {
  const external = options.allowExternalResources ? ' https: http:' : '';
  return [
    "default-src 'none'",
    options.allowScripts ? `script-src 'unsafe-inline'${external}` : `script-src '${HTML_SCROLL_BRIDGE_HASH}'`,
    `style-src 'unsafe-inline'${external}`,
    `img-src data:${external}`,
    `font-src data:${external}`,
    `media-src data:${external}`,
    `connect-src ${options.allowExternalResources ? 'https: http: wss: ws:' : "'none'"}`,
    "frame-src 'none'", "worker-src 'none'", "object-src 'none'",
    "base-uri 'none'", "form-action 'none'",
  ].join('; ');
}

/** Parsing is inert; the CSP precedes every user node in the serialized document. */
export function buildHtmlPreviewDocument(content: string, options: HtmlPreviewPolicyOptions = {}): string {
  const doc = new DOMParser().parseFromString(content, 'text/html');
  doc.querySelectorAll('base, meta[http-equiv], link').forEach((el) => {
    // Retain stylesheets (governed by CSP), never refresh/CSP overrides/resource hints.
    if (el.localName !== 'link' || el.getAttribute('rel')?.toLowerCase() !== 'stylesheet') el.remove();
  });
  doc.querySelectorAll('*').forEach((el) => {
    // User markup never supplies authorization for the app-authored bridge.
    el.removeAttribute('nonce');
    if (!options.allowScripts) {
      if (el.localName === 'script') el.remove();
      for (const attr of Array.from(el.attributes)) if (/^on/i.test(attr.name)) el.removeAttribute(attr.name);
    }
  });
  const policy = doc.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = htmlPreviewCsp(options);
  doc.head.prepend(policy);
  const referrer = doc.createElement('meta');
  referrer.name = 'referrer';
  referrer.content = 'no-referrer';
  policy.after(referrer);
  const bridge = doc.createElement('script');
  bridge.textContent = HTML_SCROLL_BRIDGE;
  doc.body.append(bridge);
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}
