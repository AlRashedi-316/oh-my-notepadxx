import type { Template } from './types';

export const cTemplate: Template = {
  id: 'c',
  language: 'c',
  extensions: ['c', 'h'],
  displayName: 'C Program',
  description: 'ANSI C source file with standard library includes and main function',
  content: `#include <stdio.h>
#include <stdlib.h>

int main(int argc, char *argv[]) {
    printf("Hello from C!\\n");
    return EXIT_SUCCESS;
}
`,
  cursor: { line: 5, column: 5 },
};
