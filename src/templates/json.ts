import type { Template } from './types';

export const jsonTemplate: Template = {
  id: 'json',
  language: 'json',
  extensions: ['json', 'jsonc', 'webmanifest'],
  displayName: 'JSON Document',
  description: 'Standard JSON object structure with common configuration properties',
  content: `{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "name": "example-project",
  "version": "1.0.0",
  "description": "",
  "settings": {
    "enabled": true,
    "timeout": 3000
  }
}
`,
  cursor: { line: 5, column: 18 },
};
