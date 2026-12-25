import { describe, it, expect, vi, beforeEach } from 'vitest';
import type * as monacoType from 'monaco-editor';

const toastMock = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: toastMock,
}));

import { containsJsxSyntax, formatActiveDocument } from '@/lib/format-document';

function createMockEditor(initialValue: string, options?: {
  actionSupported?: boolean;
  actionFormatsTo?: string;
  uriPath?: string;
}) {
  let value = initialValue;
  const fullRange = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: initialValue.length + 1 };

  const model = {
    uri: options?.uriPath !== undefined ? { path: options.uriPath } : undefined,
    getValue: vi.fn(() => value),
    setValue: vi.fn((next: string) => {
      value = next;
    }),
    getFullModelRange: vi.fn(() => fullRange),
    isDisposed: vi.fn(() => false),
  };

  const formatAction = {
    isSupported: vi.fn(() => options?.actionSupported ?? true),
    run: vi.fn(async () => {
      if (options?.actionFormatsTo !== undefined) {
        value = options.actionFormatsTo;
      }
    }),
  };

  const editor = {
    getModel: vi.fn(() => model),
    getAction: vi.fn((id: string) => (id === 'editor.action.formatDocument' ? formatAction : null)),
    pushUndoStop: vi.fn(),
    executeEdits: vi.fn((_source: string, edits: Array<{ text: string }>) => {
      value = edits[0]?.text ?? value;
      return true;
    }),
  };

  return {
    editor: editor as unknown as monacoType.editor.IStandaloneCodeEditor,
    rawEditor: editor,
    model,
    formatAction,
    getValue: () => value,
  };
}

