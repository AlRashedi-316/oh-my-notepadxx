import { zlibSync } from 'fflate';
import type { PageGeometry, PdfDiagramImage, PdfDiagramImages, PdfMetadata, StandardFont } from './types';

export interface PageStreamContent {
  geometry: PageGeometry;
  streamCommands: string;
}

export function escapePdfString(str: string): string {
  // Transliterate common unicode characters to WinAnsi equivalents
  const sanitized = str
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '\x95')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=');

  const asciiSafe = Array.from(sanitized, (char) => {
    const code = char.charCodeAt(0);
    if (code < 32) return '';
    return code > 255 ? '?' : char;
  }).join('');

  return asciiSafe
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

export function fontResourceName(font: StandardFont): string {
  switch (font) {
    case 'Helvetica': return '/F1';
    case 'Helvetica-Bold': return '/F2';
    case 'Courier': return '/F3';
    case 'Courier-Bold': return '/F4';
  }
}

export function encodePdfStringBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    bytes[i] = code <= 255 ? code : 63; // '?'
  }
  return bytes;
}

export class PdfBinaryWriter {
  private chunks: Uint8Array[] = [];
  private totalBytes = 0;
  private objectOffsets: number[] = [];

  private write(data: string | Uint8Array) {
    const bytes = typeof data === 'string' ? encodePdfStringBytes(data) : data;
    this.chunks.push(bytes);
    this.totalBytes += bytes.byteLength;
  }

  private startObject(id: number) {
    this.objectOffsets[id] = this.totalBytes;
    this.write(`${id} 0 obj\n`);
  }

  private endObject() {
    this.write('endobj\n');
  }

  public serialize(
    pages: PageStreamContent[],
    metadata: PdfMetadata = {},
    images: PdfDiagramImages = []
  ): Uint8Array {
    this.chunks = [];
    this.totalBytes = 0;
    this.objectOffsets = [];

    // 1. PDF-1.4 Header with binary comment marker
    this.write('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');

    // Object numbering plan:
    // 1: Catalog
    // 2: Pages
    // 3: Font /Helvetica (F1)
    // 4: Font /Helvetica-Bold (F2)
    // 5: Font /Courier (F3)
    // 6: Font /Courier-Bold (F4)
    // 7: Resources dictionary
    // 8: Info metadata dictionary
    // For each page i (0-based):
    //   pageObjId: 9 + 2 * i
    //   contentObjId: 10 + 2 * i
    // Optional embedded Image XObjects follow after page/content objects.

    const catalogId = 1;
    const pagesId = 2;
    const f1Id = 3;
    const f2Id = 4;
    const f3Id = 5;
    const f4Id = 6;
    const resourcesId = 7;
    const infoId = 8;
    const firstPageId = 9;

    const pageCount = pages.length;
    const pageObjIds: number[] = [];
    for (let i = 0; i < pageCount; i++) {
      pageObjIds.push(firstPageId + 2 * i);
    }

    const validImages: Array<{ index: number; image: PdfDiagramImage; objId: number }> = [];
    let nextObjId = firstPageId + 2 * pageCount;

    const imageEntries: Array<[number, PdfDiagramImage]> = [];
    if (images instanceof Map) {
      for (const [key, img] of images.entries()) {
        const idx = Number(key);
        if (!Number.isNaN(idx) && img) {
          imageEntries.push([idx, img]);
        }
      }
    } else if (Array.isArray(images)) {
      for (let idx = 0; idx < images.length; idx++) {
        const img = images[idx];
        if (img) {
          imageEntries.push([idx, img]);
        }
      }
    } else if (images && typeof images === 'object') {
      for (const [key, img] of Object.entries(images)) {
        const idx = Number(key);
        if (!Number.isNaN(idx) && img) {
          imageEntries.push([idx, img]);
        }
      }
    }

    imageEntries.sort((a, b) => a[0] - b[0]);

    for (const [idx, img] of imageEntries) {
      if (img.width > 0 && img.height > 0 && img.rgbBytes.byteLength === img.width * img.height * 3) {
        validImages.push({ index: idx + 1, image: img, objId: nextObjId++ });
      }
    }
    const maxObjectId = nextObjId - 1;

    // Object 1: Catalog
    this.startObject(catalogId);
    this.write(`<< /Type /Catalog /Pages ${pagesId} 0 R >>\n`);
    this.endObject();

    // Object 2: Pages Tree
    this.startObject(pagesId);
    const kidsStr = pageObjIds.map((id) => `${id} 0 R`).join(' ');
    this.write(`<< /Type /Pages /Kids [${kidsStr}] /Count ${pageCount} >>\n`);
    this.endObject();

    // Objects 3..6: Type 1 Fonts
    this.startObject(f1Id);
    this.write('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n');
    this.endObject();

    this.startObject(f2Id);
    this.write('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n');
    this.endObject();

    this.startObject(f3Id);
    this.write('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\n');
    this.endObject();

    this.startObject(f4Id);
    this.write('<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>\n');
    this.endObject();

    // Object 7: Shared Resources Dictionary
    this.startObject(resourcesId);
    if (validImages.length > 0) {
      const xObjEntries = validImages.map((entry) => `/Im${entry.index} ${entry.objId} 0 R`).join(' ');
      this.write(
        `<< /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >> /XObject << ${xObjEntries} >> /ProcSet [/PDF /Text /ImageC] >>\n`
      );
    } else {
      this.write(`<< /Font << /F1 ${f1Id} 0 R /F2 ${f2Id} 0 R /F3 ${f3Id} 0 R /F4 ${f4Id} 0 R >> /ProcSet [/PDF /Text] >>\n`);
    }
    this.endObject();

    // Object 8: Info dictionary
    this.startObject(infoId);
    const date = metadata.creationDate ?? new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const dateStr = `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
    let infoDict = `<< /Producer (Oh My NotepadXX PDF Engine) /Creator (Oh My NotepadXX) /CreationDate (${dateStr})`;
    if (metadata.title) infoDict += ` /Title (${escapePdfString(metadata.title)})`;
    if (metadata.author) infoDict += ` /Author (${escapePdfString(metadata.author)})`;
    if (metadata.subject) infoDict += ` /Subject (${escapePdfString(metadata.subject)})`;
    if (metadata.keywords) infoDict += ` /Keywords (${escapePdfString(metadata.keywords)})`;
    infoDict += ' >>\n';
    this.write(infoDict);
    this.endObject();

    // Pages & Content Streams
    for (let i = 0; i < pageCount; i++) {
      const page = pages[i];
      const pageId = pageObjIds[i];
      const contentId = pageId + 1;

      // Page Object
      this.startObject(pageId);
      this.write(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${page.geometry.width} ${page.geometry.height}] /Contents ${contentId} 0 R /Resources ${resourcesId} 0 R >>\n`);
      this.endObject();

