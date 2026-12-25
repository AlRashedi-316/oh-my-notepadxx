import type { Template } from './types';

export const phpTemplate: Template = {
  id: 'php',
  language: 'php',
  extensions: ['php', 'phtml'],
  displayName: 'PHP Script',
  description: 'Strict types PHP script with class declaration and error handling',
  content: `<?php

declare(strict_types=1);

namespace App;

final class Application
{
    public function run(): void
    {
        echo "Hello from PHP!\\n";
    }
}

(new Application())->run();
`,
  cursor: { line: 11, column: 9 },
};
