import { describe, expect, it } from 'vitest';
import {
  extractFileExtension,
  getDocumentKind,
  HTML_EXTENSIONS,
  isExportableDocument,
  isHtmlDocument,
  isMarkdownDocument,
  isMermaidDocument,
  isPreviewableDocument,
  MARKDOWN_EXTENSIONS,
  MERMAID_EXTENSIONS,
} from '../../../src/lib/document-kind';

describe('document-kind domain consolidation', () => {
  describe('extractFileExtension', () => {
    it('extracts basic lower-case extensions', () => {
      expect(extractFileExtension('file.md')).toBe('md');
      expect(extractFileExtension('index.html')).toBe('html');
      expect(extractFileExtension('diagram.mmd')).toBe('mmd');
      expect(extractFileExtension('app.ts')).toBe('ts');
    });

    it('normalizes uppercase and mixed-case extensions to lower-case', () => {
      expect(extractFileExtension('README.MD')).toBe('md');
      expect(extractFileExtension('page.HTML')).toBe('html');
      expect(extractFileExtension('DIAGRAM.MMD')).toBe('mmd');
      expect(extractFileExtension('notes.MarkDown')).toBe('markdown');
    });

    it('handles files with multiple dots correctly', () => {
      expect(extractFileExtension('foo.test.md')).toBe('md');
      expect(extractFileExtension('bundle.min.js')).toBe('js');
      expect(extractFileExtension('archive.tar.gz')).toBe('gz');
      expect(extractFileExtension('spec.v2.preview.html')).toBe('html');
      expect(extractFileExtension('foo..md')).toBe('md');
    });

    it('handles directory paths with dots without confusing directory dots for file extensions', () => {
      expect(extractFileExtension('/path.to.folder/file.md')).toBe('md');
      expect(extractFileExtension('C:\\Users\\dev.user\\documents\\README.markdown')).toBe('markdown');
      expect(extractFileExtension('/path.with.dots/sub.dir/file')).toBe('');
      expect(extractFileExtension('C:\\v1.0.0\\file')).toBe('');
    });

    it('returns empty string for leading-dot hidden files and dot edge cases', () => {
      expect(extractFileExtension('.gitignore')).toBe('');
      expect(extractFileExtension('.env')).toBe('');
      expect(extractFileExtension('.bashrc')).toBe('');
      expect(extractFileExtension('file.')).toBe('');
      expect(extractFileExtension('file..')).toBe('');
      expect(extractFileExtension('Untitled')).toBe('');
      expect(extractFileExtension('')).toBe('');
      expect(extractFileExtension('   ')).toBe('');
      expect(extractFileExtension(undefined)).toBe('');
    });

    it('trims whitespace around file names', () => {
      expect(extractFileExtension('  document.md  ')).toBe('md');
      expect(extractFileExtension('\tindex.htm\n')).toBe('htm');
    });

    it('rejects invalid extension characters', () => {
      expect(extractFileExtension('file.m d')).toBe('');
      expect(extractFileExtension('file.md#hash')).toBe('');
      expect(extractFileExtension('file.html?query=1')).toBe('');
    });
  });

  describe('isMarkdownDocument', () => {
    it('recognizes all standard Markdown extensions (.md, .markdown, .mdown, .mkd, .mdx)', () => {
      expect(isMarkdownDocument('notes.md')).toBe(true);
      expect(isMarkdownDocument('README.markdown')).toBe(true);
      expect(isMarkdownDocument('article.mdown')).toBe(true);
      expect(isMarkdownDocument('doc.mkd')).toBe(true);
      expect(isMarkdownDocument('component.mdx')).toBe(true);
    });

    it('recognizes Markdown extensions case-insensitively', () => {
      expect(isMarkdownDocument('README.MD')).toBe(true);
      expect(isMarkdownDocument('README.MARKDOWN')).toBe(true);
      expect(isMarkdownDocument('doc.MKD')).toBe(true);
      expect(isMarkdownDocument('post.MDX')).toBe(true);
    });

    it('recognizes Markdown files with multiple dots', () => {
      expect(isMarkdownDocument('foo.test.md')).toBe(true);
      expect(isMarkdownDocument('section.1.2.markdown')).toBe(true);
      expect(isMarkdownDocument('blog.preview.mdx')).toBe(true);
    });

    it('recognizes Markdown by language ID even with extensionless or non-markdown names', () => {
      expect(isMarkdownDocument('Untitled', 'markdown')).toBe(true);
      expect(isMarkdownDocument('notes', 'MARKDOWN')).toBe(true);
      expect(isMarkdownDocument(undefined, 'markdown')).toBe(true);
      expect(isMarkdownDocument('unrelated.txt', 'md')).toBe(true);
    });

    it('recognizes Markdown by extension even when language is plaintext or unset', () => {
      expect(isMarkdownDocument('readme.md', 'plaintext')).toBe(true);
      expect(isMarkdownDocument('notes.mkd', undefined)).toBe(true);
    });

    it('returns false for non-markdown documents', () => {
      expect(isMarkdownDocument('index.html')).toBe(false);
      expect(isMarkdownDocument('diagram.mmd')).toBe(false);
      expect(isMarkdownDocument('app.ts', 'typescript')).toBe(false);
      expect(isMarkdownDocument('notes.txt', 'plaintext')).toBe(false);
      expect(isMarkdownDocument()).toBe(false);
    });
  });

  describe('isHtmlDocument', () => {
    it('recognizes standard HTML extensions (.html, .htm, .xhtml)', () => {
      expect(isHtmlDocument('index.html')).toBe(true);
      expect(isHtmlDocument('page.htm')).toBe(true);
      expect(isHtmlDocument('feed.xhtml')).toBe(true);
    });

    it('recognizes HTML extensions case-insensitively', () => {
      expect(isHtmlDocument('INDEX.HTML')).toBe(true);
      expect(isHtmlDocument('PAGE.HTM')).toBe(true);
      expect(isHtmlDocument('FILE.XHTML')).toBe(true);
    });

    it('recognizes HTML files with multiple dots', () => {
      expect(isHtmlDocument('foo.test.html')).toBe(true);
      expect(isHtmlDocument('site.min.htm')).toBe(true);
    });

    it('recognizes HTML by language ID', () => {
      expect(isHtmlDocument('Untitled', 'html')).toBe(true);
      expect(isHtmlDocument(undefined, 'HTML')).toBe(true);
      expect(isHtmlDocument('unrelated.txt', 'htm')).toBe(true);
      expect(isHtmlDocument('document', 'xhtml')).toBe(true);
    });

    it('returns false for non-html documents', () => {
      expect(isHtmlDocument('readme.md')).toBe(false);
      expect(isHtmlDocument('diagram.mermaid')).toBe(false);
      expect(isHtmlDocument('app.js')).toBe(false);
      expect(isHtmlDocument()).toBe(false);
    });
  });

  describe('isMermaidDocument', () => {
    it('recognizes Mermaid extensions (.mermaid, .mmd)', () => {
      expect(isMermaidDocument('chart.mermaid')).toBe(true);
      expect(isMermaidDocument('diagram.mmd')).toBe(true);
    });

    it('recognizes Mermaid extensions case-insensitively', () => {
      expect(isMermaidDocument('CHART.MERMAID')).toBe(true);
      expect(isMermaidDocument('FLOW.MMD')).toBe(true);
    });

    it('recognizes Mermaid files with multiple dots', () => {
      expect(isMermaidDocument('architecture.v2.mmd')).toBe(true);
      expect(isMermaidDocument('flow.test.mermaid')).toBe(true);
    });

    it('recognizes Mermaid by language ID', () => {
      expect(isMermaidDocument('Untitled', 'mermaid')).toBe(true);
      expect(isMermaidDocument(undefined, 'MERMAID')).toBe(true);
      expect(isMermaidDocument('graph.txt', 'mermaid')).toBe(true);
    });

    it('returns false for non-mermaid documents', () => {
      expect(isMermaidDocument('readme.md')).toBe(false);
      expect(isMermaidDocument('index.html')).toBe(false);
      expect(isMermaidDocument('app.py')).toBe(false);
      expect(isMermaidDocument()).toBe(false);
    });
  });

  describe('isPreviewableDocument', () => {
    it('returns true for Markdown, HTML, and Mermaid files', () => {
      expect(isPreviewableDocument('notes.md')).toBe(true);
      expect(isPreviewableDocument('post.mdx')).toBe(true);
      expect(isPreviewableDocument('doc.mkd')).toBe(true);
      expect(isPreviewableDocument('index.html')).toBe(true);
      expect(isPreviewableDocument('page.htm')).toBe(true);
      expect(isPreviewableDocument('diagram.mmd')).toBe(true);
      expect(isPreviewableDocument('chart.mermaid')).toBe(true);
    });

    it('returns true when previewable language ID is provided', () => {
      expect(isPreviewableDocument('Untitled', 'markdown')).toBe(true);
      expect(isPreviewableDocument('doc', 'html')).toBe(true);
      expect(isPreviewableDocument('flow', 'mermaid')).toBe(true);
    });

    it('returns false for code, plaintext, and unrecognized files without preview support', () => {
      expect(isPreviewableDocument('app.ts', 'typescript')).toBe(false);
      expect(isPreviewableDocument('main.py', 'python')).toBe(false);
      expect(isPreviewableDocument('notes.txt', 'plaintext')).toBe(false);
      expect(isPreviewableDocument('styles.css')).toBe(false);
      expect(isPreviewableDocument('data.json')).toBe(false);
      expect(isPreviewableDocument('Untitled')).toBe(false);
      expect(isPreviewableDocument()).toBe(false);
    });
  });

  describe('isExportableDocument', () => {
    it('returns true for standard document types and languages', () => {
      expect(isExportableDocument('readme.md')).toBe(true);
      expect(isExportableDocument('index.html')).toBe(true);
      expect(isExportableDocument('diagram.mmd')).toBe(true);
      expect(isExportableDocument('app.ts', 'typescript')).toBe(true);
      expect(isExportableDocument('notes.txt', 'plaintext')).toBe(true);
      expect(isExportableDocument('config.json', 'json')).toBe(true);
      expect(isExportableDocument('Untitled', 'plaintext')).toBe(true);
      expect(isExportableDocument()).toBe(true);
    });

    it('returns false for Excalidraw whiteboards', () => {
      expect(isExportableDocument('scene.excalidraw')).toBe(false);
      expect(isExportableDocument('library.excalidrawlib')).toBe(false);
      expect(isExportableDocument('SCENE.EXCALIDRAW')).toBe(false);
      expect(isExportableDocument('board', 'excalidraw')).toBe(false);
    });

    it('returns false for raw binary formats', () => {
      expect(isExportableDocument('image.png')).toBe(false);
      expect(isExportableDocument('photo.jpg')).toBe(false);
      expect(isExportableDocument('document.pdf')).toBe(false);
      expect(isExportableDocument('archive.zip')).toBe(false);
      expect(isExportableDocument('binary.bin')).toBe(false);
      expect(isExportableDocument('bundle.tar.gz')).toBe(false);
      expect(isExportableDocument('file', 'binary')).toBe(false);
    });
  });

  describe('getDocumentKind', () => {
    it('classifies Markdown documents', () => {
      expect(getDocumentKind('README.md')).toBe('markdown');
      expect(getDocumentKind('notes.markdown')).toBe('markdown');
      expect(getDocumentKind('article.mdown')).toBe('markdown');
      expect(getDocumentKind('doc.mkd')).toBe('markdown');
      expect(getDocumentKind('post.mdx')).toBe('markdown');
      expect(getDocumentKind('foo.test.md')).toBe('markdown');
      expect(getDocumentKind('Untitled', 'markdown')).toBe('markdown');
      expect(getDocumentKind('notes.txt', 'markdown')).toBe('markdown');
      expect(getDocumentKind('notes.md', 'plaintext')).toBe('markdown');
    });

    it('classifies HTML documents', () => {
      expect(getDocumentKind('index.html')).toBe('html');
      expect(getDocumentKind('page.htm')).toBe('html');
      expect(getDocumentKind('feed.xhtml')).toBe('html');
      expect(getDocumentKind('PAGE.HTML')).toBe('html');
      expect(getDocumentKind('Untitled', 'html')).toBe('html');
      expect(getDocumentKind('index.html', 'plaintext')).toBe('html');
    });

    it('classifies Mermaid documents', () => {
      expect(getDocumentKind('diagram.mmd')).toBe('mermaid');
      expect(getDocumentKind('chart.mermaid')).toBe('mermaid');
      expect(getDocumentKind('CHART.MMD')).toBe('mermaid');
      expect(getDocumentKind('Untitled', 'mermaid')).toBe('mermaid');
      expect(getDocumentKind('diagram.mmd', 'plaintext')).toBe('mermaid');
    });

    it('classifies Code documents by extension and language ID', () => {
      expect(getDocumentKind('app.ts')).toBe('code');
      expect(getDocumentKind('index.js')).toBe('code');
      expect(getDocumentKind('script.py')).toBe('code');
      expect(getDocumentKind('data.json')).toBe('code');
      expect(getDocumentKind('styles.css')).toBe('code');
      expect(getDocumentKind('query.sql')).toBe('code');
      expect(getDocumentKind('main.rs')).toBe('code');
      expect(getDocumentKind('main.go')).toBe('code');
      expect(getDocumentKind('App.java')).toBe('code');
      expect(getDocumentKind('script.sh')).toBe('code');
      expect(getDocumentKind('config.yaml')).toBe('code');
      expect(getDocumentKind('styles.scss')).toBe('code');
      // Language ID override on text/extensionless filename
      expect(getDocumentKind('Untitled', 'typescript')).toBe('code');
      expect(getDocumentKind('notes.txt', 'python')).toBe('code');
      // Code extension override on plaintext language ID
      expect(getDocumentKind('app.ts', 'plaintext')).toBe('code');
    });

    it('classifies Plaintext documents', () => {
      expect(getDocumentKind('notes.txt')).toBe('plaintext');
      expect(getDocumentKind('message.text')).toBe('plaintext');
      expect(getDocumentKind('app.log')).toBe('plaintext');
      expect(getDocumentKind('NOTES.TXT')).toBe('plaintext');
      expect(getDocumentKind('Untitled', 'plaintext')).toBe('plaintext');
      expect(getDocumentKind('Untitled')).toBe('plaintext');
      expect(getDocumentKind()).toBe('plaintext');
      expect(getDocumentKind('file.unknown')).toBe('plaintext');
      expect(getDocumentKind('file.xyz', 'plaintext')).toBe('plaintext');
    });
  });

  describe('canonical extension sets integrity', () => {
    it('exports complete sets matching documented standard formats', () => {
      expect(MARKDOWN_EXTENSIONS.has('md')).toBe(true);
      expect(MARKDOWN_EXTENSIONS.has('markdown')).toBe(true);
      expect(MARKDOWN_EXTENSIONS.has('mdown')).toBe(true);
      expect(MARKDOWN_EXTENSIONS.has('mkd')).toBe(true);
      expect(MARKDOWN_EXTENSIONS.has('mdx')).toBe(true);

      expect(HTML_EXTENSIONS.has('html')).toBe(true);
      expect(HTML_EXTENSIONS.has('htm')).toBe(true);
      expect(HTML_EXTENSIONS.has('xhtml')).toBe(true);

      expect(MERMAID_EXTENSIONS.has('mermaid')).toBe(true);
      expect(MERMAID_EXTENSIONS.has('mmd')).toBe(true);
    });
  });
});
