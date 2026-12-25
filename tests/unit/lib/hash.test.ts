import { describe, it, expect } from 'vitest';
import { fnv1a, isDirty } from '@/lib/hash';

describe('hash lib', () => {
  it('computes deterministic FNV-1a 32-bit hex hash', () => {
    const hashEmpty = fnv1a('');
    expect(hashEmpty).toBe('811c9dc5');

    const hashHello = fnv1a('hello');
    expect(hashHello).toHaveLength(8);
    expect(hashHello).toBe(fnv1a('hello'));
    expect(hashHello).not.toBe(fnv1a('world'));
  });

  it('handles unicode characters consistently', () => {
    const hashUnicode = fnv1a('مرحبا بالعالم 🚀');
    expect(hashUnicode).toHaveLength(8);
    expect(hashUnicode).toBe(fnv1a('مرحبا بالعالم 🚀'));
  });

  it('determines dirty state accurately', () => {
    const content = 'console.log("hello");';
    const savedHash = fnv1a(content);

    // Matching hash => clean
    expect(isDirty(content, savedHash)).toBe(false);

    // Modified content => dirty
    expect(isDirty(content + '\n', savedHash)).toBe(true);

    // Undefined saved hash (legacy) => clean
    expect(isDirty(content, undefined)).toBe(false);
  });
});
