import { describe, it, expect } from 'vitest';
import { searchFiles, matchesIncludePattern, type SearchableFile } from '@/lib/search';

describe('searchFiles engine', () => {
  const sampleFiles: SearchableFile[] = [
    {
      id: 1,
      name: 'main.ts',
      content: `import { hello } from './hello';\n\nconsole.log(hello());\n// hello world test`,
    },
    {
      id: 2,
      name: 'hello.ts',
      content: `export function hello(): string {\n  return "Hello, World!";\n}`,
    },
    {
      id: 3,
      name: 'README.md',
      content: `# Hello Project\n\nThis is a sample project for testing hello.\nCheck it out!`,
    },
    {
      id: 4,
      name: 'style.css',
      content: `body {\n  color: #333;\n  font-family: sans-serif;\n}`,
    },
  ];

  it('returns empty results for empty or whitespace query', () => {
    const res1 = searchFiles(sampleFiles, '');
    expect(res1.totalMatches).toBe(0);
    expect(res1.results).toEqual([]);

    const res2 = searchFiles(sampleFiles, '   ');
    expect(res2.totalMatches).toBe(0);
    expect(res2.results).toEqual([]);
  });

  it('performs case-insensitive search by default', () => {
    const res = searchFiles(sampleFiles, 'hello');
    expect(res.error).toBeUndefined();
    expect(res.totalMatches).toBe(8); // 4 in main.ts, 2 in hello.ts, 2 in README.md
    expect(res.fileCount).toBe(3);

    const mainResult = res.results.find((r) => r.fileName === 'main.ts');
    expect(mainResult).toBeDefined();
    expect(mainResult?.matches.length).toBe(4);
  });

  it('performs case-sensitive search when matchCase is true', () => {
    const res = searchFiles(sampleFiles, 'Hello', { matchCase: true });
    expect(res.totalMatches).toBe(2); // 1 in hello.ts ("Hello, World!"), 1 in README.md ("# Hello Project")
    expect(res.fileCount).toBe(2);
  });

  it('performs whole-word matching when matchWholeWord is true', () => {
    const filesWithWords: SearchableFile[] = [
      {
        id: 10,
        name: 'test.txt',
        content: 'cat concatenate catalog cat\nCAT dog',
      },
    ];

    const res = searchFiles(filesWithWords, 'cat', { matchWholeWord: true });
    expect(res.totalMatches).toBe(3); // line 1: first cat, last cat; line 2: CAT (case-insensitive)

    const resCase = searchFiles(filesWithWords, 'cat', { matchWholeWord: true, matchCase: true });
    expect(resCase.totalMatches).toBe(2); // line 1 only
  });

  it('performs whole-word matching on symbols and identifiers ($foo, c++, @tag)', () => {
    const filesWithSymbols: SearchableFile[] = [
      {
        id: 11,
        name: 'code.ts',
        content: 'const $state = 1;\nlet my$state = 2;\nreturn $state;\nconst lang = "c++";\nlang c++20;',
      },
    ];

    // Searching $state as whole word should match "$state" but NOT "my$state"
    const resDollar = searchFiles(filesWithSymbols, '$state', { matchWholeWord: true });
    expect(resDollar.totalMatches).toBe(2);

    // Searching c++ as whole word should match "c++" but NOT "c++20"
    const resCpp = searchFiles(filesWithSymbols, 'c++', { matchWholeWord: true });
    expect(resCpp.totalMatches).toBe(1);
  });

  it('performs whole-word matching on Unicode scripts: CJK, Arabic, Accented Latin, and symbol boundaries', () => {
    // CJK: 猫 in 猫猫 does NOT match (0 matches); 猫 in 一 只 猫 matches 1
    const cjkNoMatch = searchFiles([{ id: 50, name: 'cjk1.txt', content: '猫猫' }], '猫', { matchWholeWord: true });
    expect(cjkNoMatch.totalMatches).toBe(0);

    const cjkMatch = searchFiles([{ id: 51, name: 'cjk2.txt', content: '一 只 猫' }], '猫', { matchWholeWord: true });
    expect(cjkMatch.totalMatches).toBe(1);

    // Arabic: كتاب in كتابك does NOT match (0 matches); in قرأت كتاب مفيد matches 1
    const arabicNoMatch = searchFiles([{ id: 52, name: 'ar1.txt', content: 'كتابك' }], 'كتاب', { matchWholeWord: true });
    expect(arabicNoMatch.totalMatches).toBe(0);

    const arabicMatch = searchFiles([{ id: 53, name: 'ar2.txt', content: 'قرأت كتاب مفيد' }], 'كتاب', { matchWholeWord: true });
    expect(arabicMatch.totalMatches).toBe(1);

    // Accented Latin: caf in café does NOT match (0 matches); café in café café matches 2
    const cafNoMatch = searchFiles([{ id: 54, name: 'lat1.txt', content: 'café' }], 'caf', { matchWholeWord: true });
    expect(cafNoMatch.totalMatches).toBe(0);

    const cafeMatch = searchFiles([{ id: 55, name: 'lat2.txt', content: 'café café' }], 'café', { matchWholeWord: true });
    expect(cafeMatch.totalMatches).toBe(2);

    // Symbol boundaries: $var, c++
    const symbolFiles: SearchableFile[] = [
      { id: 56, name: 'sym.txt', content: 'const $var = 1;\nlet my$var = 2;\nreturn $var;\nconst lang = "c++";\nlang c++20;' },
    ];
    const varRes = searchFiles(symbolFiles, '$var', { matchWholeWord: true });
    expect(varRes.totalMatches).toBe(2);

    const cppRes = searchFiles(symbolFiles, 'c++', { matchWholeWord: true });
    expect(cppRes.totalMatches).toBe(1);
  });

  it('normalizes CRLF (\\r\\n) line endings without off-by-one column errors', () => {
    const crlfFiles: SearchableFile[] = [
      {
        id: 12,
        name: 'crlf.txt',
        content: 'line one\r\nline two TARGET\r\nline three\r\n',
      },
    ];

    const res = searchFiles(crlfFiles, 'TARGET');
    expect(res.totalMatches).toBe(1);
    const m = res.results[0].matches[0];
    expect(m.line).toBe(2);
    expect(m.column).toBe(10);
    expect(m.lineText).toBe('line two TARGET'); // Does NOT contain trailing \r
  });


  it('performs regex search when useRegex is true', () => {
    const res = searchFiles(sampleFiles, 'h[a-z]{4}', { useRegex: true });
    expect(res.totalMatches).toBe(8); // matches "hello" and "Hello"
  });

  it('safely handles invalid regex without throwing', () => {
    const res = searchFiles(sampleFiles, '[unclosed-bracket', { useRegex: true });
    expect(res.totalMatches).toBe(0);
    expect(res.fileCount).toBe(0);
    expect(res.error).toContain('Invalid regular expression');
  });

  it('safely handles zero-length match regex without infinite loops (a*, \\b, ^)', () => {
    const testFiles: SearchableFile[] = [
      { id: 20, name: 'loop.txt', content: 'aaaa\nbbbb' },
    ];

    // a* matches 0 characters at every position where 'a' isn't, but matches 'aaaa'
    const res1 = searchFiles(testFiles, 'a*', { useRegex: true });
    expect(res1.error).toBeUndefined();
    expect(res1.totalMatches).toBeGreaterThan(0);

    // \b is zero-length assertion
    const res2 = searchFiles(testFiles, '\\b', { useRegex: true });
    expect(res2.error).toBeUndefined();
    // 0-length matches are skipped from result list and lastIndex is advanced
    expect(res2.totalMatches).toBe(0);

    // ^ is zero-length assertion
    const res3 = searchFiles(testFiles, '^', { useRegex: true });
    expect(res3.error).toBeUndefined();
    expect(res3.totalMatches).toBe(0);
  });

  it('guards against excessively long query strings (ReDoS guard)', () => {
    const longQuery = 'a'.repeat(250);
    const res = searchFiles(sampleFiles, longQuery);
    expect(res.error).toContain('exceeds maximum length');
    expect(res.totalMatches).toBe(0);
  });

  it('filters files using includePattern (glob and extensions)', () => {
    // Only markdown files
    const mdRes = searchFiles(sampleFiles, 'hello', { includePattern: '*.md' });
    expect(mdRes.fileCount).toBe(1);
    expect(mdRes.results[0].fileName).toBe('README.md');

    // Extension shorthand ".ts"
    const tsRes = searchFiles(sampleFiles, 'hello', { includePattern: '.ts' });
    expect(tsRes.fileCount).toBe(2);

    // Comma separated multiple patterns
    const multiRes = searchFiles(sampleFiles, 'hello', { includePattern: '*.ts, *.md' });
    expect(multiRes.fileCount).toBe(3);

    // Non-matching filter
    const noRes = searchFiles(sampleFiles, 'hello', { includePattern: '*.json' });
    expect(noRes.fileCount).toBe(0);
  });

  it('extracts snippet windows and truncates long lines with ellipsis', () => {
    const longLine = 'prefix_' + 'a'.repeat(60) + 'TARGET' + 'b'.repeat(60) + '_suffix';
    const fileWithLongLine: SearchableFile[] = [
      { id: 30, name: 'long.txt', content: longLine },
    ];

    const res = searchFiles(fileWithLongLine, 'TARGET');
    expect(res.totalMatches).toBe(1);

    const match = res.results[0].matches[0];
    expect(match.matchText).toBe('TARGET');
    expect(match.previewBefore.startsWith('...')).toBe(true);
    expect(match.previewAfter.endsWith('...')).toBe(true);
    expect(match.line).toBe(1);
    expect(match.column).toBe(longLine.indexOf('TARGET') + 1);
  });

  it('correctly reports 1-based line and column coordinates', () => {
    const testFiles: SearchableFile[] = [
      { id: 40, name: 'coords.txt', content: 'first line\nsecond MATCH here\nthird line' },
    ];

    const res = searchFiles(testFiles, 'MATCH');
    expect(res.totalMatches).toBe(1);
    const m = res.results[0].matches[0];
    expect(m.line).toBe(2);
    expect(m.column).toBe(8); // "second " is 7 chars, MATCH starts at index 7 -> col 8
    expect(m.length).toBe(5);
  });

  it('QA-10: whole-word search with lookarounds matches accurately across Unicode and symbol boundaries', () => {
    const files: SearchableFile[] = [
      {
        id: 1,
        name: 'unicode.txt',
        content: 'résumé unrésumé résumé-cv\nαβγ αβγδε\n$price my$price',
      },
    ];

    const resResume = searchFiles(files, 'résumé', { matchWholeWord: true });
    expect(resResume.totalMatches).toBe(2); // 'résumé' and 'résumé' in 'résumé-cv'

    const resGreek = searchFiles(files, 'αβγ', { matchWholeWord: true });
    expect(resGreek.totalMatches).toBe(1); // 'αβγ' but not 'αβγδε'

    const resPrice = searchFiles(files, '$price', { matchWholeWord: true });
    expect(resPrice.totalMatches).toBe(1); // '$price' but not 'my$price'
  });

  it('QA-10: returns immediately with aborted: true when passed an already-aborted signal', () => {
    const controller = new AbortController();
    controller.abort();

    const res = searchFiles(sampleFiles, 'hello', { signal: controller.signal });
    expect(res.aborted).toBe(true);
    expect(res.error).toBe('Search aborted by user.');
    expect(res.totalMatches).toBe(0);
    expect(res.results).toEqual([]);
  });

  it('QA-10: active cancellation via AbortController aborts search mid-flight', () => {
    const controller = new AbortController();
    const manyFiles: SearchableFile[] = [];
    for (let i = 0; i < 50; i++) {
      manyFiles.push({
        id: i + 1,
        name: `file_${i + 1}.txt`,
        content: `hello world line 1\nhello world line 2\n`.repeat(50),
      });
    }

    let fileAccessCount = 0;
    const trackedFiles = manyFiles.map((f) => ({
      ...f,
      get content() {
        fileAccessCount++;
        if (fileAccessCount === 3) {
          controller.abort();
        }
        return f.content;
      },
    }));

    const res = searchFiles(trackedFiles, 'hello', { signal: controller.signal });
    expect(res.aborted).toBe(true);
    expect(res.error).toBe('Search aborted by user.');
    expect(fileAccessCount).toBeLessThan(manyFiles.length);
  });

  it('reports truncated: false when matches do not reach search limits', () => {
    const res = searchFiles(sampleFiles, 'hello');
    expect(res.totalMatches).toBe(8);
    expect(res.truncated).toBe(false);
  });

  it('reports truncated: true when total matches hit MAX_TOTAL_MATCHES (5000)', () => {
    const lines: string[] = [];
    for (let i = 0; i < 6000; i++) {
      lines.push(`match_${i}`);
    }
    const file: SearchableFile = {
      id: 100,
      name: 'large_matches.txt',
      content: lines.join('\n'),
    };

    const res = searchFiles([file], 'match');
    expect(res.totalMatches).toBe(5000);
    expect(res.truncated).toBe(true);
  });

  it('reports truncated: true when iterations exceed MAX_ITERATIONS_PER_FILE (10000)', () => {
    const file: SearchableFile = {
      id: 101,
      name: 'zero_length_iterations.txt',
      content: 'a'.repeat(10500),
    };

    // Regex with 0-length positive lookahead matches each index without adding to totalMatches
    const res = searchFiles([file], '(?=a)', { useRegex: true });
    expect(res.truncated).toBe(true);
    expect(res.totalMatches).toBe(0);
  });
});

describe('matchesIncludePattern helper', () => {
  it('matches wildcards and extensions correctly', () => {
    expect(matchesIncludePattern('foo.ts', '*.ts')).toBe(true);
    expect(matchesIncludePattern('foo.test.ts', '*.ts')).toBe(true);
    expect(matchesIncludePattern('foo.js', '*.ts')).toBe(false);
    expect(matchesIncludePattern('styles.css', '.css')).toBe(true);
    expect(matchesIncludePattern('README.md', 'README*')).toBe(true);
    expect(matchesIncludePattern('file.ts', '*.ts, *.tsx')).toBe(true);
    expect(matchesIncludePattern('file.tsx', '*.ts, *.tsx')).toBe(true);
    expect(matchesIncludePattern('file.py', '*.ts, *.tsx')).toBe(false);
  });

  it('matches everything if pattern is undefined or empty', () => {
    expect(matchesIncludePattern('anything.txt', undefined)).toBe(true);
    expect(matchesIncludePattern('anything.txt', '')).toBe(true);
    expect(matchesIncludePattern('anything.txt', '   ')).toBe(true);
  });
});
