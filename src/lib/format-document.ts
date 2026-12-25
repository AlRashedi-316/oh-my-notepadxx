import type * as monacoType from 'monaco-editor';
import { toast } from 'sonner';
import { detectLanguageFromContent, languageLabel } from './languages';

export type FormatStatus = 'formatted' | 'unchanged' | 'empty' | 'unsupported' | 'error';

export interface FormatDocumentOptions {
  content: string;
  language: string;
  editor?: monacoType.editor.IStandaloneCodeEditor | null;
  onUpdateContent: (nextContent: string) => void;
  onSwitchLanguage?: (nextLanguage: string) => void | Promise<void>;
}

export interface FormatDocumentResult {
  status: FormatStatus;
  language: string;
  content?: string;
  error?: string;
}

type FormatOutcome = { ok: true; formatted: string } | { ok: false; error: string };

const BRACKET_PAIRS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSING_TO_OPENING: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

const VOID_HTML_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

const RAW_HTML_ELEMENTS = new Set(['script', 'style', 'pre', 'textarea']);

const INLINE_HTML_TAGS = new Set([
  'a',
  'abbr',
  'b',
  'bdi',
  'bdo',
  'br',
  'cite',
  'code',
  'data',
  'del',
  'dfn',
  'em',
  'i',
  'ins',
  'kbd',
  'label',
  'mark',
  'q',
  's',
  'samp',
  'small',
  'span',
  'strong',
  'sub',
  'sup',
  'time',
  'u',
  'var',
  'wbr',
]);

// ============================================================================
// JavaScript / TypeScript deterministic formatter & syntax validator
// ============================================================================

type JsTokenKind = 'ws' | 'comment' | 'string' | 'template' | 'regex' | 'ident' | 'op' | 'punct';

interface JsToken {
  kind: JsTokenKind;
  value: string;
  isGenericAngle?: boolean;
  isTagOp?: boolean;
  isJsxTagOpen?: boolean;
  isJsxTagClose?: boolean;
  isMemberName?: boolean;
  isPostfixBang?: boolean;
  isJsxText?: boolean;
  isJsxExprBrace?: boolean;
  isJsxChildExprBrace?: boolean;
  hadWhitespaceBefore?: boolean;
  jsxSpaceBefore?: boolean;
  jsxSpaceAfter?: boolean;
}

const JS_MULTI_OPS = [
  '>>>=',
  '===',
  '!==',
  '>>>',
  '??=',
  '&&=',
  '||=',
  '**=',
  '<<=',
  '>>=',
  '...',
  '==',
  '!=',
  '<=',
  '>=',
  '=>',
  '&&',
  '||',
  '??',
  '?.',
  '++',
  '--',
  '**',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
];

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'typeof',
  'void',
  'delete',
  'in',
  'of',
  'instanceof',
  'yield',
  'await',
  'new',
  'else',
  'do',
]);

const SPACE_AFTER_KEYWORDS = new Set([
  'as',
  'async',
  'await',
  'case',
  'catch',
  'class',
  'const',
  'declare',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'export',
  'extends',
  'finally',
  'for',
  'from',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'keyof',
  'let',
  'namespace',
  'new',
  'of',
  'private',
  'protected',
  'public',
  'readonly',
  'return',
  'satisfies',
  'static',
  'switch',
  'throw',
  'try',
  'type',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

const BINARY_SPACED_OPS = new Set([
  '=',
  '==',
  '===',
  '!=',
  '!==',
  '=>',
  '&&',
  '||',
  '??',
  '<',
  '>',
  '<=',
  '>=',
  '<<',
  '>>',
  '>>>',
  '**',
  '&',
  '|',
  '^',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '??=',
  '&&=',
  '||=',
  '**=',
  '<<=',
  '>>=',
  '>>>=',
  '&=',
  '|=',
  '^=',
]);

const UNARY_PREFIX_AFTER_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'await',
  'yield',
  'typeof',
  'void',
  'delete',
  'new',
  'else',
  'export',
  'default',
  'in',
  'of',
  'instanceof',
]);

const CONTINUATION_AFTER_CLOSE_BRACE = new Set(['else', 'catch', 'finally', 'while']);

const JS_IDENT_RE = /^[\p{ID_Start}$_#@][\p{ID_Continue}$\u200C\u200D]*/u;
const JS_NUMBER_RE = /^(?:0[xXbBoO][0-9a-fA-F_]+n?|[0-9][0-9_]*(?:\.[0-9_]*)?(?:[eE][+-]?[0-9_]+)?n?)/;

const GENERATOR_METHOD_MODIFIERS = new Set([
  'async',
  'static',
  'public',
  'private',
  'protected',
  'readonly',
  'override',
  'abstract',
]);

const GENERIC_DECL_KEYWORDS = new Set(['interface', 'type', 'class', 'function', 'new']);
const GENERIC_INTRO_KEYWORDS = new Set([
  'async',
  'new',
  'return',
  'yield',
  'await',
  'throw',
  'export',
  'default',
  'as',
  'satisfies',
  'extends',
  'implements',
]);
const POST_GENERIC_KEYWORDS = new Set(['as', 'satisfies', 'extends', 'implements', 'instanceof', 'in']);

function canStartRegex(
  prev: JsToken | undefined,
  prevPrev: JsToken | undefined,
  immediatelyAfterLt: boolean
): boolean {
  if (!prev) return true;
  if (prev.kind === 'op') {
    if (prev.value === '++' || prev.value === '--' || prev.isPostfixBang) return false;
    if (prev.value === '<' && immediatelyAfterLt) return false;
    if (prev.isTagOp && prev.value === '>') return false;
    return true;
  }
  if (prev.kind === 'punct') return prev.value !== ')' && prev.value !== ']';
  if (prev.kind === 'ident') {
    if (prevPrev?.value === '.' || prevPrev?.value === '?.') return false;
    return REGEX_PRECEDING_KEYWORDS.has(prev.value);
  }
  return false;
}

function scanQuoted(code: string, start: number, quote: string): { end: number; error?: string } {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return { end: i, error: 'Unterminated string literal' };
    }
    if (ch === quote) {
      return { end: i + 1 };
    }
    i += 1;
  }
  return { end: i, error: 'Unterminated string literal' };
}

function scanSimpleToken(
  code: string,
  i: number,
  prev: JsToken | undefined,
  prevPrev: JsToken | undefined,
  immediatelyAfterLt: boolean
): { token: JsToken; end: number; error?: string } {
  const ch = code[i];

  if (ch === "'" || ch === '"') {
    const res = scanQuoted(code, i, ch);
    return { token: { kind: 'string', value: code.slice(i, res.end) }, end: res.end, error: res.error };
  }

  if (ch === '`') {
    const res = scanTemplate(code, i);
    return {
      token: { kind: 'template', value: code.slice(i, res.end).replace(/\r\n?/g, '\n') },
      end: res.end,
      error: res.error,
    };
  }

  if (ch === '/' && canStartRegex(prev, prevPrev, immediatelyAfterLt)) {
    const res = scanRegex(code, i);
    return { token: { kind: 'regex', value: code.slice(i, res.end) }, end: res.end, error: res.error };
  }

  if (ch === ';' || ch === ',' || ch === '.') {
    if (ch === '.' && code.startsWith('...', i)) {
      return { token: { kind: 'op', value: '...' }, end: i + 3 };
    }
    return { token: { kind: 'punct', value: ch }, end: i + 1 };
  }

  const multi = JS_MULTI_OPS.find((op) => code.startsWith(op, i));
  if (multi) {
    return { token: { kind: 'op', value: multi }, end: i + multi.length };
  }

  if ('+-*/%=<>!&|^~?:'.includes(ch)) {
    const isPostfixBang = ch === '!' && isValueTokenBeforeBinaryOp(prev);
    return {
      token: { kind: 'op', value: ch, ...(isPostfixBang ? { isPostfixBang: true } : {}) },
      end: i + 1,
    };
  }

  if (/[0-9]/.test(ch)) {
    const numMatch = code.slice(i).match(JS_NUMBER_RE);
    const val = numMatch ? numMatch[0] : ch;
    return { token: { kind: 'ident', value: val }, end: i + val.length };
  }

  const idMatch = code.slice(i).match(JS_IDENT_RE);
  if (idMatch) {
    const val = idMatch[0];
    const isMemberName = prev?.value === '.' || prev?.value === '?.';
    return { token: { kind: 'ident', value: val, isMemberName }, end: i + val.length };
  }

  const cp = code.codePointAt(i);
  const val = cp !== undefined ? String.fromCodePoint(cp) : ch;
  return { token: { kind: 'ident', value: val }, end: i + val.length };
}

function scanJsExprUntilCloseBrace(code: string, exprStart: number): { end: number; error?: string } {
  let i = exprStart;
  let depth = 1;
  let prev: JsToken | undefined;
  let prevPrev: JsToken | undefined;
  let lastTokenEnd = i;
  const jsxTagStack: Array<{
    braceDepthAtEntry: number;
    isClosing: boolean;
    canTakeTypeArgs: boolean;
  }> = [];
  const jsxChildBraceDepthStack: number[] = [];

  while (i < code.length && depth > 0) {
    const c = code[i];
    const topJsxTag = jsxTagStack.length > 0 ? jsxTagStack[jsxTagStack.length - 1] : undefined;
    const inJsxTag = topJsxTag !== undefined && depth === topJsxTag.braceDepthAtEntry;
    const inJsxChild =
      !inJsxTag &&
      jsxChildBraceDepthStack.length > 0 &&
      depth === jsxChildBraceDepthStack[jsxChildBraceDepthStack.length - 1];

    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i += 1;
      continue;
    }
    if (inJsxChild && c !== '<' && c !== '{' && c !== '}') {
      let end = i;
      while (
        end < code.length &&
        code[end] !== '<' &&
        code[end] !== '{' &&
        code[end] !== '}' &&
        code[end] !== '\n' &&
        code[end] !== '\r'
      ) {
        end += 1;
      }
      prevPrev = prev;
      prev = { kind: 'ident', value: code.slice(i, end), isJsxText: true };
      i = end;
      lastTokenEnd = i;
      continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      i = nl === -1 ? code.length : nl;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return { end: code.length, error: 'Unterminated block comment' };
      i = close + 2;
      continue;
    }
    if (c === "'" || c === '"') {
      const q = scanQuoted(code, i, c);
      if (q.error) return { end: q.end, error: q.error };
      prevPrev = prev;
      prev = { kind: 'string', value: code.slice(i, q.end) };
      i = q.end;
      lastTokenEnd = i;
      continue;
    }
    if (c === '`') {
      const t = scanTemplate(code, i);
      if (t.error) return { end: t.end, error: t.error };
      prevPrev = prev;
      prev = { kind: 'template', value: code.slice(i, t.end) };
      i = t.end;
      lastTokenEnd = i;
      continue;
    }
    if (inJsxTag) {
      if (code.startsWith('/>', i)) {
        jsxTagStack.pop();
        prevPrev = { kind: 'op', value: '/', isTagOp: true };
        prev = { kind: 'op', value: '>', isTagOp: true, isJsxTagClose: true };
        i += 2;
        lastTokenEnd = i;
        continue;
      }
      if (c === '>') {
        const tag = jsxTagStack.pop();
        if (tag?.isClosing) {
          if (jsxChildBraceDepthStack.length > 0) jsxChildBraceDepthStack.pop();
          prevPrev = prev;
          prev = { kind: 'op', value: '>', isTagOp: true, isJsxTagClose: true };
        } else {
          jsxChildBraceDepthStack.push(depth);
          prevPrev = prev;
          prev = { kind: 'op', value: '>', isTagOp: true };
        }
        i += 1;
        lastTokenEnd = i;
        continue;
      }
      if (c === '=') {
        topJsxTag.canTakeTypeArgs = false;
        prevPrev = prev;
        prev = { kind: 'op', value: '=', isTagOp: true };
        i += 1;
        lastTokenEnd = i;
        continue;
      }
      const attrMatch = code.slice(i).match(/^[A-Za-z_$][\w$.:-]*/);
      if (attrMatch) {
        topJsxTag.canTakeTypeArgs = Boolean(prev?.isJsxTagOpen && !topJsxTag.isClosing);
        prevPrev = prev;
        prev = { kind: 'ident', value: attrMatch[0] };
        i += attrMatch[0].length;
        lastTokenEnd = i;
        continue;
      }
      if (c === '{') {
        topJsxTag.canTakeTypeArgs = false;
      }
    }
    if (c === '<') {
      if (inJsxTag && topJsxTag.canTakeTypeArgs) {
        const matched = findGenericAngles(code, i, false, true, true);
        if (matched) {
          topJsxTag.canTakeTypeArgs = false;
          prevPrev = prev;
          prev = { kind: 'op', value: '>', isGenericAngle: true };
          i = matched.end;
          lastTokenEnd = i;
          continue;
        }
      }
      if (code.startsWith('</', i) && /^<\/(?:[A-Za-z_$][\w$.:-]*)?\s*>/.test(code.slice(i))) {
        jsxTagStack.push({ braceDepthAtEntry: depth, isClosing: true, canTakeTypeArgs: false });
        prevPrev = { kind: 'op', value: '<', isTagOp: true };
        prev = { kind: 'op', value: '/', isTagOp: true };
        i += 2;
        lastTokenEnd = i;
        continue;
      }
      if (code.startsWith('<>', i) && (inJsxChild || canStartJsx(prev))) {
        jsxChildBraceDepthStack.push(depth);
        prevPrev = { kind: 'op', value: '<', isTagOp: true, isJsxTagOpen: true };
        prev = { kind: 'op', value: '>', isTagOp: true };
        i += 2;
        lastTokenEnd = i;
        continue;
      }
      if ((inJsxChild || canStartJsx(prev)) && looksLikeJsxOpeningTag(code, i, inJsxChild)) {
        jsxTagStack.push({ braceDepthAtEntry: depth, isClosing: false, canTakeTypeArgs: false });
        prevPrev = prev;
        prev = { kind: 'op', value: '<', isTagOp: true, isJsxTagOpen: true };
        i += 1;
        lastTokenEnd = i;
        continue;
      }
    }
    if (c === '{') {
      depth += 1;
      prevPrev = prev;
      prev = { kind: 'punct', value: '{' };
      i += 1;
      lastTokenEnd = i;
      continue;
    }
    if (c === '}') {
      depth -= 1;
      while (
        jsxChildBraceDepthStack.length > 0 &&
        jsxChildBraceDepthStack[jsxChildBraceDepthStack.length - 1] > depth
      ) {
        jsxChildBraceDepthStack.pop();
      }
      i += 1;
      if (depth === 0) return { end: i };
      prevPrev = prev;
      prev = { kind: 'punct', value: '}' };
      lastTokenEnd = i;
      continue;
    }
    if (c in BRACKET_PAIRS || c in CLOSING_TO_OPENING) {
      prevPrev = prev;
      prev = { kind: 'punct', value: c };
      i += 1;
      lastTokenEnd = i;
      continue;
    }

    const scanned = scanSimpleToken(code, i, prev, prevPrev, i === lastTokenEnd && prev?.value === '<');
    if (scanned.error) return { end: scanned.end, error: scanned.error };
    prevPrev = prev;
    prev = scanned.token;
    i = scanned.end;
    lastTokenEnd = i;
  }

  return { end: i, error: 'Unterminated template expression' };
}

