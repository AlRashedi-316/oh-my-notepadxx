/**
 * Oh My NotepadXX — Pure multi-file search engine.
 */

export interface SearchOptions {
  matchCase?: boolean;        // Case-sensitive matching (default: false)
  matchWholeWord?: boolean;   // Whole-word matching via word boundaries (default: false)
  useRegex?: boolean;         // Regular expression evaluation (default: false)
  includePattern?: string;    // Glob/extension filter, e.g. "*.ts", "README*", ".md", comma-separated
  signal?: AbortSignal;
}

export interface SearchMatch {
  fileId: number;
  fileName: string;
  line: number;               // 1-based line index
  column: number;             // 1-based column index
  length: number;             // Length of matched span
  lineText: string;           // Full text of the line containing the match
  previewBefore: string;      // Truncated snippet preceding the match
  matchText: string;          // Exact matched string
  previewAfter: string;       // Truncated snippet succeeding the match
}

export interface FileSearchResult {
  fileId: number;
  fileName: string;
  matches: SearchMatch[];
}

export interface SearchResult {
  query: string;
  options: SearchOptions;
  totalMatches: number;
  fileCount: number;
  results: FileSearchResult[];
  error?: string;             // Error message on invalid regex or execution failure
  aborted?: boolean;
  truncated?: boolean;
  executionTimeMs: number;
}

export interface SearchableFile {
  id: number;
  name: string;
  content: string;
}

const MAX_QUERY_LENGTH = 200;
const MAX_TOTAL_MATCHES = 5000;
const MAX_ITERATIONS_PER_FILE = 10000;
const SNIPPET_CONTEXT_CHARS = 40;

/**
 * Escapes special regex characters.
 */
function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Converts a glob pattern (e.g. "*.ts", "test?.js", ".md") into a RegExp.
 */
function globToRegex(pattern: string): RegExp {
  const p = pattern.trim();
  if (p.startsWith('.') && !p.includes('*') && !p.includes('?')) {
    // Extension match like ".ts"
    return new RegExp(`${escapeRegex(p)}$`, 'i');
  }

  let regexStr = '^';
  for (let i = 0; i < p.length; i++) {
    const char = p[i];
    if (char === '*') {
      regexStr += '.*';
    } else if (char === '?') {
      regexStr += '.';
    } else {
      regexStr += escapeRegex(char);
    }
  }
  regexStr += '$';
  return new RegExp(regexStr, 'i');
}

/**
 * Checks whether a filename matches the includePattern filter.
 * Supports comma/space-separated patterns, e.g. "*.ts, *.md" or ".js".
 */
