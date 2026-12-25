import type { Template } from './types';

export const cppTemplate: Template = {
  id: 'cpp',
  language: 'cpp',
  extensions: ['cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx'],
  displayName: 'C++ Program',
  description: 'Modern C++20 boilerplate with standard stream I/O and vector usage',
  content: `#include <iostream>
#include <string>
#include <vector>

int main() {
    std::vector<std::string> greetings = {"Hello", "from", "C++!"};
    for (const auto& word : greetings) {
        std::cout << word << " ";
    }
    std::cout << "\\n";
    return 0;
}
`,
  cursor: { line: 6, column: 5 },
};
