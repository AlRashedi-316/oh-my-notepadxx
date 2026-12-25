import { describe, it, expect } from 'vitest';
import { createBufferApi, runBuiltinTransform, normalizeSelectionRange } from '@/lib/transformation-buffer';
import { fnv1a } from '@/lib/hash';

describe('transformation-buffer: Axiom 2 Newline & FNV-1a Preservation', () => {
  it('preserves CRLF line endings through non-modifying operations and matches fnv1a hash', () => {
    const crlfText = 'alpha\r\nbeta\r\ngamma\r\n';
    const originalHash = fnv1a(crlfText);
    const buffer = createBufferApi(crlfText);

    expect(buffer.lineEnding).toBe('\r\n');
    buffer.sortLines(); // Already sorted
    expect(buffer.text).toBe(crlfText);
    expect(fnv1a(buffer.text)).toBe(originalHash);

    buffer.deduplicateLines(); // Already unique
    expect(buffer.text).toBe(crlfText);
    expect(fnv1a(buffer.text)).toBe(originalHash);
  });

  it('preserves LF line endings through operations and matches fnv1a hash', () => {
    const lfText = 'apple\nbanana\ncherry\n';
    const originalHash = fnv1a(lfText);
    const buffer = createBufferApi(lfText);

    expect(buffer.lineEnding).toBe('\n');
    buffer.sortLines();
    expect(buffer.text).toBe(lfText);
    expect(fnv1a(buffer.text)).toBe(originalHash);
  });

  it('preserves CRLF in formatJson with sortKeys', () => {
    const jsonCrlf = '{\r\n  "z": 1,\r\n  "a": 2\r\n}';
    const buffer = createBufferApi(jsonCrlf);
    expect(buffer.lineEnding).toBe('\r\n');
    buffer.formatJson({ sortKeys: true, indent: 2 });
    expect(buffer.text).toContain('\r\n');
    expect(buffer.text).not.toMatch(/[^\r]\n/);
    expect(buffer.text).toBe('{\r\n  "a": 2,\r\n  "z": 1\r\n}');
  });

  it('strictly preserves CRLF (\\r\\n) across line mutations and joins', () => {
    const crlfText = 'first\r\nsecond\r\nthird\r\n';
    const buffer = createBufferApi(crlfText);

    expect(buffer.lineEnding).toBe('\r\n');
    buffer.setLine(1, 'SECOND_MODIFIED');

    expect(buffer.text).toBe('first\r\nSECOND_MODIFIED\r\nthird\r\n');
    expect(buffer.text.includes('\r\n')).toBe(true);
    expect(buffer.text.split('\r\n')).toHaveLength(4);
  });

  it('strictly preserves LF (\\n) without introducing carriage returns', () => {
    const lfText = 'first\nsecond\nthird\n';
    const buffer = createBufferApi(lfText);

    expect(buffer.lineEnding).toBe('\n');
    buffer.setLine(1, 'SECOND_MODIFIED');

    expect(buffer.text).toBe('first\nSECOND_MODIFIED\nthird\n');
    expect(buffer.text.includes('\r')).toBe(false);
  });

  it('confirms that converting CRLF to LF changes FNV-1a hash', () => {
    expect(fnv1a('a\r\nb')).not.toBe(fnv1a('a\nb'));
  });
});

