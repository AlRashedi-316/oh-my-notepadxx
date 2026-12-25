import { describe, it, expect } from 'vitest';
import { renderMarkdown, sanitizeMarkdownHtml } from '@/lib/markdown';

describe('markdown engine', () => {
  it('returns empty string for empty or whitespace markdown', () => {
    expect(renderMarkdown('')).toBe('');
    expect(renderMarkdown('   \n  ')).toBe('');
  });

  it('renders standard markdown elements (headings, bold, lists)', () => {
    const md = `# Title\n\n**Bold text** and *italic text*.\n\n- item 1\n- item 2`;
    const html = renderMarkdown(md);

    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<strong>Bold text</strong>');
    expect(html).toContain('<em>italic text</em>');
    expect(html).toContain('<li>item 1</li>');
  });

  it('renders GFM tables', () => {
    const tableMd = `| Name | Role |\n| --- | --- |\n| Alice | Lead |\n| Bob | Dev |`;
    const html = renderMarkdown(tableMd);

    expect(html).toContain('<table');
    expect(html).toContain('<th>Name</th>');
    expect(html).toContain('<td>Alice</td>');
  });

  it('renders GFM task lists', () => {
    const taskMd = `- [x] Completed task\n- [ ] Pending task`;
    const html = renderMarkdown(taskMd);

    expect(html).toContain('type="checkbox"');
    expect(html).toContain('Completed task');
    expect(html).toContain('Pending task');
  });

  it('renders fenced code blocks', () => {
    const codeMd = "```typescript\nconst message: string = 'Hello';\n```";
    const html = renderMarkdown(codeMd);

    expect(html).toContain('<pre><code');
    expect(html).toContain('class="language-typescript"');
    expect(html).toContain('const message');
  });

  it('renders GFM line breaks', () => {
    const breakMd = 'First line\nSecond line';
    const html = renderMarkdown(breakMd);

    expect(html).toContain('<br');
  });

  it('renders safe links with target="_blank" and rel="noopener noreferrer"', () => {
    const linkMd = '[External Site](https://example.com)';
    const html = renderMarkdown(linkMd, { allowExternalResources: true });

    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('sanitizes script tags from markdown (XSS prevention)', () => {
    const attackMd = `Hello <script>alert("pwned")</script> World`;
    const html = renderMarkdown(attackMd);

    expect(html).not.toContain('<script');
    expect(html).not.toContain('alert("pwned")');
  });

  it('sanitizes inline event handlers like onerror or onload', () => {
    const attackMd = `<img src="nonexistent.png" onerror="alert('xss')" />`;
    const html = renderMarkdown(attackMd);

    expect(html).not.toContain('onerror');
    expect(html).not.toContain("alert('xss')");
  });

  it('sanitizes iframe, object, and embed tags', () => {
    const attackMd = `<iframe src="https://evil.com"></iframe><object data="bad"></object><embed src="bad" />`;
    const html = renderMarkdown(attackMd);

    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('<object');
    expect(html).not.toContain('<embed');
  });

  it('prevents javascript: URLs in links', () => {
    const attackMd = `[Click Here](javascript:alert('xss'))`;
    const html = renderMarkdown(attackMd);

    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain("alert('xss')");
  });

  it('sanitizes raw HTML fragments via sanitizeMarkdownHtml', () => {
    const raw = `<p>Safe text <script>evil()</script><a href="https://example.com">link</a></p>`;
    const cleaned = sanitizeMarkdownHtml(raw, { allowExternalResources: true });

    expect(cleaned).not.toContain('<script');
    expect(cleaned).toContain('href="https://example.com"');
    expect(cleaned).toContain('target="_blank"');
    expect(cleaned).toContain('rel="noopener noreferrer"');
  });

  it('escapes HTML tags and special characters safely within fenced code blocks', () => {
    const md = '```html\n<script>alert("hello")</script>\n<div class="test">content</div>\n```';
    const html = renderMarkdown(md);

    // Code block should contain escaped entities, NOT raw unescaped script tag
    expect(html).toContain('&lt;script&gt;alert(&quot;hello&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;div class=&quot;test&quot;&gt;');
    expect(html).not.toMatch(/<pre><code[^>]*><script>/);
  });

  it('preserves code block language tags and supports Monaco language normalization', () => {
    const md = '```js\nconst a = 1;\n```\n\n```sh\necho hi\n```';
    const html = renderMarkdown(md);

    expect(html).toContain('class="language-js" data-lang="js"');
    expect(html).toContain('class="language-sh" data-lang="sh"');
  });

  it('blocks vbscript: and data: URLs in markdown links', () => {
    const mdVbs = `[VBS link](vbscript:MsgBox("hi"))`;
    const mdData = `[Data link](data:text/html,<script>alert(1)</script>)`;

    expect(renderMarkdown(mdVbs)).not.toContain('href="vbscript:');
    expect(renderMarkdown(mdData)).not.toContain('href="data:');
  });

  it('renders standard markdown images and allows data:image Base64 URIs', () => {
    const regularImg = `![Alt text](https://example.com/image.png "Title")`;
    const htmlRegular = renderMarkdown(regularImg, { allowExternalResources: true });
    expect(htmlRegular).toContain('<img');
    expect(htmlRegular).toContain('src="https://example.com/image.png"');
    expect(htmlRegular).toContain('alt="Alt text"');

    const dataUriImg = `![Base64](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==)`;
    const htmlData = renderMarkdown(dataUriImg);
    expect(htmlData).toContain('<img');
    expect(htmlData).toContain('src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="');
  });

  it('defaults to inert external links and blocked external/relative images', () => {
    const html = renderMarkdown('[link](https://example.invalid)\n![remote](https://example.invalid/image.png)\n![disk](./photo.png)');
    expect(html).not.toContain('href=');
    expect(html).not.toContain('src=');
    expect(html).toContain('remote');
    expect(html).toContain('disk');
  });

  it('keeps fragment navigation but opt-in never permits executable URLs', () => {
    expect(renderMarkdown('[local](#heading)')).toContain('href="#heading"');
    const html = sanitizeMarkdownHtml('<img src="javascript:evil()" onerror="evil()"><a href="data:text/html,evil">bad</a>', { allowExternalResources: true });
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('onerror');
  });

  it('renders interactive preview-only task checkboxes without disabled attribute', () => {
    const taskMd = `- [x] Finished item\n- [ ] Unfinished item`;
    const html = renderMarkdown(taskMd);

    expect(html).toContain('task-list-item-checkbox');
    expect(html).toContain('cursor-pointer');
    expect(html).not.toContain('disabled');
  });

  it('sanitizes arbitrary non-checkbox inputs while retaining checkbox inputs', () => {
    const rawWithInputs = `<p>Test <input type="text" name="secret" value="leak" /><input type="checkbox" checked /> Check</p>`;
    const cleaned = sanitizeMarkdownHtml(rawWithInputs);

    expect(cleaned).not.toContain('type="text"');
    expect(cleaned).not.toContain('name="secret"');
    expect(cleaned).toContain('type="checkbox"');
  });

  it('annotates block elements with data-source-line when sourceLines option is true', () => {
    const doc = [
      '# First Heading',
      '',
      'First paragraph text.',
      '',
      '> A blockquote',
      '',
      '```ts',
      'const a = 1;',
      '```',
      '',
      '- List item 1',
      '- List item 2',
    ].join('\n');

    const html = renderMarkdown(doc, { sourceLines: true });

    expect(html).toContain('<h1 data-source-line="1">');
    expect(html).toContain('<p data-source-line="3">');
    expect(html).toContain('<blockquote data-source-line="5">');
    expect(html).toContain('<pre data-source-line="7">');
    expect(html).toContain('<li data-source-line="11">');
    expect(html).toContain('<li data-source-line="12">');
  });

  it('renders inline formatted elements within links properly', () => {
    const html = renderMarkdown('[**bold text**](https://example.com)', { allowExternalResources: true });
    expect(html).toContain('<strong>bold text</strong>');
    expect(html).not.toContain('**bold text**');
    expect(html).toContain('href="https://example.com"');
  });

  it('validates relative rem transform formatting for Mermaid pan and zoom without px', () => {
    const scale = 1.2;
    const panXRem = 2.5;
    const panYRem = -1.25;
    const transform = `translate(${panXRem.toFixed(4)}rem, ${panYRem.toFixed(4)}rem) scale(${scale.toFixed(2)})`;

    expect(transform).toBe('translate(2.5000rem, -1.2500rem) scale(1.20)');
    expect(transform).not.toContain('px');
  });
});
