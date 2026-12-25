import type { Template } from './types';

export const csharpTemplate: Template = {
  id: 'csharp',
  language: 'csharp',
  extensions: ['cs', 'csx'],
  displayName: 'C# Program',
  description: '.NET top-level statements or class-based program entry point',
  content: `using System;

namespace Example
{
    internal class Program
    {
        static void Main(string[] args)
        {
            Console.WriteLine("Hello from C#!");
        }
    }
}
`,
  cursor: { line: 9, column: 13 },
};
