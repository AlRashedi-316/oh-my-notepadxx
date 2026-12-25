import type { ExportSource } from '../export';
import { rasterizeSvgToRgbBytes } from '../mermaid-export';
import { PdfBinaryWriter } from './binary-writer';
import { layoutDocument } from './document-layout';
import type { PdfDiagramImage, PdfDiagramImages, PdfExportOptions, PdfMetadata } from './types';

export * from './types';
export { PdfBinaryWriter } from './binary-writer';
export { layoutDocument, getDiagramImage } from './document-layout';

export function exportPdfFilename(name: string): string {
  const basename = name.split(/[\\/]/).pop() || 'Untitled';
  const safe = Array.from(basename, (char) =>
    char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 || /[:*?"<>|]/.test(char) ? '_' : char,
  ).join('');
  const withoutExt = safe.replace(/\.[^/.]+$/, '');
  return `${withoutExt || safe}.pdf`;
}

export async function generatePdfBlob(source: ExportSource, options?: Partial<PdfExportOptions>): Promise<Blob> {
  let diagramImages: PdfDiagramImages | undefined = options?.diagramImages;
  if (!diagramImages && typeof document !== 'undefined') {
    const scope = options?.previewContainer !== undefined
      ? options.previewContainer
      : (document.querySelector<HTMLElement>('.editor-pane.active [data-testid="markdown-preview"], .editor-pane.active .markdown-preview, [data-testid="markdown-preview"], .markdown-preview') ?? document);

    if (scope) {
      const svgNodes = Array.from(
        scope.querySelectorAll<SVGElement>('.mermaid-viewport svg, .mermaid-container svg:not(.mermaid-toolbar svg)')
      ).filter((svg) => !svg.closest('.mermaid-toolbar') && !svg.parentElement?.closest('svg'));

      if (svgNodes.length > 0) {
        const diagramMap = new Map<number, PdfDiagramImage>();
        const rasterized = await Promise.all(
          svgNodes.map(async (svg, idx) => {
            const container =
              svg.closest<HTMLElement>('.mermaid-container[data-block-index]') ??
              svg.closest<HTMLElement>('.mermaid-viewport[data-block-index]') ??
              svg.closest<HTMLElement>('[data-block-index]');
            const rawIndex = container?.getAttribute('data-block-index');
            const blockIndex =
              rawIndex !== null && rawIndex !== undefined && !Number.isNaN(Number(rawIndex))
                ? parseInt(rawIndex, 10)
                : idx;
            const img = await rasterizeSvgToRgbBytes(svg);
            return { blockIndex, img };
          })
        );
        for (const { blockIndex, img } of rasterized) {
          if (img && !diagramMap.has(blockIndex)) {
            diagramMap.set(blockIndex, img);
          }
        }
        diagramImages = diagramMap;
      }
    }
  }

  const effectiveOptions: Partial<PdfExportOptions> = {
    ...options,
    diagramImages,
  };
  const pages = layoutDocument(source, effectiveOptions);
  const writer = new PdfBinaryWriter();
  const metadata: PdfMetadata = {
    title: options?.title || source.name,
    author: options?.author,
    subject: options?.subject,
    keywords: options?.keywords,
  };
  const pdfBytes = writer.serialize(pages, metadata, diagramImages ?? []);
  // Copy to ensure ArrayBuffer is standard (not detached or SharedArrayBuffer)
  return new Blob([pdfBytes as unknown as BlobPart], { type: 'application/pdf' });
}

export async function downloadPdf(source: ExportSource, options?: Partial<PdfExportOptions>): Promise<void> {
  const blob = await generatePdfBlob(source, options);
  if (typeof document === 'undefined') return;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportPdfFilename(source.name);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
