/**
 * Oh My NotepadXX — Buffer API & Built-in Text Transformations
 *
 * Provides a high-performance, deterministic text and line manipulation API
 * for Web Worker scripting and toolbar batch transformations.
 *
 * Architectural Invariants:
 * - Axiom 2: Strict line ending preservation ('\r\n' vs '\n') protecting FNV-1a dirty state hashing.
 * - Sub-50ms execution on 50,000 lines buffers.
 * - Reverse-coordinate multi-selection replacement.
 */

/* ========================================================================== */
/* 1. Types & Interfaces                                                      */
/* ========================================================================== */

export interface SelectionRange {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
}

/**
 * Normalizes a selection range so that start precedes end in document order.
 * If startLine > endLine or (startLine === endLine && startColumn > endColumn):
 * - True start endpoint is (endLine, endColumn)
 * - True end endpoint is (startLine, startColumn)
 * Preserves the exact (line, column) coordinate pairing without conflating columns across lines.
 */
export function normalizeSelectionRange(range: SelectionRange): SelectionRange {
  const isInverted =
    range.startLine > range.endLine ||
    (range.startLine === range.endLine && range.startColumn > range.endColumn);

  if (!isInverted) {
    return { ...range };
  }

  return {
    ...range,
    startLine: range.endLine,
    startColumn: range.endColumn,
    endLine: range.startLine,
    endColumn: range.startColumn,
  };
}

export type CaseTransformType = 'upper' | 'lower' | 'title' | 'camel' | 'kebab' | 'snake';

export interface SortLinesOptions {
  descending?: boolean;
  caseSensitive?: boolean;
  numeric?: boolean;
}

export interface DeduplicateLinesOptions {
  caseSensitive?: boolean;
}

export interface TrimLinesOptions {
  leading?: boolean;
  trailing?: boolean;
  removeEmpty?: boolean;
}

export interface FormatJsonOptions {
  indent?: number | string;
  sortKeys?: boolean;
}

export interface BufferApi {
  text: string;
  lines: string[];
  readonly lineEnding: '\r\n' | '\n';
  readonly lineCount: number;
  readonly selections: SelectionRange[];
  getLine(index: number): string | undefined;
  setLine(index: number, line: string): void;
  insertLine(index: number, line: string): void;
  deleteLine(index: number): void;
  sortLines(options?: SortLinesOptions): void;
  deduplicateLines(options?: DeduplicateLinesOptions): void;
  reverseLines(): void;
  trimLines(options?: TrimLinesOptions): void;
  mapLines(fn: (line: string, index: number) => string): void;
  filterLines(predicate: (line: string, index: number) => boolean): void;
  transformCase(type: CaseTransformType): void;
  replaceRegex(
    pattern: string | RegExp,
    replacement: string | ((substring: string, ...args: unknown[]) => string),
    flags?: string
  ): void;
  formatJson(options?: FormatJsonOptions): void;
  getSelectedText(): string[];
  replaceSelection(replacement: string | ((selected: string, index: number) => string)): void;
  camelCaseWords(): void;
  camelCaseIdentifiers(): void;
}

/* ========================================================================== */
/* 2. Helper Functions                                                        */
/* ========================================================================== */

/**
 * Converts a string to the designated casing without replacing line break characters.
 */
export function convertCase(str: string, type: CaseTransformType): string {
  switch (type) {
    case 'upper':
      return str.toUpperCase();
    case 'lower':
      return str.toLowerCase();
    case 'title':
      return str.replace(/\b[a-zA-Z]/g, (c) => c.toUpperCase());
    case 'camel':
      return str
        .replace(/[-_\s]+([a-zA-Z0-9])/g, (_, c) => (c ? c.toUpperCase() : ''))
        .replace(/^[A-Z]/, (c) => c.toLowerCase());
    case 'kebab':
      return str
        .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
        .replace(/[\s_]+/g, '-')
        .toLowerCase();
    case 'snake':
      return str
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/[\s-]+/g, '_')
        .toLowerCase();
  }
}

/**
 * Natural language transformation converting whitespace/punctuation-separated words to camelCase.
 * Example: "user authentication token service" -> "userAuthenticationTokenService"
 * Example: "quick brown fox" -> "quickBrownFox"
 */
