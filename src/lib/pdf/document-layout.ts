import type { ExportSource } from '../export';
import { isHtmlDocument, isMarkdownDocument, isMermaidDocument } from '../document-kind';
import { escapePdfString, fontResourceName, type PageStreamContent } from './binary-writer';
import { measureTextWidth, wrapText } from './font-metrics';
import { PAGE_SIZES, type DiagramImage, type PageGeometry, type PdfDiagramImage, type PdfExportOptions, type StandardFont } from './types';

export function getDiagramImage(
  diagramImages: PdfExportOptions['diagramImages'] | undefined,
  index: number
): DiagramImage | null | undefined {
  if (!diagramImages) return undefined;
  if (diagramImages instanceof Map) {
    return diagramImages.get(index);
  }
  if (Array.isArray(diagramImages)) {
    return diagramImages[index];
  }
  return (diagramImages as Record<number, DiagramImage | null | undefined>)[index];
}

interface DrawCommand {
  type: 'text' | 'rect' | 'line' | 'image';
  text?: string;
  font?: StandardFont;
  size?: number;
  color?: [number, number, number];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  fillColor?: [number, number, number];
  strokeColor?: [number, number, number];
  lineWidth?: number;
  imageName?: string;
}

class PageBuilder {
  public commands: DrawCommand[] = [];
  public geometry: PageGeometry;
  constructor(geometry: PageGeometry) {
    this.geometry = geometry;
  }

  addText(text: string, x: number, y: number, font: StandardFont, size: number, color: [number, number, number] = [0, 0, 0]) {
    this.commands.push({ type: 'text', text, x, y, font, size, color });
  }

  addRect(x: number, y: number, w: number, h: number, fillColor?: [number, number, number], strokeColor?: [number, number, number], lineWidth: number = 0.5) {
    this.commands.push({ type: 'rect', x, y, w, h, fillColor, strokeColor, lineWidth });
  }

  addLine(x1: number, y1: number, x2: number, y2: number, strokeColor: [number, number, number] = [0.8, 0.8, 0.8], lineWidth: number = 0.5) {
    this.commands.push({ type: 'line', x1, y1, x2, y2, strokeColor, lineWidth });
  }

  addImage(imageName: string, x: number, y: number, w: number, h: number) {
    this.commands.push({ type: 'image', imageName, x, y, w, h });
  }

  toStreamCommands(): string {
    const stream: string[] = [];
    const rgb = (c: [number, number, number]) => `${c[0].toFixed(3)} ${c[1].toFixed(3)} ${c[2].toFixed(3)}`;

    for (const cmd of this.commands) {
      if (cmd.type === 'rect') {
        const x = cmd.x ?? 0;
        const y = cmd.y ?? 0;
        const w = cmd.w ?? 0;
        const h = cmd.h ?? 0;
        stream.push('q');
        if (cmd.fillColor) {
          stream.push(`${rgb(cmd.fillColor)} rg`);
        }
        if (cmd.strokeColor) {
          stream.push(`${rgb(cmd.strokeColor)} RG ${cmd.lineWidth ?? 0.5} w`);
        }
        stream.push(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
        if (cmd.fillColor && cmd.strokeColor) stream.push('B');
        else if (cmd.fillColor) stream.push('f');
        else if (cmd.strokeColor) stream.push('S');
        stream.push('Q');
      } else if (cmd.type === 'line') {
        const x1 = cmd.x1 ?? 0;
        const y1 = cmd.y1 ?? 0;
        const x2 = cmd.x2 ?? 0;
        const y2 = cmd.y2 ?? 0;
        stream.push(`q ${rgb(cmd.strokeColor ?? [0.8, 0.8, 0.8])} RG ${cmd.lineWidth ?? 0.5} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
      } else if (cmd.type === 'text') {
        const x = cmd.x ?? 0;
        const y = cmd.y ?? 0;
        const fontName = fontResourceName(cmd.font ?? 'Helvetica');
        const size = cmd.size ?? 10;
        const color = cmd.color ?? [0, 0, 0];
        const text = escapePdfString(cmd.text ?? '');
        stream.push(`BT ${fontName} ${size} Tf ${rgb(color)} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${text}) Tj ET`);
      } else if (cmd.type === 'image' && cmd.imageName) {
        const x = cmd.x ?? 0;
        const y = cmd.y ?? 0;
        const w = cmd.w ?? 100;
        const h = cmd.h ?? 100;
        stream.push(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm ${cmd.imageName} Do Q`);
      }
    }

    return stream.join('\n');
  }
}

