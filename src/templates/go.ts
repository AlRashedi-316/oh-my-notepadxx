import type { Template } from './types';

export const goTemplate: Template = {
  id: 'go',
  language: 'go',
  extensions: ['go'],
  displayName: 'Go Program',
  description: 'Go package main with standard fmt print entry point',
  content: `package main

import "fmt"

func main() {
\tfmt.Println("Hello from Go!")
}
`,
  cursor: { line: 6, column: 2 },
};