describe('formatActiveDocument', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows info toast and returns empty status for empty or whitespace-only documents', async () => {
    const onUpdateContent = vi.fn();
    const res = await formatActiveDocument({
      content: '   \n\t  ',
      language: 'plaintext',
      onUpdateContent,
    });

    expect(res).toEqual({ status: 'empty', language: 'plaintext' });
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith('Document is empty — nothing to format.');
  });

  it('auto-detects language from Plain Text, switches language, and formats document', async () => {
    const onUpdateContent = vi.fn();
    const onSwitchLanguage = vi.fn();
    const res = await formatActiveDocument({
      content: '{"name":"notepadxx","tags":["fast","local"]}',
      language: 'plaintext',
      onUpdateContent,
      onSwitchLanguage,
    });

    expect(onSwitchLanguage).toHaveBeenCalledWith('json');
    expect(toastMock.info).toHaveBeenCalledWith('No formatter for Plain Text — auto-detected JSON...');
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (JSON).');
    expect(res.status).toBe('formatted');
    expect(res.language).toBe('json');
    expect(onUpdateContent).toHaveBeenCalledWith(
      '{\n  "name": "notepadxx",\n  "tags": [\n    "fast",\n    "local"\n  ]\n}\n'
    );
  });

  it('shows info toast when Plain Text cannot be auto-detected', async () => {
    const onUpdateContent = vi.fn();
    const onSwitchLanguage = vi.fn();
    const res = await formatActiveDocument({
      content: 'Just a shopping list:\nmilk\neggs\nbread',
      language: 'plaintext',
      onUpdateContent,
      onSwitchLanguage,
    });

    expect(res).toEqual({ status: 'unsupported', language: 'plaintext' });
    expect(onSwitchLanguage).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith(
      'No formatter available for Plain Text. Select a language or paste recognizable code.'
    );
  });

  it('formats valid JSON and reports already-clean JSON', async () => {
    const onUpdateContent = vi.fn();
    const messy = '{"a":1,"b":{"c":true}}';
    const res1 = await formatActiveDocument({
      content: messy,
      language: 'json',
      onUpdateContent,
    });

    const expected = '{\n  "a": 1,\n  "b": {\n    "c": true\n  }\n}\n';
    expect(res1).toEqual({ status: 'formatted', language: 'json', content: expected });
    expect(onUpdateContent).toHaveBeenCalledWith(expected);
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (JSON).');

    vi.clearAllMocks();
    const res2 = await formatActiveDocument({
      content: expected,
      language: 'json',
      onUpdateContent,
    });

    expect(res2).toEqual({ status: 'unchanged', language: 'json', content: expected });
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (JSON — already clean).');
  });

  it('surfaces JSON syntax errors via toast.error without mutating content', async () => {
    const onUpdateContent = vi.fn();
    const res = await formatActiveDocument({
      content: '{"broken": [1, 2, }',
      language: 'json',
      onUpdateContent,
    });

    expect(res.status).toBe('error');
    expect(res.language).toBe('json');
    expect(res.error).toBeTruthy();
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format JSON:'));
  });

  it('formats JavaScript and preserves strings, comments, regexes, and undo stack via executeEdits', async () => {
    const raw =
      'function greet(name){const msg="hello; {world}";// keep {comment}\nconst re=/\\{a\\}/g;if(msg){console.log(msg);}return msg;}';
    const mock = createMockEditor(raw, { actionSupported: true }); // Monaco worker did not change it -> fallback runs
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'javascript',
      editor: mock.editor,
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(mock.rawEditor.pushUndoStop).toHaveBeenCalledTimes(2);
    expect(mock.rawEditor.executeEdits).toHaveBeenCalledWith('format-document', [
      expect.objectContaining({
        text: res.content,
        forceMoveMarkers: true,
      }),
    ]);
    expect(res.content).toContain('"hello; {world}"');
    expect(res.content).toContain('// keep {comment}');
    expect(res.content).toContain('/\\{a\\}/g');
    expect(res.content).toContain('if (msg) {\n    console.log(msg);\n  }');
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (JavaScript).');
  });

  it('formats TypeScript including interfaces, generics, optional properties, and ternaries', async () => {
    const raw =
      'interface User{id:number;email?:string;}const pick=(u:User,ok:boolean):string=>ok?u.id.toString():"none";const list:Array<string>=["a","b"];';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('interface User {\n  id: number;\n  email?: string;\n}');
    expect(res.content).toContain('ok ? u.id.toString() : "none"');
    expect(res.content).toContain('Array<string>');
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (TypeScript).');
  });

  it('reports syntax error via toast.error for malformed JavaScript/TypeScript', async () => {
    const onUpdateContent = vi.fn();
    const res = await formatActiveDocument({
      content: 'function broken() { const x = "unclosed;',
      language: 'typescript',
      onUpdateContent,
    });

    expect(res.status).toBe('error');
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format TypeScript:'));
  });

  it('formats CSS rules, media queries, and custom properties while preserving urls and pseudo-selectors', async () => {
    const raw =
      '@media (max-width:768px){.btn:hover{color:#fff;background:url(https://example.com/bg.png);}}';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'css',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toBe(
      '@media (max-width: 768px) {\n  .btn:hover {\n    color: #fff;\n    background: url(https://example.com/bg.png);\n  }\n}\n'
    );
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (CSS).');

    const badCss = await formatActiveDocument({
      content: 'body { color: red;',
      language: 'css',
      onUpdateContent: vi.fn(),
    });
    expect(badCss.status).toBe('error');
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format CSS:'));
  });

  it('formats HTML documents and fragments while catching mismatched/unclosed tags', async () => {
    const raw = '<!doctype html><html><body><div class="box"><h1>Hi</h1><input type="text" /><p>Hello <strong>world</strong>!</p></div></body></html>';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'html',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toBe(
      '<!doctype html>\n<html>\n  <body>\n    <div class="box">\n      <h1>Hi</h1>\n      <input type="text" />\n      <p>Hello <strong>world</strong>!</p>\n    </div>\n  </body>\n</html>\n'
    );
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (HTML).');

    const badHtml = await formatActiveDocument({
      content: '<div><span>broken</div>',
      language: 'html',
      onUpdateContent: vi.fn(),
    });
    expect(badHtml.status).toBe('error');
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format HTML:'));
  });

  it('normalizes Python indentation/whitespace/blank lines and validates brackets/strings', async () => {
    const raw = 'def greet():   \r\n\treturn "ok\\t"  \n\n\n\n\nx = [1, 2]\n\n';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'python',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toBe('def greet():\n    return "ok\\t"\n\n\nx = [1, 2]\n');
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (Python).');

    const badPy = await formatActiveDocument({
      content: 'items = [1, 2',
      language: 'python',
      onUpdateContent: vi.fn(),
    });
    expect(badPy.status).toBe('error');
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format Python:'));
  });

  it('uses Monaco formatter output when Monaco worker changes the model', async () => {
    const mock = createMockEditor('const x=1;', {
      actionSupported: true,
      actionFormatsTo: 'const x = 1;\n',
    });
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: 'const x=1;',
      language: 'javascript',
      editor: mock.editor,
      onUpdateContent,
    });

    expect(mock.formatAction.run).toHaveBeenCalledOnce();
    expect(mock.rawEditor.executeEdits).not.toHaveBeenCalled();
    expect(onUpdateContent).toHaveBeenCalledWith('const x = 1;\n');
    expect(res).toEqual({ status: 'formatted', language: 'javascript', content: 'const x = 1;\n' });
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (JavaScript).');
  });

  it('reports unsupported info toast for languages without a registered or built-in formatter', async () => {
    const onUpdateContent = vi.fn();
    const res = await formatActiveDocument({
      content: '# Markdown Title\n\nSome text.',
      language: 'markdown',
      onUpdateContent,
    });

    expect(res).toEqual({ status: 'unsupported', language: 'markdown' });
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.info).toHaveBeenCalledWith('No formatter available for Markdown.');
  });

  it('preserves multi-char comparison/shift operators, binary spacing, and nested TypeScript generics', async () => {
    const raw =
      'check(a<b,c>=d);check(a<b,c<d,e>>=f);for(let i=0;i<arr.length;i++){sum+=i;}type MapType=Record<string,Array<number>>;const calc=(a<<1)+(b>>1)+(c>>>1)+(d**2)+(e&f)+(g|h)+(x^y)+(a<=b?1:0);';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('check(a < b, c >= d);');
    expect(res.content).toContain('check(a < b, c < d, e >>= f);');
    expect(res.content).toContain('for (let i = 0; i < arr.length; i++)');
    expect(res.content).toContain('type MapType = Record<string, Array<number>>;');
    expect(res.content).toContain(
      'const calc = (a << 1) + (b >> 1) + (c >>> 1) + (d ** 2) + (e & f) + (g | h) + (x ^ y) + (a <= b ? 1 : 0);'
    );
  });

  it('preserves spacing between adjacent plus/minus operators', async () => {
    const raw =
      'const x=a- -b+ +c+1+ ++d- --e;const y=a++ +b;function f(){return ++b;}';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'javascript',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('const x = a - -b + +c + 1 + ++d - --e;');
    expect(res.content).toContain('const y = a++ + b;');
    expect(res.content).toContain('return ++b;');
  });

  it('handles JSX closing tags, keyword member division, template regexes, and Unicode identifiers', async () => {
    const raw = [
      'export function Card(){return <div><span>Hi</span></div>;}',
      'const ratio=stats.new/stats.total;',
      'const half=obj?.default/2;',
      "const s=`v: ${/['\"`]/.test(x)}`;",
      'const café=1;const naïve_π=café+2;',
    ].join('\n');
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('return <div><span>Hi</span></div>;');
    expect(res.content).toContain('const ratio = stats.new / stats.total;');
    expect(res.content).toContain('const half = obj?.default / 2;');
    expect(res.content).toContain("const s = `v: ${/['\"`]/.test(x)}`;");
    expect(res.content).toContain('const café = 1;');
    expect(res.content).toContain('const naïve_π = café + 2;');
  });

  it('rejects malformed CSS even when Monaco formatter action is supported', async () => {
    const raw = 'body { color: red;';
    const mock = createMockEditor(raw, {
      actionSupported: true,
      actionFormatsTo: 'body {\n  color: red;\n',
    });
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      editor: mock.editor,
      content: raw,
      language: 'css',
      onUpdateContent,
    });

    expect(res.status).toBe('error');
    expect(mock.formatAction.run).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format CSS:'));
  });

  it('formats CSS pseudo-selectors, descendant :hover, and data URLs with semicolons accurately', async () => {
    const raw =
      'button:not(:disabled){color:red;}div:is(a:hover,a:focus){opacity:1;}label:has(:checked){font-weight:bold;}a:not(::before){text-decoration:none;}.card :hover{border-color:blue;}.icon{background:url(data:image/svg+xml;utf8,<svg></svg>);}';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'css',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('button:not(:disabled) {\n  color: red;\n}');
    expect(res.content).toContain('div:is(a:hover, a:focus) {\n  opacity: 1;\n}');
    expect(res.content).toContain('label:has(:checked) {\n  font-weight: bold;\n}');
    expect(res.content).toContain('a:not(::before) {\n  text-decoration: none;\n}');
    expect(res.content).toContain('.card :hover {\n  border-color: blue;\n}');
    expect(res.content).toContain('background: url(data:image/svg+xml;utf8,<svg></svg>);');
  });

  it('preserves text comparisons and attached inline punctuation in HTML formatting', async () => {
    const raw =
      '<p>x < 5 and y > 3</p><p>Visit <a href="https://example.com/some/very/long/path/that/exceeds/one/hundred/twenty/characters">a link</a>.</p><p>See <a href="/docs">docs</a>.</p>';
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'html',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('<p>x < 5 and y > 3</p>');
    expect(res.content).not.toMatch(/<\/a>\s*\n\s*\./);
    expect(res.content).toContain('>a link</a>.\n</p>');
    expect(res.content).toContain('<p>See <a href="/docs">docs</a>.</p>');
  });

  it('preserves trailing spaces and blank lines inside Python multi-line triple-quoted strings', async () => {
    const raw = [
      'def demo():   ',
      '    doc = """line one   ',
      '',
      '',
      '',
      '    line two  ',
      '    """',
      '',
      '',
      '',
      "    raw_s = '''keep  ",
      '',
      '',
      "    end'''   ",
      '    return doc, raw_s   ',
    ].join('\n');
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      content: raw,
      language: 'python',
      onUpdateContent,
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('def demo():\n');
    expect(res.content).toContain('    doc = """line one   \n\n\n\n    line two  \n    """');
    expect(res.content).toContain("    raw_s = '''keep  \n\n\n    end'''");
    expect(res.content).toContain('    """\n\n\n    raw_s =');
    expect(res.content).not.toContain('    """\n\n\n\n    raw_s =');
    expect(res.content).toContain('return doc, raw_s\n');
  });

  it('aborts safely without throwing if Monaco model disposes during async language switch or format action', async () => {
    let disposed = false;
    const mockDuringSwitch = createMockEditor('const x=1;');
    mockDuringSwitch.model.isDisposed.mockImplementation(() => disposed);
    const onUpdateContent = vi.fn();
    const onSwitchLanguage = vi.fn(async () => {
      disposed = true;
    });

    const resSwitch = await formatActiveDocument({
      editor: mockDuringSwitch.editor,
      content: 'const x=1;',
      language: 'plaintext',
      onUpdateContent,
      onSwitchLanguage,
    });

    expect(resSwitch.status).toBe('unchanged');
    expect(mockDuringSwitch.formatAction.run).not.toHaveBeenCalled();
    expect(mockDuringSwitch.rawEditor.executeEdits).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();

    let disposedAction = false;
    const mockDuringAction = createMockEditor('const x=1;', { actionSupported: true });
    mockDuringAction.model.isDisposed.mockImplementation(() => disposedAction);
    mockDuringAction.formatAction.run.mockImplementation(async () => {
      disposedAction = true;
    });

    const resAction = await formatActiveDocument({
      editor: mockDuringAction.editor,
      content: 'const x=1;',
      language: 'typescript',
      onUpdateContent,
    });

    expect(resAction.status).toBe('unchanged');
    expect(mockDuringAction.rawEditor.executeEdits).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();
  });

  it('does not leak inTypeExpectingEquals after parameter lists, return types, or arrows', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'function f(a:number){return check(a<b,c>=d);}',
        expected: 'function f(a: number) {\n  return check(a < b, c >= d);\n}\n',
      },
      {
        raw: 'function f(n:number){return{x:n<5,y:n>=1};}',
        expected: 'function f(n: number) {\n  return { x: n < 5, y: n >= 1 };\n}\n',
      },
      {
        raw: 'const fn=(n:number):any=>{return{x:n<5,y:n>=1};};',
        expected: 'const fn = (n: number): any => {\n  return { x: n < 5, y: n >= 1 };\n};\n',
      },
      {
        raw: 'const fn=(n:number):any=>({x:n<5,y:n>=1});',
        expected: 'const fn = (n: number): any => ({ x: n < 5, y: n >= 1 });\n',
      },
      {
        raw: 'type Obj={a:number,b:string};',
        expected: 'type Obj = { a: number, b: string };\n',
      },
      {
        raw: 'function f(x:{a:number,b:string}):{x:number}{return{x:x.a<5?1:0};}',
        expected: 'function f(x: { a: number, b: string }): { x: number } {\n  return { x: x.a < 5 ? 1 : 0 };\n}\n',
      },
      {
        raw: 'function f(x:{a:number;b:string}):{x:number}{return{x:x.a<5,y:x.a>=1};}',
        expected: 'function f(x: {\n    a: number; b: string\n}): { x: number } {\n  return { x: x.a < 5, y: x.a >= 1 };\n}\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const res = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(res.status).toBe('formatted');
      expect(res.content).toBe(expected);
    }
  });

  it('handles arrow types inside generic angle brackets cleanly', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const m:Map<string,()=>void>=new Map();',
        expected: 'const m: Map<string, () => void> = new Map();\n',
      },
      {
        raw: 'type Cb=Array<(x:number)=>boolean>;',
        expected: 'type Cb = Array<(x: number) => boolean>;\n',
      },
      {
        raw: 'function map<T extends (a:number)=>string>(x:T){return x(1);}',
        expected: 'function map<T extends (a: number) => string>(x: T) {\n  return x(1);\n}\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const res = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(res.status).toBe('formatted');
      expect(res.content).toBe(expected);
    }
  });

  it('preserves hyphenated/namespaced JSX attributes, JSX text children, and fragments', async () => {
    const raw = [
      'const a=<button data-testid="save-btn" aria-label="Save" data-count={items.length} xml:lang="en">Save</button>;',
      "const b=<p>It's ready</p>;",
      'const c=<div>foo-bar</div>;',
      'const d=<div className="x">Hello {name}!</div>;',
      'const e=<p>Click {count} items</p>;',
      "const f=<>It's {ready?'yes':'no'}</>;",
      'const g=<p><span>Hi</span> there</p>;',
      'const h=<p>Hello // keep literal text</p>;',
      "const i=<div style={{color:'red'}}>Styled</div>;",
    ].join('\n');

    const expected = [
      'const a = <button data-testid="save-btn" aria-label="Save" data-count={items.length} xml:lang="en">Save</button>;',
      "const b = <p>It's ready</p>;",
      'const c = <div>foo-bar</div>;',
      'const d = <div className="x">Hello {name}!</div>;',
      'const e = <p>Click {count} items</p>;',
      "const f = <>It's {ready ? 'yes' : 'no'}</>;",
      'const g = <p><span>Hi</span> there</p>;',
      'const h = <p>Hello // keep literal text</p>;',
      "const i = <div style={{ color: 'red' }}>Styled</div>;",
    ].join('\n') + '\n';

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toBe(expected);

    const secondPass = await formatActiveDocument({
      content: expected,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(secondPass.status).toBe('unchanged');
  });

  it('keeps spacing between keywords and opening brackets while keeping member indexing compact', async () => {
    const raw =
      'function f(x:any){const[a,b]=x;switch(a){case[1]:return[1,2];}return obj.return[0]+arr[1];}async function g(p:any){yield[1];throw[p];await[p];}';
    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('const [a, b] = x;');
    expect(res.content).toContain('case [1]: return [1, 2];');
    expect(res.content).toContain('return obj.return[0] + arr[1];');
    expect(res.content).toContain('yield [1];');
    expect(res.content).toContain('throw [p];');
    expect(res.content).toContain('await [p];');
  });

  it('containsJsxSyntax detects JSX/TSX including fragments and generic components without false positives', () => {
    expect(containsJsxSyntax('const btn = <button data-testid="save-btn">Save</button>;')).toBe(true);
    expect(containsJsxSyntax('const frag = <><span>Hi</span></>;')).toBe(true);
    expect(containsJsxSyntax('const list = <List<Item> items={items} />;')).toBe(true);
    expect(containsJsxSyntax('if (a < b && c > d) {}')).toBe(false);
    expect(containsJsxSyntax('const fn = <T extends object>(x: T) => x;')).toBe(false);
    expect(containsJsxSyntax('const broken = "unclosed')).toBe(false);
  });

  it('bypasses Monaco non-TSX worker on extensionless models containing JSX while keeping Monaco for .tsx or non-JSX', async () => {
    const jsxRaw = 'export function SaveBtn(){return <button data-testid="save-btn">Save</button>;}';
    const extensionlessTsxMock = createMockEditor(jsxRaw, {
      uriPath: '/tab-123',
      actionSupported: true,
      actionFormatsTo: 'export function SaveBtn() { return <button data - testid="save-btn" > Save < /button>; }',
    });
    const onUpdateContent = vi.fn();

    const tsxRes = await formatActiveDocument({
      editor: extensionlessTsxMock.editor,
      content: jsxRaw,
      language: 'typescript',
      onUpdateContent,
    });

    expect(extensionlessTsxMock.formatAction.run).not.toHaveBeenCalled();
    expect(tsxRes.status).toBe('formatted');
    expect(tsxRes.content).toContain('<button data-testid="save-btn">Save</button>');
    expect(tsxRes.content).not.toContain('data - testid');
    expect(toastMock.success).toHaveBeenCalledWith('Document formatted (TypeScript).');

    const extensionlessJsxMock = createMockEditor(jsxRaw, {
      uriPath: '/tab-456',
      actionSupported: true,
      actionFormatsTo: 'corrupted',
    });
    const jsRes = await formatActiveDocument({
      editor: extensionlessJsxMock.editor,
      content: jsxRaw,
      language: 'javascript',
      onUpdateContent: vi.fn(),
    });
    expect(extensionlessJsxMock.formatAction.run).not.toHaveBeenCalled();
    expect(jsRes.status).toBe('formatted');
    expect(jsRes.content).toContain('<button data-testid="save-btn">Save</button>');

    const explicitTsxMock = createMockEditor(jsxRaw, {
      uriPath: '/Component.tsx',
      actionSupported: true,
      actionFormatsTo: 'export function SaveBtn() {\n  return <button data-testid="save-btn">Save</button>;\n}\n',
    });
    const explicitTsxRes = await formatActiveDocument({
      editor: explicitTsxMock.editor,
      content: jsxRaw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(explicitTsxMock.formatAction.run).toHaveBeenCalledOnce();
    expect(explicitTsxRes.status).toBe('formatted');

    const plainTsMock = createMockEditor('if(a<b&&c>d){}', {
      uriPath: '/tab-789',
      actionSupported: true,
      actionFormatsTo: 'if (a < b && c > d) {}\n',
    });
    const plainTsRes = await formatActiveDocument({
      editor: plainTsMock.editor,
      content: 'if(a<b&&c>d){}',
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(plainTsMock.formatAction.run).toHaveBeenCalledOnce();
    expect(plainTsRes.status).toBe('formatted');
  });

  it('handles switch/case, optional parameter ?: markers, and function type annotations without leaking type context', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'switch(x){case 1:check(a<b,c>=d);break;}',
        expected: 'switch (x) {\n  case 1: check(a < b, c >= d);\n  break;\n}\n',
      },
      {
        raw: 'switch(x){case cond?a:b:check(x<y,z>=w);default:check(p<q,r>=s);}',
        expected: 'switch (x) {\n  case cond ? a : b: check(x < y, z >= w);\n  default: check(p < q, r >= s);\n}\n',
      },
      {
        raw: 'export default function f(a:Map<string,number>=new Map()){return a;}',
        expected: 'export default function f(a: Map<string, number> = new Map()) {\n  return a;\n}\n',
      },
      {
        raw: 'function f(a?: number, b: Array<number>=[]) { return b; }',
        expected: 'function f(a?: number, b: Array<number> = []) {\n  return b;\n}\n',
      },
      {
        raw: 'function f(a ? : number, b?: string, c: Array<number>=[]){return check(x<y,z>=w);}',
        expected: 'function f(a?: number, b?: string, c: Array<number> = []) {\n  return check(x < y, z >= w);\n}\n',
      },
      {
        raw: 'function f(\n  a ?\n  : number,\n  b: Array<number>=[]\n){return b;}',
        expected: 'function f(\n  a?\n  : number,\n  b: Array<number> = []\n) {\n  return b;\n}\n',
      },
      {
        raw: 'const v=c1?c2?a<b:c>=d:e<f&&g>=h;',
        expected: 'const v = c1 ? c2 ? a < b : c >= d : e < f && g >= h;\n',
      },
      {
        raw: 'const fn: (x: string) => Map<string, number>=(x)=>new Map();',
        expected: 'const fn: (x: string) => Map<string, number> = (x) => new Map();\n',
      },
      {
        raw: 'const fn=(a:Map<string,number>=new Map())=>{check(x<y,z>=w);};',
        expected: 'const fn = (a: Map<string, number> = new Map()) => {\n  check(x < y, z >= w);\n};\n',
      },
      {
        raw: 'const fn=(x:string):((a:number)=>string)=>(a)=>String(a<b&&c>=d);',
        expected: 'const fn = (x: string): ((a: number) => string) => (a) => String(a < b && c >= d);\n',
      },
      {
        raw: 'type Handler = (req: Request<Body>, res: Response<Out>) => Promise<void>;',
        expected: 'type Handler = (req: Request<Body>, res: Response<Out>) => Promise<void>;\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const res = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(res.status === 'formatted' || res.status === 'unchanged').toBe(true);
      expect(res.content).toBe(expected);
    }
  });

  it('supports generic JSX opening tags and preserves JSX sibling whitespace accurately', async () => {
    const raw = [
      'const list=<List<Item> items={items} />;',
      'const row=<Table.Row<User, Meta> />;',
      'const nested=<List<Record<string, Array<Item>>> items={items} />;',
      'const wrapped=<List<Item>>hello</List>;',
      'const s1=<p><span>Hi</span> <span>there</span></p>;',
      'const s2=<p>{a} <span>hi</span></p>;',
      'const s3=<p><span>Hi</span> {b}</p>;',
      'const s4=<p>{a}{b}</p>;',
      'const s5=<p>{a} {b}</p>;',
      'const s6=<p><Icon /> <span>hi</span></p>;',
      'const s7=<Comp {...a}{...b} />;',
    ].join('\n');

    const expected = [
      'const list = <List<Item> items={items} />;',
      'const row = <Table.Row<User, Meta> />;',
      'const nested = <List<Record<string, Array<Item>>> items={items} />;',
      'const wrapped = <List<Item>>hello</List>;',
      'const s1 = <p><span>Hi</span> <span>there</span></p>;',
      'const s2 = <p>{a} <span>hi</span></p>;',
      'const s3 = <p><span>Hi</span> {b}</p>;',
      'const s4 = <p>{a}{b}</p>;',
      'const s5 = <p>{a} {b}</p>;',
      'const s6 = <p><Icon /> <span>hi</span></p>;',
      'const s7 = <Comp {...a} {...b} />;',
    ].join('\n') + '\n';

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toBe(expected);

    const secondPass = await formatActiveDocument({
      content: expected,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(secondPass.status).toBe('unchanged');
  });

  it('formats switch case block bodies, JSX ternary branches, and generic object props in TSX', async () => {
    const switchWithBlock = await formatActiveDocument({
      content: 'switch(x){case 2:{const m:Map<string,number>=new Map();break;}}',
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(switchWithBlock.content).toContain('const m: Map<string, number> = new Map();');

    const jsxTernary = await formatActiveDocument({
      content: 'const el = cond ? <A /> : <B />; const both = <A /> && <B />;',
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(jsxTernary.content).toContain('cond ? <A /> : <B />;');
    expect(jsxTernary.content).toContain('<A /> && <B />;');

    const genericObjectJsx = await formatActiveDocument({
      content: 'const x = <List<{a:number;b:string}> items={items} />;',
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(genericObjectJsx.content).toContain('items={items}');
    expect(genericObjectJsx.content).not.toContain('\n>');
  });

  it('aborts safely without updating content if active model switches tabs during async language switch or format action', async () => {
    const createUriModel = (uriStr: string, initialText: string) => {
      let text = initialText;
      return {
        uri: { toString: () => uriStr, path: uriStr.replace('file://', '') },
        getValue: vi.fn(() => text),
        setValue: vi.fn((next: string) => {
          text = next;
        }),
        getFullModelRange: vi.fn(() => ({
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: text.length + 1,
        })),
        isDisposed: vi.fn(() => false),
      };
    };

    const tab1Model = createUriModel('file:///1', 'const tabOne = 1;');
    const tab2Model = createUriModel('file:///2', 'const tabTwo = 2;');
    let activeModel = tab1Model;

    const formatAction = {
      isSupported: vi.fn(() => true),
      run: vi.fn(async () => {
        activeModel = tab2Model;
        tab2Model.setValue('const tabTwoFormatted = 2;\n');
      }),
    };

    const editor = {
      getModel: vi.fn(() => activeModel),
      getAction: vi.fn((id: string) => (id === 'editor.action.formatDocument' ? formatAction : null)),
      pushUndoStop: vi.fn(),
      executeEdits: vi.fn(),
    } as unknown as monacoType.editor.IStandaloneCodeEditor;

    const onUpdateContent = vi.fn();
    const resAction = await formatActiveDocument({
      editor,
      content: 'const tabOne = 1;',
      language: 'typescript',
      onUpdateContent,
    });

    expect(resAction.status).toBe('unchanged');
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(editor.executeEdits).not.toHaveBeenCalled();
    expect(toastMock.success).not.toHaveBeenCalled();
    expect(toastMock.error).not.toHaveBeenCalled();

    activeModel = tab1Model;
    const onSwitchLanguage = vi.fn(async () => {
      activeModel = tab2Model;
    });
    const switchAction = {
      isSupported: vi.fn(() => true),
      run: vi.fn(async () => {}),
    };
    const switchEditor = {
      getModel: vi.fn(() => activeModel),
      getAction: vi.fn((id: string) => (id === 'editor.action.formatDocument' ? switchAction : null)),
      pushUndoStop: vi.fn(),
      executeEdits: vi.fn(),
    } as unknown as monacoType.editor.IStandaloneCodeEditor;

    const resSwitch = await formatActiveDocument({
      editor: switchEditor,
      content: 'const tabOne=1;',
      language: 'plaintext',
      onUpdateContent,
      onSwitchLanguage,
    });

    expect(resSwitch.status).toBe('unchanged');
    expect(switchAction.run).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.info).not.toHaveBeenCalled();
  });

  it('preserves fat arrows immediately after generic return types without corrupting >=> to = >', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'switch(x){case 1:const fn=(a:number):Map<string,number>=>new Map();check(a<b,c>=d);break;default:{check(e<f,g>=h);}}',
        expected:
          'switch (x) {\n  case 1: const fn = (a: number): Map<string, number> => new Map();\n  check(a < b, c >= d);\n  break;\n  default: {\n    check(e < f, g >= h);\n  }\n}\n',
      },
      {
        raw: 'const f = (): Array<Map<string, number>>=>[];',
        expected: 'const f = (): Array<Map<string, number>> => [];\n',
      },
      {
        raw: 'const m: Map<string, number>=new Map();',
        expected: 'const m: Map<string, number> = new Map();\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);
      expect(p1.content).not.toContain('= >');

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('preserves type context across commas inside generics and formats conditional type colons cleanly', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const m: Map<string, number> | Map<number, string>=new Map();',
        expected: 'const m: Map<string, number> | Map<number, string> = new Map();\n',
      },
      {
        raw: 'const fn: (x: string) => Record<string, number> | Map<string, number>=(x)=>new Map();',
        expected: 'const fn: (x: string) => Record<string, number> | Map<string, number> = (x) => new Map();\n',
      },
      {
        raw: 'function f(a: Map<string, number> | Array<number>=[]) { return a; }',
        expected: 'function f(a: Map<string, number> | Array<number> = []) {\n  return a;\n}\n',
      },
      {
        raw: 'const x: A<B, C> & D<E>=val;',
        expected: 'const x: A<B, C> & D<E> = val;\n',
      },
      {
        raw: 'const x: A extends B ? Map<string, number> : Map<string, string>=new Map();',
        expected: 'const x: A extends B ? Map<string, number> : Map<string, string> = new Map();\n',
      },
      {
        raw: 'function g(a: Map<string, number>, b = x < y && z >= w) { return a; }',
        expected: 'function g(a: Map<string, number>, b = x < y && z >= w) {\n  return a;\n}\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('does not misclassify defaulted generic type parameters as JSX and keeps valid JSX detection intact', async () => {
    const genericCases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const fn = <T = number>(a: T) => a;',
        expected: 'const fn = <T = number>(a: T) => a;\n',
      },
      {
        raw: 'const fn = <T = number, U = string>(a: T) => a;',
        expected: 'const fn = <T = number, U = string>(a: T) => a;\n',
      },
      {
        raw: 'const fn = <T extends object = { a: number }>(a: T) => a;',
        expected: 'const fn = <T extends object = { a: number }>(a: T) => a;\n',
      },
      {
        raw: 'const fn = <T = { a: number }>(a: T) => a;',
        expected: 'const fn = <T = { a: number }>(a: T) => a;\n',
      },
      {
        raw: 'const fn=<T extends object={a:number},U extends Record<string,T>=Record<string,{a:number}>>(a:T,b:U)=>({a,b});',
        expected:
          'const fn = <T extends object = { a: number }, U extends Record<string, T> = Record<string, { a: number }>>(a: T, b: U) => ({ a, b });\n',
      },
    ];

    for (const { raw, expected } of genericCases) {
      expect(containsJsxSyntax(raw)).toBe(false);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }

    expect(containsJsxSyntax('const el = <div id="x">(hello)</div>;')).toBe(true);
    expect(containsJsxSyntax('const btn = <Button onClick={() => {}} />;')).toBe(true);
  });

  it('preserves type context across inline object/mapped type literals and clears it inside runtime call args', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const x: A extends { k?: number } ? Map<string, number> : Map<string, string>=new Map();',
        expected: 'const x: A extends { k?: number } ? Map<string, number> : Map<string, string> = new Map();\n',
      },
      {
        raw: 'const x: { a: number } | Map<string, number>=new Map();',
        expected: 'const x: { a: number } | Map<string, number> = new Map();\n',
      },
      {
        raw: 'function f(a: { a: number } | Array<number>=[]) { return a; }',
        expected: 'function f(a: { a: number } | Array<number> = []) {\n  return a;\n}\n',
      },
      {
        raw: 'const x: { a: number } & Map<string, number>=new Map();',
        expected: 'const x: { a: number } & Map<string, number> = new Map();\n',
      },
      {
        raw: 'function h(): { a: number } { check(a<b, c>=d); }',
        expected: 'function h(): { a: number } {\n  check(a < b, c >= d);\n}\n',
      },
      {
        raw: 'const x: Foo\ncheck(a<b, c>=d);',
        expected: 'const x: Foo\ncheck(a < b, c >= d);\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('treats JSX nested {{ ... }} and logical-operator object literals as objects so comparisons stay intact', async () => {
    const cases: Array<{ raw: string; expected: string; hasJsx: boolean }> = [
      {
        raw: 'const i = <Comp data={{ ok: check(a<b,c>=d) }} />;',
        expected: 'const i = <Comp data={{ ok: check(a < b, c >= d) }} />;\n',
        hasJsx: true,
      },
      {
        raw: 'const x = a && { b: check(c<d,e>=f) };',
        expected: 'const x = a && { b: check(c < d, e >= f) };\n',
        hasJsx: false,
      },
      {
        raw: 'const x = a || { b: check(c<d,e>=f) };',
        expected: 'const x = a || { b: check(c < d, e >= f) };\n',
        hasJsx: false,
      },
      {
        raw: 'const x = a ?? { b: check(c<d,e>=f) };',
        expected: 'const x = a ?? { b: check(c < d, e >= f) };\n',
        hasJsx: false,
      },
    ];

    for (const { raw, expected, hasJsx } of cases) {
      expect(containsJsxSyntax(raw)).toBe(hasJsx);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('recognizes JSX opening tags with attribute-led headers even when child text looks like arrow params', async () => {
    const jsxCases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const x = <Comp disabled={true}>(a) => b</Comp>;',
        expected: 'const x = <Comp disabled={true}>(a) => b</Comp>;\n',
      },
      {
        raw: 'const x = <div id="x">(a) => b</div>;',
        expected: 'const x = <div id="x">(a) => b</div>;\n',
      },
    ];

    for (const { raw, expected } of jsxCases) {
      expect(containsJsxSyntax(raw)).toBe(true);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('formats async generic arrow functions cleanly and preserves single space after async', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const fn = async <T>(a: T) => a;',
        expected: 'const fn = async <T>(a: T) => a;\n',
      },
      {
        raw: 'const fn = async <T = number>(a: T) => a;',
        expected: 'const fn = async <T = number>(a: T) => a;\n',
      },
      {
        raw: 'export default async <T = number>(a: T) => a;',
        expected: 'export default async <T = number>(a: T) => a;\n',
      },
      {
        raw: 'const fn = async<T>(a: T)=>a;',
        expected: 'const fn = async <T>(a: T) => a;\n',
      },
    ];

    for (const { raw, expected } of cases) {
      expect(containsJsxSyntax(raw)).toBe(false);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('preserves space before closing brace after ), ], or generic > in single-line objects/types while keeping JSX braces tight', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'type Obj = { a: Map<string, number> };',
        expected: 'type Obj = { a: Map<string, number> };\n',
      },
      {
        raw: 'const x = { a: [1] };',
        expected: 'const x = { a: [1] };\n',
      },
      {
        raw: 'const fn = () => ({ a: new Map() });',
        expected: 'const fn = () => ({ a: new Map() });\n',
      },
      {
        raw: '<Comp data={[1]} />',
        expected: '<Comp data={[1]} />\n',
      },
      {
        raw: '<Comp data={getMap<string>()} />',
        expected: '<Comp data={getMap<string>()} />\n',
      },
    ];

    for (const { raw, expected } of cases) {
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('recognizes spread-attributed JSX tags with paren-led arrow children and distinguishes generic call signatures', async () => {
    const cases: Array<{ raw: string; expected: string; hasJsx: boolean }> = [
      {
        raw: 'const x = <Comp {...props}>(a) => b</Comp>;',
        expected: 'const x = <Comp {...props}>(a) => b</Comp>;\n',
        hasJsx: true,
      },
      {
        raw: 'const x = <Comp {...props}>(a) => {x}</Comp>;',
        expected: 'const x = <Comp {...props}>(a) => {x}</Comp>;\n',
        hasJsx: true,
      },
      {
        raw: 'const x = <Comp<Item> {...props}>(a) => b</Comp>;',
        expected: 'const x = <Comp<Item> {...props}>(a) => b</Comp>;\n',
        hasJsx: true,
      },
      {
        raw: 'interface Foo {\n  <T extends A = "x">(a: T): void;\n  bar(a:number):void;\n}',
        expected: 'interface Foo {\n  <T extends A = "x">(a: T): void;\n  bar(a: number): void;\n}\n',
        hasJsx: false,
      },
      {
        raw: 'type Fn = { <T extends A = "x">(a: T): Map<string, T>; };',
        expected: 'type Fn = {\n  <T extends A = "x">(a: T): Map<string, T>;\n};\n',
        hasJsx: false,
      },
      {
        raw: 'type Fn = { <T extends A = { a: number }>(a: T): Map<string, T>, bar: number };',
        expected: 'type Fn = {<T extends A = { a: number }>(a: T): Map<string, T>, bar: number };\n',
        hasJsx: false,
      },
      {
        raw: 'interface Foo {\n  <T extends A = "x">(a: T): void\n  bar(a:number):void\n}',
        expected: 'interface Foo {\n  <T extends A = "x">(a: T): void\n  bar(a: number): void\n}\n',
        hasJsx: false,
      },
      {
        raw: 'const x = <Comp disabled={true}>(a) => b</Comp>;',
        expected: 'const x = <Comp disabled={true}>(a) => b</Comp>;\n',
        hasJsx: true,
      },
      {
        raw: 'const el = <div><span>(hello): void</span></div>;',
        expected: 'const el = <div><span>(hello): void</span></div>;\n',
        hasJsx: true,
      },
      {
        raw: 'const el = <span>(hello)</span>;',
        expected: 'const el = <span>(hello)</span>;\n',
        hasJsx: true,
      },
    ];

    for (const { raw, expected, hasJsx } of cases) {
      expect(containsJsxSyntax(raw)).toBe(hasJsx);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('keeps trailing-comma generic arrows compact and preserves type context across keyof and readonly object types', async () => {
    const cases: Array<{ raw: string; expected: string }> = [
      {
        raw: 'const fn = <T,>(a: T) => a;',
        expected: 'const fn = <T,>(a: T) => a;\n',
      },
      {
        raw: 'const fn = <T, >(a: T) => a;',
        expected: 'const fn = <T,>(a: T) => a;\n',
      },
      {
        raw: 'const fn = async <T,>(a: T) => a;',
        expected: 'const fn = async <T,>(a: T) => a;\n',
      },
      {
        raw: 'const fn = async <T, >(a: T) => a;',
        expected: 'const fn = async <T,>(a: T) => a;\n',
      },
      {
        raw: 'type M = Map<string, <T,>(a: T) => T>;',
        expected: 'type M = Map<string, <T,>(a: T) => T>;\n',
      },
      {
        raw: 'const x: keyof { a: number } | Map<string, number>=new Map();',
        expected: 'const x: keyof { a: number } | Map<string, number> = new Map();\n',
      },
      {
        raw: 'const x: readonly { a: number } | Map<string, number>=new Map();',
        expected: 'const x: readonly { a: number } | Map<string, number> = new Map();\n',
      },
      {
        raw: 'function f(x: keyof { a: number } | Map<string, number>=new Map()) { return x; }',
        expected: 'function f(x: keyof { a: number } | Map<string, number> = new Map()) {\n  return x;\n}\n',
      },
      {
        raw: 'function f(x: readonly { a: number } | Map<string, number>=new Map()) { return x; }',
        expected: 'function f(x: readonly { a: number } | Map<string, number> = new Map()) {\n  return x;\n}\n',
      },
      {
        raw: 'const obj = { keyof: { a: check(x<y,z>=w) }, readonly: { b: check(p<q,r>=s) } };',
        expected: 'const obj = { keyof: { a: check(x < y, z >= w) }, readonly: { b: check(p < q, r >= s) } };\n',
      },
    ];

    for (const { raw, expected } of cases) {
      expect(containsJsxSyntax(raw)).toBe(false);
      const p1 = await formatActiveDocument({
        content: raw,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p1.content).toBe(expected);

      const p2 = await formatActiveDocument({
        content: expected,
        language: 'typescript',
        onUpdateContent: vi.fn(),
      });
      expect(p2.status).toBe('unchanged');
    }
  });

  it('does not overwrite 4-space Monaco-formatted JS/TS/CSS/HTML on repeat format and leaves YAML unsupported', async () => {
    const cleanCases: Array<{ language: string; label: string; content: string }> = [
      {
        language: 'javascript',
        label: 'JavaScript',
        content: '/**\n * Greets a user.\n */\nfunction greet(name) {\n    const msg = "hi";\n    return msg;\n}\n',
      },
      {
        language: 'typescript',
        label: 'TypeScript',
        content: 'function pick(x: number): number {\n    switch (x) {\n        case 1:\n            return 10;\n        default:\n            return 0;\n    }\n}\n',
      },
      {
        language: 'typescript',
        label: 'TypeScript',
        content: 'function oneLiner() { return 1; }\n',
      },
      {
        language: 'css',
        label: 'CSS',
        content: '@media (max-width: 768px) {\n    .btn:hover {\n        color: #fff;\n    }\n}\n',
      },
      {
        language: 'html',
        label: 'HTML',
        content: '<div>\n    <p>\n        <span>Hi</span>\n    </p>\n</div>\n',
      },
    ];

    for (const { language, label, content } of cleanCases) {
      vi.clearAllMocks();
      const mock = createMockEditor(content, { actionSupported: true });
      const onUpdateContent = vi.fn();

      const res = await formatActiveDocument({
        editor: mock.editor,
        content,
        language,
        onUpdateContent,
      });

      expect(mock.formatAction.run).toHaveBeenCalledOnce();
      expect(res).toEqual({ status: 'unchanged', language, content });
      expect(mock.rawEditor.executeEdits).not.toHaveBeenCalled();
      expect(onUpdateContent).not.toHaveBeenCalled();
      expect(mock.getValue()).toBe(content);
      expect(toastMock.success).toHaveBeenCalledWith(`Document formatted (${label} — already clean).`);
    }

    vi.clearAllMocks();
    const yamlMock = createMockEditor('key: value\n', { actionSupported: false });
    const yamlRes = await formatActiveDocument({
      editor: yamlMock.editor,
      content: 'key: value\n',
      language: 'yaml',
      onUpdateContent: vi.fn(),
    });
    expect(yamlRes).toEqual({ status: 'unsupported', language: 'yaml' });
    expect(toastMock.info).toHaveBeenCalledWith('No formatter available for YAML.');

    vi.clearAllMocks();
    const yamlNoopMock = createMockEditor('key: value\n', { actionSupported: true });
    const yamlNoopRes = await formatActiveDocument({
      editor: yamlNoopMock.editor,
      content: 'key: value\n',
      language: 'yaml',
      onUpdateContent: vi.fn(),
    });
    expect(yamlNoopRes).toEqual({ status: 'unsupported', language: 'yaml' });
  });

  it('rejects malformed HTML even when Monaco formatter action is supported', async () => {
    const raw = '<div><span>broken</div>';
    const mock = createMockEditor(raw, {
      actionSupported: true,
      actionFormatsTo: '<div>\n  <span>broken\n</div>\n',
    });
    const onUpdateContent = vi.fn();

    const res = await formatActiveDocument({
      editor: mock.editor,
      content: raw,
      language: 'html',
      onUpdateContent,
    });

    expect(res.status).toBe('error');
    expect(mock.formatAction.run).not.toHaveBeenCalled();
    expect(onUpdateContent).not.toHaveBeenCalled();
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Cannot format HTML:'));
  });

  it('handles JSONC comments via Monaco/fallback and preserves large integers (>15 digits) in JSON', async () => {
    const jsonc = '{\n  // settings\n  "tabSize": 2,\n  /* keep */ "flag": true,\n}\n';
    const jsoncMock = createMockEditor('{\n// settings\n"tabSize":2,/* keep */"flag":true,\n}', {
      uriPath: '/settings.jsonc',
      actionSupported: true,
      actionFormatsTo: jsonc,
    });
    const onUpdateContent = vi.fn();

    const jsoncRes = await formatActiveDocument({
      editor: jsoncMock.editor,
      content: jsoncMock.getValue(),
      language: 'json',
      onUpdateContent,
    });

    expect(jsoncMock.formatAction.run).toHaveBeenCalledOnce();
    expect(jsoncRes).toEqual({ status: 'formatted', language: 'json', content: jsonc });
    expect(onUpdateContent).toHaveBeenCalledWith(jsonc);

    // JSONC without an editor still formats cleanly without failing JSON.parse
    const jsoncFallback = await formatActiveDocument({
      content: '{\n// comment\n"a":1,"arr":[1,2],\n}',
      language: 'json',
      onUpdateContent: vi.fn(),
    });
    expect(jsoncFallback.status).toBe('formatted');
    expect(jsoncFallback.content).toContain('// comment');
    expect(jsoncFallback.content).toContain('"a": 1,');

    // Strings containing // or /* are still strict JSON (validates & formats normally)
    const jsonWithUrl = await formatActiveDocument({
      content: '{"url":"https://example.com","glob":"src/*"}',
      language: 'json',
      onUpdateContent: vi.fn(),
    });
    expect(jsonWithUrl.status).toBe('formatted');
    expect(jsonWithUrl.content).toBe('{\n  "url": "https://example.com",\n  "glob": "src/*"\n}\n');

    // Large integers (>15 digits) must not be rounded by JSON.parse/JSON.stringify
    const bigIntRes = await formatActiveDocument({
      content: '{"id":9007199254740993,"neg":-9007199254740993,"huge":12345678901234567890,"empty":{}}',
      language: 'json',
      onUpdateContent: vi.fn(),
    });
    const expectedBigInt =
      '{\n  "id": 9007199254740993,\n  "neg": -9007199254740993,\n  "huge": 12345678901234567890,\n  "empty": {}\n}\n';
    expect(bigIntRes).toEqual({ status: 'formatted', language: 'json', content: expectedBigInt });

    const bigIntPass2 = await formatActiveDocument({
      content: expectedBigInt,
      language: 'json',
      onUpdateContent: vi.fn(),
    });
    expect(bigIntPass2.status).toBe('unchanged');

    const badBigInt = await formatActiveDocument({
      content: '{"id": 9007199254740993, }',
      language: 'json',
      onUpdateContent: vi.fn(),
    });
    expect(badBigInt.status).toBe('error');
  });

  it('preserves spacing for unary/spread/update operators, ] as/satisfies, keyof, postfix !, generators, and block comments', async () => {
    const raw = [
      'const x=-1;const y=+1;',
      'const obj={a:-1,b:!ok,c:~mask,...b};',
      'const arr=[1,...other];',
      'for(let i=0;i<10;++i){sum+=i;}',
      'const z=cond?-1:+1;',
      'const c=[1,2]as const;',
      'const s=arr[0]as string;',
      'const ok1=[1,2]satisfies number[];',
      'const ok2=[1,"a"]satisfies[number,string];',
      'type K=keyof[number,string];',
      'const p1=a!+b;const p2=a!*b;const p3=a!/2;const p4=fn()!/2+arr[0]!*3;const p5=a!!/2;const p6=a!as string;const p7={val:a!};const re=!/abc/.test(s);',
      'const g={*gen(){yield*other();}};',
      'const gSingle={*gen(){}};',
      'function*g2(){yield*other();}',
      'function opt(a? /* opt */ :number){return a;}',
      'const ignored={ /* ignore */ };',
    ].join('\n');

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });

    expect(res.status).toBe('formatted');
    expect(res.content).toContain('const x = -1;');
    expect(res.content).toContain('const y = +1;');
    expect(res.content).toContain('const obj = { a: -1, b: !ok, c: ~mask, ...b };');
    expect(res.content).toContain('const arr = [1, ...other];');
    expect(res.content).toContain('for (let i = 0; i < 10; ++i)');
    expect(res.content).toContain('const z = cond ? -1 : +1;');
    expect(res.content).toContain('const c = [1, 2] as const;');
    expect(res.content).toContain('const s = arr[0] as string;');
    expect(res.content).toContain('const ok1 = [1, 2] satisfies number[];');
    expect(res.content).toContain('const ok2 = [1, "a"] satisfies [number, string];');
    expect(res.content).toContain('type K = keyof [number, string];');
    expect(res.content).toContain('const p1 = a! + b;');
    expect(res.content).toContain('const p2 = a! * b;');
    expect(res.content).toContain('const p3 = a! / 2;');
    expect(res.content).toContain('const p4 = fn()! / 2 + arr[0]! * 3;');
    expect(res.content).toContain('const p5 = a!! / 2;');
    expect(res.content).toContain('const p6 = a! as string;');
    expect(res.content).toContain('const p7 = { val: a! };');
    expect(res.content).toContain('const re = !/abc/.test(s);');
    expect(res.content).toContain('const g = {\n  *gen() {\n    yield* other();\n  }\n};');
    expect(res.content).toContain('const gSingle = { *gen() {} };');
    expect(res.content).toContain('function* g2() {\n  yield* other();\n}');
    expect(res.content).toContain('function opt(a? /* opt */ : number)');
    expect(res.content).toContain('const ignored = { /* ignore */ };');

    const secondPass = await formatActiveDocument({
      content: res.content!,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(secondPass.status).toBe('unchanged');
  });

  it('prevents TS <Type>expr stack leaks and handles BigInt bases, trailing-dot floats, shebangs, and JSX in template literals', async () => {
    const raw = [
      '#!/usr/bin/env node',
      'function cast(val:unknown){return <string>val;}',
      'function nextFn(){const s="It\'s ok";return s;}',
      'const big=0x10n+0b101n+0o77n;',
      'const flt=1.+2.;const ratio=1./2.;const str=1..toString();',
      'const tpl=`hi ${<p>It\'s ok</p>}`;',
      'const tpl2=`hi ${<>It\'s {ok?\'yes\':\'no\'}</>}`;',
    ].join('\n');

    expect(containsJsxSyntax('function cast(val: unknown) { return <string>val; }')).toBe(false);

    const res = await formatActiveDocument({
      content: raw,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });

    expect(res.status).toBe('formatted');
    expect(res.content?.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(res.content).toContain('function nextFn() {\n  const s = "It\'s ok";\n  return s;\n}');
    expect(res.content).toContain('const big = 0x10n + 0b101n + 0o77n;');
    expect(res.content).toContain('const flt = 1. + 2.;');
    expect(res.content).toContain('const ratio = 1. / 2.;');
    expect(res.content).toContain('const str = 1..toString();');
    expect(res.content).toContain('const tpl = `hi ${<p>It\'s ok</p>}`;');
    expect(res.content).toContain('const tpl2 = `hi ${<>It\'s {ok?\'yes\':\'no\'}</>}`;');

    const secondPass = await formatActiveDocument({
      content: res.content!,
      language: 'typescript',
      onUpdateContent: vi.fn(),
    });
    expect(secondPass.status).toBe('unchanged');
  });

  it('handles CSS @supports selector(:has(*)) and leading comments before @media, HTML CRLF/inline trim, and Python backslash-continued strings before docstrings', async () => {
    const cssRes = await formatActiveDocument({
      content:
        '/* responsive */ @media (max-width:768px){@supports selector(:has(*)){.a{color:red;}}}@supports (display:grid) and selector(:has(*)){.b{display:grid;}}',
      language: 'css',
      onUpdateContent: vi.fn(),
    });
    expect(cssRes.status).toBe('formatted');
    expect(cssRes.content).toContain('/* responsive */ @media (max-width: 768px) {');
    expect(cssRes.content).toContain('@supports selector(:has(*)) {');
    expect(cssRes.content).toContain('@supports (display: grid) and selector(:has(*)) {');

    const htmlRes = await formatActiveDocument({
      content: '<!doctype\r\nhtml>\r\n<div\r\n  class="a"><p>\n  <span>Hi</span>\n</p><p>\n  <strong>\n    <span>Bold</span>\n  </strong>\n</p></div>\r\n',
      language: 'html',
      onUpdateContent: vi.fn(),
    });
    expect(htmlRes.status).toBe('formatted');
    expect(htmlRes.content).not.toContain('\r');
    expect(htmlRes.content).toContain('<p><span>Hi</span></p>');
    expect(htmlRes.content).toContain('<p><strong><span>Bold</span></strong></p>');

    const pyRaw = [
      'def f():',
      '    s = "hello \\',
      'world"',
      '    doc = """line one   ',
      '',
      '',
      '',
      '    line two  ',
      '    """   ',
      '    return s, doc   ',
    ].join('\n');
    const pyRes = await formatActiveDocument({
      content: pyRaw,
      language: 'python',
      onUpdateContent: vi.fn(),
    });
    expect(pyRes.status).toBe('formatted');
    expect(pyRes.content).toContain('    doc = """line one   \n\n\n\n    line two  \n    """');
    expect(pyRes.content).toContain('    return s, doc\n');
  });
});