function scanTemplate(code: string, start: number): { end: number; error?: string } {
  let i = start + 1;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') {
      return { end: i + 1 };
    }
    if (ch === '$' && code[i + 1] === '{') {
      const exprRes = scanJsExprUntilCloseBrace(code, i + 2);
      if (exprRes.error) return exprRes;
      i = exprRes.end;
      continue;
    }
    i += 1;
  }
  return { end: i, error: 'Unterminated template literal' };
}

function scanRegex(code: string, start: number): { end: number; error?: string } {
  let i = start + 1;
  let inClass = false;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return { end: i, error: 'Unterminated regular expression literal' };
    }
    if (ch === '[') {
      inClass = true;
    } else if (ch === ']' && inClass) {
      inClass = false;
    } else if (ch === '/' && !inClass) {
      i += 1;
      while (i < code.length && /[a-zA-Z]/.test(code[i])) i += 1;
      return { end: i };
    }
    i += 1;
  }
  return { end: i, error: 'Unterminated regular expression literal' };
}

function canStartJsx(prev: JsToken | undefined): boolean {
  if (!prev) return true;
  if (prev.isJsxText) return true;
  if (prev.isTagOp && prev.value === '>') return true;
  if (prev.kind === 'ident' && !prev.isMemberName) {
    return (
      prev.value === 'return' ||
      prev.value === 'yield' ||
      prev.value === 'await' ||
      prev.value === 'throw' ||
      prev.value === 'export' ||
      prev.value === 'default'
    );
  }
  if (prev.kind === 'punct') {
    return prev.value === '(' || prev.value === '[' || prev.value === '{' || prev.value === ',' || prev.value === ';';
  }
  return (
    prev.value === '=>' ||
    prev.value === '=' ||
    prev.value === '?' ||
    prev.value === ':' ||
    prev.value === '&&' ||
    prev.value === '||' ||
    prev.value === '??' ||
    prev.value === '!'
  );
}

function skipWsAndComments(code: string, start: number): number {
  let j = start;
  while (j < code.length) {
    const ch = code[j];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      j += 1;
      continue;
    }
    if (ch === '/' && code[j + 1] === '/') {
      const nl = code.indexOf('\n', j + 2);
      j = nl === -1 ? code.length : nl;
      continue;
    }
    if (ch === '/' && code[j + 1] === '*') {
      const close = code.indexOf('*/', j + 2);
      if (close === -1) return -1;
      j = close + 2;
      continue;
    }
    break;
  }
  return j;
}

function scanBalancedDelims(
  code: string,
  start: number,
  openDelim: string,
  closeDelim: string
): { end: number; innerStart: number } | null {
  if (code[start] !== openDelim) return null;
  if (openDelim === '{' && closeDelim === '}') {
    const exprRes = scanJsExprUntilCloseBrace(code, start + 1);
    return exprRes.error ? null : { end: exprRes.end, innerStart: start + 1 };
  }
  let j = start + 1;
  let depth = 1;
  const innerStart = j;
  while (j < code.length && depth > 0) {
    const ch = code[j];
    if (ch === "'" || ch === '"') {
      const q = scanQuoted(code, j, ch);
      if (q.error) return null;
      j = q.end;
      continue;
    }
    if (ch === '`') {
      const t = scanTemplate(code, j);
      if (t.error) return null;
      j = t.end;
      continue;
    }
    if (ch === '/' && code[j + 1] === '/') {
      const nl = code.indexOf('\n', j + 2);
      j = nl === -1 ? code.length : nl;
      continue;
    }
    if (ch === '/' && code[j + 1] === '*') {
      const close = code.indexOf('*/', j + 2);
      if (close === -1) return null;
      j = close + 2;
      continue;
    }
    if (ch === openDelim) depth += 1;
    else if (ch === closeDelim) depth -= 1;
    j += 1;
  }
  return depth === 0 ? { end: j, innerStart } : null;
}

const RETURN_TYPE_CONT_KEYWORDS = new Set([
  'extends',
  'keyof',
  'typeof',
  'readonly',
  'infer',
  'is',
  'asserts',
  'unique',
  'new',
  'abstract',
]);

function looksLikeTypeMemberStart(code: string, start: number, allowModifier = true): boolean {
  const ch = code[start];
  if (ch === '[') {
    const bracket = scanBalancedDelims(code, start, '[', ']');
    if (!bracket) return false;
    const after = skipWsAndComments(code, bracket.end);
    return after >= 0 && after < code.length && code[after] === ':';
  }
  if (ch === "'" || ch === '"') {
    const q = scanQuoted(code, start, ch);
    if (q.error) return false;
    const after = skipWsAndComments(code, q.end);
    if (after < 0 || after >= code.length) return false;
    const nextCh = code[after];
    return nextCh === ':' || nextCh === '?' || nextCh === '(' || nextCh === '<';
  }
  if (ch === '<') {
    const angles = findGenericAngles(code, start, false, true);
    if (!angles) return false;
    const after = skipWsAndComments(code, angles.end);
    if (after < 0 || after >= code.length || code[after] !== '(') return false;
    const parens = scanBalancedDelims(code, after, '(', ')');
    if (!parens) return false;
    const afterParens = skipWsAndComments(code, parens.end);
    return afterParens >= 0 && afterParens < code.length && (code[afterParens] === ':' || code.startsWith('=>', afterParens));
  }
  const idMatch = code.slice(start).match(JS_IDENT_RE);
  if (!idMatch) return false;
  const word = idMatch[0];
  const afterWord = skipWsAndComments(code, start + word.length);
  if (afterWord < 0 || afterWord >= code.length) return false;
  const nextCh = code[afterWord];
  if (nextCh === ':' || (word !== 'extends' && word !== 'is' && (nextCh === '(' || nextCh === '<'))) {
    return true;
  }
  if (nextCh === '?') {
    const afterQ = skipWsAndComments(code, afterWord + 1);
    if (afterQ >= 0 && afterQ < code.length && (code[afterQ] === ':' || (word !== 'extends' && word !== 'is' && code[afterQ] === '('))) {
      return true;
    }
  }
  if (allowModifier && (word === 'readonly' || word === 'get' || word === 'set')) {
    return looksLikeTypeMemberStart(code, afterWord, false);
  }
  return false;
}

function looksLikeArrowParamsAfter(code: string, parenStart: number): boolean {
  const parens = scanBalancedDelims(code, parenStart, '(', ')');
  if (!parens) return false;
  let j = skipWsAndComments(code, parens.end);
  if (j < 0 || j >= code.length) return false;
  if (code.startsWith('=>', j)) return true;
  if (code[j] !== ':') return false;
  j += 1;
  let bracketDepth = 0;
  let angleDepth = 0;
  let sawReturnTypeToken = false;
  let lastWasContinuation = true;

  while (j < code.length) {
    const prevJ = j;
    j = skipWsAndComments(code, j);
    if (j < 0 || j >= code.length) return false;
    const sawNewline = j > prevJ && code.slice(prevJ, j).includes('\n');
    const ch = code[j];
    if (bracketDepth === 0) {
      if (code.startsWith('</', j)) return false;
      if (
        angleDepth === 0 &&
        sawReturnTypeToken &&
        !lastWasContinuation &&
        sawNewline &&
        looksLikeTypeMemberStart(code, j)
      ) {
        return true;
      }
    }
    if (ch === "'" || ch === '"') {
      const q = scanQuoted(code, j, ch);
      if (q.error) return false;
      if (bracketDepth === 0) {
        sawReturnTypeToken = true;
        lastWasContinuation = false;
      }
      j = q.end;
      continue;
    }
    if (ch === '`') {
      const t = scanTemplate(code, j);
      if (t.error) return false;
      if (bracketDepth === 0) {
        sawReturnTypeToken = true;
        lastWasContinuation = false;
      }
      j = t.end;
      continue;
    }
    if (ch in BRACKET_PAIRS) {
      if (bracketDepth === 0) {
        sawReturnTypeToken = true;
        lastWasContinuation = false;
      }
      bracketDepth += 1;
      j += 1;
      continue;
    }
    if (ch in CLOSING_TO_OPENING) {
      if (bracketDepth === 0) {
        return ch === '}' && angleDepth === 0 && sawReturnTypeToken;
      }
      bracketDepth -= 1;
      if (bracketDepth === 0) {
        sawReturnTypeToken = true;
        lastWasContinuation = false;
      }
      j += 1;
      continue;
    }
    if (bracketDepth === 0) {
      if (code.startsWith('=>', j)) {
        if (angleDepth === 0) return true;
        lastWasContinuation = true;
        j += 2;
        continue;
      }
      if (
        code.startsWith('<=', j) ||
        code.startsWith('<<', j) ||
        code.startsWith('==', j) ||
        code.startsWith('!=', j) ||
        code.startsWith('||', j) ||
        code.startsWith('&&', j) ||
        code.startsWith('??', j)
      ) {
        return false;
      }
      if (ch === ';') return angleDepth === 0 && sawReturnTypeToken;
      if (ch === ',') {
        if (angleDepth === 0) return sawReturnTypeToken;
        lastWasContinuation = true;
        j += 1;
        continue;
      }
      if (ch === '=' && !code.startsWith('==', j)) return false;
      if (ch === '<') {
        angleDepth += 1;
        lastWasContinuation = true;
        j += 1;
        continue;
      }
      if (ch === '>') {
        if (angleDepth === 0) return false;
        angleDepth -= 1;
        sawReturnTypeToken = true;
        lastWasContinuation = false;
        j += 1;
        continue;
      }
      if (ch === '|' || ch === '&' || ch === '?' || ch === ':' || ch === '.' || ch === '-') {
        lastWasContinuation = true;
        j += 1;
        continue;
      }
      if (ch === '+' || ch === '*' || ch === '/' || ch === '%' || ch === '^' || ch === '~') {
        return false;
      }
      const idMatch = code.slice(j).match(JS_IDENT_RE);
      if (idMatch) {
        const word = idMatch[0];
        sawReturnTypeToken = true;
        lastWasContinuation = RETURN_TYPE_CONT_KEYWORDS.has(word);
        j += word.length;
        continue;
      }
      const numMatch = code.slice(j).match(JS_NUMBER_RE);
      if (numMatch) {
        sawReturnTypeToken = true;
        lastWasContinuation = false;
        j += numMatch[0].length;
        continue;
      }
    }
    j += 1;
  }
  return false;
}

function looksLikeJsxOpeningTag(code: string, start: number, allowParenAfter = false): boolean {
  const headMatch = code.slice(start).match(/^<([A-Za-z_$][\w$.:-]*)/);
  if (!headMatch) return false;
  const tagName = headMatch[1];
  let j = start + 1 + tagName.length;
  let hasTagTypeArgs = false;
  if (code[j] === '<') {
    const generic = findGenericAngles(code, j, false, true, true);
    if (!generic) return false;
    hasTagTypeArgs = true;
    j = generic.end;
  }
  if (j >= code.length || !/[\s/>]/.test(code[j])) return false;
  const isPlainTagIdent = !hasTagTypeArgs && !/[.:-]/.test(tagName);
  let canBeTsTypeParams = false;
  let checkedFirstHeaderToken = false;
  let sawEqualsAttr = false;
  let sawSpreadAttr = false;
  let sawSelfClose = false;
  let closed = false;

  while (j < code.length) {
    j = skipWsAndComments(code, j);
    if (j < 0 || j >= code.length) return false;
    const ch = code[j];
    if (code.startsWith('/>', j)) {
      sawSelfClose = true;
      j += 2;
      closed = true;
      break;
    }
    if (ch === '>') {
      j += 1;
      closed = true;
      break;
    }
    if (!checkedFirstHeaderToken && (ch === '=' || ch === ',')) {
      checkedFirstHeaderToken = true;
      if (isPlainTagIdent) {
        canBeTsTypeParams = true;
      }
    }
    if (ch === '{') {
      checkedFirstHeaderToken = true;
      const spread = scanBalancedDelims(code, j, '{', '}');
      if (!spread) return false;
      const inner = skipWsAndComments(code, spread.innerStart);
      if (inner < 0 || !code.startsWith('...', inner)) return false;
      sawSpreadAttr = true;
      j = spread.end;
      continue;
    }
    const attrMatch = code.slice(j).match(/^[A-Za-z_$][\w$:-]*/);
    if (!attrMatch) return false;
    j = skipWsAndComments(code, j + attrMatch[0].length);
    if (j < 0 || j >= code.length) return false;
    const isAttrEquals = code[j] === '=' && code[j + 1] !== '>';
    if (!checkedFirstHeaderToken) {
      checkedFirstHeaderToken = true;
      if (isPlainTagIdent && attrMatch[0] === 'extends' && !isAttrEquals) {
        canBeTsTypeParams = true;
      }
    }
    if (isAttrEquals) {
      const valStart = skipWsAndComments(code, j + 1);
      if (valStart < 0 || valStart >= code.length) return false;
      const valCh = code[valStart];
      if (valCh === "'" || valCh === '"') {
        const q = scanQuoted(code, valStart, valCh);
        if (q.error) return false;
        j = q.end;
      } else if (valCh === '{') {
        const expr = scanBalancedDelims(code, valStart, '{', '}');
        if (!expr) return false;
        j = expr.end;
      } else {
        return false;
      }
      sawEqualsAttr = true;
    }
  }

  if (!closed) return false;
  if (sawSelfClose || allowParenAfter) return true;
  const nextIdx = skipWsAndComments(code, j);
  if (nextIdx >= 0 && nextIdx < code.length && code[nextIdx] === '(') {
    if (!sawEqualsAttr && !sawSpreadAttr) return false;
    return canBeTsTypeParams ? !looksLikeArrowParamsAfter(code, nextIdx) : true;
  }
  if (!sawEqualsAttr && !sawSpreadAttr) {
    const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const closeRe = new RegExp(`</${escapedTag}\\s*>`);
    if (!closeRe.test(code.slice(j))) return false;
  }
  return true;
}

