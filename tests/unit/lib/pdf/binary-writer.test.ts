import { describe, it, expect } from 'vitest';
import { encodePdfStringBytes, escapePdfString, PdfBinaryWriter } from '@/lib/pdf/binary-writer';
import type { PageStreamContent } from '@/lib/pdf/binary-writer';

describe('PDF binary writer & WinAnsi encoding', () => {
  it('QA-11: escapePdfString transliterates bullet \\u2022 to WinAnsi bullet byte \\x95', () => {
    const text = '• First item • Second item';
    const escaped = escapePdfString(text);
    expect(escaped).toBe('\x95 First item \x95 Second item');
    expect(escaped).not.toContain('*');
    const encoded = encodePdfStringBytes(escaped);
    expect(encoded[0]).toBe(0x95);
  });
  it('escapePdfString strips ASCII control characters < 32', () => {
    expect(escapePdfString('ab\x00\x07\x0a\x0d\x1fcd')).toBe('abcd');
  });

  it('encodePdfStringBytes writes single byte values for characters <= 255', () => {
    // ASCII characters
    const ascii = 'Hello World!';
    const asciiBytes = encodePdfStringBytes(ascii);
    expect(asciiBytes.length).toBe(ascii.length);
    expect(asciiBytes[0]).toBe('H'.charCodeAt(0));

    // WinAnsi / Latin-1 characters (0xA0 .. 0xFF)
    // 'é' is 0xE9 (233), 'ñ' is 0xF1 (241), 'ü' is 0xFC (252)
    const latin1 = 'café español über';
    const latin1Bytes = encodePdfStringBytes(latin1);
    expect(latin1Bytes.length).toBe(latin1.length); // Single byte per character!
    expect(latin1Bytes[3]).toBe(0xE9); // 'é'
    expect(latin1Bytes[9]).toBe(0xF1); // 'ñ'
    expect(latin1Bytes[13]).toBe(0xFC); // 'ü'

    // TextEncoder in contrast produces multi-byte UTF-8 sequences (2 bytes for 'é')
    const utf8Bytes = new TextEncoder().encode(latin1);
    expect(utf8Bytes.length).toBeGreaterThan(latin1.length);
  });

  it('encodePdfStringBytes transliterates characters > 255 to ?', () => {
    const mixed = 'Code: 日本語';
    const bytes = encodePdfStringBytes(mixed);
    expect(bytes[6]).toBe(63); // '?'
    expect(bytes[7]).toBe(63); // '?'
    expect(bytes[8]).toBe(63); // '?'
  });

  it('PdfBinaryWriter formats CreationDate using UTC methods with trailing Z', () => {
    const writer = new PdfBinaryWriter();
    // Specific date: 2026-05-15 14:30:45 UTC
    const date = new Date(Date.UTC(2026, 4, 15, 14, 30, 45));

    const page: PageStreamContent = {
      geometry: { width: 595, height: 842, marginLeft: 40, marginRight: 40, marginTop: 40, marginBottom: 40 },
      streamCommands: 'BT /F1 12 Tf (Hello) Tj ET',
    };

    const pdfBytes = writer.serialize([page], {
      creationDate: date,
      title: 'Test Document',
    });

    const pdfString = Array.from(pdfBytes, (b) => String.fromCharCode(b)).join('');
    expect(pdfString).toContain('/CreationDate (D:20260515143045Z)');
  });

  it('PdfBinaryWriter outputs %PDF-1.4 header and binary comment marker', () => {
    const writer = new PdfBinaryWriter();
    const page: PageStreamContent = {
      geometry: { width: 595, height: 842, marginLeft: 40, marginRight: 40, marginTop: 40, marginBottom: 40 },
      streamCommands: 'BT /F1 12 Tf (Test) Tj ET',
    };

    const pdfBytes = writer.serialize([page]);
    expect(pdfBytes[0]).toBe(0x25); // '%'
    expect(pdfBytes[1]).toBe(0x50); // 'P'
    expect(pdfBytes[2]).toBe(0x44); // 'D'
    expect(pdfBytes[3]).toBe(0x46); // 'F'
    expect(pdfBytes[4]).toBe(0x2D); // '-'
    expect(pdfBytes[5]).toBe(0x31); // '1'
    expect(pdfBytes[6]).toBe(0x2E); // '.'
    expect(pdfBytes[7]).toBe(0x34); // '4'
    expect(pdfBytes[8]).toBe(0x0A); // '\n'

    // Binary comment characters >= 128
    expect(pdfBytes[9]).toBe(0x25); // '%'
    expect(pdfBytes[10]).toBe(0xE2);
    expect(pdfBytes[11]).toBe(0xE3);
    expect(pdfBytes[12]).toBe(0xCF);
    expect(pdfBytes[13]).toBe(0xD3);
  });
});
