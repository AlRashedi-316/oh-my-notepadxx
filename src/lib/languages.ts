// Oh My NotepadXX — central language registry.
// Single source of truth for the language dropdown, extension detection and
// download extensions. The `id` values are Monaco language ids, so no
// separate language system is introduced.

export interface LanguageInfo {
  /** Monaco language id */
  id: string;
  /** Label shown in the language dropdown */
  label: string;
  /** Default extension used when downloading a file whose name has no extension */
  defaultExtension: string;
  /** All extensions (lower-case, without dot) that map to this language */
  extensions: string[];
}

// Order matches the upstream NotepadXX dropdown; C# is the only addition.
export const LANGUAGES: LanguageInfo[] = [
  { id: 'plaintext', label: 'Plain Text', defaultExtension: 'txt', extensions: ['txt', 'text', 'log'] },
  { id: 'javascript', label: 'JavaScript', defaultExtension: 'js', extensions: ['js', 'mjs', 'cjs', 'jsx'] },
  { id: 'typescript', label: 'TypeScript', defaultExtension: 'ts', extensions: ['ts', 'mts', 'cts', 'tsx'] },
  { id: 'python', label: 'Python', defaultExtension: 'py', extensions: ['py', 'pyw'] },
  { id: 'html', label: 'HTML', defaultExtension: 'html', extensions: ['html', 'htm', 'xhtml'] },
  { id: 'css', label: 'CSS', defaultExtension: 'css', extensions: ['css'] },
  { id: 'json', label: 'JSON', defaultExtension: 'json', extensions: ['json', 'jsonc', 'webmanifest'] },
  { id: 'xml', label: 'XML', defaultExtension: 'xml', extensions: ['xml', 'svg', 'xsd', 'xsl', 'xslt', 'plist'] },
  { id: 'markdown', label: 'Markdown', defaultExtension: 'md', extensions: ['md', 'markdown', 'mdown'] },
  { id: 'sql', label: 'SQL', defaultExtension: 'sql', extensions: ['sql'] },
  { id: 'shell', label: 'Shell', defaultExtension: 'sh', extensions: ['sh', 'bash', 'zsh'] },
  { id: 'yaml', label: 'YAML', defaultExtension: 'yml', extensions: ['yml', 'yaml'] },
  { id: 'java', label: 'Java', defaultExtension: 'java', extensions: ['java'] },
  { id: 'cpp', label: 'C++', defaultExtension: 'cpp', extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'] },
  { id: 'c', label: 'C', defaultExtension: 'c', extensions: ['c', 'h'] },
  { id: 'csharp', label: 'C#', defaultExtension: 'cs', extensions: ['cs', 'csx'] },
  { id: 'php', label: 'PHP', defaultExtension: 'php', extensions: ['php', 'phtml'] },
  { id: 'ruby', label: 'Ruby', defaultExtension: 'rb', extensions: ['rb'] },
  { id: 'go', label: 'Go', defaultExtension: 'go', extensions: ['go'] },
  { id: 'rust', label: 'Rust', defaultExtension: 'rs', extensions: ['rs'] },
];

// [Sprint 4 - F18] All languages including Mermaid for editor UI dropdown while preserving LANGUAGES.length === 20 invariant
export const ALL_LANGUAGES: LanguageInfo[] = [
  ...LANGUAGES,
  { id: 'mermaid', label: 'Mermaid', defaultExtension: 'mmd', extensions: ['mmd', 'mermaid'] },
];

const mermaidInfo: LanguageInfo = {
  id: 'mermaid',
  label: 'Mermaid',
  defaultExtension: 'mmd',
  extensions: ['mmd', 'mermaid'],
};

const byId = new Map(LANGUAGES.map((l) => [l.id, l]));
const byExtension = new Map<string, string>();
for (const lang of LANGUAGES) {
  for (const ext of lang.extensions) byExtension.set(ext, lang.id);
}

/** Returns the extension of a file name (lower-case, without dot), or '' if none. */
export function extensionOf(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf('.');
  // No dot, leading dot only (".env"), or trailing dot ("file.") → no extension
  if (dot <= 0 || dot === trimmed.length - 1) return '';
  const ext = trimmed.slice(dot + 1).toLowerCase();
  // Reject things that are clearly not extensions (spaces, path chars)
  return /^[a-z0-9_+-]+$/.test(ext) ? ext : '';
}

/** True when the name ends with an extension. */
export function hasExtension(name: string): boolean {
  return extensionOf(name) !== '';
}

/** Detects the Monaco language id from a file name. Returns undefined for unknown/missing extensions. */
export function detectLanguage(name: string): string | undefined {
  const ext = extensionOf(name);
  if (ext === 'mmd' || ext === 'mermaid') return 'mermaid';
  return ext ? byExtension.get(ext) : undefined;
}

export function getLanguage(id: string): LanguageInfo | undefined {
  if (id === 'mermaid') return mermaidInfo;
  return byId.get(id);
}

export function languageLabel(id: string): string {
  if (id === 'mermaid') return 'Mermaid';
  return byId.get(id)?.label ?? id;
}

/**
 * Default extension for a language. Behaviour identical to upstream NotepadXX's
 * `getExtension` (unknown languages fall back to 'txt').
 */
export function getExtension(lang: string): string {
  if (lang === 'mermaid') return 'mmd';
  return byId.get(lang)?.defaultExtension ?? 'txt';
}

/**
 * File name used when downloading. If the tab name already has an extension it
 * is used as-is (avoids "index.html.html"); otherwise upstream behaviour is kept
 * and the language's extension is appended.
 */
export function downloadFileName(name: string, language: string): string {
  const base = name.trim() || 'Untitled';
  return hasExtension(base) ? base : `${base}.${getExtension(language)}`;
}

/**
 * Normalizes a language string or alias (e.g. 'js', 'py', 'ts', 'sh', 'bash')
 * to its corresponding Monaco language identifier ('javascript', 'python', etc.).
 */
export function normalizeLanguageId(raw: string): string {
  const clean = raw.toLowerCase().trim();
  if (clean === 'mermaid' || clean === 'mmd') return 'mermaid';
  if (byId.has(clean)) return clean;
  const mapped = byExtension.get(clean);
  if (mapped) return mapped;
  if (clean === 'bash' || clean === 'zsh') return 'shell';
  return clean;
}

const HTML_FRAGMENT_TAGS =
  'div|section|main|article|header|footer|nav|aside|form|table|thead|tbody|ul|ol|li|p|h[1-6]|script|style|template|button|input|span';
const HTML_VOID_TAGS = 'area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr';
const HTML_FRAGMENT_OPEN_RE = new RegExp(`<(${HTML_FRAGMENT_TAGS})(?:\\s[^>]*)?>`, 'i');
const HTML_FRAGMENT_CLOSE_RE = new RegExp(`</(${HTML_FRAGMENT_TAGS})\\s*>`, 'i');
const HTML_FRAGMENT_SELF_CLOSE_RE = new RegExp(
  `<(?:${HTML_FRAGMENT_TAGS}|${HTML_VOID_TAGS})(?:\\s+(?:"[^"]*"|'[^']*'|[^/>"']|/(?!>))*)?/>`,
  'i'
);
const HTML_LEADING_TAG_RE = /^(?:<!--[\s\S]*?-->\s*)*<(?:!--|(?:a|abbr|address|area|article|aside|audio|b|base|blockquote|body|br|button|canvas|caption|code|col|colgroup|data|datalist|dd|del|details|dfn|dialog|div|dl|dt|em|embed|fieldset|figcaption|figure|footer|form|h[1-6]|head|header|hr|i|iframe|img|input|ins|kbd|label|legend|li|link|main|map|mark|menu|meta|meter|nav|noscript|object|ol|optgroup|option|output|p|param|picture|pre|progress|q|s|samp|script|section|select|small|source|span|strong|style|sub|summary|sup|table|tbody|td|template|textarea|tfoot|th|thead|time|title|tr|track|u|ul|var|video|wbr)(?=[\s/>]))/i;

function stripCssComments(input: string): string {
  return input.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

function stripCssFunctionalPseudosAndAttrs(selector: string): string {
  let cleaned = selector.replace(/\[[^\]]*\]/g, '');
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned.replace(/:+[a-z-]+\([^()]*\)/gi, '');
  }
  return cleaned;
}