const GENERIC_ABORT_MULTI_OPS = [
  '<<=',
  '===',
  '!==',
  '&&=',
  '||=',
  '??=',
  '**=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '&&',
  '||',
  '??',
  '==',
  '!=',
  '<=',
  '<<',
  '**',
  '++',
  '--',
];

interface GenericCloseInfo {
  count: number;
  withEquals: boolean;
}

function findGenericAngles(
  code: string,
  start: number,
  inTypeExpectingEquals: boolean,
  inConfirmedTypeContext: boolean,
  allowExcessClosingAngles = false
): { openPositions: Set<number>; closePositions: Map<number, GenericCloseInfo>; end: number } | null {
  const angleStack: number[] = [start];
  const bracketStack: string[] = [];
  const openPositions = new Set<number>([start]);
  const closePositions = new Map<number, GenericCloseInfo>();
  let j = start + 1;

  while (j < code.length && angleStack.length > 0) {
    const ch = code[j];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      j += 1;
      continue;
    }
    if (ch === '/' && code[j + 1] === '/') {
      const nl = code.indexOf('\n', j + 2);
      j = nl === -1 ? code.length : nl;
      continue;
    }
    if (ch === '/' && code[j + 1] === '*') {
      const close = code.indexOf('*/', j + 2);
      if (close === -1) return null;
      j = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = scanQuoted(code, j, ch);
      if (q.error) return null;
      j = q.end;
      continue;
    }
    if (ch === '`') {
      const t = scanTemplate(code, j);
      if (t.error) return null;
      j = t.end;
      continue;
    }
    if (ch in BRACKET_PAIRS) {
      bracketStack.push(ch);
      j += 1;
      continue;
    }
    if (ch in CLOSING_TO_OPENING) {
      if (bracketStack.length === 0) return null;
      const top = bracketStack.pop();
      if (top !== CLOSING_TO_OPENING[ch]) return null;
      j += 1;
      continue;
    }
    if (bracketStack.length > 0) {
      j += 1;
      continue;
    }

    if (ch === ';') return null;
    if (GENERIC_ABORT_MULTI_OPS.some((op) => code.startsWith(op, j))) {
      return null;
    }

    if (code.startsWith('=>', j)) {
      j += 2;
      continue;
    }

    if (code.startsWith('>>>=', j) && !code.startsWith('=>', j + 3) && !code.startsWith('==', j + 3)) {
      if ((inTypeExpectingEquals && angleStack.length === 3) || angleStack.length > 3) {
        angleStack.pop();
        angleStack.pop();
        angleStack.pop();
        closePositions.set(j, { count: 3, withEquals: true });
        j += 4;
        continue;
      }
      return null;
    }
    if (code.startsWith('>>=', j) && !code.startsWith('=>', j + 2) && !code.startsWith('==', j + 2)) {
      if ((inTypeExpectingEquals && angleStack.length === 2) || angleStack.length > 2) {
        angleStack.pop();
        angleStack.pop();
        closePositions.set(j, { count: 2, withEquals: true });
        j += 3;
        continue;
      }
      return null;
    }
    if (code.startsWith('>=', j) && !code.startsWith('=>', j + 1) && !code.startsWith('==', j + 1)) {
      if ((inTypeExpectingEquals && angleStack.length === 1) || angleStack.length > 1) {
        angleStack.pop();
        closePositions.set(j, { count: 1, withEquals: true });
        j += 2;
        continue;
      }
      return null;
    }
    if (code.startsWith('>>>', j)) {
      if (angleStack.length >= 3) {
        angleStack.pop();
        angleStack.pop();
        angleStack.pop();
        closePositions.set(j, { count: 3, withEquals: false });
        j += 3;
        continue;
      }
      if (allowExcessClosingAngles && angleStack.length > 0) {
        const count = angleStack.length;
        angleStack.length = 0;
        closePositions.set(j, { count, withEquals: false });
        j += count;
        continue;
      }
      return null;
    }
    if (code.startsWith('>>', j)) {
      if (angleStack.length >= 2) {
        angleStack.pop();
        angleStack.pop();
        closePositions.set(j, { count: 2, withEquals: false });
        j += 2;
        continue;
      }
      if (allowExcessClosingAngles && angleStack.length === 1) {
        angleStack.pop();
        closePositions.set(j, { count: 1, withEquals: false });
        j += 1;
        continue;
      }
      return null;
    }
    if (ch === '>') {
      angleStack.pop();
      closePositions.set(j, { count: 1, withEquals: false });
      j += 1;
      continue;
    }
    if (ch === '<') {
      angleStack.push(j);
      openPositions.add(j);
      j += 1;
      continue;
    }

    const idMatch = code.slice(j).match(JS_IDENT_RE);
    if (idMatch) {
      j += idMatch[0].length;
      continue;
    }
    j += 1;
  }

  if (angleStack.length > 0) return null;
  const genericEnd = j;

  if (!inConfirmedTypeContext && !inTypeExpectingEquals) {
    let k = j;
    let sawNewline = false;
    while (k < code.length) {
      const c = code[k];
      if (c === ' ' || c === '\t' || c === '\r') {
        k += 1;
        continue;
      }
      if (c === '\n') {
        sawNewline = true;
        k += 1;
        continue;
      }
      if (c === '/' && code[k + 1] === '/') {
        const nl = code.indexOf('\n', k + 2);
        k = nl === -1 ? code.length : nl;
        continue;
      }
      if (c === '/' && code[k + 1] === '*') {
        const close = code.indexOf('*/', k + 2);
        k = close === -1 ? code.length : close + 2;
        continue;
      }
      break;
    }

    if (k < code.length && !sawNewline) {
      const nextCh = code[k];
      const allowedFollowChars = '(.,;)]}:?|&{[';
      if (code.startsWith('=>', k)) {
        return { openPositions, closePositions, end: genericEnd };
      }
      if (nextCh === '=' && !code.startsWith('==', k)) {
        return { openPositions, closePositions, end: genericEnd };
      }
      if (allowedFollowChars.includes(nextCh)) {
        return { openPositions, closePositions, end: genericEnd };
      }
      const nextWord = code.slice(k).match(JS_IDENT_RE)?.[0];
      if (!nextWord || !POST_GENERIC_KEYWORDS.has(nextWord)) {
        return null;
      }
    }
  }

  return { openPositions, closePositions, end: genericEnd };
}

function peekNextNonWsChar(code: string, start: number): string {
  const idx = skipWsAndComments(code, start);
  return idx < 0 || idx >= code.length ? '' : code[idx];
}

