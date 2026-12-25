import type { Template } from './types';

export const cssTemplate: Template = {
  id: 'css',
  language: 'css',
  extensions: ['css'],
  displayName: 'CSS Stylesheet',
  description: 'Modern CSS reset and custom variables baseline',
  content: `*, *::before, *::after {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
}

:root {
  --font-family: system-ui, -apple-system, sans-serif;
  --bg-color: #ffffff;
  --text-color: #1a1a1a;
}

body {
  font-family: var(--font-family);
  background-color: var(--bg-color);
  color: var(--text-color);
  line-height: 1.5;
  padding: 1.5rem;
}
`,
  cursor: { line: 18, column: 1 },
};