export function convertCamelCaseWords(str: string): string {
  const words = str.trim().split(/[\s_-]+/).filter(Boolean);
  if (words.length === 0) return str;
  return (
    words[0].toLowerCase() +
    words
      .slice(1)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('')
  );
}

/**
 * Normalizes an individual programming identifier (snake_case, SCREAMING_SNAKE_CASE)
 * to camelCase while preserving leading/trailing underscores.
 * Example: "user_account_id" -> "userAccountId"
 * Example: "MAX_RETRIES" -> "maxRetries"
 */
export function convertCamelCaseIdentifier(ident: string): string {
  if (!ident.includes('_')) return ident;
  const leading = ident.match(/^_+/)?.[0] || '';
  const trailing = ident.match(/_+$/)?.[0] || '';
  const core = ident.slice(leading.length, ident.length - (trailing ? trailing.length : 0));
  if (!core) return ident;

  const parts = core.split(/_+/).filter(Boolean);
  if (parts.length <= 1) return ident;

  return (
    leading +
    parts[0].toLowerCase() +
    parts
      .slice(1)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join('') +
    trailing
  );
}

/**
 * Code-aware transformation refactoring variable and function declarations to camelCase
 * while preserving string literals, comments, syntax punctuation, and language keywords.
 */
export function convertCamelCaseIdentifiersInCode(code: string): string {
  const regex = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\/.*|\/\*[\s\S]*?\*\/)|(\b[a-zA-Z_$][a-zA-Z0-9_$]*\b)/g;
  return code.replace(regex, (_match, literalOrComment, ident) => {
    if (literalOrComment) return literalOrComment;
    return convertCamelCaseIdentifier(ident);
  });
}

/**
 * Deeply sorts object keys alphabetically while preserving array structures.
 */
function sortObjectKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeys);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(obj).sort()) {
      Object.defineProperty(sorted, key, {
        value: sortObjectKeys(obj[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return sorted;
  }
  return value;
}

interface DecoratedLine {
  raw: string;
  norm: string;
  num: number;
  isNum: boolean;
}

/* ========================================================================== */
/* 3. Buffer API Factory Implementation                                       */
/* ========================================================================== */

export function createBufferApi(
  initialText: string,
  initialSelections: SelectionRange[] = []
): BufferApi {
  // Detect original line ending for strict Axiom 2 newline preservation
  const detectedLineEnding: '\r\n' | '\n' = initialText.includes('\r\n') ? '\r\n' : '\n';
  let _text: string = initialText;
  let _lines: string[] = initialText.split(/\r?\n/);
  let _textDirty = false;
  const selections: SelectionRange[] = initialSelections.map(normalizeSelectionRange);

  const createLinesProxy = (target: string[]): string[] => {
    return new Proxy(target, {
      set(tgt, prop, val, receiver) {
        const result = Reflect.set(tgt, prop, val, receiver);
        _textDirty = true;
        return result;
      },
      deleteProperty(tgt, prop) {
        const result = Reflect.deleteProperty(tgt, prop);
        _textDirty = true;
        return result;
      },
    });
  };

  let _linesProxy = createLinesProxy(_lines);

  const updateLines = (newLines: string[]): void => {
    _lines = newLines;
    _linesProxy = createLinesProxy(_lines);
    _textDirty = true;
  };

  const ensureLinesUpdated = () => {
    if (_textDirty) {
      _text = _lines.join(detectedLineEnding);
      _textDirty = false;
    }
  };

  const buffer: BufferApi = {
    get text(): string {
      ensureLinesUpdated();
      return _text;
    },
    set text(val: string) {
      _text = val;
      _lines = val.split(/\r?\n/);
      _linesProxy = createLinesProxy(_lines);
      _textDirty = false;
    },

    get lines(): string[] {
      return _linesProxy;
    },
    set lines(val: string[]) {
      const nextLines = Array.isArray(val) ? [...val] : [''];
      if (nextLines.length === 0) nextLines.push('');
      updateLines(nextLines);
    },

    get lineEnding(): '\r\n' | '\n' {
      return detectedLineEnding;
    },

    get lineCount(): number {
      return _lines.length;
    },

    get selections(): SelectionRange[] {
      return selections;
    },

    getLine(index: number): string | undefined {
      if (index >= 0 && index < _lines.length) {
        return _lines[index];
      }
      return undefined;
    },

    setLine(index: number, line: string): void {
      if (index >= 0 && index < _lines.length) {
        _lines[index] = String(line);
        _textDirty = true;
      }
    },

    insertLine(index: number, line: string): void {
      const clamped = Math.max(0, Math.min(index, _lines.length));
      _lines.splice(clamped, 0, String(line));
      _textDirty = true;
    },

    deleteLine(index: number): void {
      if (index >= 0 && index < _lines.length) {
        _lines.splice(index, 1);
        if (_lines.length === 0) {
          _lines.push('');
        }
        _textDirty = true;
      }
    },

    sortLines(options: SortLinesOptions = {}): void {
      const { descending = false, caseSensitive = true, numeric = false } = options;
      const hasTrailingNewline = _lines.length > 1 && _lines[_lines.length - 1] === '';
      const linesToSort = hasTrailingNewline ? _lines.slice(0, -1) : [..._lines];
      const len = linesToSort.length;

      // Fast Path 1: Standard case-sensitive alphabetical sort (zero allocations)
      if (!numeric && caseSensitive) {
        linesToSort.sort((a, b) => {
          const cmp = a < b ? -1 : a > b ? 1 : 0;
          return descending ? -cmp : cmp;
        });
        updateLines(hasTrailingNewline ? [...linesToSort, ''] : linesToSort);
        return;
      }

      // Fast Path 2: Schwartzian Transform (Decorate - Sort - Undecorate)
      // Step 1: Decorate once in O(N)
      const decorated: DecoratedLine[] = new Array(len);
      for (let i = 0; i < len; i++) {
        const raw = linesToSort[i];
        const norm = caseSensitive ? raw : raw.toLowerCase();
        let num = 0;
        let isNum = false;
        if (numeric) {
          const trimmed = raw.trim();
          if (trimmed !== '') {
            const parsed = Number(trimmed);
            if (!Number.isNaN(parsed)) {
              num = parsed;
              isNum = true;
            }
          }
        }
        decorated[i] = { raw, norm, num, isNum };
      }

      // Step 2: Sort using pre-selected comparator (eliminates branching in O(N log N) loop)
      if (numeric) {
        if (descending) {
          decorated.sort((a, b) => {
            if (a.isNum !== b.isNum) return a.isNum ? -1 : 1;
            if (a.isNum) return b.num - a.num;
            return a.norm > b.norm ? -1 : a.norm < b.norm ? 1 : 0;
          });
        } else {
          decorated.sort((a, b) => {
            if (a.isNum !== b.isNum) return a.isNum ? -1 : 1;
            if (a.isNum) return a.num - b.num;
            return a.norm < b.norm ? -1 : a.norm > b.norm ? 1 : 0;
          });
        }
      } else {
        // Case-insensitive alphabetical sort
        if (descending) {
          decorated.sort((a, b) => (a.norm > b.norm ? -1 : a.norm < b.norm ? 1 : 0));
        } else {
          decorated.sort((a, b) => (a.norm < b.norm ? -1 : a.norm > b.norm ? 1 : 0));
        }
      }

      // Step 3: Undecorate in O(N)
      const sortedLines: string[] = new Array(len);
      for (let i = 0; i < len; i++) {
        sortedLines[i] = decorated[i].raw;
      }

      updateLines(hasTrailingNewline ? [...sortedLines, ''] : sortedLines);
    },

    deduplicateLines(options: DeduplicateLinesOptions = {}): void {
      const { caseSensitive = true } = options;
      const hasTrailingNewline = _lines.length > 1 && _lines[_lines.length - 1] === '';
      const linesToDedupe = hasTrailingNewline ? _lines.slice(0, -1) : _lines;

      const seen = new Set<string>();
      const result: string[] = [];
      for (const line of linesToDedupe) {
        const key = caseSensitive ? line : line.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          result.push(line);
        }
      }
      const deduped = result.length > 0 ? result : [''];
      updateLines(hasTrailingNewline ? [...deduped, ''] : deduped);
    },

    reverseLines(): void {
      const hasTrailingNewline = _lines.length > 1 && _lines[_lines.length - 1] === '';
      if (hasTrailingNewline) {
        const contentLines = _lines.slice(0, -1);
        contentLines.reverse();
        updateLines([...contentLines, '']);
      } else {
        const copy = [..._lines];
        copy.reverse();
        updateLines(copy);
      }
    },

    trimLines(options: TrimLinesOptions = {}): void {
      const { leading = true, trailing = true, removeEmpty = false } = options;
      const hasTrailingNewline = !removeEmpty && _lines.length > 1 && _lines[_lines.length - 1] === '';
      const linesToTrim = hasTrailingNewline ? _lines.slice(0, -1) : _lines;

      let result = linesToTrim.map((line) => {
        let res = line;
        if (leading) res = res.replace(/^\s+/, '');
        if (trailing) res = res.replace(/\s+$/, '');
        return res;
      });
      if (removeEmpty) {
        result = result.filter((line) => line.length > 0);
      }
      const trimmed = result.length > 0 ? result : [''];
      updateLines(hasTrailingNewline ? [...trimmed, ''] : trimmed);
    },

    mapLines(fn: (line: string, index: number) => string): void {
      const hasTrailingNewline = _lines.length > 1 && _lines[_lines.length - 1] === '';
      const linesToMap = hasTrailingNewline ? _lines.slice(0, -1) : _lines;
      const mapped = linesToMap.map((line, index) => {
        const result = fn(line, index);
        if (result === undefined) {
          throw new Error('mapLines callback must return a string.');
        }
        return result;
      });
      updateLines(hasTrailingNewline ? [...mapped, ''] : mapped);
    },

    filterLines(predicate: (line: string, index: number) => boolean): void {
      const hasTrailingNewline = _lines.length > 1 && _lines[_lines.length - 1] === '';
      const linesToFilter = hasTrailingNewline ? _lines.slice(0, -1) : _lines;
      const filtered = linesToFilter.filter(predicate);
      const result = filtered.length > 0 ? filtered : [''];
      updateLines(hasTrailingNewline ? [...result, ''] : result);
    },

    transformCase(type: CaseTransformType): void {
      if (selections.length > 0 && selections.some((s) => s.text.length > 0)) {
        buffer.replaceSelection((selected) => {
          return selected
            .split(/\r?\n/)
            .map((line) => convertCase(line, type))
            .join(detectedLineEnding);
        });
      } else {
        // Transform line-by-line so kebab/snake whitespace replacements do not consume newlines
        updateLines(_lines.map((line) => convertCase(line, type)));
      }
    },

    replaceRegex(
      pattern: string | RegExp,
      replacement: string | ((substring: string, ...args: unknown[]) => string),
      flags = 'g'
    ): void {
      ensureLinesUpdated();
      const re = typeof pattern === 'string' ? new RegExp(pattern, flags) : pattern;
      _text = _text.replace(re, replacement as never);
      updateLines(_text.split(/\r?\n/));
      _textDirty = false;
    },

    formatJson(options: FormatJsonOptions = {}): void {
      ensureLinesUpdated();
      const { indent = 2, sortKeys = false } = options;
      const parsed: unknown = JSON.parse(_text);
      const target = sortKeys ? sortObjectKeys(parsed) : parsed;
      let formatted = JSON.stringify(target, null, indent);
      if (detectedLineEnding === '\r\n') {
        formatted = formatted.replace(/\r?\n/g, '\r\n');
      }
      _text = formatted;
      updateLines(_text.split(detectedLineEnding));
      _textDirty = false;
    },

    getSelectedText(): string[] {
      return selections.map((s) => s.text);
    },

    replaceSelection(
      replacement: string | ((selected: string, index: number) => string)
    ): void {
      if (selections.length === 0) return;

      // Check if coordinate-based replacement is possible (1-based Monaco coordinates)
      const hasCoordinates = selections.every(
        (s) => s.startLine > 0 && s.startColumn > 0 && s.endLine > 0 && s.endColumn > 0
      );

      if (hasCoordinates) {
        // Sort in reverse document order (bottom-to-top, right-to-left) to preserve earlier coordinates
        const indexedSelections = selections
          .map((s, idx) => ({ ...normalizeSelectionRange(s), originalIndex: idx }))
          .sort((a, b) => {
            if (a.startLine !== b.startLine) return b.startLine - a.startLine;
            return b.startColumn - a.startColumn;
          });

        for (const sel of indexedSelections) {
          const rep =
            typeof replacement === 'function'
              ? replacement(sel.text, sel.originalIndex)
              : replacement;

          const startLineIdx = sel.startLine - 1;
          const endLineIdx = sel.endLine - 1;

          if (startLineIdx >= 0 && endLineIdx < _lines.length) {
            const startColIdx = sel.startColumn - 1;
            const endColIdx = sel.endColumn - 1;

            if (startLineIdx === endLineIdx) {
              const line = _lines[startLineIdx];
              const before = line.slice(0, startColIdx);
              const after = line.slice(endColIdx);
              const repLines = rep.split(/\r?\n/);

              if (repLines.length === 1) {
                _lines[startLineIdx] = before + repLines[0] + after;
              } else {
                repLines[0] = before + repLines[0];
                repLines[repLines.length - 1] = repLines[repLines.length - 1] + after;
                _lines.splice(startLineIdx, 1, ...repLines);
              }
            } else {
              const startLine = _lines[startLineIdx];
              const endLine = _lines[endLineIdx];
              const before = startLine.slice(0, startColIdx);
              const after = endLine.slice(endColIdx);
              const repLines = rep.split(/\r?\n/);

              repLines[0] = before + repLines[0];
              repLines[repLines.length - 1] = repLines[repLines.length - 1] + after;
              _lines.splice(startLineIdx, endLineIdx - startLineIdx + 1, ...repLines);
            }
          }
        }
        _textDirty = true;
      } else {
        // Fallback for mock environments without line coordinates
        ensureLinesUpdated();
        let updated = _text;
        let fromIndex = 0;
        for (let i = 0; i < selections.length; i++) {
          const sel = selections[i];
          const rep = typeof replacement === 'function' ? replacement(sel.text, i) : replacement;
          if (sel.text) {
            const idx = updated.indexOf(sel.text, fromIndex);
            if (idx !== -1) {
              const repStr = typeof rep === 'string' ? rep : String(rep);
              updated = updated.slice(0, idx) + repStr + updated.slice(idx + sel.text.length);
              fromIndex = idx + repStr.length;
            }
          }
        }
        buffer.text = updated;
      }
    },
    camelCaseWords() {
      if (selections.length > 0 && selections.some((s) => s.text)) {
        buffer.replaceSelection((sel) => convertCamelCaseWords(sel));
      } else {
        buffer.lines = buffer.lines.map((line) => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          const indent = line.match(/^\s*/)?.[0] || '';
          return indent + convertCamelCaseWords(trimmed);
        });
      }
    },
    camelCaseIdentifiers() {
      if (selections.length > 0 && selections.some((s) => s.text)) {
        buffer.replaceSelection((sel) => convertCamelCaseIdentifiersInCode(sel));
      } else {
        buffer.text = convertCamelCaseIdentifiersInCode(buffer.text);
      }
    },
  };

  Object.setPrototypeOf(buffer, null);
  return buffer;
}

/* ========================================================================== */
/* 4. Built-in Transform Runner                                               */
/* ========================================================================== */

export function runBuiltinTransform(
  buffer: BufferApi,
  action: string,
  options?: Record<string, unknown>
): void {
  switch (action) {
    case 'sort-asc':
      buffer.sortLines({ descending: false, ...options });
      break;
    case 'sort-desc':
      buffer.sortLines({ descending: true, ...options });
      break;
    case 'dedupe':
      buffer.deduplicateLines(options);
      break;
    case 'format-json':
      buffer.formatJson(options);
      break;
    case 'upper':
      buffer.transformCase('upper');
      break;
    case 'lower':
      buffer.transformCase('lower');
      break;
    case 'title':
      buffer.transformCase('title');
      break;
    case 'camel':
      buffer.transformCase('camel');
      break;
    case 'camel-words':
    case 'camelCase Words':
      buffer.camelCaseWords();
      break;
    case 'camel-identifiers':
    case 'camelCase Identifiers':
      buffer.camelCaseIdentifiers();
      break;
    case 'kebab':
      buffer.transformCase('kebab');
      break;
    case 'snake':
      buffer.transformCase('snake');
      break;
    case 'trim':
      buffer.trimLines(options);
      break;
    case 'reverse':
      buffer.reverseLines();
      break;
    default:
      throw new Error(`Unknown builtin transformation: "${action}".`);
  }
}