function tokenizeJsOrTs(code: string): { ok: true; tokens: JsToken[] } | { ok: false; error: string } {
  const tokens: JsToken[] = [];
  const brackets: string[] = [];
  const blockKindStack: Array<'object' | 'switch' | 'other'> = [];
  const ternaryStack: number[] = [0];
  const parenTypeStack: Array<{ wasTypeDepth: number | null; isReturnTypeWrapper: boolean }> = [];
  const braceTypeStack: Array<number | null> = [];
  const jsxTagStack: Array<{
    braceDepthAtEntry: number;
    isClosing: boolean;
    canTakeTypeArgs: boolean;
    genericAngleDepth: number;
  }> = [];
  const jsxChildBraceDepthStack: number[] = [];
  const jsxExprBraceStack: boolean[] = [];
  const jsxChildExprBraceStack: boolean[] = [];
  const genericOpenPositions = new Set<number>();
  const genericClosePositions = new Map<number, GenericCloseInfo>();

  let prevSignificant: JsToken | undefined;
  let prevPrevSignificant: JsToken | undefined;
  let lastTokenEnd = 0;
  let typeExpectingEqualsDepth: number | null = null;
  let genericDepth = 0;
  let inTypeDeclarationHeader = false;
  let justClosedTypeParamParen = false;
  let returnTypeAtBracketDepth: number | null = null;
  let pendingSwitchDepth: number | null = null;
  let inCaseClause = false;
  let caseClauseDepth: number | null = null;
  let prevWasCaseColon = false;
  let prevWasClosingJsxTag = false;
  let i = 0;

  const isInsideObjectLiteral = () =>
    brackets[brackets.length - 1] === '{' && blockKindStack[blockKindStack.length - 1] === 'object';

  const pushSig = (tok: JsToken, tokenEnd: number) => {
    const prevBeforePush = prevSignificant;
    const prevClosedTypeParamParen = justClosedTypeParamParen;
    justClosedTypeParamParen = false;
    prevWasCaseColon = false;
    tokens.push(tok);
    prevPrevSignificant = prevSignificant;
    prevSignificant = tok;
    lastTokenEnd = tokenEnd;
    prevWasClosingJsxTag = false;

    if (tok.kind === 'op' && tok.isGenericAngle) {
      if (tok.value === '<') genericDepth += 1;
      else if (tok.value === '>') genericDepth = Math.max(0, genericDepth - 1);
    }

    if (pendingSwitchDepth !== null && brackets.length === pendingSwitchDepth && tok.value !== ')' && tok.value !== '{') {
      pendingSwitchDepth = null;
    }

    if (tok.kind === 'punct') {
      if (tok.value === ';') {
        typeExpectingEqualsDepth = null;
        inTypeDeclarationHeader = false;
        if (returnTypeAtBracketDepth !== null && brackets.length <= returnTypeAtBracketDepth) {
          returnTypeAtBracketDepth = null;
        }
        if (caseClauseDepth !== null && brackets.length <= caseClauseDepth) {
          inCaseClause = false;
          caseClauseDepth = null;
        }
      } else if (tok.value === '{') {
        const isTypePrefix =
          !tok.isJsxExprBrace &&
          prevBeforePush !== undefined &&
          (prevBeforePush.value === ':' ||
            prevBeforePush.value === '|' ||
            prevBeforePush.value === '&' ||
            prevBeforePush.value === '?' ||
            prevBeforePush.value === '=' ||
            prevBeforePush.value === '<' ||
            prevBeforePush.value === '(' ||
            prevBeforePush.value === '[' ||
            prevBeforePush.value === ',' ||
            prevBeforePush.value === '=>' ||
            (prevBeforePush.kind === 'ident' &&
              !prevBeforePush.isMemberName &&
              (prevBeforePush.value === 'extends' ||
                prevBeforePush.value === 'keyof' ||
                prevBeforePush.value === 'readonly')));
        braceTypeStack.push(typeExpectingEqualsDepth !== null && isTypePrefix ? typeExpectingEqualsDepth : null);
        typeExpectingEqualsDepth = null;
        inTypeDeclarationHeader = false;
        if (returnTypeAtBracketDepth !== null && brackets.length - 1 <= returnTypeAtBracketDepth) {
          returnTypeAtBracketDepth = null;
        }
        if (caseClauseDepth !== null && brackets.length - 1 <= caseClauseDepth) {
          inCaseClause = false;
          caseClauseDepth = null;
        }
      } else if (tok.value === '}') {
        const savedTypeDepth = braceTypeStack.pop() ?? null;
        typeExpectingEqualsDepth = savedTypeDepth;
        inTypeDeclarationHeader = false;
        if (returnTypeAtBracketDepth !== null && brackets.length < returnTypeAtBracketDepth) {
          returnTypeAtBracketDepth = null;
        }
        if (caseClauseDepth !== null && brackets.length < caseClauseDepth) {
          inCaseClause = false;
          caseClauseDepth = null;
        }
      } else if (tok.value === '(') {
        if (
          prevBeforePush?.kind === 'ident' &&
          prevBeforePush.value !== 'typeof' &&
          prevBeforePush.value !== 'import'
        ) {
          typeExpectingEqualsDepth = null;
        }
      } else if (tok.value === ')') {
        const parenInfo = parenTypeStack.pop();
        if (parenInfo) {
          typeExpectingEqualsDepth = parenInfo.wasTypeDepth;
          justClosedTypeParamParen = parenInfo.wasTypeDepth !== null && !parenInfo.isReturnTypeWrapper;
        } else {
          typeExpectingEqualsDepth = null;
        }
      } else if (tok.value === ',') {
        if (genericDepth === 0 && typeExpectingEqualsDepth !== null && brackets.length <= typeExpectingEqualsDepth) {
          typeExpectingEqualsDepth = null;
        }
        if (returnTypeAtBracketDepth !== null && brackets.length <= returnTypeAtBracketDepth) {
          returnTypeAtBracketDepth = null;
        }
      }
    } else if (tok.kind === 'op') {
      if (tok.value === '=>') {
        if (!prevClosedTypeParamParen) {
          typeExpectingEqualsDepth = null;
          inTypeDeclarationHeader = false;
          if (returnTypeAtBracketDepth !== null && brackets.length <= returnTypeAtBracketDepth) {
            returnTypeAtBracketDepth = null;
          }
        }
      } else if (
        tok.value === '=' ||
        tok.value === '&&' ||
        tok.value === '||' ||
        tok.value === '??'
      ) {
        typeExpectingEqualsDepth = null;
        inTypeDeclarationHeader = false;
        if (returnTypeAtBracketDepth !== null && brackets.length <= returnTypeAtBracketDepth) {
          returnTypeAtBracketDepth = null;
        }
      } else if (tok.value === '?' && !tok.isGenericAngle) {
        const nextChar = peekNextNonWsChar(code, tokenEnd);
        if (
          nextChar !== ':' &&
          nextChar !== ',' &&
          nextChar !== ')' &&
          nextChar !== ']' &&
          nextChar !== ';' &&
          nextChar !== '='
        ) {
          ternaryStack[ternaryStack.length - 1] += 1;
        }
      } else if (tok.value === ':' && !tok.isGenericAngle) {
        if (prevBeforePush?.value !== '?' && ternaryStack[ternaryStack.length - 1] > 0) {
          ternaryStack[ternaryStack.length - 1] -= 1;
        } else if (inCaseClause && brackets.length === caseClauseDepth) {
          inCaseClause = false;
          caseClauseDepth = null;
          prevWasCaseColon = true;
        } else if (!isInsideObjectLiteral()) {
          if (typeExpectingEqualsDepth === null || brackets.length < typeExpectingEqualsDepth) {
            typeExpectingEqualsDepth = brackets.length;
          }
          if (prevBeforePush?.kind === 'punct' && prevBeforePush.value === ')' && !prevClosedTypeParamParen) {
            returnTypeAtBracketDepth = brackets.length;
          }
        }
      }
    } else if (tok.kind === 'ident' && !tok.isMemberName) {
      if (tok.value === 'return') {
        typeExpectingEqualsDepth = null;
        inTypeDeclarationHeader = false;
      } else if (tok.value === 'switch') {
        pendingSwitchDepth = brackets.length;
      } else if (
        (tok.value === 'case' || tok.value === 'default') &&
        blockKindStack[blockKindStack.length - 1] === 'switch'
      ) {
        inCaseClause = true;
        caseClauseDepth = brackets.length;
      } else if (
        tok.value === 'type' &&
        (!prevBeforePush ||
          prevBeforePush.value === ';' ||
          prevBeforePush.value === '{' ||
          prevBeforePush.value === '}' ||
          prevBeforePush.value === 'export' ||
          prevBeforePush.value === 'declare')
      ) {
        typeExpectingEqualsDepth = brackets.length;
        inTypeDeclarationHeader = true;
      } else if (tok.value === 'interface' || tok.value === 'class' || tok.value === 'function') {
        inTypeDeclarationHeader = true;
      }
    }
  };

  while (i < code.length) {
    const ch = code[i];

    if (i === 0 && code.startsWith('#!')) {
      const nl = code.indexOf('\n', 2);
      const end = nl === -1 ? code.length : nl;
      tokens.push({ kind: 'comment', value: code.slice(0, end).replace(/\r$/, '') });
      i = end;
      continue;
    }

    const topJsxTag = jsxTagStack.length > 0 ? jsxTagStack[jsxTagStack.length - 1] : undefined;
    const atActiveJsxTagDepth = topJsxTag !== undefined && brackets.length === topJsxTag.braceDepthAtEntry;
    const inJsxTag = atActiveJsxTagDepth && topJsxTag.genericAngleDepth === 0;
    const inJsxTagTypeArgs = atActiveJsxTagDepth && topJsxTag.genericAngleDepth > 0;
    const inJsxChild =
      !atActiveJsxTagDepth &&
      jsxChildBraceDepthStack.length > 0 &&
      brackets.length === jsxChildBraceDepthStack[jsxChildBraceDepthStack.length - 1];

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      let j = i + 1;
      while (j < code.length && (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')) {
        j += 1;
      }
      tokens.push({ kind: 'ws', value: code.slice(i, j).replace(/\r\n?/g, '\n') });
      i = j;
      continue;
    }

    if (inJsxChild && ch !== '<' && ch !== '{' && ch !== '}') {
      const lastTok = tokens[tokens.length - 1];
      const hadLeadingHorizontalWs = lastTok?.kind === 'ws' && !lastTok.value.includes('\n');
      const jsxSpaceBefore =
        hadLeadingHorizontalWs && (prevWasClosingJsxTag || prevSignificant?.value === '}');

      let end = i;
      while (
        end < code.length &&
        code[end] !== '<' &&
        code[end] !== '{' &&
        code[end] !== '}' &&
        code[end] !== '\n' &&
        code[end] !== '\r'
      ) {
        end += 1;
      }
      const rawSlice = code.slice(i, end);
      const trimmedSlice = rawSlice.replace(/[ \t]+$/, '');
      const hadTrailingHorizontalWs = trimmedSlice.length < rawSlice.length;
      const jsxSpaceAfter =
        hadTrailingHorizontalWs &&
        (code[end] === '{' || (code[end] === '<' && !code.startsWith('</', end)));

      pushSig(
        {
          kind: 'ident',
          value: trimmedSlice,
          isJsxText: true,
          jsxSpaceBefore,
          jsxSpaceAfter,
        },
        i + trimmedSlice.length
      );
      i += trimmedSlice.length;
      continue;
    }

    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      const end = nl === -1 ? code.length : nl;
      tokens.push({ kind: 'comment', value: code.slice(i, end).replace(/\r$/, '') });
      i = end;
      continue;
    }

    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return { ok: false, error: 'Unterminated block comment' };
      tokens.push({ kind: 'comment', value: code.slice(i, close + 2).replace(/\r\n?/g, '\n') });
      i = close + 2;
      continue;
    }

    if (ch === "'" || ch === '"') {
      const res = scanQuoted(code, i, ch);
      if (res.error) return { ok: false, error: res.error };
      pushSig({ kind: 'string', value: code.slice(i, res.end) }, res.end);
      i = res.end;
      continue;
    }

    if (ch === '`') {
      const res = scanTemplate(code, i);
      if (res.error) return { ok: false, error: res.error };
      pushSig({ kind: 'template', value: code.slice(i, res.end).replace(/\r\n?/g, '\n') }, res.end);
      i = res.end;
      continue;
    }

    if (inJsxTag) {
      if (code.startsWith('/>', i)) {
        topJsxTag.canTakeTypeArgs = false;
        pushSig({ kind: 'op', value: '/', isTagOp: true }, i + 1);
        pushSig({ kind: 'op', value: '>', isTagOp: true, isJsxTagClose: true }, i + 2);
        jsxTagStack.pop();
        prevWasClosingJsxTag = true;
        i += 2;
        continue;
      }
      if (ch === '>') {
        topJsxTag.canTakeTypeArgs = false;
        const tag = jsxTagStack.pop();
        if (tag?.isClosing) {
          pushSig({ kind: 'op', value: '>', isTagOp: true, isJsxTagClose: true }, i + 1);
          if (jsxChildBraceDepthStack.length > 0) {
            jsxChildBraceDepthStack.pop();
          }
          prevWasClosingJsxTag = true;
        } else {
          pushSig({ kind: 'op', value: '>', isTagOp: true }, i + 1);
          jsxChildBraceDepthStack.push(brackets.length);
        }
        i += 1;
        continue;
      }
      if (ch === '=') {
        topJsxTag.canTakeTypeArgs = false;
        pushSig({ kind: 'op', value: '=', isTagOp: true }, i + 1);
        i += 1;
        continue;
      }
      const attrMatch = code.slice(i).match(/^[A-Za-z_$][\w$.:-]*/);
      if (attrMatch) {
        topJsxTag.canTakeTypeArgs = Boolean(prevSignificant?.isJsxTagOpen && !topJsxTag.isClosing);
        pushSig({ kind: 'ident', value: attrMatch[0] }, i + attrMatch[0].length);
        i += attrMatch[0].length;
        continue;
      }
      if (ch === '{') {
        topJsxTag.canTakeTypeArgs = false;
      }
    }

    if (ch === '<') {
      if (inJsxTag && topJsxTag.canTakeTypeArgs) {
        const matched = findGenericAngles(code, i, false, true, true);
        if (matched) {
          for (const pos of matched.openPositions) genericOpenPositions.add(pos);
          for (const [pos, info] of matched.closePositions) genericClosePositions.set(pos, info);
          topJsxTag.canTakeTypeArgs = false;
          topJsxTag.genericAngleDepth += 1;
          pushSig({ kind: 'op', value: '<', isGenericAngle: true }, i + 1);
          i += 1;
          continue;
        }
      }
      if (code.startsWith('</', i) && /^<\/(?:[A-Za-z_$][\w$.:-]*)?\s*>/.test(code.slice(i))) {
        jsxTagStack.push({
          braceDepthAtEntry: brackets.length,
          isClosing: true,
          canTakeTypeArgs: false,
          genericAngleDepth: 0,
        });
        pushSig({ kind: 'op', value: '<', isTagOp: true }, i + 1);
        pushSig({ kind: 'op', value: '/', isTagOp: true }, i + 2);
        i += 2;
        continue;
      }
      if (code.startsWith('<>', i) && (inJsxChild || canStartJsx(prevSignificant))) {
        pushSig({ kind: 'op', value: '<', isTagOp: true, isJsxTagOpen: true }, i + 1);
        pushSig({ kind: 'op', value: '>', isTagOp: true }, i + 2);
        jsxChildBraceDepthStack.push(brackets.length);
        i += 2;
        continue;
      }
      if ((inJsxChild || canStartJsx(prevSignificant)) && looksLikeJsxOpeningTag(code, i, inJsxChild)) {
        jsxTagStack.push({
          braceDepthAtEntry: brackets.length,
          isClosing: false,
          canTakeTypeArgs: false,
          genericAngleDepth: 0,
        });
        pushSig({ kind: 'op', value: '<', isTagOp: true, isJsxTagOpen: true }, i + 1);
        i += 1;
        continue;
      }
      if (genericOpenPositions.has(i)) {
        if (inJsxTagTypeArgs) {
          topJsxTag.genericAngleDepth += 1;
        }
        pushSig({ kind: 'op', value: '<', isGenericAngle: true }, i + 1);
        i += 1;
        continue;
      }
      if (!code.startsWith('<=', i) && !code.startsWith('<<', i)) {
        const canStartGeneric =
          !prevSignificant ||
          (prevSignificant.kind === 'ident' &&
            (lastTokenEnd === i ||
              (!prevSignificant.isMemberName && GENERIC_INTRO_KEYWORDS.has(prevSignificant.value)) ||
              (prevPrevSignificant?.kind === 'ident' &&
                !prevPrevSignificant.isMemberName &&
                GENERIC_DECL_KEYWORDS.has(prevPrevSignificant.value)))) ||
          (prevSignificant.kind === 'punct' &&
            (prevSignificant.value === '(' ||
              prevSignificant.value === '[' ||
              prevSignificant.value === ',' ||
              prevSignificant.value === ';' ||
              prevSignificant.value === '{')) ||
          (prevSignificant.kind === 'op' &&
            (prevSignificant.value === '=' ||
              prevSignificant.value === '=>' ||
              prevSignificant.value === ':' ||
              prevSignificant.value === '?' ||
              prevSignificant.value === '|' ||
              prevSignificant.value === '&' ||
              prevSignificant.value === '<' ||
              prevSignificant.value === '...'));

        if (canStartGeneric) {
          const inTypeExpectingEquals = typeExpectingEqualsDepth !== null;
          const inConfirmedType =
            inTypeExpectingEquals ||
            inTypeDeclarationHeader ||
            (prevSignificant?.kind === 'ident' &&
              !prevSignificant.isMemberName &&
              GENERIC_INTRO_KEYWORDS.has(prevSignificant.value)) ||
            (prevPrevSignificant?.kind === 'ident' &&
              !prevPrevSignificant.isMemberName &&
              GENERIC_DECL_KEYWORDS.has(prevPrevSignificant.value));

          const matched = findGenericAngles(code, i, inTypeExpectingEquals, inConfirmedType);
          if (matched) {
            for (const pos of matched.openPositions) genericOpenPositions.add(pos);
            for (const [pos, info] of matched.closePositions) genericClosePositions.set(pos, info);
            pushSig({ kind: 'op', value: '<', isGenericAngle: true }, i + 1);
            i += 1;
            continue;
          }
        }
      }
    }

    const genericClose = genericClosePositions.get(i);
    if (genericClose) {
      if (inJsxTagTypeArgs) {
        topJsxTag.genericAngleDepth = Math.max(0, topJsxTag.genericAngleDepth - genericClose.count);
      }
      for (let c = 0; c < genericClose.count; c += 1) {
        pushSig({ kind: 'op', value: '>', isGenericAngle: true }, i + c + 1);
      }
      if (genericClose.withEquals) {
        pushSig({ kind: 'op', value: '=' }, i + genericClose.count + 1);
      }
      i += genericClose.count + (genericClose.withEquals ? 1 : 0);
      continue;
    }

    if (ch in BRACKET_PAIRS) {
      let isJsxExprBrace = false;
      let isJsxChildExprBrace = false;
      if (ch === '(') {
        parenTypeStack.push({
          wasTypeDepth: typeExpectingEqualsDepth,
          isReturnTypeWrapper: returnTypeAtBracketDepth === brackets.length,
        });
      }
      if (ch === '{') {
        isJsxExprBrace = inJsxTag || inJsxChild;
        isJsxChildExprBrace = inJsxChild;
        jsxExprBraceStack.push(isJsxExprBrace);
        jsxChildExprBraceStack.push(isJsxChildExprBrace);
        const isSwitchBlock =
          pendingSwitchDepth === brackets.length && prevSignificant?.value === ')';
        const isObject =
          !isSwitchBlock &&
          !prevWasCaseColon &&
          typeExpectingEqualsDepth === null &&
          !inTypeDeclarationHeader &&
          prevSignificant !== undefined &&
          (['=', 'return', '(', '[', ',', ':', '?', '&&', '||', '??'].includes(prevSignificant.value) ||
            (prevSignificant.value === '{' && Boolean(prevSignificant.isJsxExprBrace)));
        blockKindStack.push(isSwitchBlock ? 'switch' : isObject ? 'object' : 'other');
        if (isSwitchBlock) {
          pendingSwitchDepth = null;
        }
        inTypeDeclarationHeader = false;
      }
      brackets.push(ch);
      ternaryStack.push(0);
      pushSig(
        {
          kind: 'punct',
          value: ch,
          ...(isJsxExprBrace ? { isJsxExprBrace: true } : {}),
          ...(isJsxChildExprBrace ? { isJsxChildExprBrace: true } : {}),
        },
        i + 1
      );
      i += 1;
      continue;
    }

    if (ch in CLOSING_TO_OPENING) {
      const expected = CLOSING_TO_OPENING[ch];
      const top = brackets.pop();
      if (!top) return { ok: false, error: `Unexpected "${ch}"` };
      if (top !== expected) return { ok: false, error: `Mismatched "${ch}" for "${top}"` };
      let isJsxExprBrace = false;
      let isJsxChildExprBrace = false;
      if (ch === '}') {
        blockKindStack.pop();
        isJsxExprBrace = jsxExprBraceStack.pop() ?? false;
        isJsxChildExprBrace = jsxChildExprBraceStack.pop() ?? false;
        while (
          jsxChildBraceDepthStack.length > 0 &&
          jsxChildBraceDepthStack[jsxChildBraceDepthStack.length - 1] > brackets.length
        ) {
          jsxChildBraceDepthStack.pop();
        }
      }
      if (ternaryStack.length > 1) {
        ternaryStack.pop();
      }
      pushSig(
        {
          kind: 'punct',
          value: ch,
          ...(isJsxExprBrace ? { isJsxExprBrace: true } : {}),
          ...(isJsxChildExprBrace ? { isJsxChildExprBrace: true } : {}),
        },
        i + 1
      );
      i += 1;
      continue;
    }

    const scanned = scanSimpleToken(code, i, prevSignificant, prevPrevSignificant, i === lastTokenEnd && prevSignificant?.value === '<');
    if (scanned.error) return { ok: false, error: scanned.error };
    pushSig(scanned.token, scanned.end);
    i = scanned.end;
  }

  if (brackets.length > 0) {
    return { ok: false, error: `Unclosed "${brackets[brackets.length - 1]}"` };
  }

  return { ok: true, tokens };
}

function isArithmeticOp(value: string): boolean {
  return value === '+' || value === '-' || value === '*' || value === '/' || value === '%';
}