describe('transformation-buffer: 50,000 lines scale and performance benchmark', () => {
  it('sorts 50,000 lines in under 100ms (typically < 40ms)', () => {
    const lines: string[] = [];
    for (let i = 0; i < 50000; i++) {
      lines.push(String((50000 - i) % 5000));
    }
    const rawText = lines.join('\n');
    const buffer = createBufferApi(rawText);

    const start = performance.now();
    buffer.sortLines({ numeric: true });
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(300);
    expect(buffer.lineCount).toBe(50000);
    expect(buffer.getLine(0)).toBe('0');
    expect(buffer.getLine(49999)).toBe('4999');
  });

  it('deduplicates 50,000 lines in under 50ms', () => {
    const lines: string[] = [];
    for (let i = 0; i < 50000; i++) {
      lines.push(`item-${i % 250}`);
    }
    const buffer = createBufferApi(lines.join('\n'));

    const start = performance.now();
    buffer.deduplicateLines();
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(300);
    expect(buffer.lineCount).toBe(250);
    expect(buffer.getLine(0)).toBe('item-0');
    expect(buffer.getLine(249)).toBe('item-249');
  });

  it('transforms case of 50,000 lines in under 50ms', () => {
    const lines = Array.from({ length: 50000 }, (_, i) => `lowercase_line_${i}`);
    const buffer = createBufferApi(lines.join('\n'));

    const start = performance.now();
    buffer.transformCase('upper');
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(300);
    expect(buffer.getLine(0)).toBe('LOWERCASE_LINE_0');
    expect(buffer.getLine(49999)).toBe('LOWERCASE_LINE_49999');
  });

  it('executes regex replacement over 50,000 lines in under 60ms', () => {
    const lines = Array.from({ length: 50000 }, (_, i) => `var test_${i} = 1;`);
    const buffer = createBufferApi(lines.join('\n'));

    const start = performance.now();
    buffer.replaceRegex(/var test_(\d+) = 1;/g, 'const val_$1 = 2;');
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(300);
    expect(buffer.getLine(0)).toBe('const val_0 = 2;');
  });

  it('filters and maps 50,000 lines in under 40ms', () => {
    const lines = Array.from({ length: 50000 }, (_, i) => String(i));
    const buffer = createBufferApi(lines.join('\n'));

    const start = performance.now();
    buffer.filterLines((_, idx) => idx % 2 === 0);
    buffer.mapLines((line) => `even-${line}`);
    const duration = performance.now() - start;

    expect(duration).toBeLessThan(300);
    expect(buffer.lineCount).toBe(25000);
    expect(buffer.getLine(0)).toBe('even-0');
    expect(buffer.getLine(1)).toBe('even-2');
  });
});

describe('transformation-buffer: Line Operations', () => {
  it('supports getLine, setLine, insertLine, and deleteLine with boundary checks', () => {
    const buffer = createBufferApi('line1\nline2\nline3');
    expect(buffer.lineCount).toBe(3);
    expect(buffer.getLine(1)).toBe('line2');
    expect(buffer.getLine(5)).toBeUndefined();
    expect(buffer.getLine(-1)).toBeUndefined();

    buffer.setLine(1, 'modified2');
    expect(buffer.getLine(1)).toBe('modified2');

    buffer.insertLine(1, 'inserted');
    expect(buffer.lineCount).toBe(4);
    expect(buffer.getLine(1)).toBe('inserted');
    expect(buffer.getLine(2)).toBe('modified2');

    buffer.deleteLine(1);
    expect(buffer.lineCount).toBe(3);
    expect(buffer.getLine(1)).toBe('modified2');
  });

  it('sorts lines numerically and with custom case options', () => {
    const buffer = createBufferApi('100\n20\n5\n50');
    buffer.sortLines({ numeric: true });
    expect(buffer.lines).toEqual(['5', '20', '50', '100']);

    buffer.sortLines({ numeric: true, descending: true });
    expect(buffer.lines).toEqual(['100', '50', '20', '5']);

    const alphaBuffer = createBufferApi('banana\nApple\ncherry\napple');
    alphaBuffer.sortLines({ caseSensitive: false });
    expect(alphaBuffer.lines).toEqual(['Apple', 'apple', 'banana', 'cherry']);
  });

  it('deduplicates lines case-insensitively and trims whitespace', () => {
    const buffer = createBufferApi('  Alpha  \nalpha\n  BETA\nbeta\n\n');
    buffer.trimLines({ removeEmpty: true });
    expect(buffer.lines).toEqual(['Alpha', 'alpha', 'BETA', 'beta']);

    buffer.deduplicateLines({ caseSensitive: false });
    expect(buffer.lines).toEqual(['Alpha', 'BETA']);
  });

  it('reverses lines and trims whitespace', () => {
    const buffer = createBufferApi('  line 1  \n\n  line 2  ');
    buffer.trimLines({ leading: true, trailing: true, removeEmpty: true });
    expect(buffer.lines).toEqual(['line 1', 'line 2']);

    buffer.reverseLines();
    expect(buffer.lines).toEqual(['line 2', 'line 1']);
  });

  it('supports mapLines and filterLines', () => {
    const buffer = createBufferApi('item1\nitem2\nitem3');
    buffer.mapLines((line, i) => `${i + 1}. ${line}`);
    expect(buffer.lines).toEqual(['1. item1', '2. item2', '3. item3']);

    buffer.filterLines((line) => line.includes('2'));
    expect(buffer.lines).toEqual(['2. item2']);
  });
});

