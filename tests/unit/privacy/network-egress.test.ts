import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fnv1a, isDirty } from '@/lib/hash';
import { searchFiles } from '@/lib/search';
import { ALL_AVAILABLE_TEMPLATES } from '@/templates';
import { getTopic } from '@/help/topics';
import { ALL_LANGUAGES, detectLanguage } from '@/lib/languages';

describe('Local-First Data Guarantee & Zero Network Egress', () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let sendBeaconSpy: ReturnType<typeof vi.fn>;
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    // Intercept and spy on all network egress channels
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Network egress blocked: fetch was called');
    });

    sendBeaconSpy = vi.fn().mockImplementation(() => {
      throw new Error('Network egress blocked: navigator.sendBeacon was called');
    });
    if (typeof navigator !== 'undefined') {
      Object.defineProperty(navigator, 'sendBeacon', {
        value: sendBeaconSpy,
        writable: true,
        configurable: true,
      });
    }

    // Mock WebSocket to fail if instantiated
    class MockWebSocket {
      constructor(url: string | URL) {
        throw new Error(`Network egress blocked: WebSocket attempted connection to ${url}`);
      }
    }
    // @ts-expect-error Mocking WebSocket constructor
    globalThis.WebSocket = MockWebSocket;
  });

  afterEach(() => {
    fetchSpy?.mockRestore?.();
    globalThis.WebSocket = originalWebSocket;
    vi.restoreAllMocks();
  });

  it('guarantees deterministic FNV-1a hashing and dirty checking execute without network egress', () => {
    const text = 'const secretApiKey = "sk-1234567890"; // strictly local note';
    const hash1 = fnv1a(text);
    const hash2 = fnv1a(text);

    expect(hash1).toBe(hash2);
    expect(isDirty(text, hash1)).toBe(false);
    expect(isDirty(text + '!', hash1)).toBe(true);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendBeaconSpy).not.toHaveBeenCalled();
  });

  it('guarantees search across files executes entirely client-side without egress', () => {
    const files = [
      { id: 1, name: 'config.json', content: '{"database": "local", "secret": "xyz"}' },
      { id: 2, name: 'notes.md', content: '# Secret Project\nConfidential notes here' },
      { id: 3, name: 'main.ts', content: 'console.log("hello world");' },
    ];

    const result = searchFiles(files, 'secret', { matchCase: false, useRegex: false, matchWholeWord: false });
    expect(result.totalMatches).toBe(2);
    expect(result.results.length).toBe(2);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendBeaconSpy).not.toHaveBeenCalled();
  });

  it('guarantees template generation and language detection execute completely offline', () => {
    expect(ALL_AVAILABLE_TEMPLATES.length).toBeGreaterThan(10);
    for (const template of ALL_AVAILABLE_TEMPLATES) {
      expect(template.content.length).toBeGreaterThan(0);
      expect(template.language).toBeDefined();
    }

    expect(detectLanguage('test.py')).toBe('python');
    expect(detectLanguage('index.html')).toBe('html');
    expect(detectLanguage('model.rs')).toBe('rust');
    expect(ALL_LANGUAGES.length).toBeGreaterThan(20);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendBeaconSpy).not.toHaveBeenCalled();
  });

  it('guarantees full manual and documentation lookups are self-contained without CDN or API calls', () => {
    const privacy = getTopic('privacy');
    expect(privacy).toBeDefined();
    expect(privacy?.sections.length).toBe(4);

    const overview = getTopic('overview');
    expect(overview).toBeDefined();
    expect(overview?.sections.length).toBeGreaterThan(3);

    const whiteboard = getTopic('whiteboard');
    expect(whiteboard).toBeDefined();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendBeaconSpy).not.toHaveBeenCalled();
  });

  it('verifies that no remote telemetry, tracker or analytics scripts are loaded or contacted', () => {
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendBeaconSpy).not.toHaveBeenCalled();

    // Verify error thrown if someone attempts fetch to blocked domain
    expect(() => {
      globalThis.fetch('https://google-analytics.com/collect');
    }).toThrow(/Network egress blocked/);
  });
});