function isValueTokenBeforeBinaryOp(tok: JsToken | undefined): boolean {
  if (!tok) return false;
  if (tok.kind === 'ident') {
    return Boolean(tok.isMemberName) || !UNARY_PREFIX_AFTER_KEYWORDS.has(tok.value);
  }
  return (
    tok.kind === 'string' ||
    tok.kind === 'template' ||
    tok.kind === 'regex' ||
    Boolean(tok.isPostfixBang) ||
    tok.value === ')' ||
    tok.value === ']' ||
    tok.value === '++' ||
    tok.value === '--'
  );
}

function needsSpaceBetween(
  prev: JsToken | undefined,
  curr: JsToken,
  nextSig: JsToken | undefined,
  prevBeforePrev: JsToken | undefined,
  isTernaryColon: boolean,
  prevRaw?: JsToken
): boolean {
  if (!prev) return prevRaw?.kind === 'comment';
  if (curr.kind === 'comment' || prev.kind === 'comment') return true;
  if (prevRaw?.kind === 'comment') {
    if (curr.kind === 'punct' && curr.value === '}' && !curr.isJsxExprBrace) return true;
    if (curr.kind === 'op' && curr.value === ':') return true;
  }

  if (curr.isJsxText) {
    return Boolean(curr.jsxSpaceBefore);
  }
  if (prev.isJsxText) {
    return Boolean(prev.jsxSpaceAfter);
  }
  if (
    (prev.isJsxTagClose || (prev.value === '}' && prev.isJsxChildExprBrace)) &&
    (curr.isJsxTagOpen || (curr.value === '{' && curr.isJsxChildExprBrace))
  ) {
    return Boolean(curr.hadWhitespaceBefore);
  }

  if (
    (prev.value.endsWith('+') && curr.value.startsWith('+')) ||
    (prev.value.endsWith('-') && curr.value.startsWith('-'))
  ) {
    return true;
  }

  if (curr.isTagOp) {
    if (curr.value === '/' && prev.value !== '<') return true;
    if (curr.value === '<') {
      if (prev.kind === 'ident' && !prev.isMemberName && UNARY_PREFIX_AFTER_KEYWORDS.has(prev.value)) return true;
      if (prev.kind === 'op' && !prev.isGenericAngle && !prev.isTagOp && BINARY_SPACED_OPS.has(prev.value)) return true;
      if (prev.value === '?' || prev.value === ':' || prev.value === ',' || prev.value === ';') return true;
    }
    return false;
  }
  if (prev.isTagOp) {
    if (prev.isJsxTagClose && curr.kind === 'op') {
      if (BINARY_SPACED_OPS.has(curr.value)) return true;
      if (curr.value === ':' && isTernaryColon) return true;
    }
    return false;
  }

  if (curr.isGenericAngle) {
    if (prev.kind === 'op' && !prev.isGenericAngle && BINARY_SPACED_OPS.has(prev.value)) return true;
    if (prev.kind === 'op' && prev.value === ':') return true;
    if (prev.kind === 'punct' && prev.value === ',') return curr.value === '<';
    if (
      prev.kind === 'ident' &&
      !prev.isMemberName &&
      ((prev.value === 'async' && curr.value === '<') ||
        prev.value === 'return' ||
        prev.value === 'await' ||
        prev.value === 'yield' ||
        prev.value === 'throw' ||
        prev.value === 'export' ||
        prev.value === 'default' ||
        prev.value === 'as' ||
        prev.value === 'extends' ||
        prev.value === 'implements')
    ) {
      return true;
    }
    return false;
  }
  if (prev.isGenericAngle) {
    if (prev.value === '>' && curr.kind === 'ident') return true;
    if (prev.value === '>' && curr.kind === 'punct' && curr.value === '{') return true;
    if (prev.value === '>' && curr.kind === 'punct' && curr.value === '}' && !curr.isJsxExprBrace) return true;
    if (curr.kind === 'op' && BINARY_SPACED_OPS.has(curr.value)) return true;
    if (curr.kind === 'op' && curr.value === '?') return true;
    if (curr.kind === 'op' && curr.value === ':' && isTernaryColon) return true;
    return false;
  }

  if (curr.kind === 'op') {
    if (BINARY_SPACED_OPS.has(curr.value)) return true;
    if (curr.value === '?') {
      return nextSig?.value !== ':' && nextSig?.value !== ',' && nextSig?.value !== ')' && nextSig?.value !== ']' && nextSig?.value !== ';';
    }
    if (curr.value === ':') {
      return isTernaryColon;
    }
    if (curr.value === '*' && prev.kind === 'ident' && !prev.isMemberName && (prev.value === 'yield' || prev.value === 'function')) {
      return false;
    }
    if (isArithmeticOp(curr.value)) {
      if (prev.kind === 'ident' && !prev.isMemberName && UNARY_PREFIX_AFTER_KEYWORDS.has(prev.value)) return true;
      if (prev.kind === 'op' && isArithmeticOp(prev.value) && isValueTokenBeforeBinaryOp(prevBeforePrev)) return true;
      if (prev.kind === 'op' && (BINARY_SPACED_OPS.has(prev.value) || prev.value === '?' || prev.value === ':')) return true;
      if (prev.kind === 'punct' && (prev.value === ',' || prev.value === ';' || (prev.value === '{' && !prev.isJsxExprBrace))) return true;
      return isValueTokenBeforeBinaryOp(prev);
    }
    if (prev.kind === 'ident' && !prev.isMemberName && UNARY_PREFIX_AFTER_KEYWORDS.has(prev.value)) {
      return true;
    }
    if (prev.kind === 'op') {
      if (BINARY_SPACED_OPS.has(prev.value) || prev.value === '?' || prev.value === ':') return true;
      if (isArithmeticOp(prev.value) && isValueTokenBeforeBinaryOp(prevBeforePrev)) return true;
    }
    if (prev.kind === 'punct' && (prev.value === ',' || prev.value === ';' || (prev.value === '{' && !prev.isJsxExprBrace))) {
      return true;
    }
    return false;
  }

  if (prev.kind === 'op') {
    if (BINARY_SPACED_OPS.has(prev.value)) return true;
    if (prev.value === ':') {
      return curr.value !== ',' && curr.value !== ';' && curr.value !== ')' && curr.value !== ']' && curr.value !== '}';
    }
    if (prev.value === '?') {
      return curr.value !== ':';
    }
    if (prev.value === '*') {
      if (prevBeforePrev?.kind === 'ident' && !prevBeforePrev.isMemberName) {
        if (
          prevBeforePrev.value === 'yield' ||
          prevBeforePrev.value === 'function' ||
          prevBeforePrev.value === 'export' ||
          prevBeforePrev.value === 'import'
        ) {
          return true;
        }
        if (GENERATOR_METHOD_MODIFIERS.has(prevBeforePrev.value)) {
          return false;
        }
      }
      return isValueTokenBeforeBinaryOp(prevBeforePrev);
    }
    if (prev.value === '/' || prev.value === '%') {
      return true;
    }
    if (prev.value === '+' || prev.value === '-') {
      return isValueTokenBeforeBinaryOp(prevBeforePrev);
    }
    if (prev.isPostfixBang && curr.kind === 'ident') {
      return true;
    }
    if (curr.kind === 'punct' && curr.value === '}' && !curr.isJsxExprBrace) {
      return true;
    }
    return false;
  }

  if (prev.kind === 'punct') {
    if (prev.value === ',' || prev.value === ';') return true;
    if (prev.value === '{') return !prev.isJsxExprBrace && curr.value !== '}';
    if (
      prev.value === '}' &&
      curr.value !== ';' &&
      curr.value !== ',' &&
      curr.value !== ')' &&
      curr.value !== ']' &&
      curr.value !== '.' &&
      !(curr.value === '}' && curr.isJsxExprBrace)
    ) {
      return true;
    }
    if ((prev.value === ')' || prev.value === ']') && (curr.kind === 'ident' || curr.value === '{')) {
      return true;
    }
    if ((prev.value === ')' || prev.value === ']') && curr.kind === 'punct' && curr.value === '}' && !curr.isJsxExprBrace) {
      return true;
    }
    return false;
  }

  if (curr.kind === 'punct') {
    if (curr.value === '{') {
      return (
        prev.value !== '(' &&
        prev.value !== '[' &&
        prev.value !== '{' &&
        prev.value !== '!' &&
        prev.value !== '.' &&
        prev.value !== '?.' &&
        prev.value !== '...'
      );
    }
    if (curr.value === '}' && prev.value !== '{') return !curr.isJsxExprBrace;
    if (
      (curr.value === '(' || curr.value === '[') &&
      prev.kind === 'ident' &&
      !prev.isMemberName &&
      SPACE_AFTER_KEYWORDS.has(prev.value) &&
      prev.value !== 'import'
    ) {
      return true;
    }
    return false;
  }

  if (prev.kind === 'ident' && !prev.isMemberName && SPACE_AFTER_KEYWORDS.has(prev.value)) return true;
  if (
    (prev.kind === 'ident' || prev.kind === 'string' || prev.kind === 'template' || prev.kind === 'regex') &&
    (curr.kind === 'ident' || curr.kind === 'string' || curr.kind === 'template' || curr.kind === 'regex')
  ) {
    return true;
  }

  return false;
}

function formatJsOrTs(code: string): FormatOutcome {
  const lexed = tokenizeJsOrTs(code);
  if (!lexed.ok) return lexed;

  const rawTokens = lexed.tokens;
  const sigIndices: number[] = [];
  const prevNewlineCount = new Map<number, number>();
  let pendingNewlines = 0;
  let sawWs = false;

  for (let i = 0; i < rawTokens.length; i += 1) {
    const tok = rawTokens[i];
    if (tok.kind === 'ws') {
      sawWs = true;
      for (const c of tok.value) {
        if (c === '\n') pendingNewlines += 1;
      }
      continue;
    }
    if (sawWs) {
      tok.hadWhitespaceBefore = true;
      sawWs = false;
    }
    prevNewlineCount.set(i, pendingNewlines);
    pendingNewlines = 0;
    sigIndices.push(i);
  }

  // Pair `{` and `}` and decide which blocks expand across multiple lines.
  const bracePair = new Map<number, number>();
  const closeToOpen = new Map<number, number>();
  const braceStack: number[] = [];
  const expandBlocks = new Set<number>();

  for (let s = 0; s < sigIndices.length; s += 1) {
    const idx = sigIndices[s];
    const tok = rawTokens[idx];
    if (tok.kind === 'punct' && tok.value === '{') {
      braceStack.push(s);
    } else if (tok.kind === 'punct' && tok.value === '}') {
      const openS = braceStack.pop();
      if (openS !== undefined) {
        bracePair.set(openS, s);
        closeToOpen.set(s, openS);
      }
    }
  }

  for (const [openS, closeS] of bracePair.entries()) {
    // Skip empty `{}`
    let hasInnerContent = false;
    let hasNewline = false;
    let hasOwnSemi = false;
    let hasExpandedChild = false;
    let depth = 0;
    for (let s = openS + 1; s < closeS; s += 1) {
      const idx = sigIndices[s];
      const t = rawTokens[idx];
      if (t.kind !== 'comment') hasInnerContent = true;
      if ((prevNewlineCount.get(idx) ?? 0) > 0) hasNewline = true;
      if (t.kind === 'punct') {
        if (t.value === '{' && expandBlocks.has(s)) hasExpandedChild = true;
        if (t.value === '{' || t.value === '(' || t.value === '[') depth += 1;
        else if (t.value === '}' || t.value === ')' || t.value === ']') depth -= 1;
        else if (t.value === ';' && depth === 0) hasOwnSemi = true;
      }
    }
    if ((prevNewlineCount.get(sigIndices[closeS]) ?? 0) > 0) hasNewline = true;
    if (!hasInnerContent) continue;

    // Inspect preceding significant token before `{`
    let prevNonComment: JsToken | undefined;
    for (let p = openS - 1; p >= 0; p -= 1) {
      const t = rawTokens[sigIndices[p]];
      if (t.kind !== 'comment') {
        prevNonComment = t;
        break;
      }
    }
    let isDeclBlock = false;
    for (let p = openS - 1; p >= Math.max(0, openS - 10); p -= 1) {
      const t = rawTokens[sigIndices[p]];
      if (t.kind === 'punct' && (t.value === ';' || t.value === '{' || t.value === '}')) break;
      if (t.kind === 'ident' && (t.value === 'class' || t.value === 'interface' || t.value === 'enum' || t.value === 'namespace')) {
        isDeclBlock = true;
        break;
      }
    }

    const precededByBlockHeader =
      prevNonComment !== undefined &&
      (prevNonComment.value === ')' ||
        prevNonComment.value === '=>' ||
        prevNonComment.value === 'else' ||
        prevNonComment.value === 'try' ||
        prevNonComment.value === 'finally' ||
        prevNonComment.value === 'do');

    if (
      hasNewline ||
      hasOwnSemi ||
      precededByBlockHeader ||
      isDeclBlock ||
      (!rawTokens[sigIndices[openS]].isJsxExprBrace && hasExpandedChild)
    ) {
      expandBlocks.add(openS);
    }
  }

  // Emit formatted lines while tracking parentheses depth and indentation.
  const lines: Array<{ text: string; netOpeners: number; leadingClosers: number }> = [];
  let lineText = '';
  let lineTokens: JsToken[] = [];
  let parenDepth = 0;

  const flushLine = () => {
    const trimmed = lineText.trimEnd();
    let leadingClosers = 0;
    for (const t of lineTokens) {
      if (t.kind === 'comment') continue;
      if (t.kind === 'punct' && (t.value === '}' || t.value === ']' || t.value === ')')) {
        leadingClosers += 1;
      } else {
        break;
      }
    }
    let netOpeners = 0;
    for (const t of lineTokens) {
      if (t.kind === 'punct') {
        if (t.value === '{' || t.value === '[' || t.value === '(') netOpeners += 1;
        else if (t.value === '}' || t.value === ']' || t.value === ')') netOpeners -= 1;
      }
    }
    lines.push({ text: trimmed, netOpeners, leadingClosers });
    lineText = '';
    lineTokens = [];
  };

  let prevLineToken: JsToken | undefined;
  let prevPrevLineToken: JsToken | undefined;
  const ternaryStack: number[] = [0];

  const appendToken = (tok: JsToken, nextSig: JsToken | undefined) => {
    let isTernaryColon = false;
    if (tok.kind === 'op' && tok.value === ':' && prevLineToken?.value !== '?' && ternaryStack[ternaryStack.length - 1] > 0) {
      isTernaryColon = true;
      ternaryStack[ternaryStack.length - 1] -= 1;
    }
    const prevRawLineToken = lineTokens[lineTokens.length - 1];
    if (
      lineText.length > 0 &&
      needsSpaceBetween(prevLineToken, tok, nextSig, prevPrevLineToken, isTernaryColon, prevRawLineToken)
    ) {
      lineText += ' ';
    }
    if (tok.kind === 'punct' && (tok.value === '(' || tok.value === '[' || tok.value === '{')) {
      ternaryStack.push(0);
    } else if (tok.kind === 'punct' && (tok.value === ')' || tok.value === ']' || tok.value === '}') && ternaryStack.length > 1) {
      ternaryStack.pop();
    } else if (
      tok.kind === 'op' &&
      tok.value === '?' &&
      nextSig?.value !== ':' &&
      nextSig?.value !== ',' &&
      nextSig?.value !== ')' &&
      nextSig?.value !== ']' &&
      nextSig?.value !== ';'
    ) {
      ternaryStack[ternaryStack.length - 1] += 1;
    }
    lineText += tok.value;
    lineTokens.push(tok);
    if (tok.kind !== 'comment') {
      prevPrevLineToken = prevLineToken;
      prevLineToken = tok;
    }
  };

  for (let s = 0; s < sigIndices.length; s += 1) {
    const idx = sigIndices[s];
    const tok = rawTokens[idx];
    const nlCount = prevNewlineCount.get(idx) ?? 0;
    const nextIdx = s + 1 < sigIndices.length ? sigIndices[s + 1] : undefined;
    const nextTok = nextIdx !== undefined ? rawTokens[nextIdx] : undefined;
    let nextNonCommentTok: JsToken | undefined;
    for (let ns = s + 1; ns < sigIndices.length; ns += 1) {
      const cand = rawTokens[sigIndices[ns]];
      if (cand.kind !== 'comment') {
        nextNonCommentTok = cand;
        break;
      }
    }
    const nextIsLineCommentOnSameLine =
      nextTok?.kind === 'comment' && nextTok.value.startsWith('//') && (prevNewlineCount.get(nextIdx!) ?? 0) === 0;

    if (nlCount > 0 && lineText.length > 0) {
      flushLine();
      prevLineToken = undefined;
      prevPrevLineToken = undefined;
      if (nlCount > 1 && lines.length > 0 && lines[lines.length - 1].text !== '') {
        lines.push({ text: '', netOpeners: 0, leadingClosers: 0 });
      }
    }

    if (tok.kind === 'punct' && tok.value === '}' && closeToOpen.has(s)) {
      const openS = closeToOpen.get(s)!;
      if (expandBlocks.has(openS) && lineText.length > 0) {
        flushLine();
        prevLineToken = undefined;
        prevPrevLineToken = undefined;
      }
    }

    appendToken(tok, nextNonCommentTok);

    if (tok.kind === 'punct') {
      if (tok.value === '(') parenDepth += 1;
      else if (tok.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    }

    if (tok.kind === 'punct' && tok.value === '{' && expandBlocks.has(s) && !nextIsLineCommentOnSameLine) {
      flushLine();
      prevLineToken = undefined;
      prevPrevLineToken = undefined;
      continue;
    }

    if (tok.kind === 'punct' && tok.value === ';' && parenDepth === 0 && nextTok && !nextIsLineCommentOnSameLine) {
      flushLine();
      prevLineToken = undefined;
      prevPrevLineToken = undefined;
      continue;
    }

    if (tok.kind === 'punct' && tok.value === '}' && closeToOpen.has(s)) {
      const openS = closeToOpen.get(s)!;
      if (
        expandBlocks.has(openS) &&
        nextTok &&
        !nextIsLineCommentOnSameLine &&
        nextTok.value !== ';' &&
        nextTok.value !== ',' &&
        nextTok.value !== ')' &&
        nextTok.value !== ']' &&
        nextTok.value !== '.' &&
        !(nextTok.isGenericAngle && nextTok.value === '>') &&
        !(nextTok.kind === 'ident' && CONTINUATION_AFTER_CLOSE_BRACE.has(nextTok.value))
      ) {
        flushLine();
        prevLineToken = undefined;
        prevPrevLineToken = undefined;
      }
    }
  }

  if (lineText.length > 0) {
    flushLine();
  }

  let indent = 0;
  const formattedLines: string[] = [];
  for (const line of lines) {
    if (!line.text) {
      if (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] !== '') {
        formattedLines.push('');
      }
      continue;
    }
    const lineIndent = Math.max(0, indent - line.leadingClosers);
    formattedLines.push(`${'  '.repeat(lineIndent)}${line.text}`);
    indent = Math.max(0, indent + line.netOpeners);
  }

  while (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] === '') {
    formattedLines.pop();
  }

  return { ok: true, formatted: `${formattedLines.join('\n')}\n` };
}