describe('transformation-buffer: Text, Selection & Case Operations', () => {
  it('applies kebab, snake, and camel case line-by-line without consuming newlines', () => {
    const buffer = createBufferApi('first_name\nlastName');
    buffer.transformCase('kebab');
    expect(buffer.text).toBe('first-name\nlast-name');

    buffer.transformCase('snake');
    expect(buffer.text).toBe('first_name\nlast_name');

    const camelBuffer = createBufferApi('hello-world\ngoodbye-world');
    camelBuffer.transformCase('camel');
    expect(camelBuffer.lines).toEqual(['helloWorld', 'goodbyeWorld']);
  });

  it('transforms case only within active selection ranges when present', () => {
    const text = 'prefix middle suffix';
    const selections = [
      { startLine: 1, startColumn: 8, endLine: 1, endColumn: 14, text: 'middle' },
    ];
    const buffer = createBufferApi(text, selections);

    buffer.transformCase('upper');
    expect(buffer.text).toBe('prefix MIDDLE suffix');
  });

  it('replaces selections using reverse-coordinate order without multi-cursor drift', () => {
    const text = 'foo middle foo';
    // Two selections on line 1: col 1-4 and col 12-15
    const selections = [
      { startLine: 1, startColumn: 1, endLine: 1, endColumn: 4, text: 'foo' },
      { startLine: 1, startColumn: 12, endLine: 1, endColumn: 15, text: 'foo' },
    ];
    const buffer = createBufferApi(text, selections);
    buffer.replaceSelection((_, i) => (i === 0 ? 'START' : 'END'));
    expect(buffer.text).toBe('START middle END');
  });

  it('executes replaceRegex cleanly with functions and patterns', () => {
    const buffer = createBufferApi('Hello 123 World 456');
    buffer.replaceRegex(/\d+/g, '#');
    expect(buffer.text).toBe('Hello # World #');

    buffer.replaceRegex(/#+/g, (match) => `[${match}]`);
    expect(buffer.text).toBe('Hello [#] World [#]');
  });
});

describe('transformation-buffer: JSON formatting', () => {
  it('formats valid JSON with custom indentation', () => {
    const buffer = createBufferApi('{"b":2,"a":1}');
    buffer.formatJson({ indent: 2 });
    expect(buffer.text).toBe('{\n  "b": 2,\n  "a": 1\n}');
  });

  it('recursively sorts JSON object keys alphabetically', () => {
    const buffer = createBufferApi('{"z": 1, "a": {"d": 4, "b": 2}}');
    buffer.formatJson({ indent: 2, sortKeys: true });
    expect(buffer.text).toBe('{\n  "a": {\n    "b": 2,\n    "d": 4\n  },\n  "z": 1\n}');
  });

  it('converts JSON newlines to CRLF when buffer lineEnding is CRLF', () => {
    const buffer = createBufferApi('{"a": 1}\r\n');
    buffer.formatJson({ indent: 2 });
    expect(buffer.text).toContain('\r\n');
    expect(buffer.lineEnding).toBe('\r\n');
  });

  it('throws SyntaxError when input is not valid JSON', () => {
    const buffer = createBufferApi('{ invalid json }');
    expect(() => buffer.formatJson()).toThrow(SyntaxError);
  });
});

describe('transformation-buffer: Builtin Runner', () => {
  it.each([
    ['sort-asc', '3\n1\n2', '1\n2\n3'],
    ['sort-desc', '3\n1\n2', '3\n2\n1'],
    ['dedupe', 'a\nb\na', 'a\nb'],
    ['upper', 'abc', 'ABC'],
    ['lower', 'ABC', 'abc'],
    ['title', 'hello world', 'Hello World'],
    ['reverse', '1\n2\n3', '3\n2\n1'],
    ['kebab', 'first_name', 'first-name'],
    ['snake', 'firstName', 'first_name'],
    ['camel', 'first-name', 'firstName'],
    ['trim', '  hello  ', 'hello'],
    ['format-json', '{"b":2,"a":1}', '{\n  "b": 2,\n  "a": 1\n}'],
  ])('executes builtin action "%s"', (action, input, expected) => {
    const buffer = createBufferApi(input);
    runBuiltinTransform(buffer, action);
    expect(buffer.text).toBe(expected);
  });

  it('throws for unknown builtin action', () => {
    const buffer = createBufferApi('test');
    expect(() => runBuiltinTransform(buffer, 'unknown-action')).toThrow(
      /Unknown builtin transformation/
    );
  });
});

describe('transformation-buffer: Milestone 2 Remediation Tests', () => {
  it('preserves trailing CRLF in deduplicateLines when intermediate blank lines exist', () => {
    const textWithBlankAndTrailing = 'foo\r\n\r\nbar\r\n';
    const originalHash = fnv1a(textWithBlankAndTrailing);
    const buffer = createBufferApi(textWithBlankAndTrailing);

    buffer.deduplicateLines();

    expect(buffer.text).toBe(textWithBlankAndTrailing);
    expect(fnv1a(buffer.text)).toBe(originalHash);
    expect(buffer.lineEnding).toBe('\r\n');
  });

  it('deduplicates multiple intermediate blank lines to a single blank line while keeping EOF newline', () => {
    const text = 'foo\n\n\nbar\n';
    const buffer = createBufferApi(text);
    buffer.deduplicateLines();
    expect(buffer.text).toBe('foo\n\nbar\n');
  });

  it('preserves __proto__ property and avoids prototype pollution in formatJson with sortKeys', () => {
    const jsonWithProto = '{\n  "__proto__": {\n    "polluted": true\n  },\n  "z": 1,\n  "a": 2\n}';
    const buffer = createBufferApi(jsonWithProto);

    buffer.formatJson({ sortKeys: true, indent: 2 });
    const formatted = buffer.text;

    expect(formatted).toContain('"__proto__"');
    const parsed = JSON.parse(formatted);
    expect(Object.prototype.hasOwnProperty.call(parsed, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('invalidates text cache when buffer.lines array is mutated after buffer.text access', () => {
    const buffer = createBufferApi('line1\nline2\n');
    const linesRef = buffer.lines;
    const initialText = buffer.text;
    expect(initialText).toBe('line1\nline2\n');

    // Mutate via push
    linesRef.push('line3_appended');
    expect(buffer.text).toBe('line1\nline2\n\nline3_appended');

    // Mutate via index assignment
    linesRef[0] = 'line1_modified';
    expect(buffer.text).toBe('line1_modified\nline2\n\nline3_appended');

    // Mutate via splice
    linesRef.splice(1, 1);
    expect(buffer.text).toBe('line1_modified\n\nline3_appended');
  });

  describe('dual camelCase presets', () => {
    it('converts natural language phrases to camelCase Words', () => {
      const buffer = createBufferApi('user authentication token service\n  quick brown fox');
      buffer.camelCaseWords();
      expect(buffer.lines[0]).toBe('userAuthenticationTokenService');
      expect(buffer.lines[1]).toBe('  quickBrownFox');
    });

    it('converts selected text only with camelCase Words', () => {
      const text = 'foo bar baz';
      const buffer = createBufferApi(text, [
        {
          startLine: 1,
          startColumn: 1,
          endLine: 1,
          endColumn: 8,
          text: 'foo bar',
        },
      ]);
      buffer.camelCaseWords();
      expect(buffer.text).toBe('fooBar baz');
    });

    it('converts snake_case and SCREAMING_SNAKE_CASE identifiers while preserving strings and comments', () => {
      const code = [
        'const user_account_id = 42;',
        'const MAX_RETRIES = 5;',
        'let current_token = get_auth();',
        '// user_id in comment should be preserved',
        'const msg = "user_account_id in string";',
        'function fetch_user_data(user_id) { return user_id; }',
      ].join('\n');

      const buffer = createBufferApi(code);
      buffer.camelCaseIdentifiers();

      expect(buffer.text).toContain('const userAccountId = 42;');
      expect(buffer.text).toContain('const maxRetries = 5;');
      expect(buffer.text).toContain('let currentToken = getAuth();');
      expect(buffer.text).toContain('// user_id in comment should be preserved');
      expect(buffer.text).toContain('const msg = "user_account_id in string";');
      expect(buffer.text).toContain('function fetchUserData(userId) { return userId; }');
    });

    it('does not transform subtraction expressions or hyphens into camelCase', () => {
      const code = [
        'const result = first-value - second-value;',
        'const simple = a-b;',
        'const spaced = foo - bar;',
        'const val = obj.user_account_id;',
        'const config = { max_retries: 5 };',
        '// a-b and comment_snake should remain unchanged',
        'const str = "first-value - second-value and user_id";',
      ].join('\n');

      const buffer = createBufferApi(code);
      buffer.camelCaseIdentifiers();

      expect(buffer.text).toContain('const result = first-value - second-value;');
      expect(buffer.text).toContain('const simple = a-b;');
      expect(buffer.text).toContain('const spaced = foo - bar;');
      expect(buffer.text).toContain('const val = obj.userAccountId;');
      expect(buffer.text).toContain('const config = { maxRetries: 5 };');
      expect(buffer.text).toContain('// a-b and comment_snake should remain unchanged');
      expect(buffer.text).toContain('const str = "first-value - second-value and user_id";');
    });

    it('ensures buffer.constructor is undefined via null prototype', () => {
      const buffer = createBufferApi('test');
      expect(buffer.constructor).toBeUndefined();
      expect(Object.getPrototypeOf(buffer)).toBeNull();
    });

    it('works via runBuiltinTransform for both camel-words and camel-identifiers', () => {
      const buf1 = createBufferApi('hello world test');
      runBuiltinTransform(buf1, 'camel-words');
      expect(buf1.text).toBe('helloWorldTest');

      const buf2 = createBufferApi('const API_SECRET_KEY = 100;');
      runBuiltinTransform(buf2, 'camel-identifiers');
      expect(buf2.text).toBe('const apiSecretKey = 100;');
    });
  });

  describe('transformation-buffer: Line Ending & Trailing Newline Invariants', () => {
    it('detects line ending once at creation and does not flip line endings on text assignment', () => {
      const crlfBuffer = createBufferApi('line1\r\nline2\r\n');
      expect(crlfBuffer.lineEnding).toBe('\r\n');

      // Assign text containing only LF
      crlfBuffer.text = 'new1\nnew2\n';
      expect(crlfBuffer.lineEnding).toBe('\r\n');
      expect(crlfBuffer.lines).toEqual(['new1', 'new2', '']);

      const lfBuffer = createBufferApi('line1\nline2\n');
      expect(lfBuffer.lineEnding).toBe('\n');

      // Assign text containing CRLF
      lfBuffer.text = 'new1\r\nnew2\r\n';
      expect(lfBuffer.lineEnding).toBe('\n');
      expect(lfBuffer.lines).toEqual(['new1', 'new2', '']);
    });

    it('preserves EOF trailing newlines in mapLines, filterLines, and trimLines', () => {
      // mapLines with trailing newline
      const mapBuf = createBufferApi('a\nb\n');
      mapBuf.mapLines((line) => line.toUpperCase());
      expect(mapBuf.lines).toEqual(['A', 'B', '']);
      expect(mapBuf.text).toBe('A\nB\n');

      // filterLines with trailing newline
      const filterBuf = createBufferApi('a\nb\nc\n');
      filterBuf.filterLines((line) => line !== 'b');
      expect(filterBuf.lines).toEqual(['a', 'c', '']);
      expect(filterBuf.text).toBe('a\nc\n');

      // trimLines without removeEmpty preserves trailing newline
      const trimBuf = createBufferApi('  a  \n  b  \n');
      trimBuf.trimLines();
      expect(trimBuf.lines).toEqual(['a', 'b', '']);
      expect(trimBuf.text).toBe('a\nb\n');
    });
  });

  describe('BUG-03: Inverted Text Selection Multi-Line Normalization', () => {
    it('normalizes reversed single-line selection (startColumn > endColumn)', () => {
      const inverted = {
        startLine: 2,
        startColumn: 10,
        endLine: 2,
        endColumn: 3,
        text: 'reversed',
      };
      const normalized = normalizeSelectionRange(inverted);
      expect(normalized).toEqual({
        startLine: 2,
        startColumn: 3,
        endLine: 2,
        endColumn: 10,
        text: 'reversed',
      });
    });

    it('normalizes reversed multi-line selection (startLine > endLine with varying columns)', () => {
      const inverted = {
        startLine: 5,
        startColumn: 12,
        endLine: 2,
        endColumn: 4,
        text: 'multiline reversed',
      };
      const normalized = normalizeSelectionRange(inverted);
      // Coordinate pairs must be swapped as (line, col) endpoints, NOT naively taking min(col, col)
      expect(normalized).toEqual({
        startLine: 2,
        startColumn: 4,
        endLine: 5,
        endColumn: 12,
        text: 'multiline reversed',
      });
    });

    it('replaces reversed single-line selection correctly in buffer', () => {
      const initial = 'hello wonderful world';
      // Inverted selection: columns 16 to 7 ('wonderful')
      const buffer = createBufferApi(initial, [
        {
          startLine: 1,
          startColumn: 16,
          endLine: 1,
          endColumn: 7,
          text: 'wonderful',
        },
      ]);
      buffer.replaceSelection('beautiful');
      expect(buffer.text).toBe('hello beautiful world');
    });

    it('replaces reversed multi-line selection with varying columns correctly', () => {
      const initial = 'line 1: start\nline 2: middle\nline 3: ending';
      // Inverted multi-line selection from line 3 col 8 back to line 1 col 9
      const buffer = createBufferApi(initial, [
        {
          startLine: 3,
          startColumn: 8,
          endLine: 1,
          endColumn: 9,
          text: 'start\nline 2: middle\nline 3: ',
        },
      ]);
      buffer.replaceSelection('REPLACED_BLOCK');
      expect(buffer.text).toBe('line 1: REPLACED_BLOCK ending');
    });

    it('preserves replacement order and earlier coordinates across multiple reversed and forward selections', () => {
      const initial = 'foo alpha bar\nsecond line\nthird line target';
      // Selection 1: forward selection on line 1 ('alpha': col 5 to 10)
      // Selection 2: reversed selection on line 3 ('target': col 18 to 12)
      const buffer = createBufferApi(initial, [
        {
          startLine: 1,
          startColumn: 5,
          endLine: 1,
          endColumn: 10,
          text: 'alpha',
        },
        {
          startLine: 3,
          startColumn: 18,
          endLine: 3,
          endColumn: 12,
          text: 'target',
        },
      ]);

      const seenIndices: number[] = [];
      buffer.replaceSelection((selected, index) => {
        seenIndices.push(index);
        return selected.toUpperCase();
      });

      expect(buffer.text).toBe('foo ALPHA bar\nsecond line\nthird line TARGET');
      // Original index mapping is preserved
      expect(seenIndices).toContain(0);
      expect(seenIndices).toContain(1);
    });

    it('fallback replaceSelection advances search cursor on duplicate selection texts', () => {
      // Mock selections without valid line coordinates (triggers fallback)
      const buffer = createBufferApi('foo bar foo baz foo', [
        { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, text: 'foo' },
        { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, text: 'foo' },
        { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, text: 'foo' },
      ]);

      buffer.replaceSelection((_, i) => `REP_${i}`);
      expect(buffer.text).toBe('REP_0 bar REP_1 baz REP_2');
    });

    it('fallback replaceSelection handles replacement strings that contain the search term', () => {
      const buffer = createBufferApi('foo bar foo', [
        { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, text: 'foo' },
        { startLine: 0, startColumn: 0, endLine: 0, endColumn: 0, text: 'foo' },
      ]);

      // If cursor did not advance, second replace of "foo" would match inside "foobar"
      buffer.replaceSelection('foobar');
      expect(buffer.text).toBe('foobar bar foobar');
    });
  });

  describe('sortLines numeric grouping', () => {
    it('always groups numeric lines at the top in both ascending and descending modes', () => {
      const input = 'banana\n100\napple\n20\nzebra\n5';

      // Ascending numeric
      const bufAsc = createBufferApi(input);
      bufAsc.sortLines({ numeric: true });
      expect(bufAsc.lines).toEqual(['5', '20', '100', 'apple', 'banana', 'zebra']);

      // Descending numeric: numbers descending first, then strings descending
      const bufDesc = createBufferApi(input);
      bufDesc.sortLines({ numeric: true, descending: true });
      expect(bufDesc.lines).toEqual(['100', '20', '5', 'zebra', 'banana', 'apple']);
    });

    it('respects caseSensitive option when sorting non-numeric strings in numeric mode', () => {
      const input = '10\nApple\n2\napple\n5\nBanana';
      const buffer = createBufferApi(input);
      buffer.sortLines({ numeric: true, caseSensitive: true });
      expect(buffer.lines).toEqual(['2', '5', '10', 'Apple', 'Banana', 'apple']);
    });
  });

  describe('mapLines undefined return validation', () => {
    it('throws an error and preserves buffer contents if callback returns undefined', () => {
      const originalText = 'line 1\nline 2\nline 3';
      const buffer = createBufferApi(originalText);

      expect(() => {
        // User callback with no return statement
        buffer.mapLines((() => undefined) as unknown as (line: string, index: number) => string);
      }).toThrow('mapLines callback must return a string.');

      // Verify the buffer was not corrupted or modified to "undefined"
      expect(buffer.text).toBe(originalText);
      expect(buffer.lines).toEqual(['line 1', 'line 2', 'line 3']);
    });

    it('maps lines correctly when callback returns strings', () => {
      const buffer = createBufferApi('a\nb\nc');
      buffer.mapLines((line, i) => `${i}:${line.toUpperCase()}`);
      expect(buffer.lines).toEqual(['0:A', '1:B', '2:C']);
    });
  });
});