      // Content Stream Object (FlateDecode compressed)
      const rawStreamBytes = encodePdfStringBytes(page.streamCommands);
      const compressedBytes = zlibSync(rawStreamBytes);

      this.startObject(contentId);
      this.write(`<< /Length ${compressedBytes.byteLength} /Filter /FlateDecode >>\nstream\n`);
      this.write(compressedBytes);
      this.write('\nendstream\n');
      this.endObject();
    }

    // Optional Embedded Diagram Image XObjects
    for (const entry of validImages) {
      const compressedImg = zlibSync(entry.image.rgbBytes);
      this.startObject(entry.objId);
      this.write(
        `<< /Type /XObject /Subtype /Image /Width ${entry.image.width} /Height ${entry.image.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${compressedImg.byteLength} /Filter /FlateDecode >>\nstream\n`
      );
      this.write(compressedImg);
      this.write('\nendstream\n');
      this.endObject();
    }

    // XRef Table
    const xrefOffset = this.totalBytes;
    this.write(`xref\n0 ${maxObjectId + 1}\n`);
    // Object 0 (head of free list)
    this.write('0000000000 65535 f \n');

    for (let id = 1; id <= maxObjectId; id++) {
      const offset = this.objectOffsets[id] ?? 0;
      const offsetStr = String(offset).padStart(10, '0');
      this.write(`${offsetStr} 00000 n \n`);
    }

    // Trailer
    this.write(`trailer\n<< /Size ${maxObjectId + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

    // Concatenate all chunks into a single Uint8Array
    const result = new Uint8Array(this.totalBytes);
    let currentOffset = 0;
    for (const chunk of this.chunks) {
      result.set(chunk, currentOffset);
      currentOffset += chunk.byteLength;
    }

    return result;
  }
}