// ============================================================================
// CSS deterministic formatter & syntax validator
// ============================================================================

function validateCssSyntax(code: string): string | null {
  const stack: string[] = [];
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return 'Unterminated CSS comment';
      i = close + 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const res = scanQuoted(code, i, ch);
      if (res.error) return res.error;
      i = res.end;
      continue;
    }
    if (ch === '{' || ch === '(') {
      stack.push(ch);
    } else if (ch === '}' || ch === ')') {
      const expected = ch === '}' ? '{' : '(';
      const top = stack.pop();
      if (!top) return `Unexpected "${ch}"`;
      if (top !== expected) return `Mismatched "${ch}" for "${top}"`;
    }
    i += 1;
  }
  if (stack.length > 0) {
    return `Unclosed "${stack[stack.length - 1]}"`;
  }
  return null;
}

function formatCss(code: string): FormatOutcome {
  const err = validateCssSyntax(code);
  if (err) return { ok: false, error: err };

  let out = '';
  let braceDepth = 0;
  let parenDepth = 0;
  let urlParenDepth: number | null = null;
  let selectorParenDepth: number | null = null;
  let inAtRuleHeader = false;
  let atStatementStart = true;
  let i = 0;

  const pushNewline = () => {
    out = out.replace(/[ \t]+$/, '');
    if (!out.endsWith('\n')) out += '\n';
  };

  const pushIndent = (depth: number) => {
    if (out.endsWith('\n') || out.length === 0) {
      out += '  '.repeat(Math.max(0, depth));
    }
  };

  const isInsideDeclaration = (): boolean => {
    if (braceDepth === 0) return false;
    // Look ahead outside strings/comments to see if `;` or `}` comes before `{`
    let k = i + 1;
    while (k < code.length) {
      const c = code[k];
      if (c === '/' && code[k + 1] === '*') {
        const end = code.indexOf('*/', k + 2);
        k = end === -1 ? code.length : end + 2;
        continue;
      }
      if (c === "'" || c === '"') {
        k = scanQuoted(code, k, c).end;
        continue;
      }
      if (c === '{') return false;
      if (c === ';' || c === '}') return true;
      k += 1;
    }
    return false;
  };

  while (i < code.length) {
    const ch = code[i];

    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      const comment = code.slice(i, close + 2).replace(/\r\n?/g, '\n');
      pushIndent(braceDepth);
      if (out.length > 0 && !out.endsWith('\n') && !out.endsWith(' ')) out += ' ';
      out += comment;
      if (out.endsWith('*/')) {
        // Keep trailing comment inline if preceded by statement, else newline or space
        let k = close + 2;
        while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k += 1;
        if (code[k] === '\n' || code[k] === '\r') {
          pushNewline();
        } else if (code[k] !== undefined && code[k] !== ';' && code[k] !== ',' && code[k] !== ')') {
          out += ' ';
        }
      }
      i = close + 2;
      continue;
    }

    if (ch === "'" || ch === '"') {
      atStatementStart = false;
      const end = scanQuoted(code, i, ch).end;
      pushIndent(braceDepth);
      out += code.slice(i, end);
      i = end;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      let hasNewline = false;
      let j = i;
      while (j < code.length && (code[j] === ' ' || code[j] === '\t' || code[j] === '\n' || code[j] === '\r')) {
        if (code[j] === '\n') hasNewline = true;
        j += 1;
      }
      if (!out.endsWith('\n') && !out.endsWith(' ') && !out.endsWith('(') && out.length > 0) {
        if (hasNewline && code[j] !== undefined && code[j] !== '{' && braceDepth === 0) {
          pushNewline();
        } else {
          out += ' ';
        }
      }
      i = j;
      continue;
    }

    if (ch === '@' && urlParenDepth === null && parenDepth === 0 && atStatementStart) {
      inAtRuleHeader = true;
    }

    if (ch === '(') {
      parenDepth += 1;
      if (urlParenDepth === null && /(?:^|[\s:,(])url$/i.test(out)) {
        urlParenDepth = parenDepth;
      }
      if (inAtRuleHeader && selectorParenDepth === null && /(?:^|[\s:,(])selector$/i.test(out)) {
        selectorParenDepth = parenDepth;
      }
      atStatementStart = false;
      pushIndent(braceDepth);
      out += '(';
      i += 1;
      continue;
    }

    if (ch === ')') {
      if (urlParenDepth === parenDepth) {
        urlParenDepth = null;
      }
      if (selectorParenDepth === parenDepth) {
        selectorParenDepth = null;
      }
      parenDepth = Math.max(0, parenDepth - 1);
      out = out.replace(/[ \t]+$/, '');
      out += ')';
      i += 1;
      continue;
    }

    if (ch === '{') {
      inAtRuleHeader = false;
      selectorParenDepth = null;
      atStatementStart = true;
      out = out.replace(/[ \t]+$/, '');
      if (out.length > 0 && !out.endsWith('\n')) out += ' ';
      out += '{';
      braceDepth += 1;
      pushNewline();
      i += 1;
      continue;
    }

    if (ch === '}') {
      inAtRuleHeader = false;
      selectorParenDepth = null;
      atStatementStart = true;
      braceDepth = Math.max(0, braceDepth - 1);
      out = out.replace(/[ \t]+$/, '');
      if (!out.endsWith('\n') && !out.endsWith('{')) {
        pushNewline();
      }
      pushIndent(braceDepth);
      out += '}';
      pushNewline();
      i += 1;
      continue;
    }

    if (ch === ';') {
      if (urlParenDepth !== null || parenDepth > 0) {
        out += ';';
        i += 1;
        continue;
      }
      inAtRuleHeader = false;
      selectorParenDepth = null;
      atStatementStart = true;
      out = out.replace(/[ \t]+$/, '');
      out += ';';
      // Keep trailing inline comment if present on same line
      let k = i + 1;
      while (k < code.length && (code[k] === ' ' || code[k] === '\t')) k += 1;
      if (!(code[k] === '/' && code[k + 1] === '*')) {
        pushNewline();
      }
      i += 1;
      continue;
    }

    if (ch === ':') {
      const inDecl = isInsideDeclaration();
      const next = code[i + 1];
      const inAtQueryParen =
        inAtRuleHeader &&
        parenDepth > 0 &&
        selectorParenDepth === null &&
        next !== ':' &&
        /[a-zA-Z0-9_-]$/.test(out.replace(/[ \t]+$/, ''));
      atStatementStart = false;
      pushIndent(braceDepth);
      if (inDecl || inAtQueryParen) {
        out = out.replace(/[ \t]+$/, '');
      }
      out += ':';
      if (urlParenDepth === null && (inAtQueryParen || (inDecl && next !== ':'))) {
        out += ' ';
      }
      i += 1;
      continue;
    }

    if (ch === ',') {
      atStatementStart = false;
      if (urlParenDepth !== null) {
        out += ',';
      } else {
        out = out.replace(/[ \t]+$/, '');
        out += ', ';
      }
      i += 1;
      continue;
    }

    atStatementStart = false;
    pushIndent(braceDepth);
    out += ch;
    i += 1;
  }

  const lines = out
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''));

  const compact: string[] = [];
  for (const line of lines) {
    if (!line) {
      if (compact.length > 0 && compact[compact.length - 1] !== '') compact.push('');
      continue;
    }
    compact.push(line);
  }
  while (compact.length > 0 && compact[compact.length - 1] === '') compact.pop();

  return { ok: true, formatted: `${compact.join('\n')}\n` };
}

// ============================================================================
// HTML deterministic formatter & tag validator
// ============================================================================

type HtmlNode =
  | { kind: 'doctype' | 'comment' | 'raw'; value: string }
  | { kind: 'open'; tag: string; raw: string; selfClosing: boolean }
  | { kind: 'close'; tag: string; raw: string }
  | { kind: 'text'; value: string };

function findTagEnd(code: string, start: number): { end: number; error?: string } {
  let i = start + 1;
  let quote: string | null = null;
  while (i < code.length) {
    const ch = code[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return { end: i + 1 };
    }
    i += 1;
  }
  if (quote) return { end: i, error: 'Unterminated attribute quote in HTML tag' };
  const snippet = code.slice(start, Math.min(code.length, start + 24)).trim();
  return { end: i, error: `Unterminated HTML tag "${snippet}"` };
}

