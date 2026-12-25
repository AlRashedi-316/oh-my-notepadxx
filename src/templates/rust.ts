import type { Template } from './types';

export const rustTemplate: Template = {
  id: 'rust',
  language: 'rust',
  extensions: ['rs'],
  displayName: 'Rust Program',
  description: 'Rust binary crate entry point with main function',
  content: `fn main() {
    println!("Hello from Rust!");
}
`,
  cursor: { line: 2, column: 5 },
};
