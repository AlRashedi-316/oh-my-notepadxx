import type { Template } from './types';

export const pythonTemplate: Template = {
  id: 'python',
  language: 'python',
  extensions: ['py', 'pyw'],
  displayName: 'Python Script',
  description: 'Python script with type hints, argparse scaffold, and main guard',
  content: `#!/usr/bin/env python3
"""Module description."""

import sys


def main() -> int:
    print("Hello from Python!")
    return 0


if __name__ == "__main__":
    sys.exit(main())
`,
  cursor: { line: 8, column: 5 },
};