function tokenizeHtml(code: string): { ok: true; nodes: HtmlNode[] } | { ok: false; error: string } {
  const nodes: HtmlNode[] = [];
  const tagStack: string[] = [];
  let i = 0;

  const pushText = (text: string) => {
    const normalizedText = text.replace(/\r\n?/g, '\n');
    const last = nodes[nodes.length - 1];
    if (last && last.kind === 'text') {
      last.value += normalizedText;
    } else {
      nodes.push({ kind: 'text', value: normalizedText });
    }
  };

  while (i < code.length) {
    if (code[i] !== '<') {
      const nextLt = code.indexOf('<', i);
      const end = nextLt === -1 ? code.length : nextLt;
      pushText(code.slice(i, end));
      i = end;
      continue;
    }

    if (code.startsWith('<!--', i)) {
      const close = code.indexOf('-->', i + 4);
      if (close === -1) return { ok: false, error: 'Unterminated HTML comment' };
      nodes.push({ kind: 'comment', value: code.slice(i, close + 3).replace(/\r\n?/g, '\n') });
      i = close + 3;
      continue;
    }

    if (/^<!doctype\b/i.test(code.slice(i))) {
      const tagEnd = findTagEnd(code, i);
      if (tagEnd.error) return { ok: false, error: tagEnd.error };
      nodes.push({ kind: 'doctype', value: code.slice(i, tagEnd.end).replace(/\r\n?/g, '\n') });
      i = tagEnd.end;
      continue;
    }

    const restFromLt = code.slice(i);
    const isCloseCandidate = /^<\/[a-zA-Z][a-zA-Z0-9:-]*(?:\s*>|\s*$)/.test(restFromLt);
    const isOpenCandidate = /^<[a-zA-Z][a-zA-Z0-9:-]*(?=[\s/>]|$)/.test(restFromLt);
    if (!isCloseCandidate && !isOpenCandidate) {
      pushText('<');
      i += 1;
      continue;
    }

    const tagEnd = findTagEnd(code, i);
    if (tagEnd.error) return { ok: false, error: tagEnd.error };
    const rawTag = code.slice(i, tagEnd.end).replace(/\r\n?/g, '\n');
    i = tagEnd.end;

    const closeMatch = rawTag.match(/^<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>$/);
    if (closeMatch) {
      const tagName = closeMatch[1].toLowerCase();
      if (VOID_HTML_TAGS.has(tagName)) {
        continue;
      }
      const top = tagStack.pop();
      if (!top) {
        return { ok: false, error: `Unexpected closing tag "</${closeMatch[1]}>"` };
      }
      if (top !== tagName) {
        return { ok: false, error: `Mismatched closing tag "</${closeMatch[1]}>" (expected "</${top}>")` };
      }
      nodes.push({ kind: 'close', tag: tagName, raw: `</${closeMatch[1]}>` });
      continue;
    }

    const openMatch = rawTag.match(/^<([a-zA-Z][a-zA-Z0-9:-]*)/);
    if (!openMatch) {
      pushText(rawTag);
      continue;
    }

    const tagName = openMatch[1].toLowerCase();
    const selfClosing = rawTag.endsWith('/>') || VOID_HTML_TAGS.has(tagName);

    if (!selfClosing && RAW_HTML_ELEMENTS.has(tagName)) {
      const closeRe = new RegExp(`</\\s*${tagName}\\s*>`, 'i');
      const rest = code.slice(i);
      const m = closeRe.exec(rest);
      if (!m) {
        return { ok: false, error: `Unclosed tag "<${openMatch[1]}>"` };
      }
      const rawBlock = rawTag + rest.slice(0, m.index + m[0].length);
      nodes.push({ kind: 'raw', value: rawBlock.replace(/\r\n?/g, '\n') });
      i += m.index + m[0].length;
      continue;
    }

    if (!selfClosing) {
      tagStack.push(tagName);
    }
    nodes.push({ kind: 'open', tag: tagName, raw: rawTag, selfClosing });
  }

  if (tagStack.length > 0) {
    return { ok: false, error: `Unclosed tag "<${tagStack[tagStack.length - 1]}>"` };
  }

  return { ok: true, nodes };
}

function findMatchingCloseIndex(nodes: HtmlNode[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (n.kind === 'open' && !n.selfClosing) depth += 1;
    else if (n.kind === 'close') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return openIdx;
}

function canRenderInlineElement(nodes: HtmlNode[], openIdx: number, closeIdx: number): boolean {
  let hasInlineText = false;
  for (let i = openIdx + 1; i < closeIdx; i += 1) {
    const n = nodes[i];
    if (n.kind === 'doctype' || n.kind === 'comment' || n.kind === 'raw') return false;
    if (n.kind === 'text') {
      if (n.value.includes('\n') && n.value.trim()) return false;
      if (n.value.trim()) hasInlineText = true;
      continue;
    }
    if (n.kind === 'open' && !INLINE_HTML_TAGS.has(n.tag)) {
      return false;
    }
  }
  if (!hasInlineText && closeIdx > openIdx + 1) return false;
  let totalLen = 0;
  for (let i = openIdx; i <= closeIdx; i += 1) {
    const n = nodes[i];
    if (n.kind === 'text') totalLen += n.value.trim().length + 2;
    else if (n.kind === 'open' || n.kind === 'close') totalLen += n.raw.length;
  }
  return totalLen <= 120;
}

function validateHtmlSyntax(code: string): string | null {
  const res = tokenizeHtml(code);
  return res.ok ? null : res.error;
}

function formatHtml(code: string): FormatOutcome {
  const tokenized = tokenizeHtml(code);
  if (!tokenized.ok) return tokenized;

  const { nodes } = tokenized;
  const lines: string[] = [];
  let depth = 0;
  let i = 0;
  let prevEndedWithInlineClose = false;

  while (i < nodes.length) {
    const node = nodes[i];
    if (node.kind === 'text') {
      if (prevEndedWithInlineClose && lines.length > 0 && !/^\s/.test(node.value)) {
        const punctMatch = node.value.match(/^([.,;:!?)\]}"'…]+)(.*)$/s);
        if (punctMatch) {
          lines[lines.length - 1] += punctMatch[1];
          const remainder = punctMatch[2].trim();
          if (remainder) {
            lines.push(`${'  '.repeat(depth)}${remainder}`);
            prevEndedWithInlineClose = false;
          }
          i += 1;
          continue;
        }
      }
      const trimmed = node.value.trim();
      if (trimmed) {
        lines.push(`${'  '.repeat(depth)}${trimmed}`);
        prevEndedWithInlineClose = false;
      }
      i += 1;
      continue;
    }

    if (node.kind === 'doctype' || node.kind === 'comment') {
      lines.push(`${'  '.repeat(depth)}${node.value}`);
      prevEndedWithInlineClose = false;
      i += 1;
      continue;
    }

    if (node.kind === 'raw') {
      const rawLines = node.value.split('\n');
      lines.push(`${'  '.repeat(depth)}${rawLines[0].trimStart()}`);
      for (let r = 1; r < rawLines.length; r += 1) {
        const isClosingScriptOrStyle = r === rawLines.length - 1 && /^\s*<\/\s*(?:script|style)\s*>$/i.test(rawLines[r]);
        lines.push(isClosingScriptOrStyle ? `${'  '.repeat(depth)}${rawLines[r].trimStart()}` : rawLines[r]);
      }
      prevEndedWithInlineClose = false;
      i += 1;
      continue;
    }

    if (node.kind === 'open') {
      if (node.selfClosing) {
        lines.push(`${'  '.repeat(depth)}${node.raw}`);
        prevEndedWithInlineClose = false;
        i += 1;
        continue;
      }

      const closeIdx = findMatchingCloseIndex(nodes, i);
      if (canRenderInlineElement(nodes, i, closeIdx)) {
        let inline = '';
        for (let k = i; k <= closeIdx; k += 1) {
          const inner = nodes[k];
          if (inner.kind === 'text') {
            let collapsed = inner.value.replace(/\s+/g, ' ');
            if (k === i + 1) collapsed = collapsed.trimStart();
            if (k === closeIdx - 1) collapsed = collapsed.trimEnd();
            if (!inner.value.trim() && (nodes[k - 1]?.kind === 'open' || nodes[k + 1]?.kind === 'close')) {
              collapsed = '';
            }
            inline += collapsed;
          } else if (inner.kind === 'open' || inner.kind === 'close') {
            inline += inner.raw;
          }
        }
        lines.push(`${'  '.repeat(depth)}${inline.trim()}`);
        prevEndedWithInlineClose = INLINE_HTML_TAGS.has(node.tag);
        i = closeIdx + 1;
        continue;
      }

      lines.push(`${'  '.repeat(depth)}${node.raw}`);
      depth += 1;
      prevEndedWithInlineClose = false;
      i += 1;
      continue;
    }

    if (node.kind === 'close') {
      depth = Math.max(0, depth - 1);
      lines.push(`${'  '.repeat(depth)}${node.raw}`);
      prevEndedWithInlineClose = INLINE_HTML_TAGS.has(node.tag);
      i += 1;
    }
  }

  return { ok: true, formatted: `${lines.join('\n')}\n` };
}

// ============================================================================
// Python deterministic normalizer & syntax validator
// ============================================================================

function formatPython(code: string): FormatOutcome {
  const normalized = code.replace(/\r\n?/g, '\n');
  const brackets: string[] = [];
  const protectedEndLines = new Set<number>();
  const protectedInteriorLines = new Set<number>();
  let currentLine = 0;
  let expanded = '';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    // Comments: preserve text up to newline
    if (ch === '#') {
      const nl = normalized.indexOf('\n', i);
      const end = nl === -1 ? normalized.length : nl;
      expanded += normalized.slice(i, end);
      i = end;
      continue;
    }

    // Triple-quoted strings
    if (
      (ch === "'" || ch === '"') &&
      normalized[i + 1] === ch &&
      normalized[i + 2] === ch
    ) {
      const delim = ch.repeat(3);
      let j = i + 3;
      let closed = false;
      while (j < normalized.length) {
        if (normalized[j] === '\\') {
          j += 2;
          continue;
        }
        if (normalized.startsWith(delim, j)) {
          j += 3;
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) return { ok: false, error: `Unterminated ${delim} string literal` };
      const literal = normalized.slice(i, j);
      let lineCountInStr = 0;
      for (let k = 0; k < literal.length; k += 1) {
        if (literal[k] === '\n') lineCountInStr += 1;
      }
      if (lineCountInStr > 0) {
        protectedEndLines.add(currentLine);
        for (let ln = currentLine + 1; ln < currentLine + lineCountInStr; ln += 1) {
          protectedInteriorLines.add(ln);
        }
        currentLine += lineCountInStr;
      }
      expanded += literal;
      i = j;
      continue;
    }

    // Single-line strings
    if (ch === "'" || ch === '"') {
      const res = scanQuoted(normalized, i, ch);
      if (res.error) return { ok: false, error: res.error };
      const literal = normalized.slice(i, res.end);
      for (let k = 0; k < literal.length; k += 1) {
        if (literal[k] === '\n') currentLine += 1;
      }
      expanded += literal;
      i = res.end;
      continue;
    }

    if (ch in BRACKET_PAIRS) {
      brackets.push(ch);
    } else if (ch in CLOSING_TO_OPENING) {
      const expected = CLOSING_TO_OPENING[ch];
      const top = brackets.pop();
      if (!top) return { ok: false, error: `Unexpected "${ch}"` };
      if (top !== expected) return { ok: false, error: `Mismatched "${ch}" for "${top}"` };
    }

    if (ch === '\t') {
      expanded += '    ';
    } else {
      if (ch === '\n') {
        currentLine += 1;
      }
      expanded += ch;
    }
    i += 1;
  }

  if (brackets.length > 0) {
    return { ok: false, error: `Unclosed "${brackets[brackets.length - 1]}"` };
  }

  const rawLines = expanded.split('\n');
  const resultLines: string[] = [];
  let consecutiveBlanks = 0;

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    if (protectedInteriorLines.has(idx)) {
      consecutiveBlanks = 0;
      resultLines.push(rawLines[idx]);
      continue;
    }
    const line = protectedEndLines.has(idx) ? rawLines[idx] : rawLines[idx].replace(/[ \t]+$/, '');
    if (line === '') {
      consecutiveBlanks += 1;
      if (consecutiveBlanks <= 2) {
        resultLines.push('');
      }
    } else {
      consecutiveBlanks = 0;
      resultLines.push(line);
    }
  }

  while (resultLines.length > 0 && resultLines[resultLines.length - 1] === '') {
    resultLines.pop();
  }

  return { ok: true, formatted: `${resultLines.join('\n')}\n` };
}

// ============================================================================
// Public entry point
// ============================================================================

function isModelAlive(model: monacoType.editor.ITextModel | null | undefined): model is monacoType.editor.ITextModel {
  return Boolean(model && (typeof model.isDisposed !== 'function' || !model.isDisposed()));
}

function getModelUri(model: monacoType.editor.ITextModel | null | undefined): string | null {
  const uri = model?.uri;
  if (!uri) return null;
  if (typeof uri.toString === 'function' && uri.toString !== Object.prototype.toString) {
    return uri.toString();
  }
  return typeof uri.path === 'string' ? uri.path : null;
}

function applyFormattedContent(
  editor: monacoType.editor.IStandaloneCodeEditor | null | undefined,
  formatted: string,
  onUpdateContent: (nextContent: string) => void
): void {
  const model = editor?.getModel?.();
  if (editor && isModelAlive(model)) {
    const fullRange = typeof model.getFullModelRange === 'function' ? model.getFullModelRange() : undefined;
    if (typeof editor.pushUndoStop === 'function') {
      editor.pushUndoStop();
    }
    if (fullRange && typeof editor.executeEdits === 'function') {
      editor.executeEdits('format-document', [
        {
          range: fullRange,
          text: formatted,
          forceMoveMarkers: true,
        },
      ]);
    } else if (typeof model.setValue === 'function') {
      model.setValue(formatted);
    }
    if (typeof editor.pushUndoStop === 'function') {
      editor.pushUndoStop();
    }
    onUpdateContent(typeof model.getValue === 'function' ? model.getValue() : formatted);
    return;
  }
  onUpdateContent(formatted);
}

export function containsJsxSyntax(code: string): boolean {
  try {
    const lexed = tokenizeJsOrTs(code);
    if (!lexed.ok) return false;
    return lexed.tokens.some((t) => Boolean(t.isJsxTagOpen || t.isJsxTagClose));
  } catch {
    return false;
  }
}

type JsonTokenKind = 'punct' | 'string' | 'atom' | 'comment';

interface JsonToken {
  kind: JsonTokenKind;
  value: string;
  hadNewlineBefore: boolean;
}

function hasJsoncComments(code: string): boolean {
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"') {
      const q = scanQuoted(code, i, '"');
      i = q.end;
      continue;
    }
    if (ch === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) {
      return true;
    }
    i += 1;
  }
  return false;
}

function hasUnsafeJsonNumber(code: string): boolean {
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '"') {
      const q = scanQuoted(code, i, '"');
      i = q.end;
      continue;
    }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      const numMatch = code.slice(i).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/);
      if (numMatch) {
        const raw = numMatch[0];
        const significandDigits = raw.split(/[eE]/)[0].replace(/[-.]/g, '').replace(/^0+/, '');
        if (significandDigits.length > 15) {
          return true;
        }
        i += raw.length;
        continue;
      }
    }
    i += 1;
  }
  return false;
}

