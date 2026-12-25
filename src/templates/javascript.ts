import type { Template } from './types';

export const javascriptTemplate: Template = {
  id: 'javascript',
  language: 'javascript',
  extensions: ['js', 'mjs', 'cjs', 'jsx'],
  displayName: 'JavaScript (ESM)',
  description: 'ES module template with entry point function and error handling',
  content: `/**
 * JavaScript Starter Module
 */

export function main() {
  console.log('Hello from JavaScript!');
}

main();
`,
  cursor: { line: 6, column: 3 },
};
