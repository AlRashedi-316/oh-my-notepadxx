// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { unzlibSync } from 'fflate';
import { generatePdfBlob } from '@/lib/pdf';
import { PdfBinaryWriter } from '@/lib/pdf/binary-writer';
import type { ExportSource } from '@/lib/export';
import type { PdfDiagramImage } from '@/lib/pdf/types';

describe('PDF Mermaid block-index alignment & DOM scope isolation', () => {
  let originalImage: typeof Image;
  let originalGetContext: typeof HTMLCanvasElement.prototype.getContext;

  beforeEach(() => {
    document.body.innerHTML = '';
    originalImage = globalThis.Image;
    originalGetContext = HTMLCanvasElement.prototype.getContext;

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      set src(val: string) {
        this._src = val;
        setTimeout(() => this.onload?.(), 0);
      }
      get src() {
        return this._src;
      }
    }

    (HTMLCanvasElement.prototype as unknown as { getContext: unknown }).getContext = function (
      contextId: string,
      ...args: unknown[]
    ) {
      if (contextId === '2d') {
        return {
          fillStyle: '',
          fillRect: () => {},
          scale: () => {},
          drawImage: () => {},
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4);
            for (let i = 0; i < data.length; i += 4) {
              data[i] = 120;
              data[i + 1] = 130;
              data[i + 2] = 140;
              data[i + 3] = 255;
            }
            return { data, width: w, height: h };
          },
        } as unknown as CanvasRenderingContext2D;
      }
      return Reflect.apply(originalGetContext, this, [contextId, ...args]);
    };

    (globalThis as unknown as { Image: typeof Image }).Image = MockImage as unknown as typeof Image;
  });

  afterEach(() => {
    (globalThis as unknown as { Image: typeof Image }).Image = originalImage;
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    document.body.innerHTML = '';
  });

  const twoBlockSource: ExportSource = {
    name: 'test.md',
    language: 'markdown',
    content: [
      '# Diagrams',
      'Block 0:',
      '```mermaid',
      'graph TD',
      '  BROKEN_NODE---',
      '```',
      'Block 1:',
      '```mermaid',
      'graph LR',
      '  A --> B',
      '```',
    ].join('\n'),
  };

  it('restricts SVG collection to options.previewContainer and keys by data-block-index', async () => {
    // 1. Setup preview container with block 0 broken and block 1 valid
    const previewContainer = document.createElement('div');
    previewContainer.className = 'markdown-preview';

    // Block 0: error pre, no SVG
    const block0 = document.createElement('div');
    block0.className = 'mermaid-container';
    block0.setAttribute('data-block-index', '0');
    block0.innerHTML = '<pre data-mermaid-error="true" data-block-index="0"><code>BROKEN_NODE---</code></pre>';
    previewContainer.appendChild(block0);

    // Block 1: valid diagram with SVG
    const block1 = document.createElement('div');
    block1.className = 'mermaid-container';
    block1.setAttribute('data-block-index', '1');
    const viewport1 = document.createElement('div');
    viewport1.className = 'mermaid-viewport';
    viewport1.setAttribute('data-block-index', '1');
    const svg1 = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg1.setAttribute('width', '80');
    svg1.setAttribute('height', '40');
    svg1.setAttribute('viewBox', '0 0 80 40');
    viewport1.appendChild(svg1);
    block1.appendChild(viewport1);
    previewContainer.appendChild(block1);
    document.body.appendChild(previewContainer);

    // 2. Setup external container (e.g. split-view pane B) with its own SVG at data-block-index="0"
    const externalPane = document.createElement('div');
    externalPane.className = 'markdown-preview other-pane';
    const leakedBlock = document.createElement('div');
    leakedBlock.className = 'mermaid-container';
    leakedBlock.setAttribute('data-block-index', '0');
    const leakedSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    leakedSvg.setAttribute('width', '60');
    leakedSvg.setAttribute('height', '30');
    leakedBlock.appendChild(leakedSvg);
    externalPane.appendChild(leakedBlock);
    document.body.appendChild(externalPane);

    // 3. Generate PDF with previewContainer option
    const blob = await generatePdfBlob(twoBlockSource, { previewContainer });
    expect(blob).toBeInstanceOf(Blob);

    const rawBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = reject;
      reader.readAsArrayBuffer(blob);
    });
    const bytes = new Uint8Array(rawBuffer);
    const pdfStructure = new TextDecoder('latin1').decode(bytes);

    // Resources dictionary must contain /Im2 and NOT /Im1
    expect(pdfStructure).toContain('/XObject << /Im2');
    expect(pdfStructure).not.toContain('/Im1');

    // Extract compressed page stream and decompress with unzlibSync
    const streamStartMarker = 'stream\n';
    const streamEndMarker = '\nendstream';
    const startIdx = pdfStructure.indexOf(streamStartMarker) + streamStartMarker.length;
    const endIdx = pdfStructure.indexOf(streamEndMarker, startIdx);
    const compressedPageStream = bytes.subarray(startIdx, endIdx);
    const pageStreamText = new TextDecoder().decode(unzlibSync(compressedPageStream));

    // Block 0 source text was rendered as fallback codebox
    expect(pageStreamText).toContain('BROKEN_NODE');

    // Block 1 was rendered as /Im2 in the content stream
    expect(pageStreamText).toContain('/Im2');
  });

  it('PdfBinaryWriter correctly serializes images provided as a Map keyed by block-index', () => {
    const writer = new PdfBinaryWriter();
    const sampleImage: PdfDiagramImage = {
      width: 20,
      height: 10,
      rgbBytes: new Uint8Array(20 * 10 * 3),
    };

    const pages = [
      {
        geometry: { width: 595, height: 842, marginLeft: 40, marginRight: 40, marginTop: 40, marginBottom: 40 },
        streamCommands: 'q 1 0 0 1 40 400 cm /Im2 Do Q',
      },
    ];

    // Block 0 is missing, block 1 is present in the Map
    const diagramMap = new Map<number, PdfDiagramImage>([[1, sampleImage]]);
    const bytes = writer.serialize(pages, {}, diagramMap);
    const pdfString = Array.from(bytes, (b) => String.fromCharCode(b)).join('');

    // Must define /Im2 in XObject dictionary
    expect(pdfString).toContain('/XObject << /Im2');
    // Must NOT define /Im1
    expect(pdfString).not.toContain('/Im1');
  });
});
