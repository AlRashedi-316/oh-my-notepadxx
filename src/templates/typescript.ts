import type { Template } from './types';

export const typescriptTemplate: Template = {
  id: 'typescript',
  language: 'typescript',
  extensions: ['ts', 'mts', 'cts', 'tsx'],
  displayName: 'TypeScript Module',
  description: 'Strongly typed module with interfaces and async main entry point',
  content: `/**
 * TypeScript Starter Module
 */

export interface AppConfig {
  name: string;
  version: string;
}

export async function main(): Promise<void> {
  const config: AppConfig = {
    name: 'Oh My NotepadXX',
    version: '1.0.0',
  };

  console.log(\`Starting \${config.name} v\${config.version}\`);
}

main().catch(console.error);
`,
  cursor: { line: 16, column: 3 },
};
