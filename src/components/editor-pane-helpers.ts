import type * as monacoType from 'monaco-editor';

export function formatMermaidContent(raw: string): string {
  let trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    trimmed = trimmed.replace(/^```(?:mermaid)?\r?\n?/, '').replace(/\r?\n?```$/, '');
  }
  const fence = trimmed.includes('```') ? '````' : '```';
  return `${fence}mermaid\n${trimmed}\n${fence}`;
}

export function isInsideMarkdownCodeFence(model: monacoType.editor.ITextModel, lineNumber: number): boolean {
  let fenceCount = 0;
  for (let i = 1; i < lineNumber; i++) {
    const line = model.getLineContent(i).trimStart();
    if (line.startsWith('```') || line.startsWith('~~~')) {
      fenceCount++;
    }
  }
  return fenceCount % 2 !== 0;
}