function looksLikeCss(sample: string): boolean {
  const cleaned = stripCssComments(sample);
  if (
    /^\s*@(?:import\s+(?:url\(|['"])|media\b[^{]*\{|supports\b[^{]*\{|container\b[^{]*\{|(?:-[a-z]+-)?keyframes\s+[\w-]+\s*\{|font-face\s*\{|layer\b[^{;]*(?:\{|;))/m.test(
      cleaned
    )
  ) {
    return true;
  }
  if (/(?:^|[\s}])\s*:root\s*\{/m.test(cleaned)) {
    return true;
  }

  // Match `selector { prop: value; }` without matching JSON `{ "k": "v" }`, JS objects, or prose.
  const ruleRe = /(?:^|[{};])\s*([^\s{};][^{};]*?)\s*\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = ruleRe.exec(cleaned)) !== null) {
    const selector = match[1].trim();
    const body = match[2].trim();
    if (!selector || !body) continue;
    // Require at least one semicolon declaration terminator to reject JS object literals and prose
    if (!body.includes(';')) continue;
    // Reject JS/TS/code constructs before `{`
    if (
      /(?:=>|:\s+|^\s*(?:if|else|for|while|switch|try|catch|finally|return|const|let|var|function|class|interface|type|struct|enum)\b)/.test(
        selector
      )
    ) {
      continue;
    }
    // Reject `=`, `(`, or `)` outside [attr=val] and :pseudo(...)
    const selectorCore = stripCssFunctionalPseudosAndAttrs(selector);
    if (selectorCore.includes('=') || selectorCore.includes('(') || selectorCore.includes(')')) {
      continue;
    }
    if (/^(?:[.#*:&[]|[a-z][a-z0-9-]*(?:$|[\s,.:#[>+~]))/.test(selector)) {
      const decls = body.split(';').map((d) => d.trim()).filter(Boolean);
      const hasDeclaration = decls.some((decl) => {
        const colonIdx = decl.indexOf(':');
        if (colonIdx <= 0) return false;
        const prop = decl.slice(0, colonIdx).trim();
        const val = decl.slice(colonIdx + 1).trim();
        return (
          val.length > 0 &&
          /^(?:--[a-zA-Z0-9_-]+|-[a-z]+-[a-z-]+|[a-z][a-z-]*)$/.test(prop)
        );
      });
      if (hasDeclaration) return true;
    }
  }
  return false;
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'typeof',
  'void',
  'delete',
  'await',
  'yield',
  'in',
  'instanceof',
  'new',
  'else',
  'do',
  'of',
]);

function skipWs(str: string, idx: number): number {
  let k = idx;
  while (k < str.length && (str[k] === ' ' || str[k] === '\t' || str[k] === '\n' || str[k] === '\r')) {
    k += 1;
  }
  return k;
}

function skipWsBack(str: string, idx: number): number {
  let k = idx;
  while (k >= 0 && (str[k] === ' ' || str[k] === '\t' || str[k] === '\n' || str[k] === '\r')) {
    k -= 1;
  }
  return k;
}

function canStartRegex(code: string, slashIndex: number, out: string): boolean {
  // Never treat JSX closing tags (`</tag>` or `</>`) as regex start.
  if (slashIndex > 0 && code[slashIndex - 1] === '<') return false;

  const k = skipWsBack(out, out.length - 1);
  if (k < 0) return true;

  const last = out[k];
  if (last === '+' || last === '-') {
    return !(k > 0 && out[k - 1] === last);
  }
  if ('([{,;:=?!&|^~*%<>/'.includes(last)) {
    return true;
  }
  if (/[A-Za-z0-9_$]/.test(last)) {
    let start = k;
    while (start > 0 && /[A-Za-z0-9_$]/.test(out[start - 1])) {
      start -= 1;
    }
    const word = out.slice(start, k + 1);
    if (!REGEX_PRECEDING_KEYWORDS.has(word)) return false;
    const beforeWord = skipWsBack(out, start - 1);
    return beforeWord < 0 || out[beforeWord] !== '.';
  }
  return false;
}

function scanRegexLiteral(code: string, start: number): number | null {
  let j = start + 1;
  let inClass = false;
  while (j < code.length) {
    const ch = code[j];
    if (ch === '\\') {
      if (j + 1 >= code.length || code[j + 1] === '\n' || code[j + 1] === '\r') return null;
      j += 2;
      continue;
    }
    if (ch === '\n' || ch === '\r') {
      return null;
    }
    if (ch === '[') {
      inClass = true;
    } else if (ch === ']' && inClass) {
      inClass = false;
    } else if (ch === '/' && !inClass) {
      j += 1;
      while (j < code.length && /[a-zA-Z]/.test(code[j])) j += 1;
      return j;
    }
    j += 1;
  }
  return null;
}

function stripJsCommentsAndStrings(code: string): string {
  let out = '';
  let i = 0;

  const scanTemplateBody = (start: number): number => {
    let k = start + 1;
    out += '`';
    while (k < code.length) {
      const ch = code[k];
      if (ch === '\\') {
        k += 2;
        continue;
      }
      if (ch === '`') {
        out += '`';
        return k + 1;
      }
      if (ch === '$' && code[k + 1] === '{') {
        out += '${';
        k += 2;
        let depth = 1;
        while (k < code.length && depth > 0) {
          const c = code[k];
          if (c === '\\') {
            k += 2;
            continue;
          }
          if (c === '/' && code[k + 1] === '/') {
            const nl = code.indexOf('\n', k + 2);
            k = nl === -1 ? code.length : nl;
            continue;
          }
          if (c === '/' && code[k + 1] === '*') {
            const close = code.indexOf('*/', k + 2);
            out += ' ';
            k = close === -1 ? code.length : close + 2;
            continue;
          }
          if (c === '/' && canStartRegex(code, k, out)) {
            const regexEnd = scanRegexLiteral(code, k);
            if (regexEnd !== null) {
              out += "''";
              k = regexEnd;
              continue;
            }
          }
          if (c === "'" || c === '"') {
            k = scanQuotedLiteral(k, c);
            continue;
          }
          if (c === '`') {
            k = scanTemplateBody(k);
            continue;
          }
          if (c === '{') depth += 1;
          else if (c === '}') depth -= 1;
          out += c;
          k += 1;
        }
        continue;
      }
      k += 1;
    }
    out += '`';
    return k;
  };

  const scanQuotedLiteral = (start: number, quote: string): number => {
    let j = start + 1;
    while (j < code.length) {
      if (code[j] === '\\') {
        j += 2;
        continue;
      }
      if (code[j] === '\n' || code[j] === '\r') break;
      if (code[j] === quote) {
        j += 1;
        break;
      }
      j += 1;
    }
    out += `${quote}${quote}`;
    return j;
  };

  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      i = nl === -1 ? code.length : nl;
      continue;
    }
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      out += ' ';
      i = close === -1 ? code.length : close + 2;
      continue;
    }
    if (ch === '/' && canStartRegex(code, i, out)) {
      const regexEnd = scanRegexLiteral(code, i);
      if (regexEnd !== null) {
        out += "''";
        i = regexEnd;
        continue;
      }
    }
    if (ch === "'" || ch === '"') {
      i = scanQuotedLiteral(i, ch);
      continue;
    }
    if (ch === '`') {
      i = scanTemplateBody(i);
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function findMatchingDelimiter(str: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < str.length; i += 1) {
    if (str[i] === openCh) depth += 1;
    else if (str[i] === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingDelimiterBack(str: string, closeIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = closeIdx; i >= 0; i -= 1) {
    if (str[i] === closeCh) depth += 1;
    else if (str[i] === openCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const ANGLE_ARG = '<[^<>\\n]*(?:<[^<>\\n]+>[^<>\\n]*)*>';
const TS_TYPE_ATOM_SOURCE = `(?:string|number|boolean|any|unknown|void|never|null|undefined|object|symbol|bigint|true|false|''|""|\`\`|-?\\d+(?:\\.\\d+)?|Record${ANGLE_ARG}|Array${ANGLE_ARG}|Promise${ANGLE_ARG}|Readonly${ANGLE_ARG}|[A-Z][\\w$]*(?:\\.[A-Z][\\w$]*)*(?:${ANGLE_ARG})?)`;
const TS_TYPE_ATOM_START_RE = new RegExp(`^${TS_TYPE_ATOM_SOURCE}`);

function scanTsTypeEnd(str: string, startIdx: number, depth = 0): number {
  if (depth > 8) return -1;
  let idx = skipWs(str, startIdx);
  while (idx < str.length) {
    const modMatch = str.slice(idx).match(/^(?:readonly|keyof|typeof)\s+/);
    if (modMatch) {
      idx = skipWs(str, idx + modMatch[0].length);
    }

    const ch = str[idx];
    if (ch === '{' || ch === '[') {
      const close = findMatchingDelimiter(str, idx, ch, ch === '{' ? '}' : ']');
      if (close === -1) return -1;
      idx = close + 1;
    } else if (ch === '(') {
      const close = findMatchingDelimiter(str, idx, '(', ')');
      if (close === -1) return -1;
      const afterParen = skipWs(str, close + 1);
      if (str.startsWith('=>', afterParen)) {
        return scanTsTypeEnd(str, afterParen + 2, depth + 1);
      }
      const innerEnd = scanTsTypeEnd(str, idx + 1, depth + 1);
      if (innerEnd === -1 || skipWs(str, innerEnd) !== close) return -1;
      idx = close + 1;
    } else {
      const atomMatch = str.slice(idx).match(TS_TYPE_ATOM_START_RE);
      if (!atomMatch) return -1;
      idx += atomMatch[0].length;
    }

    while (str.startsWith('[]', skipWs(str, idx))) {
      idx = skipWs(str, idx) + 2;
    }

    const sepIdx = skipWs(str, idx);
    const sep = str[sepIdx];
    if ((sep === '|' || sep === '&') && str[sepIdx + 1] !== sep) {
      idx = skipWs(str, sepIdx + 1);
      depth += 1;
      if (depth > 8) return -1;
      continue;
    }
    return idx;
  }
  return -1;
}

function stripTrailingGenericParams(beforeParen: string): string {
  if (!beforeParen.endsWith('>')) return beforeParen;
  let depth = 0;
  for (let i = beforeParen.length - 1; i >= 0; i -= 1) {
    const ch = beforeParen[i];
    if (ch === '\n' || ch === '\r') return beforeParen;
    // Ignore `=>` inside generic constraints like `<T extends (a: number) => string>`
    if (ch === '>' && !(i > 0 && beforeParen[i - 1] === '=')) {
      depth += 1;
    } else if (ch === '<') {
      depth -= 1;
      if (depth === 0) {
        return beforeParen.slice(0, i).trimEnd();
      }
    }
  }
  return beforeParen;
}

type ParenContext = 'function' | 'method' | 'arrow' | 'none';

function classifyParenContext(
  jsSample: string,
  openParenIdx: number,
  closeParenIdx: number
): ParenContext {
  const beforeRaw = jsSample.slice(0, openParenIdx).trimEnd();
  const before = stripTrailingGenericParams(beforeRaw);

  if (/(?:^|[\s;={}(),:[!&|?])(?:async\s+)?function(?:\s*\*)?(?:\s+[A-Za-z_$][\w$]*)?$/.test(before)) {
    return 'function';
  }

  const afterStart = skipWs(jsSample, closeParenIdx + 1);
  let bodyStart = afterStart;
  if (jsSample[afterStart] === ':') {
    const retEnd = scanTsTypeEnd(jsSample, afterStart + 1);
    if (retEnd !== -1) {
      bodyStart = skipWs(jsSample, retEnd);
    }
  }

  if (jsSample.startsWith('=>', bodyStart)) {
    if (
      before === '' ||
      /[=([{,:;?!&|+\-*/]$/.test(before) ||
      before.endsWith('=>') ||
      /(?:^|[\s;={}(),:[!&|?])(?:return|throw|await|yield|export|default|case|async)$/.test(before)
    ) {
      return 'arrow';
    }
  }

  const stmtStart = Math.max(
    before.lastIndexOf('\n'),
    before.lastIndexOf(';'),
    before.lastIndexOf('{'),
    before.lastIndexOf('}')
  );
  const headerSegment = before.slice(stmtStart + 1).trim();
  if (
    /^(?:(?:public|private|protected|static|async|abstract|override|readonly|get|set)\s+)*(?:\*\s*)?[A-Za-z_$][\w$]*$/.test(
      headerSegment
    )
  ) {
    if (jsSample[bodyStart] === '{') {
      return 'method';
    }
    if (
      /^(?:public|private|protected|abstract|declare)\s+/.test(headerSegment) &&
      (jsSample[bodyStart] === ';' ||
        jsSample[bodyStart] === '\n' ||
        jsSample[bodyStart] === '\r' ||
        bodyStart >= jsSample.length)
    ) {
      return 'method';
    }
  }

  return 'none';
}

function hasTsSignatureAnnotation(jsSample: string): boolean {
  for (let i = 0; i < jsSample.length; i += 1) {
    if (jsSample[i] !== '(') continue;
    const closeParen = findMatchingDelimiter(jsSample, i, '(', ')');
    if (closeParen === -1) continue;

    const ctx = classifyParenContext(jsSample, i, closeParen);
    if (ctx === 'none') continue;

    // Check return type annotation (`): Type =>` or `): Type {` or `function f(): Type;`)
    const colonAfterParen = skipWs(jsSample, closeParen + 1);
    if (jsSample[colonAfterParen] === ':') {
      const retEnd = scanTsTypeEnd(jsSample, colonAfterParen + 1);
      if (retEnd !== -1) {
        const afterRet = skipWs(jsSample, retEnd);
        if (
          jsSample[afterRet] === '{' ||
          jsSample.startsWith('=>', afterRet) ||
          (ctx === 'function' && (jsSample[afterRet] === ';' || afterRet >= jsSample.length))
        ) {
          return true;
        }
      }
    }

    // Check parameter type annotations inside `( ... )`
    let j = i + 1;
    while (j < closeParen) {
      j = skipWs(jsSample, j);
      if (j >= closeParen) break;

      if (jsSample.startsWith('...', j)) {
        j = skipWs(jsSample, j + 3);
      }
      const modMatch = jsSample.slice(j, closeParen).match(/^(?:(?:public|private|protected|readonly)\s+)+/);
      if (modMatch) {
        j = skipWs(jsSample, j + modMatch[0].length);
      }

      let afterParamPattern = -1;
      const ch = jsSample[j];
      if (ch === '{' || ch === '[') {
        const closeDel = findMatchingDelimiter(jsSample, j, ch, ch === '{' ? '}' : ']');
        if (closeDel !== -1 && closeDel < closeParen) {
          afterParamPattern = closeDel + 1;
        }
      } else {
        const idMatch = jsSample.slice(j, closeParen).match(/^[A-Za-z_$][\w$]*/);
        if (idMatch) {
          afterParamPattern = j + idMatch[0].length;
        }
      }

      if (afterParamPattern !== -1) {
        let k = skipWs(jsSample, afterParamPattern);
        if (k < closeParen && jsSample[k] === '?') {
          k = skipWs(jsSample, k + 1);
        }
        if (k < closeParen && jsSample[k] === ':') {
          const typeEnd = scanTsTypeEnd(jsSample, k + 1);
          if (typeEnd !== -1 && typeEnd <= closeParen) {
            const afterType = skipWs(jsSample, typeEnd);
            const nextChar = jsSample[afterType];
            if (afterType === closeParen || nextChar === ',' || nextChar === '=') {
              return true;
            }
          }
        }
      }

      let parenD = 0;
      let braceD = 0;
      let bracketD = 0;
      while (j < closeParen) {
        const c = jsSample[j];
        if (c === '(') parenD += 1;
        else if (c === ')') parenD = Math.max(0, parenD - 1);
        else if (c === '{') braceD += 1;
        else if (c === '}') braceD = Math.max(0, braceD - 1);
        else if (c === '[') bracketD += 1;
        else if (c === ']') bracketD = Math.max(0, bracketD - 1);
        else if (c === ',' && parenD === 0 && braceD === 0 && bracketD === 0) {
          j += 1;
          break;
        }
        j += 1;
      }
    }
  }

  return false;
}

function hasTsVarAnnotation(jsSample: string): boolean {
  const varDeclColonRe =
    /\b(?:const|let|var)\s+(?:[A-Za-z_$][\w$]*|\{[^}\n]+\}|\[[^\]\n]+\])\s*:/g;
  let match: RegExpExecArray | null;
  while ((match = varDeclColonRe.exec(jsSample)) !== null) {
    const keyword = match[0].slice(0, match[0].search(/\s/));
    const typeStart = skipWs(jsSample, match.index + match[0].length);
    const typeEnd = scanTsTypeEnd(jsSample, typeStart);
    if (typeEnd === -1) continue;
    const afterType = skipWs(jsSample, typeEnd);
    const nextCh = jsSample[afterType];
    if (nextCh === '=' || nextCh === ';') return true;
    if (
      keyword !== 'const' &&
      (afterType >= jsSample.length || nextCh === '\n' || nextCh === '\r') &&
      /^(?:string|number|boolean|any|unknown|void|never|null|undefined|object|symbol|bigint|Record|Array|Promise|Readonly|\{|\[|\()/.test(
        jsSample.slice(typeStart)
      )
    ) {
      return true;
    }
  }
  return false;
}

function hasOpenDelimiterBefore(str: string, idx: number): boolean {
  let depth = 0;
  for (let i = 0; i < idx; i += 1) {
    const ch = str[i];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(0, depth - 1);
  }
  return depth > 0;
}

const TS_AS_TARGET_START_RE = new RegExp(
  `^(?:const\\b|unknown\\b|any\\b|string\\b|number\\b|boolean\\b|void\\b|never\\b|null\\b|undefined\\b|object\\b|symbol\\b|bigint\\b|true\\b|false\\b|''|""|\`\`|-?\\d+(?:\\.\\d+)?|(?:Record|Array|Promise|Readonly|Map|Set|Partial|Required|Pick|Omit|Exclude|Extract|NonNullable|ReturnType|Parameters|HTMLElement|HTMLInputElement|HTMLDivElement|HTMLButtonElement|Element|Node|Event|MouseEvent|KeyboardEvent|Error)\\b|[A-Z][\\w$]*\\s*<|\\{|\\[|\\()`
);

function hasTsAsAssertion(jsSample: string): boolean {
  const asRe = /\bas\s+/g;
  let match: RegExpExecArray | null;
  while ((match = asRe.exec(jsSample)) !== null) {
    const typeStart = skipWs(jsSample, match.index + match[0].length);
    if (!TS_AS_TARGET_START_RE.test(jsSample.slice(typeStart))) continue;

    let typeEnd = -1;
    const constMatch = jsSample.slice(typeStart).match(/^const\b/);
    if (constMatch) {
      typeEnd = typeStart + constMatch[0].length;
    } else {
      typeEnd = scanTsTypeEnd(jsSample, typeStart);
    }
    if (typeEnd === -1) continue;

    const afterType = skipWs(jsSample, typeEnd);
    const nextCh = jsSample[afterType];
    const validComma =
      nextCh === ',' &&
      (hasOpenDelimiterBefore(jsSample, match.index) ||
        /^\s*[A-Za-z_$][\w$]*\s*(?:=|:)/.test(jsSample.slice(afterType + 1)));
    const validEnd =
      afterType >= jsSample.length ||
      nextCh === '\n' ||
      nextCh === '\r' ||
      nextCh === ';' ||
      validComma ||
      nextCh === ')' ||
      nextCh === ']' ||
      nextCh === '}' ||
      nextCh === '[' ||
      (nextCh === '.' && afterType + 1 < jsSample.length && /[A-Za-z_$]/.test(jsSample[afterType + 1]));
    if (!validEnd) continue;

    let pos = skipWsBack(jsSample, match.index - 1);
    let exprStart = -1;
    let lastEndCh = '';
    while (pos >= 0) {
      const ch = jsSample[pos];
      if (!lastEndCh) lastEndCh = ch;
      if (ch === ')' || ch === ']' || ch === '}') {
        const openCh = ch === ')' ? '(' : ch === ']' ? '[' : '{';
        const openIdx = findMatchingDelimiterBack(jsSample, pos, openCh, ch);
        if (openIdx === -1) {
          exprStart = -1;
          break;
        }
        exprStart = openIdx;
        if ((ch === ')' || ch === ']') && openIdx > 0 && /[A-Za-z0-9_$.)\]]/.test(jsSample[openIdx - 1])) {
          pos = openIdx - 1;
          continue;
        }
        break;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        if (pos > 0 && jsSample[pos - 1] === ch) {
          exprStart = pos - 1;
          break;
        }
        exprStart = -1;
        break;
      }
      if (/[A-Za-z0-9_$]/.test(ch)) {
        let p = pos;
        while (
          p >= 0 &&
          (/[A-Za-z0-9_$.]/.test(jsSample[p]) || (jsSample[p] === '?' && jsSample[p + 1] === '.'))
        ) {
          p -= 1;
        }
        exprStart = p + 1;
        if (p >= 0 && (jsSample[p] === ')' || jsSample[p] === ']')) {
          pos = p;
          continue;
        }
        break;
      }
      exprStart = -1;
      break;
    }
    if (exprStart === -1) continue;

    let ctxIdx = skipWsBack(jsSample, exprStart - 1);
    while (ctxIdx >= 0 && jsSample[ctxIdx] === '(' && (ctxIdx === 0 || !/[A-Za-z0-9_$]/.test(jsSample[ctxIdx - 1]))) {
      ctxIdx = skipWsBack(jsSample, ctxIdx - 1);
    }

    if (ctxIdx < 0) {
      if ((lastEndCh === ']' || lastEndCh === '}') && nextCh === ';') return true;
      continue;
    }

    const ctxCh = jsSample[ctxIdx];
    if (ctxCh === '=' || (ctxCh === '>' && ctxIdx > 0 && jsSample[ctxIdx - 1] === '=')) {
      return true;
    }
    if (ctxCh === '{' && ctxIdx > 0) {
      const beforeBrace = skipWsBack(jsSample, ctxIdx - 1);
      if (beforeBrace >= 0 && jsSample[beforeBrace] === '=') return true;
    }
    if (ctxCh === '(' && ctxIdx > 0 && /[A-Za-z0-9_$]/.test(jsSample[ctxIdx - 1])) {
      return true;
    }
    if (/[A-Za-z_$]/.test(ctxCh)) {
      let wStart = ctxIdx;
      while (wStart > 0 && /[A-Za-z0-9_$]/.test(jsSample[wStart - 1])) wStart -= 1;
      const kw = jsSample.slice(wStart, ctxIdx + 1);
      if (kw === 'return' || kw === 'throw' || kw === 'await' || kw === 'yield' || kw === 'default') {
        const beforeKwLineIdx = wStart - 1;
        let p = beforeKwLineIdx;
        while (p >= 0 && (jsSample[p] === ' ' || jsSample[p] === '\t')) p -= 1;
        const validKwPrefix =
          p < 0 ||
          jsSample[p] === '\n' ||
          jsSample[p] === '\r' ||
          ';{}():,=['.includes(jsSample[p]) ||
          (jsSample[p] === '>' && p > 0 && jsSample[p - 1] === '=') ||
          (kw === 'default' && /\bexport$/.test(jsSample.slice(0, p + 1))) ||
          ((kw === 'await' || kw === 'yield') && /\b(?:return|throw)$/.test(jsSample.slice(0, p + 1)));
        if (validKwPrefix) {
          return true;
        }
      }
    }
    if (
      (ctxCh === ':' || ctxCh === ',' || ctxCh === '[') &&
      /(?:^|\n)\s*(?:export\s+default\b|return\b|(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][\w${}[\],\s]*=)/.test(
        jsSample.slice(0, ctxIdx)
      )
    ) {
      return true;
    }
  }
  return false;
}

function skipQuoted(str: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < str.length) {
    if (str[i] === '\\') {
      i += 2;
      continue;
    }
    if (str[i] === quote) return i + 1;
    i += 1;
  }
  return str.length;
}

function skipBalancedBraces(str: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < str.length) {
    const ch = str[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      i = skipQuoted(str, i, ch);
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
    i += 1;
  }
  return str.length;
}

function hasJsxSyntax(markup: string): boolean {
  const JSX_PROP_NAME_RE = /\b(?:className|htmlFor|onClick|onChange|onSubmit|onKeyDown|onKeyUp|onBlur|onFocus)\s*=/;
  const JSX_CHILD_EXPR_RE = /=>|\breturn\s*\(|\.\s*(?:map|filter|reduce|forEach)\s*\(|&&\s*<|\?\s*</;
  let i = 0;

  while (i < markup.length) {
    if (markup[i] === '<' && i + 1 < markup.length && /[A-Za-z]/.test(markup[i + 1])) {
      let j = i + 1;
      while (j < markup.length && /[\w.:-]/.test(markup[j])) j += 1;
      if (j < markup.length && markup[j] === '<') {
        const closeAngle = findMatchingDelimiter(markup, j, '<', '>');
        if (closeAngle !== -1) j = closeAngle + 1;
      }
      if (j < markup.length && (markup[j] === '>' || markup[j] === '/' || /\s/.test(markup[j]))) {
        let k = j;
        while (k < markup.length) {
          const ch = markup[k];
          if (ch === '"' || ch === "'") {
            k = skipQuoted(markup, k, ch);
            continue;
          }
          if (ch === '{') {
            const beforeBrace = markup.slice(j, k).trimEnd();
            if (beforeBrace.endsWith('=') || /^\{\s*\.\.\./.test(markup.slice(k))) {
              return true;
            }
            k = skipBalancedBraces(markup, k);
            continue;
          }
          if (ch === '>') {
            const attrsWithoutQuotes = markup.slice(j, k).replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
            if (JSX_PROP_NAME_RE.test(attrsWithoutQuotes)) return true;
            k += 1;
            break;
          }
          k += 1;
        }
        i = k;
        continue;
      }
    }

    if (markup[i] === '{') {
      const end = skipBalancedBraces(markup, i);
      const expr = markup.slice(i + 1, end - 1);
      if (JSX_CHILD_EXPR_RE.test(expr)) return true;
      i = end;
      continue;
    }

    i += 1;
  }

  return false;
}

function stripJsonDoubleQuotedStrings(str: string): string {
  let out = '';
  for (let i = 0; i < str.length; i += 1) {
    if (str[i] === '"') {
      let j = i + 1;
      while (j < str.length) {
        if (str[j] === '\\') {
          j += 2;
          continue;
        }
        if (str[j] === '\n' || str[j] === '\r') break;
        if (str[j] === '"') {
          j += 1;
          break;
        }
        j += 1;
      }
      out += '""';
      i = j - 1;
      continue;
    }
    out += str[i];
  }
  return out;
}

function hasTrailingTokensAfterRoot(str: string): boolean {
  const stack: string[] = [];
  let inString = false;

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (inString) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === '"' || ch === '\n' || ch === '\r') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{' || ch === '[') {
      stack.push(ch);
      continue;
    }
    if (ch === '}' || ch === ']') {
      const expected = ch === '}' ? '{' : '[';
      if (stack.length > 0 && stack[stack.length - 1] === expected) {
        stack.pop();
        if (stack.length === 0) {
          return str.slice(i + 1).trim().length > 0;
        }
      }
    }
  }
  return false;
}

function hasNonJsonSyntax(str: string): boolean {
  const noStrings = stripJsonDoubleQuotedStrings(str);
  return (
    /\b(?:None|True|False|undefined|NaN|Infinity|const|let|var|function|new|class|return|def|lambda)\b/.test(
      noStrings
    ) ||
    /=>/.test(noStrings) ||
    /'(?:[^'\\\n]|\\.)*'/.test(noStrings) ||
    /\b[A-Za-z_$][\w$]*\s*\(/.test(noStrings)
  );
}

function splitTopLevelCommas(str: string): string[] {
  const result: string[] = [];
  let current = '';
  let parenDepth = 0;
  let bracketDepth = 0;
  let quote: string | null = null;

  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < str.length) {
        current += str[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      result.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  result.push(current);
  return result;
}

function looksLikeSql(sample: string): boolean {
  if (/^\s*SELECT\b/i.test(sample)) {
    const selectFromMatch = sample.match(/^\s*SELECT\b([\s\S]+?)\bFROM\s+(?:\([^)]+\)|([^\s;:,()]+))([\s\S]*)$/i);
    if (selectFromMatch) {
      const cols = selectFromMatch[1].trim();
      const table = selectFromMatch[2] ?? '';
      const afterTable = selectFromMatch[3];
      const items = splitTopLevelCommas(cols.replace(/^\s*(?:DISTINCT|ALL|TOP\s+\d+)\s+/i, ''));
      const validCols =
        items.length > 0 &&
        items.every((rawItem) => {
          const item = rawItem.trim();
          if (!item) return false;
          if (item === '*' || /^[A-Za-z_"`[][\w$.`"\]]*\.\*$/.test(item)) return true;
          if (/[(*+\-/']/.test(item)) return true;
          return /^(?:[A-Za-z_"`[][\w$.`"\]]*|-?\d+(?:\.\d+)?)(?:\s+AS\s+[A-Za-z_"`[][\w$`"\]]*)?$/i.test(item);
        });
      const validTable =
        table === '' ||
        (!table.endsWith(':') &&
          !/^(?:the|an?|this|that|your|my|our|their|each|every)$/i.test(table) &&
          /^[A-Za-z_("`[]/.test(table));
      const validAfterTable =
        /^\s*(?:$|;|\r?\n|,|\b(?:WHERE|JOIN|INNER|LEFT|RIGHT|FULL|CROSS|OUTER|ON|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|UNION|EXCEPT|INTERSECT|FETCH|FOR)\b|(?:AS\s+)?[A-Za-z_]\w*\s*(?:$|;|\r?\n|,|\b(?:WHERE|JOIN|INNER|LEFT|RIGHT|FULL|CROSS|OUTER|ON|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|UNION|EXCEPT|INTERSECT)\b))/i.test(
          afterTable
        );
      if (validCols && validTable && validAfterTable) return true;
    }
  }

  return (
    /^\s*UPDATE\s+[A-Za-z_"`[][\w$.`"\]]*(?:\s+(?:AS\s+)?[A-Za-z_]\w*)?\s+SET\s+[A-Za-z_"`[][\w$.`"\]]*\s*=/i.test(
      sample
    ) ||
    /^\s*INSERT\s+(?:IGNORE\s+)?INTO\s+[A-Za-z_"`[][\w$.`"\]]*\s*(?:\([^)]*\)\s*)?(?:VALUES|SELECT|DEFAULT\s+VALUES|SET)\b/i.test(
      sample
    ) ||
    /^\s*DELETE\s+FROM\s+[A-Za-z_"`[][\w$.`"\]]*(?:\s+(?:AS\s+)?[A-Za-z_]\w*)?\s*(?:$|;|\r?\n|\b(?:WHERE|RETURNING|LIMIT|ORDER|USING)\b)/i.test(
      sample
    ) ||
    /^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?[A-Za-z_"`[][\w$.`"\]]*\s*(?:\(|AS\s+SELECT\b|;)/i.test(
      sample
    ) ||
    /^\s*ALTER\s+TABLE\s+[A-Za-z_"`[][\w$.`"\]]*\s+(?:ADD|DROP|ALTER|MODIFY|RENAME|CHANGE)\b/i.test(sample) ||
    /^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?[A-Za-z_"`[][\w$.`"\]]*\s*(?:$|;|\r?\n|\b(?:CASCADE|RESTRICT)\b)/i.test(
      sample
    ) ||
    /^\s*WITH\s+(?:RECURSIVE\s+)?[A-Za-z_]\w*\s*(?:\([^)]*\)\s*)?AS\s*\(/i.test(sample)
  );
}

const YAML_KEY_LINE_RE =
  /^([ \t]*)([a-zA-Z_][\w.-]*|"[^"\r\n]+"|'[^'\r\n]+')[ \t]*:(?:[ \t]+(.*)|[ \t]*(?:#.*)?)$/;
const YAML_SEQ_LINE_RE = /^([ \t]*)-\s+(\S.*)$/;

function isValidYamlDocumentBody(text: string): boolean {
  const docs = text.split(/^\s*(?:---|\.\.\.)\s*$/m);
  let hasAnyDocWithEntry = false;
  for (const doc of docs) {
    if (!doc.trim()) continue;
    let docHasKeyEntry = false;
    for (const rawLine of doc.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const keyMatch = rawLine.match(YAML_KEY_LINE_RE);
      if (keyMatch) {
        const val = (keyMatch[3] ?? '').trim();
        if (val.endsWith(';')) return false;
        docHasKeyEntry = true;
        continue;
      }
      const seqMatch = rawLine.match(YAML_SEQ_LINE_RE);
      if (seqMatch) {
        if (/^[a-zA-Z_][\w.-]*\s*:/.test(seqMatch[2].trim())) {
          docHasKeyEntry = true;
        }
        continue;
      }
      return false;
    }
    if (!docHasKeyEntry) return false;
    hasAnyDocWithEntry = true;
  }
  return hasAnyDocWithEntry;
}

function looksLikeYaml(sample: string, isTruncated: boolean): boolean {
  const lastNl = isTruncated ? sample.lastIndexOf('\n') : -1;
  const lines = (lastNl > 0 ? sample.slice(0, lastNl) : sample).split(/\r?\n/);

  let keyLineCount = 0;
  let valueLineCount = 0;
  let hasNestedBlock = false;
  let hasYamlTypedScalar = false;
  let allLowercaseKeys = true;
  let prevHeaderIndent: number | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (/^(?:---|\.\.\.)\s*$/.test(trimmed)) {
      prevHeaderIndent = null;
      continue;
    }

    const keyMatch = rawLine.match(YAML_KEY_LINE_RE);
    if (keyMatch) {
      keyLineCount += 1;
      const indent = keyMatch[1].length;
      const key = keyMatch[2];
      const rawVal = (keyMatch[3] ?? '').trim();
      const val = rawVal.replace(/\s+#.*$/, '').trim();

      if (prevHeaderIndent !== null && indent > prevHeaderIndent) {
        hasNestedBlock = true;
      }

      if (!rawVal || rawVal.startsWith('#')) {
        prevHeaderIndent = indent;
      } else {
        prevHeaderIndent = null;
        valueLineCount += 1;
        if (val.endsWith(';')) return false;
        if (/^(?:true|false|null|~|-?\d+(?:\.\d+)?|\[.*\]|\{.*\}|"[^"]*"|'[^']*'|\||>)$/.test(val)) {
          hasYamlTypedScalar = true;
        }
      }

      if (/^[A-Z]/.test(key)) {
        allLowercaseKeys = false;
      }
      continue;
    }

    const seqMatch = rawLine.match(YAML_SEQ_LINE_RE);
    if (seqMatch) {
      const indent = seqMatch[1].length;
      if (prevHeaderIndent !== null && indent >= prevHeaderIndent) {
        hasNestedBlock = true;
      }
      if (/^[a-zA-Z_][\w.-]*\s*:/.test(seqMatch[2].trim())) {
        keyLineCount += 1;
        valueLineCount += 1;
      }
      continue;
    }

    return false;
  }

  if (keyLineCount < 2) return false;
  if (hasNestedBlock && valueLineCount >= 1) return true;
  return allLowercaseKeys && valueLineCount >= 2 && hasYamlTypedScalar;
}

// [Sprint 4 - F20] Content-based language heuristic sniffer for untyped/blank files
export function detectLanguageFromContent(content: string): string | undefined {
  if (!content || !content.trim()) return undefined;
  const trimmed = content.trim();
  const sample = trimmed.slice(0, 4096);

  // 1. Shebang
  if (sample.startsWith('#!')) {
    const firstLine = sample.split('\n')[0].toLowerCase();
    if (/\b(bash|sh|zsh)\b/.test(firstLine)) return 'shell';
    if (/\b(python|python3)\b/.test(firstLine)) return 'python';
    if (/\b(node|nodejs)\b/.test(firstLine)) return 'javascript';
    if (/\b(ruby)\b/.test(firstLine)) return 'ruby';
    if (/\b(php)\b/.test(firstLine)) return 'php';
  }

  // 2. Full HTML / XML / SVG (allow leading XML/HTML comments)
  const sampleWithoutLeadingComments = sample.replace(/^(?:<!--[\s\S]*?-->\s*)+/, '');
  if (/^<!DOCTYPE\s+html/i.test(sampleWithoutLeadingComments) || /^<html[\s>]/i.test(sampleWithoutLeadingComments)) {
    return 'html';
  }
  if (/^<\?xml\b/i.test(sampleWithoutLeadingComments) || /^<svg[\s>]/i.test(sampleWithoutLeadingComments)) {
    return 'xml';
  }

  // 3. JSON (check up to 64 KB)
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    if (trimmed.length <= 65536) {
      try {
        JSON.parse(trimmed);
        return 'json';
      } catch {
        // Fallback below for malformed JSON objects/arrays
      }
    }
    const jsonSource = trimmed.length <= 65536 ? trimmed : sample;
    if (!hasTrailingTokensAfterRoot(jsonSource) && !hasNonJsonSyntax(jsonSource)) {
      if (trimmed.startsWith('{') && /^\{\s*"(?:[^"\\]|\\.)+"\s*:/.test(sample)) {
        return 'json';
      }
      if (
        trimmed.startsWith('[') &&
        /^\[(?:\s*\[)*\s*(?:\{\s*"(?:[^"\\]|\\.)+"\s*:|"(?:[^"\\]|\\.)*"\s*(?:,|\r?\n|\])|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\s*(?:,|\r?\n|\])|(?:true|false|null)\s*(?:,|\r?\n|\])|\])/.test(
          sample
        ) &&
        (trimmed.endsWith(']') || trimmed.endsWith(',') || trimmed.endsWith(':') || /\n/.test(sample))
      ) {
        return 'json';
      }
    }
  }

  // 4. YAML Frontmatter vs Markdown
  if (/^---\s*(\r?\n|$)/.test(sample)) {
    const frontmatterMatch = trimmed.match(/^---\s*\r?\n(?:([\s\S]*?)\r?\n)?---\s*(?:\r?\n|$)([\s\S]*)$/);
    if (frontmatterMatch) {
      const subsequent = frontmatterMatch[2];
      if (
        /^[-*+]\s+\[[ xX]\]\s+/m.test(subsequent) ||
        /^\d+\.\s+/m.test(subsequent) ||
        /^>\s+/m.test(subsequent) ||
        /^(?:```|~~~)/m.test(subsequent) ||
        /\[.+?\]\(.+?\)/.test(subsequent) ||
        /\*\*[^*\r\n]+\*\*|__[^_\r\n]+__|`[^`\r\n]+`/.test(subsequent) ||
        (subsequent.trim().length > 0 && !isValidYamlDocumentBody(subsequent))
      ) {
        return 'markdown';
      }
      return 'yaml';
    }
    const afterStart = sample.replace(/^---\s*\r?\n/, '');
    if (
      (/^#{1,6}\s+\S/m.test(afterStart) ||
        /^[-*+]\s+\[[ xX]\]\s+/m.test(afterStart) ||
        /^(?:```|~~~)/m.test(afterStart) ||
        /\[.+?\]\(.+?\)/.test(afterStart) ||
        /\*\*[^*\r\n]+\*\*|__[^_\r\n]+__/.test(afterStart)) &&
      !isValidYamlDocumentBody(afterStart)
    ) {
      return 'markdown';
    }
    return 'yaml';
  }

  // 5. Markdown fenced code blocks (backtick or tilde, explicit opening + closing fence)
  if (/^(`{3,}|~{3,})[ \t]*[a-zA-Z0-9_+-]*[ \t]*\r?\n[\s\S]*?^\1[ \t]*$/m.test(sample)) {
    return 'markdown';
  }

  // 5.5. Mermaid Diagram
  if (
    /^%%\s+/m.test(sample) ||
    /^(?:flowchart|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|gantt|graph[ \t]+(?:TB|TD|BT|RL|LR))\b/m.test(
      sample
    ) ||
    /^pie(?:[ \t]+(?:showData|title)\b|[ \t]*\r?\n[\s\S]*?(?:^[ \t]*title[ \t]+\S|^[ \t]*"[^"\r\n]+"[ \t]*:[ \t]*-?\d))/m.test(
      sample
    )
  ) {
    return 'mermaid';
  }

  // 6. HTML fragments (when starting with markup rather than prose/Markdown/JSX)
  const markupWithoutCommentsAndScriptStyle = sample
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const hasJsxMarkers = hasJsxSyntax(markupWithoutCommentsAndScriptStyle);
  if (
    !hasJsxMarkers &&
    HTML_LEADING_TAG_RE.test(sample) &&
    ((HTML_FRAGMENT_OPEN_RE.test(sample) && HTML_FRAGMENT_CLOSE_RE.test(sample)) ||
      HTML_FRAGMENT_SELF_CLOSE_RE.test(sample))
  ) {
    return 'html';
  }

  // 7. SQL
  if (looksLikeSql(sample)) {
    return 'sql';
  }

  // 8. C / C++
  if (/^#include\s+<[a-zA-Z0-9_.]+>/.test(sample)) return 'cpp';

  // 9. Go
  if (/^package\s+[a-z0-9_]+/m.test(sample) && /\bfunc\s+(?:main|\w+)\(/.test(sample)) return 'go';

  // 10. Rust
  if (/^(?:use\s+std::|fn\s+main\(\)|pub\s+fn\s+)/m.test(sample)) return 'rust';

  // 11. Java
  if (/^package\s+[a-z0-9_.]+\s*;/m.test(sample) || /\bpublic\s+class\s+\w+/m.test(sample)) return 'java';

  // 12. Markdown task lists take precedence over Python/TS/JS; subheadings wait until after Python core
  const hasSubHeading = /^#{2,6}\s+\S/m.test(sample);
  const hasTaskList = /^[-*+]\s+\[[ xX]\]\s+/m.test(sample);
  const startsWithTopHeading = /^#\s+\S/.test(sample);
  const isMarkdownPattern = /^#{1,6}\s+\S/m.test(sample) || hasTaskList;
  if (hasTaskList) {
    return 'markdown';
  }

  // 13. Python (without shebang)
  const hasPythonStatements =
    /\b(?:print|len|append|extend|items|keys|values)\s*\(|^\s*(?:return|yield|pass|raise|elif|except)\b|^\s*[A-Za-z_]\w*\s*[+\-*/]?=/m.test(
      sample
    );
  const hasPythonCore =
    /^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\([^)]*\)\s*(?:->\s*[^:\n]+)?:/m.test(sample) ||
    /^\s*class\s+[A-Za-z_]\w*(?:\s*\([^)\n]*\))?\s*:/m.test(sample) ||
    /^\s*import\s+(?:os|sys|re|json|math|typing|pathlib|asyncio|datetime|collections|itertools|functools)\b(?:\s+as\s+\w+)?(?:\s*,\s*[\w.]+)*\s*(?:#.*)?$/m.test(
      sample
    ) ||
    /^\s*if\s+__name__\s*==\s*['"]__main__['"]\s*:/m.test(sample) ||
    /^[ \t]*(?:async\s+)?for\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s+in\s+(?:range|enumerate|zip|reversed|sorted)\s*\([^)\n]*\)\s*:/m.test(
      sample
    ) ||
    (/^[ \t]*(?:async\s+)?for\s+[A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*\s+in\s+[^:\n]+:\s*(?:#.*)?\r?\n[ \t]+\S/m.test(
      sample
    ) &&
      hasPythonStatements) ||
    /^[ \t]*(?:async\s+)?with\s+[^:\n]+\s+as\s+[A-Za-z_]\w*\s*:\s*(?:#.*)?\r?\n[ \t]+\S/m.test(sample) ||
    /^[ \t]*try\s*:\s*(?:#.*)?\r?\n[ \t]+[\s\S]*?^[ \t]*except(?:\s+[^:\n]+)?\s*:/m.test(sample) ||
    /^[ \t]*elif\s+[^:\n]+\s*:\s*(?:#.*)?\r?\n[ \t]+\S/m.test(sample);
  const hasPythonFromImport =
    /^\s*from\s+[A-Za-z_][\w.]*\s+import\s+(?:\*|[A-Za-z_][\w.]*(?:\s+as\s+\w+)?(?:\s*,\s*[A-Za-z_][\w.]*(?:\s+as\s+\w+)?)*)\s*(?:#.*)?$/m.test(
      sample
    );
  const hasDottedFromImport = /^\s*from\s+[A-Za-z_]\w*\.[A-Za-z_][\w.]*\s+import\b/m.test(sample);

  if (
    hasPythonCore ||
    (hasPythonFromImport && ((!startsWithTopHeading && !hasSubHeading) || hasDottedFromImport || hasPythonStatements))
  ) {
    return 'python';
  }

  if (looksLikeYaml(sample, trimmed.length > 4096)) {
    return 'yaml';
  }

  if (hasSubHeading || startsWithTopHeading) {
    return 'markdown';
  }

  // 14. TypeScript (check BEFORE JavaScript, on comment/string/regex-stripped sample)
  const jsSample = stripJsCommentsAndStrings(sample);
  const tsGenericUtilityRe = new RegExp(
    `(?::\\s*|\\b(?:const|let|var|return|new)\\b[^;\\n]*\\b)(?:Record|Array|Promise|Readonly)${ANGLE_ARG}`
  );

  if (
    /^\s*(?:export\s+)?interface\s+[A-Za-z_$][\w$]*(?:<[^>\n]+>)?(?:\s+extends\s+[^{}\n]+)?\s*\{/m.test(jsSample) ||
    /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+[A-Za-z_$][\w$]*\s*\{/m.test(jsSample) ||
    /(?:^|;|\n)\s*(?:export\s+)?type\s+[A-Z][\w$]*(?:\s*<[^>\n]+>)?\s*=/m.test(jsSample) ||
    /(?:^|;|\n)\s*(?:export\s+)?type\s+[a-z_$][\w$]*(?:\s*<[^>\n]+>)?\s*=\s*(?:\{|\[|(?:Record|Array|Promise|Readonly)<|(?:string|number|boolean|any|unknown|void|never|null|undefined)\b\s*[|&;])/m.test(
      jsSample
    ) ||
    /^\s*import\s+(?:type\b|\{[^}\n]*\btype\s+[A-Za-z_$])/m.test(jsSample) ||
    hasTsVarAnnotation(jsSample) ||
    hasTsSignatureAnnotation(jsSample) ||
    tsGenericUtilityRe.test(jsSample) ||
    hasTsAsAssertion(jsSample)
  ) {
    return 'typescript';
  }

  // 15. JavaScript
  if (
    /^\s*export\s+(?:default\b|(?:async\s+)?(?:const|let|var|function\*?|class)\b)/m.test(jsSample) ||
    /^\s*import\s+(?:[A-Za-z_$][\w$]*|\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}\n]+\})(?:\s*,\s*(?:\{[^}\n]+\}|[A-Za-z_$][\w$]*))?\s+from\s+['"][^'\n]*['"]/m.test(
      jsSample
    ) ||
    /^\s*(?:const|let|var)\s+(?:[A-Za-z_$][\w$]*|\{[^}\n]+\}|\[[^\]\n]+\])\s*=/m.test(jsSample) ||
    /^\s*(?:async\s+)?function\*?\s+[A-Za-z_$][\w$]*\s*\(/m.test(jsSample) ||
    /^\s*class\s+[A-Za-z_$][\w$]*(?:\s+extends\s+[A-Za-z_$][\w$.]*)?\s*\{/m.test(jsSample) ||
    /\bconsole\.(?:log|warn|error|info)\s*\(/m.test(jsSample) ||
    /\bmodule\.exports\s*=/.test(jsSample) ||
    /\([^)\n]*\)\s*=>/.test(jsSample) ||
    /^\s*\[[^\n]*\]\s*\.\s*(?:join|map|filter|reduce|reduceRight|forEach|find|findIndex|some|every|includes|slice|splice|concat|flat|flatMap|at|indexOf|lastIndexOf|toSorted|toReversed|toSpliced|toString)\s*\(/m.test(
      jsSample
    ) ||
    /^\s*\[\s*(?:(?:""|''|``|-?\d+(?:\.\d+)?)(?:\s*,\s*[^\n\]]+)*)\s*\]\s*\[\s*(?:\d+|""|''|``|[A-Za-z_$][\w$]*)\s*\]/m.test(
      jsSample
    ) ||
    (/<[A-Za-z][\w.-]*(?:\s|>)/.test(jsSample) && hasJsxMarkers)
  ) {
    return 'javascript';
  }

  // 16. CSS
  if (looksLikeCss(sample)) {
    return 'css';
  }

  // 17. Markdown
  if (isMarkdownPattern) return 'markdown';

  // 18. YAML without `---`
  if (looksLikeYaml(sample, trimmed.length > 4096)) {
    return 'yaml';
  }

  return undefined;
}

/**
 * Comma-separated string of all supported file extensions with leading dot (e.g. '.txt,.js,.ts,...')
 */
export const SUPPORTED_EXTENSIONS = Array.from(
  new Set(ALL_LANGUAGES.flatMap((l) => l.extensions.map((ext) => `.${ext}`)))
).join(',');

/**
 * Standard browser accept attribute combining supported code/text extensions and mime-types.
 */
export const FILE_PICKER_ACCEPT_ATTRIBUTE = `${SUPPORTED_EXTENSIONS},text/*,application/json,application/javascript,application/typescript,application/xml,application/sql`;



