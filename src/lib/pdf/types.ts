export type StandardFont = 'Helvetica' | 'Helvetica-Bold' | 'Courier' | 'Courier-Bold';

export interface PageGeometry {
  width: number;
  height: number;
  marginTop: number;
  marginBottom: number;
  marginLeft: number;
  marginRight: number;
}

export const PAGE_SIZES = {
  A4: { width: 595.28, height: 841.89 },
  Letter: { width: 612.0, height: 792.0 },
} as const;

export interface PdfDiagramImage {
  width: number;
  height: number;
  rgbBytes: Uint8Array;
}

export type DiagramImage = PdfDiagramImage;

export type PdfDiagramImages =
  | Map<number, DiagramImage | null | undefined>
  | Record<number, DiagramImage | null | undefined>
  | (DiagramImage | null | undefined)[];

export interface PdfExportOptions {
  pageSize?: 'A4' | 'Letter';
  orientation?: 'portrait' | 'landscape';
  geometry?: Partial<PageGeometry>;
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  fontSize?: number;
  codeFontSize?: number;
  lineHeight?: number;
  diagramImages?:
    | Map<number, DiagramImage | null | undefined>
    | Record<number, DiagramImage | null | undefined>
    | (DiagramImage | null | undefined)[];
  previewContainer?: HTMLElement | null;
}

export interface PdfMetadata {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: Date;
}

export interface PdfToken {
  text: string;
  font: StandardFont;
  size: number;
  color?: [number, number, number];
}

export interface PdfLine {
  tokens: PdfToken[];
  height: number;
  indent?: number;
  isCode?: boolean;
  background?: [number, number, number];
  isDivider?: boolean;
}
