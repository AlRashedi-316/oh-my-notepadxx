import { describe, it, expect } from 'vitest';
// @ts-expect-error .mjs script module without declaration file
import { verifyPrecacheContent, findPrecacheDuplicates } from '../../../scripts/verify-precache.mjs';

describe('verify-precache logic', () => {
  it('detects duplicate URLs in workbox precache manifest entries', () => {
    const mockSw = `
      self.__WB_MANIFEST = [
        { revision: null, url:"favicon.ico" },
        { revision: "hash1", url:"favicon.ico" },
        { revision: "hash2", url:"assets/index.js" }
      ];
    `;
    const result = findPrecacheDuplicates(mockSw);
    expect(result.duplicates).toEqual([
      { url: 'favicon.ico', count: 2 }
    ]);
  });

  it('passes when all precached URLs are unique', () => {
    const mockSw = `
      self.__WB_MANIFEST = [
        { revision: null, url:"favicon.ico" },
        { revision: "hash1", url:"logo.svg" },
        { revision: "hash2", url:"assets/index.js" }
      ];
    `;
    const result = findPrecacheDuplicates(mockSw);
    expect(result.duplicates).toHaveLength(0);
    expect(result.total).toBe(3);
  });

  it('allows 566 or more unique precached URLs without failing', () => {
    const entries = Array.from(
      { length: 600 },
      (_, idx) => `{ revision: "hash${idx}", url:"assets/chunk-${idx}.js" }`
    ).join(',\n');
    const mockSw = `self.__WB_MANIFEST = [\n${entries}\n];`;
    const result = verifyPrecacheContent(mockSw);
    expect(result.duplicates).toHaveLength(0);
    expect(result.total).toBe(600);
  });
});
