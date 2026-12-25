import type { Template } from './types';

export const markdownTemplate: Template = {
  id: 'markdown',
  language: 'markdown',
  extensions: ['md', 'markdown', 'mdown'],
  displayName: 'Markdown Document',
  description: 'Structured Markdown document with headings, checklist, and code blocks',
  content: `# Document Title

A brief summary of this document.

## Overview

- Key point 1
- Key point 2

## Usage

\`\`\`bash
# Command example
npm start
\`\`\`

## Notes

- [x] Initial item
- [ ] Next task
`,
  cursor: { line: 3, column: 1 },
};