export function matchesIncludePattern(fileName: string, pattern?: string): boolean {
  if (!pattern || !pattern.trim()) {
    return true;
  }

  const rawPatterns = pattern
    .split(/[,;\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (rawPatterns.length === 0) {
    return true;
  }

  return rawPatterns.some((pat) => {
    try {
      const rx = globToRegex(pat);
      return rx.test(fileName);
    } catch {
      return fileName.toLowerCase().includes(pat.toLowerCase());
    }
  });
}

/**
 * Extracts a truncated snippet window around a match.
 */
function extractSnippet(
  lineText: string,
  matchIndex: number,
  matchLength: number
): { previewBefore: string; matchText: string; previewAfter: string } {
  const matchText = lineText.slice(matchIndex, matchIndex + matchLength);

  const beforeStart = Math.max(0, matchIndex - SNIPPET_CONTEXT_CHARS);
  let previewBefore = lineText.slice(beforeStart, matchIndex);
  if (beforeStart > 0) {
    previewBefore = '...' + previewBefore;
  }

  const afterEnd = Math.min(lineText.length, matchIndex + matchLength + SNIPPET_CONTEXT_CHARS);
  let previewAfter = lineText.slice(matchIndex + matchLength, afterEnd);
  if (afterEnd < lineText.length) {
    previewAfter = previewAfter + '...';
  }

  return { previewBefore, matchText, previewAfter };
}

/**
 * Pure search engine that searches across files.
 */
export function searchFiles(
  files: SearchableFile[],
  query: string,
  options: SearchOptions = {}
): SearchResult {
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const emptyResult = (error?: string): SearchResult => ({
    query,
    options,
    totalMatches: 0,
    fileCount: 0,
    results: [],
    error,
    aborted: Boolean(options.signal?.aborted),
    truncated: false,
    executionTimeMs: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime) * 100) / 100,
  });

  if (options.signal?.aborted) {
    return {
      ...emptyResult('Search aborted by user.'),
      aborted: true,
    };
  }

  if (!query || !query.trim()) {
    return emptyResult();
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return emptyResult(`Search query exceeds maximum length of ${MAX_QUERY_LENGTH} characters`);
  }

  const matchCase = Boolean(options.matchCase);
  const matchWholeWord = Boolean(options.matchWholeWord);
  const useRegex = Boolean(options.useRegex);
  const flags = matchCase ? 'gu' : 'giu';

  let regex: RegExp;
  try {
    let pattern = query;
    if (!useRegex) {
      pattern = escapeRegex(query);
    }

    if (matchWholeWord) {
      pattern = `(?<![\\p{L}\\p{N}_])(?:${pattern})(?![\\p{L}\\p{N}_])`;
    }

    regex = new RegExp(pattern, flags);
  } catch (err) {
    return emptyResult(`Invalid regular expression: ${(err as Error).message}`);
  }

  const results: FileSearchResult[] = [];
  let totalMatches = 0;
  let timedOut = false;
  let truncated = false;

  for (const file of files) {
    if (totalMatches >= MAX_TOTAL_MATCHES || timedOut || options.signal?.aborted) {
      if (totalMatches >= MAX_TOTAL_MATCHES) {
        truncated = true;
      }
      break;
    }

    // Check glob/extension filter
    if (options.includePattern && !matchesIncludePattern(file.name, options.includePattern)) {
      continue;
    }

    const lines = file.content.split('\n');
    const fileMatches: SearchMatch[] = [];
    let fileIterations = 0;

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      if (totalMatches >= MAX_TOTAL_MATCHES || options.signal?.aborted) {
        if (totalMatches >= MAX_TOTAL_MATCHES) {
          truncated = true;
        }
        break;
      }

      if (lineIndex % 500 === 0 && typeof performance !== 'undefined' && performance.now() - startTime > 1500) {
        timedOut = true;
        break;
      }

      // Normalize CRLF line endings to match Monaco editor coordinates
      const lineText = lines[lineIndex].replace(/\r$/, '');
      // Reset lastIndex for each line
      regex.lastIndex = 0;

      let match: RegExpExecArray | null;
      while ((match = regex.exec(lineText)) !== null) {
        if (options.signal?.aborted) {
          break;
        }

        fileIterations++;
        if (fileIterations > MAX_ITERATIONS_PER_FILE) {
          truncated = true;
          break;
        }

        const matchLength = match[0].length;
        const matchIndex = match.index;

        // Skip 0-length matches from being recorded as valid result highlights,
        // but ALWAYS advance regex.lastIndex to prevent infinite loops.
        if (matchLength === 0) {
          regex.lastIndex++;
          if (regex.lastIndex > lineText.length) {
            break;
          }
          continue;
        }

        const { previewBefore, matchText, previewAfter } = extractSnippet(
          lineText,
          matchIndex,
          matchLength
        );

        fileMatches.push({
          fileId: file.id,
          fileName: file.name,
          line: lineIndex + 1,
          column: matchIndex + 1,
          length: matchLength,
          lineText,
          previewBefore,
          matchText,
          previewAfter,
        });

        totalMatches++;
        if (totalMatches >= MAX_TOTAL_MATCHES) {
          truncated = true;
          break;
        }

        // Additional safeguard for engines where regex.lastIndex did not advance
        if (regex.lastIndex === matchIndex) {
          regex.lastIndex++;
        }
      }

      if (fileIterations > MAX_ITERATIONS_PER_FILE) {
        truncated = true;
        break;
      }
    }

    if (fileMatches.length > 0) {
      results.push({
        fileId: file.id,
        fileName: file.name,
        matches: fileMatches,
      });
    }
  }

  const endTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const executionTimeMs = Math.round((endTime - startTime) * 100) / 100;
  const aborted = Boolean(options.signal?.aborted);

  return {
    query,
    options,
    totalMatches,
    fileCount: results.length,
    results,
    error: timedOut
      ? 'Search timed out after 1500ms. Consider refining your query.'
      : aborted
      ? 'Search aborted by user.'
      : undefined,
    aborted,
    truncated,
    executionTimeMs,
  };
}
