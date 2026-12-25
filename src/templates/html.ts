import type { Template } from './types';

export const htmlTemplate: Template = {
  id: 'html',
  language: 'html',
  extensions: ['html', 'htm'],
  displayName: 'HTML5 Boilerplate',
  description: 'Clean HTML5 document structure with viewport and charset meta tags',
  content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Document</title>
</head>
<body>
  <h1>Hello, World!</h1>
</body>
</html>
`,
  cursor: { line: 9, column: 3 },
};