function formatJsonLossless(code: string, allowComments: boolean): FormatOutcome {
  const tokens: JsonToken[] = [];
  const stack: string[] = [];
  let sawNewline = false;
  let i = 0;

  while (i < code.length) {
    const ch = code[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      if (ch === '\n' || ch === '\r') sawNewline = true;
      i += 1;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      if (!allowComments) return { ok: false, error: 'Comments are not allowed in JSON' };
      const nl = code.indexOf('\n', i + 2);
      const end = nl === -1 ? code.length : nl;
      tokens.push({ kind: 'comment', value: code.slice(i, end).replace(/\r$/, ''), hadNewlineBefore: sawNewline });
      sawNewline = false;
      i = end;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      if (!allowComments) return { ok: false, error: 'Comments are not allowed in JSON' };
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return { ok: false, error: 'Unterminated block comment' };
      tokens.push({ kind: 'comment', value: code.slice(i, close + 2).replace(/\r\n?/g, '\n'), hadNewlineBefore: sawNewline });
      sawNewline = false;
      i = close + 2;
      continue;
    }
    if (ch === '"') {
      const q = scanQuoted(code, i, '"');
      if (q.error) return { ok: false, error: q.error };
      tokens.push({ kind: 'string', value: code.slice(i, q.end), hadNewlineBefore: sawNewline });
      sawNewline = false;
      i = q.end;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      tokens.push({ kind: 'punct', value: ch, hadNewlineBefore: sawNewline });
      sawNewline = false;
      i += 1;
      continue;
    }
    if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      const top = stack.pop();
      if (!top) return { ok: false, error: `Unexpected "${ch}"` };
      if (top !== expected) return { ok: false, error: `Mismatched "${ch}" for "${top}"` };
      tokens.push({ kind: 'punct', value: ch, hadNewlineBefore: sawNewline });
      sawNewline = false;
      i += 1;
      continue;
    }
    if (ch === ':' || ch === ',') {
      tokens.push({ kind: 'punct', value: ch, hadNewlineBefore: sawNewline });
      sawNewline = false;
      i += 1;
      continue;
    }
    const atomMatch = code.slice(i).match(/^(?:-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|(?:true|false|null)\b)/);
    if (atomMatch) {
      tokens.push({ kind: 'atom', value: atomMatch[0], hadNewlineBefore: sawNewline });
      sawNewline = false;
      i += atomMatch[0].length;
      continue;
    }
    return { ok: false, error: `Unexpected token "${ch}"` };
  }

  if (stack.length > 0) {
    return { ok: false, error: `Unclosed "${stack[stack.length - 1]}"` };
  }

  let out = '';
  let indent = 0;
  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx];
    const prev = idx > 0 ? tokens[idx - 1] : undefined;
    const next = idx + 1 < tokens.length ? tokens[idx + 1] : undefined;

    if (tok.kind === 'comment') {
      const isTrailingOnSameLine =
        !tok.hadNewlineBefore &&
        prev !== undefined &&
        !(prev.kind === 'comment' && prev.value.startsWith('//'));
      if (isTrailingOnSameLine && out.length > 0 && !out.endsWith('\n')) {
        out = `${out.replace(/ +$/, '')} ${tok.value}`;
      } else {
        if (out.length > 0 && !out.endsWith('\n')) out += '\n';
        out += `${'  '.repeat(indent)}${tok.value}`;
      }
      if (tok.value.startsWith('//') || (next && next.hadNewlineBefore)) {
        out += '\n';
      }
      continue;
    }

    if (tok.kind === 'punct' && (tok.value === '{' || tok.value === '[')) {
      const closing = tok.value === '{' ? '}' : ']';
      if (next?.kind === 'punct' && next.value === closing) {
        if (out.endsWith('\n')) out += '  '.repeat(indent);
        else if (prev?.kind === 'comment') out += ' ';
        out += `${tok.value}${closing}`;
        idx += 1;
        continue;
      }
      if (out.endsWith('\n')) out += '  '.repeat(indent);
      else if (prev?.kind === 'comment') out += ' ';
      out += `${tok.value}\n`;
      indent += 1;
      continue;
    }

    if (tok.kind === 'punct' && (tok.value === '}' || tok.value === ']')) {
      indent = Math.max(0, indent - 1);
      if (out.length > 0 && !out.endsWith('\n')) out += '\n';
      out += `${'  '.repeat(indent)}${tok.value}`;
      continue;
    }

    if (tok.kind === 'punct' && tok.value === ':') {
      out += ': ';
      continue;
    }

    if (tok.kind === 'punct' && tok.value === ',') {
      out += ',';
      const nextIsSameLineComment = next?.kind === 'comment' && !next.hadNewlineBefore;
      if (!nextIsSameLineComment) {
        out += '\n';
      }
      continue;
    }

    if (out.endsWith('\n') || out.length === 0) {
      out += '  '.repeat(indent);
    } else if (prev?.kind === 'comment') {
      out += ' ';
    }
    out += tok.value;
  }

  return { ok: true, formatted: `${out.replace(/\n+$/, '')}\n` };
}

const NATIVE_MONACO_FORMAT_LANGUAGES = new Set(['typescript', 'javascript', 'css', 'html']);

function isLikelyAlreadyFormattedByMonaco(
  language: string,
  content: string,
  fallbackFormatted: string
): boolean {
  const normalized = content.replace(/\r\n?/g, '\n');
  if (normalized === fallbackFormatted) return true;
  if (/[ \t]$/m.test(normalized) && !/[ \t]$/m.test(fallbackFormatted)) return false;

  if (language === 'html') {
    const collapseHtml = (s: string) => s.replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
    if (collapseHtml(normalized) !== collapseHtml(fallbackFormatted)) return false;
    if (fallbackFormatted.trimEnd().includes('\n') && !normalized.trimEnd().includes('\n')) {
      return false;
    }
  } else {
    const collapseCode = (s: string) => s.replace(/\s+/g, ' ').trim();
    if (collapseCode(normalized) !== collapseCode(fallbackFormatted)) return false;
  }

  const normalizedTrimmed = normalized.trimEnd();
  if (normalizedTrimmed.includes('\n')) {
    const fallbackHasIndent = /^[ ]{2,}/m.test(fallbackFormatted);
    const contentHasIndent = /^(?:[ ]{2,}|\t)/m.test(normalizedTrimmed);
    if (fallbackHasIndent && !contentHasIndent) return false;

    const normNonEmpty = normalizedTrimmed.split('\n').filter((l) => l.trim().length > 0);
    const fallbackNonEmpty = fallbackFormatted.trimEnd().split('\n').filter((l) => l.trim().length > 0);
    for (const line of normNonEmpty) {
      const ws = line.match(/^[ \t]*/)?.[0] ?? '';
      if (ws.includes(' ') && ws.includes('\t')) return false;
      if (ws.includes(' ') && ws.length % 2 !== 0 && !line.trimStart().startsWith('*')) return false;
    }
    if (
      normNonEmpty.length === fallbackNonEmpty.length &&
      normNonEmpty.every((l, idx) => l.trim() === fallbackNonEmpty[idx].trim())
    ) {
      for (let idx = 0; idx < normNonEmpty.length; idx += 1) {
        const normWs = normNonEmpty[idx].match(/^[ \t]*/)?.[0].length ?? 0;
        const fbWs = fallbackNonEmpty[idx].match(/^[ ]*/)?.[0].length ?? 0;
        if ((fbWs > 0 && normWs === 0) || (fbWs === 0 && normWs > 0)) return false;
      }
    }
  }

  return true;
}

function runFallbackFormatter(language: string, source: string): FormatOutcome | null {
  switch (language) {
    case 'javascript':
    case 'typescript':
      return formatJsOrTs(source);
    case 'css':
      return formatCss(source);
    case 'html':
      return formatHtml(source);
    case 'python':
      return formatPython(source);
    case 'json':
      return formatJsonLossless(source, true);
    default:
      return null;
  }
}

export async function formatActiveDocument(options: FormatDocumentOptions): Promise<FormatDocumentResult> {
  const { content, language, editor, onUpdateContent, onSwitchLanguage } = options;
  const initialModel = editor?.getModel?.();
  const hadLiveModel = isModelAlive(initialModel);
  const initialUri = getModelUri(initialModel);
  const sourceContent = hadLiveModel ? initialModel.getValue() : content;

  const isSameActiveModel = (): boolean => {
    if (!hadLiveModel) return true;
    if (!isModelAlive(initialModel)) return false;
    const activeModel = editor?.getModel?.();
    if (!isModelAlive(activeModel)) return false;
    if (activeModel !== initialModel) return false;
    return getModelUri(activeModel) === initialUri;
  };

  if (!sourceContent.trim()) {
    toast.info('Document is empty — nothing to format.');
    return { status: 'empty', language };
  }

  let effectiveLanguage = language;
  if (effectiveLanguage === 'plaintext') {
    const detected = detectLanguageFromContent(sourceContent);
    if (!detected) {
      toast.info('No formatter available for Plain Text. Select a language or paste recognizable code.');
      return { status: 'unsupported', language: 'plaintext' };
    }
    effectiveLanguage = detected;
    if (onSwitchLanguage) {
      await onSwitchLanguage(detected);
      if (!isSameActiveModel()) {
        return { status: 'unchanged', language: effectiveLanguage };
      }
    }
    toast.info(`No formatter for Plain Text — auto-detected ${languageLabel(detected)}...`);
  }

  const label = languageLabel(effectiveLanguage);
  let isJsonc = false;

  if (effectiveLanguage === 'json') {
    const liveModel = editor?.getModel?.();
    const jsonSource = isModelAlive(liveModel) ? liveModel.getValue() : sourceContent;
    const jsonUri = getModelUri(liveModel) ?? initialUri ?? '';
    isJsonc = /\.jsonc(?:$|[?#])/i.test(jsonUri) || hasJsoncComments(jsonSource);
    if (!isJsonc) {
      try {
        const parsed = JSON.parse(jsonSource);
        let formatted: string;
        if (hasUnsafeJsonNumber(jsonSource)) {
          const lossless = formatJsonLossless(jsonSource, false);
          if (!lossless.ok) {
            toast.error(`Cannot format JSON: ${lossless.error}`);
            return { status: 'error', language: effectiveLanguage, error: lossless.error };
          }
          formatted = lossless.formatted;
        } else {
          formatted = `${JSON.stringify(parsed, null, 2)}\n`;
        }
        if (formatted === jsonSource) {
          toast.success(`Document formatted (${label} — already clean).`);
          return { status: 'unchanged', language: effectiveLanguage, content: jsonSource };
        }
        applyFormattedContent(editor, formatted, onUpdateContent);
        toast.success(`Document formatted (${label}).`);
        return { status: 'formatted', language: effectiveLanguage, content: formatted };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        toast.error(`Cannot format JSON: ${message}`);
        return { status: 'error', language: effectiveLanguage, error: message };
      }
    }
  }

  if (effectiveLanguage === 'css') {
    const preCssModel = editor?.getModel?.();
    const cssSource = isModelAlive(preCssModel) ? preCssModel.getValue() : sourceContent;
    const cssError = validateCssSyntax(cssSource);
    if (cssError) {
      toast.error(`Cannot format ${label}: ${cssError}`);
      return { status: 'error', language: effectiveLanguage, error: cssError };
    }
  }

  if (effectiveLanguage === 'html') {
    const preHtmlModel = editor?.getModel?.();
    const htmlSource = isModelAlive(preHtmlModel) ? preHtmlModel.getValue() : sourceContent;
    const htmlError = validateHtmlSyntax(htmlSource);
    if (htmlError) {
      toast.error(`Cannot format ${label}: ${htmlError}`);
      return { status: 'error', language: effectiveLanguage, error: htmlError };
    }
  }

  const hasBuiltInFallback =
    effectiveLanguage === 'javascript' ||
    effectiveLanguage === 'typescript' ||
    effectiveLanguage === 'css' ||
    effectiveLanguage === 'html' ||
    effectiveLanguage === 'python' ||
    (effectiveLanguage === 'json' && isJsonc);

  const preMonacoModel = editor?.getModel?.();
  const preMonacoContent = isModelAlive(preMonacoModel) ? preMonacoModel.getValue() : sourceContent;
  const skipMonacoForExtensionlessJsx =
    (effectiveLanguage === 'typescript' || effectiveLanguage === 'javascript') &&
    !/\.[jt]sx$/i.test(preMonacoModel?.uri?.path ?? '') &&
    containsJsxSyntax(preMonacoContent);

  // Try Monaco's native formatter first when available (except Python which uses our normalizer,
  // and extensionless models with JSX where Monaco's non-TSX worker corrupts markup).
  if (effectiveLanguage !== 'python' && !skipMonacoForExtensionlessJsx) {
    const action = editor?.getAction?.('editor.action.formatDocument');
    const isSupported = Boolean(action && (typeof action.isSupported !== 'function' || action.isSupported()));
    if (isSupported && action) {
      const preRunModel = editor?.getModel?.();
      const before = isModelAlive(preRunModel) ? preRunModel.getValue() : sourceContent;
      let monacoErrored = false;
      try {
        await action.run();
      } catch {
        monacoErrored = true;
        // Fall through to deterministic fallback if available
      }
      if (!isSameActiveModel()) {
        return { status: 'unchanged', language: effectiveLanguage };
      }
      const postRunModel = editor?.getModel?.();
      if (isModelAlive(postRunModel)) {
        const after = postRunModel.getValue();
        if (after !== before) {
          if (effectiveLanguage === 'html') {
            const postHtmlError = validateHtmlSyntax(after);
            if (postHtmlError) {
              toast.error(`Cannot format ${label}: ${postHtmlError}`);
              return { status: 'error', language: effectiveLanguage, error: postHtmlError };
            }
          }
          onUpdateContent(after);
          toast.success(`Document formatted (${label}).`);
          return { status: 'formatted', language: effectiveLanguage, content: after };
        }
        if (
          !monacoErrored &&
          (NATIVE_MONACO_FORMAT_LANGUAGES.has(effectiveLanguage) || (effectiveLanguage === 'json' && isJsonc))
        ) {
          const fallbackCheck = runFallbackFormatter(effectiveLanguage, after);
          if (
            fallbackCheck &&
            fallbackCheck.ok &&
            isLikelyAlreadyFormattedByMonaco(effectiveLanguage, after, fallbackCheck.formatted)
          ) {
            toast.success(`Document formatted (${label} — already clean).`);
            return { status: 'unchanged', language: effectiveLanguage, content: after };
          }
        }
      }
    }
  }

  if (!hasBuiltInFallback) {
    toast.info(`No formatter available for ${label}.`);
    return { status: 'unsupported', language: effectiveLanguage };
  }

  if (!isSameActiveModel()) {
    return { status: 'unchanged', language: effectiveLanguage };
  }
  const currentModel = editor?.getModel?.();
  const currentContent = isModelAlive(currentModel) ? currentModel.getValue() : sourceContent;
  const fallback = runFallbackFormatter(effectiveLanguage, currentContent);
  if (!fallback) {
    toast.info(`No formatter available for ${label}.`);
    return { status: 'unsupported', language: effectiveLanguage };
  }

  if (!fallback.ok) {
    toast.error(`Cannot format ${label}: ${fallback.error}`);
    return { status: 'error', language: effectiveLanguage, error: fallback.error };
  }

  if (fallback.formatted === currentContent) {
    toast.success(`Document formatted (${label} — already clean).`);
    return { status: 'unchanged', language: effectiveLanguage, content: currentContent };
  }

  applyFormattedContent(editor, fallback.formatted, onUpdateContent);
  toast.success(`Document formatted (${label}).`);
  return { status: 'formatted', language: effectiveLanguage, content: fallback.formatted };
}
