/**
 * Oh My NotepadXX — Mermaid SVG & PNG export utility.
 * Renders SVG or raster PNG from a rendered Mermaid SVG element without external network dependencies.
 * Inlines computed styles and explicit dimensions so images render crisply when rasterized or saved.
 */

const GRAPHICAL_SVG_TAGS = new Set([
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'g',
]);

const SVG_STYLE_PROPERTIES = [
  'fill',
  'fill-opacity',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'color',
  'letter-spacing',
  'dominant-baseline',
  'text-anchor',
] as const;

const HTML_FOREIGN_OBJECT_PROPERTIES = [
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'text-align',
  'white-space',
  'display',
  'background-color',
  'border',
  'border-radius',
  'padding',
  'margin',
  'box-sizing',
] as const;

export function prepareSvgForExport(
  svgElement: SVGElement,
  isDark: boolean = false
): { source: string; width: number; height: number; minX: number; minY: number } {
  const clone = svgElement.cloneNode(true) as SVGElement;
  const ownerDoc = svgElement.ownerDocument || (typeof document !== 'undefined' ? document : null);
  const win = ownerDoc?.defaultView || (typeof window !== 'undefined' ? window : null);

  // Copy computed styles from live element tree to clone so isolated blobs retain colors/typography
  if (win && typeof win.getComputedStyle === 'function') {
    const liveNodes = [svgElement, ...Array.from(svgElement.querySelectorAll('*'))];
    const cloneNodes = [clone, ...Array.from(clone.querySelectorAll('*'))];

    for (let i = 0; i < liveNodes.length && i < cloneNodes.length; i++) {
      const live = liveNodes[i];
      const target = cloneNodes[i];
      const tagName = live.tagName?.toLowerCase() || '';

      if (live instanceof SVGElement && target instanceof SVGElement) {
        if (!GRAPHICAL_SVG_TAGS.has(tagName)) continue;
        try {
          const computed = win.getComputedStyle(live);
          for (const prop of SVG_STYLE_PROPERTIES) {
            // Avoid forcing default black fill onto <g> containers, which would override child path fill="none"
            if (tagName === 'g' && (prop === 'fill' || prop === 'stroke')) continue;
            const val = computed.getPropertyValue(prop);
            if (val && !target.style.getPropertyValue(prop)) {
              target.style.setProperty(prop, val);
            }
          }
          // Normalize local marker references (e.g. url("http://localhost:5173/#id") -> url(#id))
          for (const markerProp of ['marker-start', 'marker-mid', 'marker-end'] as const) {
            const markerVal = computed.getPropertyValue(markerProp);
            if (markerVal && markerVal !== 'none') {
              const hashMatch = markerVal.match(/#([\w:.-]+)/);
              if (hashMatch && !target.getAttribute(markerProp)) {
                target.setAttribute(markerProp, `url(#${hashMatch[1]})`);
              }
            }
          }
        } catch {
          // ignore non-rendered or detached nodes
        }
      } else if (live instanceof HTMLElement && target instanceof HTMLElement) {
        try {
          const computed = win.getComputedStyle(live);
          for (const prop of HTML_FOREIGN_OBJECT_PROPERTIES) {
            const val = computed.getPropertyValue(prop);
            if (val && !target.style.getPropertyValue(prop)) {
              target.style.setProperty(prop, val);
            }
          }
        } catch {
          // ignore detached nodes
        }
      }
    }
  }

  // Strip any external/root-relative @font-face src: url(...) inside <style> so standalone SVG / Canvas never taints
  clone.querySelectorAll('style').forEach((styleEl) => {
    const css = styleEl.textContent || '';
    if (/@font-face/i.test(css)) {
      styleEl.textContent = css.replace(/@font-face\s*\{[^}]*\}/gi, '');
    }
  });

  // Strip dangerous elements like <script>, inline on* handlers, and unsafe href/xlink:href values
  clone.querySelectorAll('script').forEach((scriptEl) => scriptEl.remove());
  for (const el of [clone, ...Array.from(clone.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === 'href' || name === 'xlink:href') {
        // Strip whitespace and ASCII control chars before checking scheme
        let compact = '';
        for (let i = 0; i < attr.value.length; i++) {
          const code = attr.value.charCodeAt(i);
          if (code > 32 && code !== 127) compact += attr.value[i];
        }
        const lower = compact.toLowerCase();
        const isSafe =
          lower === '' ||
          lower.startsWith('#') ||
          lower.startsWith('http:') ||
          lower.startsWith('https:') ||
          lower.startsWith('mailto:');
        if (!isSafe) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }

  // Determine explicit dimensions and origin from viewBox or bounding client rect
  const rect =
    typeof svgElement.getBoundingClientRect === 'function'
      ? svgElement.getBoundingClientRect()
      : { width: 0, height: 0 };
  let minX = (svgElement as SVGSVGElement).viewBox?.baseVal?.x || 0;
  let minY = (svgElement as SVGSVGElement).viewBox?.baseVal?.y || 0;
  let boxWidth = (svgElement as SVGSVGElement).viewBox?.baseVal?.width || 0;
  let boxHeight = (svgElement as SVGSVGElement).viewBox?.baseVal?.height || 0;

  if (!boxWidth || !boxHeight) {
    const rawViewBox = svgElement.getAttribute('viewBox');
    if (rawViewBox) {
      const parts = rawViewBox.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && !isNaN(parts[2]) && !isNaN(parts[3])) {
        minX = isNaN(parts[0]) ? 0 : parts[0];
        minY = isNaN(parts[1]) ? 0 : parts[1];
        boxWidth = parts[2];
        boxHeight = parts[3];
      }
    }
  }

  const width = Math.max(Math.round(boxWidth || rect.width || 800), 100);
  const height = Math.max(Math.round(boxHeight || rect.height || 600), 100);

  // Ensure explicit root dimensions and viewBox
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  if (!clone.getAttribute('viewBox')) {
    clone.setAttribute('viewBox', `${minX} ${minY} ${width} ${height}`);
  }
  clone.style.maxWidth = 'none';
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;

  // Inject an explicit background rect if not already present so standalone SVGs are legible in all viewers
  if (ownerDoc && !clone.querySelector('rect[data-export-bg="true"]')) {
    const bgRect = ownerDoc.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('data-export-bg', 'true');
    bgRect.setAttribute('x', String(minX));
    bgRect.setAttribute('y', String(minY));
    bgRect.setAttribute('width', String(width));
    bgRect.setAttribute('height', String(height));
    bgRect.setAttribute('fill', isDark ? '#18181b' : '#ffffff');
    const firstNonDef = Array.from(clone.children).find(
      (ch) => !['defs', 'style', 'title', 'desc', 'metadata'].includes(ch.tagName.toLowerCase())
    );
    if (firstNonDef) {
      clone.insertBefore(bgRect, firstNonDef);
    } else {
      clone.prepend(bgRect);
    }
  }

  // Remove null-namespace xmlns attributes before XMLSerializer to prevent duplicate xmlns syntax errors
  clone.removeAttribute('xmlns');
  clone.removeAttribute('xmlns:xlink');

  const serializer = new XMLSerializer();
  let source = serializer.serializeToString(clone);

  // Deduplicate any repeated xmlns declarations and ensure both namespaces exist on root <svg>
  source = source.replace(/^<svg\b([^>]*)>/, (_full, attrs: string) => {
    let cleaned = attrs
      .replace(/\s+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, '')
      .replace(/\s+xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink"/g, '');
    cleaned = ` xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${cleaned}`;
    return `<svg${cleaned}>`;
  });

  return { source, width, height, minX, minY };
}

export function exportMermaidSvg(
  svgElement: SVGElement,
  fileName: string = 'diagram.svg',
  isDark: boolean = false
): void {
  const { source } = prepareSvgForExport(svgElement, isDark);

  const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName.endsWith('.svg') ? fileName : `${fileName}.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportMermaidPng(
  svgElement: SVGElement,
  fileName: string = 'diagram.png',
  isDark: boolean = false
): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const { source, width, height } = prepareSvgForExport(svgElement, isDark);
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
      const img = new Image();

      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const rawDpr =
            typeof window !== 'undefined' && window.devicePixelRatio
              ? Math.max(window.devicePixelRatio, 2)
              : 2;
          const maxScale = Math.min(rawDpr, Math.floor(16384 / Math.max(width, height, 1)) || 1);
          const dpr = Math.max(1, maxScale);
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(height * dpr);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve();
            return;
          }

          // Fill background for crisp contrast in exported PNG
          ctx.fillStyle = isDark ? '#18181b' : '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          ctx.scale(dpr, dpr);
          ctx.drawImage(img, 0, 0, width, height);

          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob((blob) => {
              if (!blob) {
                resolve();
                return;
              }
              const pngUrl = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = pngUrl;
              a.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              setTimeout(() => {
                URL.revokeObjectURL(pngUrl);
                resolve();
              }, 1000);
            }, 'image/png');
          } else {
            resolve();
          }
        } catch (err) {
          reject(err);
        }
      };

      img.onerror = (err) => {
        reject(err);
      };

      img.src = dataUrl;
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Rasterizes a rendered Mermaid SVG element into raw 24-bit RGB pixel bytes (composited on white)
 * for direct embedding as a PDF Image XObject in headless PDF exports.
 */
export function rasterizeSvgToRgbBytes(
  svgElement: SVGElement
): Promise<{ width: number; height: number; rgbBytes: Uint8Array } | null> {
  return new Promise((resolve) => {
    try {
      const { source, width, height } = prepareSvgForExport(svgElement, false);
      const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
      const img = new Image();

      img.onload = () => {
        try {
          const scale = Math.min(2, Math.floor(4096 / Math.max(width, height, 1)) || 1);
          const pixelWidth = Math.max(1, Math.round(width * scale));
          const pixelHeight = Math.max(1, Math.round(height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = pixelWidth;
          canvas.height = pixelHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx || typeof ctx.getImageData !== 'function') {
            resolve(null);
            return;
          }

          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, pixelWidth, pixelHeight);
          ctx.scale(scale, scale);
          ctx.drawImage(img, 0, 0, width, height);

          const imageData = ctx.getImageData(0, 0, pixelWidth, pixelHeight);
          const rgba = imageData.data;
          const rgbBytes = new Uint8Array(pixelWidth * pixelHeight * 3);
          for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
            const alpha = rgba[i + 3] / 255;
            rgbBytes[j] = Math.round(rgba[i] * alpha + 255 * (1 - alpha));
            rgbBytes[j + 1] = Math.round(rgba[i + 1] * alpha + 255 * (1 - alpha));
            rgbBytes[j + 2] = Math.round(rgba[i + 2] * alpha + 255 * (1 - alpha));
          }
          resolve({ width: pixelWidth, height: pixelHeight, rgbBytes });
        } catch {
          resolve(null);
        }
      };

      img.onerror = () => resolve(null);
      img.src = dataUrl;
    } catch {
      resolve(null);
    }
  });
}