export function layoutDocument(source: ExportSource, options: Partial<PdfExportOptions> = {}): PageStreamContent[] {
  const baseSize = options.pageSize === 'Letter' ? PAGE_SIZES.Letter : PAGE_SIZES.A4;
  let width: number = baseSize.width;
  let height: number = baseSize.height;

  if (options.orientation === 'landscape') {
    const tmp = width;
    width = height;
    height = tmp;
  }

  const geometry: PageGeometry = {
    width,
    height,
    marginTop: options.geometry?.marginTop ?? 52,
    marginBottom: options.geometry?.marginBottom ?? 52,
    marginLeft: options.geometry?.marginLeft ?? 44,
    marginRight: options.geometry?.marginRight ?? 44,
  };

  const contentWidth = geometry.width - geometry.marginLeft - geometry.marginRight;
  const contentTopY = geometry.height - geometry.marginTop;
  const contentBottomY = geometry.marginBottom;

  const pages: PageBuilder[] = [];
  let currentPage = new PageBuilder(geometry);
  pages.push(currentPage);

  let currentY = contentTopY;

  function newPage() {
    currentPage = new PageBuilder(geometry);
    pages.push(currentPage);
    currentY = contentTopY;
  }

  function ensureSpace(requiredHeight: number) {
    if (currentY - requiredHeight < contentBottomY) {
      newPage();
    }
  }

  const isMd = isMarkdownDocument(source.name, source.language);
  const isHtml = isHtmlDocument(source.name, source.language);
  const isMermaid = isMermaidDocument(source.name, source.language);

  if (isMd) {
    layoutMarkdown();
  } else if (isHtml) {
    layoutHtml();
  } else {
    if (isMermaid) {
      const diagramImg = getDiagramImage(options.diagramImages, 0);
      if (diagramImg) {
        renderDiagramImage(0, diagramImg);
      }
    }
    layoutCode();
  }

  // Add Headers & Footers across all pages
  const totalPages = pages.length;
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateFormatted = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

  for (let i = 0; i < totalPages; i++) {
    const page = pages[i];
    const pageNum = i + 1;

    // Header rule & text
    const headerLineY = geometry.height - 38;
    page.addLine(geometry.marginLeft, headerLineY, geometry.width - geometry.marginRight, headerLineY, [0.85, 0.85, 0.88], 0.5);

    const titleText = source.name;
    const badgeText = `[${source.language.toUpperCase()}]`;
    page.addText(titleText, geometry.marginLeft, geometry.height - 30, 'Helvetica-Bold', 9, [0.2, 0.2, 0.2]);

    const titleWidth = measureTextWidth(titleText, 'Helvetica-Bold', 9);
    page.addText(badgeText, geometry.marginLeft + titleWidth + 6, geometry.height - 30, 'Helvetica', 8, [0.5, 0.5, 0.5]);

    const dateWidth = measureTextWidth(dateFormatted, 'Helvetica', 8);
    page.addText(dateFormatted, geometry.width - geometry.marginRight - dateWidth, geometry.height - 30, 'Helvetica', 8, [0.5, 0.5, 0.5]);

    // Footer rule & text
    const footerLineY = 38;
    page.addLine(geometry.marginLeft, footerLineY, geometry.width - geometry.marginRight, footerLineY, [0.85, 0.85, 0.88], 0.5);

    page.addText('Oh My NotepadXX', geometry.marginLeft, 24, 'Helvetica', 8, [0.5, 0.5, 0.5]);

    const paginationText = `Page ${pageNum} of ${totalPages}`;
    const pagWidth = measureTextWidth(paginationText, 'Helvetica', 8);
    page.addText(paginationText, geometry.width - geometry.marginRight - pagWidth, 24, 'Helvetica', 8, [0.5, 0.5, 0.5]);
  }

  return pages.map((p) => ({
    geometry: p.geometry,
    streamCommands: p.toStreamCommands(),
  }));

  // --- Layout implementations ---

  function renderDiagramImage(diagramIndex: number, img: PdfDiagramImage) {
    if (img.width <= 0 || img.height <= 0 || img.rgbBytes.byteLength !== img.width * img.height * 3) {
      return false;
    }
    const maxDrawW = contentWidth - 16;
    const maxDrawH = Math.min(380, contentTopY - contentBottomY - 32);
    const aspect = img.width / img.height;
    let drawW = Math.min(maxDrawW, img.width * 0.5);
    let drawH = drawW / aspect;
    if (drawH > maxDrawH) {
      drawH = maxDrawH;
      drawW = drawH * aspect;
    }
    const blockHeight = drawH + 20;
    currentY -= 6;
    ensureSpace(blockHeight);

    const boxX = geometry.marginLeft;
    const boxY = currentY - drawH - 12;
    currentPage.addRect(boxX, boxY, contentWidth, drawH + 16, [0.99, 0.99, 1.0], [0.85, 0.85, 0.88], 0.5);
    const imgX = geometry.marginLeft + (contentWidth - drawW) / 2;
    const imgY = boxY + 8;
    currentPage.addImage(`/Im${diagramIndex + 1}`, imgX, imgY, drawW, drawH);
    currentY = boxY - 8;
    return true;
  }

  function layoutMarkdown() {
    const lines = source.content.split(/\r?\n/);
    let inCodeBlock = false;
    let codeLang = '';
    let codeLines: string[] = [];
    let mermaidBlockIndex = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // Code block start / end
      const codeFence = line.match(/^```(\w*)/);
      if (codeFence) {
        if (!inCodeBlock) {
          inCodeBlock = true;
          codeLang = (codeFence[1] || '').toLowerCase();
          codeLines = [];
          continue;
        } else {
          if (codeLang === 'mermaid') {
            const diagramImg = getDiagramImage(options.diagramImages, mermaidBlockIndex);
            const rendered = diagramImg ? renderDiagramImage(mermaidBlockIndex, diagramImg) : false;
            mermaidBlockIndex++;
            if (!rendered) {
              renderCodeBox(codeLines);
            }
          } else {
            // Render accumulated code block
            renderCodeBox(codeLines);
          }
          inCodeBlock = false;
          codeLang = '';
          codeLines = [];
          continue;
        }
      }

      if (inCodeBlock) {
        codeLines.push(line);
        continue;
      }

      // Headings
      const h1Match = line.match(/^#\s+(.*)$/);
      if (h1Match) {
        currentY -= 12;
        ensureSpace(32);
        currentPage.addText(h1Match[1], geometry.marginLeft, currentY, 'Helvetica-Bold', 18, [0.1, 0.1, 0.1]);
        currentY -= 8;
        currentPage.addLine(geometry.marginLeft, currentY, geometry.width - geometry.marginRight, currentY, [0.85, 0.85, 0.88], 0.5);
        currentY -= 12;
        continue;
      }

      const h2Match = line.match(/^##\s+(.*)$/);
      if (h2Match) {
        currentY -= 10;
        ensureSpace(24);
        currentPage.addText(h2Match[1], geometry.marginLeft, currentY, 'Helvetica-Bold', 14, [0.15, 0.15, 0.15]);
        currentY -= 14;
        continue;
      }

      const h3Match = line.match(/^###\s+(.*)$/);
      if (h3Match) {
        currentY -= 8;
        ensureSpace(20);
        currentPage.addText(h3Match[1], geometry.marginLeft, currentY, 'Helvetica-Bold', 12, [0.2, 0.2, 0.2]);
        currentY -= 12;
        continue;
      }

      // Horizontal rule
      if (/^(\*{3,}|-{3,}|_{3,})$/.test(line.trim())) {
        currentY -= 8;
        ensureSpace(16);
        currentPage.addLine(geometry.marginLeft, currentY, geometry.width - geometry.marginRight, currentY, [0.85, 0.85, 0.88], 0.5);
        currentY -= 12;
        continue;
      }

      // Blockquote
      const quoteMatch = line.match(/^>\s?(.*)$/);
      if (quoteMatch) {
        const text = quoteMatch[1];
        const wrapped = wrapText(text, contentWidth - 20, 'Helvetica', 9.5);
        const blockHeight = wrapped.length * 13 + 6;
        ensureSpace(blockHeight);

        const quoteTop = currentY + 4;
        const quoteBottom = currentY - blockHeight + 10;
        currentPage.addLine(geometry.marginLeft + 4, quoteTop, geometry.marginLeft + 4, quoteBottom, [0.75, 0.75, 0.8], 3);

        for (const wLine of wrapped) {
          if (currentY - 13 < contentBottomY) {
            newPage();
          }
          currentPage.addText(wLine, geometry.marginLeft + 16, currentY, 'Helvetica', 9.5, [0.35, 0.35, 0.4]);
          currentY -= 13;
        }
        currentY -= 4;
        continue;
      }

      // Bullet lists
      const bulletMatch = line.match(/^(\s*)[-*+]\s+(.*)$/);
      if (bulletMatch) {
        const indentLevel = Math.min(3, Math.floor(bulletMatch[1].length / 2));
        const indentX = geometry.marginLeft + indentLevel * 14;
        const text = bulletMatch[2];
        const wrapped = wrapText(text, contentWidth - (indentLevel * 14 + 14), 'Helvetica', 10);
        ensureSpace(wrapped.length * 14);

        for (let j = 0; j < wrapped.length; j++) {
          if (currentY - 14 < contentBottomY) {
            newPage();
          }
          if (j === 0) {
            currentPage.addText('•', indentX, currentY, 'Helvetica-Bold', 10, [0.3, 0.3, 0.3]);
          }
          currentPage.addText(wrapped[j], indentX + 12, currentY, 'Helvetica', 10, [0.15, 0.15, 0.15]);
          currentY -= 14;
        }
        continue;
      }

      // Numbered lists
      const numMatch = line.match(/^(\s*)(\d+\.)\s+(.*)$/);
      if (numMatch) {
        const indentLevel = Math.min(3, Math.floor(numMatch[1].length / 2));
        const indentX = geometry.marginLeft + indentLevel * 14;
        const numLabel = numMatch[2];
        const text = numMatch[3];
        const wrapped = wrapText(text, contentWidth - (indentLevel * 14 + 20), 'Helvetica', 10);
        ensureSpace(wrapped.length * 14);

        for (let j = 0; j < wrapped.length; j++) {
          if (currentY - 14 < contentBottomY) {
            newPage();
          }
          if (j === 0) {
            currentPage.addText(numLabel, indentX, currentY, 'Helvetica', 9.5, [0.3, 0.3, 0.3]);
          }
          currentPage.addText(wrapped[j], indentX + 18, currentY, 'Helvetica', 10, [0.15, 0.15, 0.15]);
          currentY -= 14;
        }
        continue;
      }

      // Empty line / paragraph break
      if (line.trim() === '') {
        currentY -= 8;
        continue;
      }

      // Normal paragraph
      const wrapped = wrapText(line, contentWidth, 'Helvetica', 10);
      ensureSpace(wrapped.length * 14);
      for (const wLine of wrapped) {
        if (currentY - 14 < contentBottomY) {
          newPage();
        }
        currentPage.addText(wLine, geometry.marginLeft, currentY, 'Helvetica', 10, [0.15, 0.15, 0.15]);
        currentY -= 14;
      }
    }

    if (inCodeBlock && codeLines.length > 0) {
      renderCodeBox(codeLines);
    }
  }

  function renderCodeBox(lines: string[]) {
    const fontSize = 8.5;
    const lineHeight = 11.5;
    const padding = 8;
    const boxWidth = contentWidth;
    const maxLineWidth = boxWidth - padding * 2;

    const wrappedLines: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const expanded = lines[i].replace(/\t/g, '    ');
      const wrapped = wrapText(expanded, maxLineWidth, 'Courier', fontSize);
      if (wrapped.length === 0) {
        wrappedLines.push('');
      } else {
        wrappedLines.push(...wrapped);
      }
    }

    currentY -= 6;
    ensureSpace(wrappedLines.length * lineHeight + padding * 2);

    for (let i = 0; i < wrappedLines.length; i++) {
      const codeLine = wrappedLines[i];
      if (currentY - lineHeight < contentBottomY) {
        newPage();
        currentY -= 6;
      }

      // Draw background stripe and text
      currentPage.addRect(geometry.marginLeft, currentY - 2, boxWidth, lineHeight, [0.96, 0.96, 0.97], undefined);
      currentPage.addText(codeLine, geometry.marginLeft + padding, currentY, 'Courier', fontSize, [0.15, 0.15, 0.15]);
      currentY -= lineHeight;
    }

    // Outer subtle border around the block (approximated)
    currentY -= 6;
  }

  function layoutCode() {
    const lines = source.content.split(/\r?\n/);
    const fontSize = options.codeFontSize ?? 8.5;
    const lineHeight = options.lineHeight ?? 11.5;
    const gutterWidth = 36;
    const codeAreaWidth = contentWidth - gutterWidth;

    for (let i = 0; i < lines.length; i++) {
      const lineNumStr = String(i + 1);
      const codeLine = lines[i].replace(/\t/g, '    ');
      const wrapped = wrapText(codeLine, codeAreaWidth - 10, 'Courier', fontSize);

      ensureSpace(wrapped.length * lineHeight);

      // Gutter number
      currentPage.addText(lineNumStr, geometry.marginLeft + gutterWidth - measureTextWidth(lineNumStr, 'Courier', fontSize) - 6, currentY, 'Courier', fontSize, [0.6, 0.6, 0.6]);
      // Gutter separator line
      currentPage.addLine(geometry.marginLeft + gutterWidth, currentY + 3, geometry.marginLeft + gutterWidth, currentY - wrapped.length * lineHeight + 3, [0.88, 0.88, 0.9], 0.5);

      for (let j = 0; j < wrapped.length; j++) {
        if (currentY - lineHeight < contentBottomY) {
          newPage();
        }
        currentPage.addText(wrapped[j], geometry.marginLeft + gutterWidth + 8, currentY, 'Courier', fontSize, [0.15, 0.15, 0.15]);
        currentY -= lineHeight;
      }
    }
  }

  function layoutHtml() {
    // Strip script/style and present readable plain text
    const clean = source.content
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ');
    const lines = clean.split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        currentY -= 8;
        continue;
      }
      const wrapped = wrapText(line, contentWidth, 'Helvetica', 10);
      ensureSpace(wrapped.length * 14);
      for (const wLine of wrapped) {
        if (currentY - 14 < contentBottomY) {
          newPage();
        }
        currentPage.addText(wLine, geometry.marginLeft, currentY, 'Helvetica', 10, [0.15, 0.15, 0.15]);
        currentY -= 14;
      }
    }
  }
}
