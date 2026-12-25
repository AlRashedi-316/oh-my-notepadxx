import type { Template } from './types';

export const javaTemplate: Template = {
  id: 'java',
  language: 'java',
  extensions: ['java'],
  displayName: 'Java Class',
  description: 'Java class blueprint with public static main entry point',
  content: `package com.example;

public class Main {
    public static void main(String[] args) {
        System.out.println("Hello from Java!");
    }
}
`,
  cursor: { line: 5, column: 9 },
};
