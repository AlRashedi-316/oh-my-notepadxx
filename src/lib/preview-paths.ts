// Kept apart from preview-policy so App.tsx doesn't pull DOMPurify into the entry preload.
export function matchesPreviewWorkspaceFile(filePath: string, href: string): boolean {
  const cleanHref = href.trim();
  const filename = cleanHref.split('/').pop() || cleanHref;
  return filePath === cleanHref || filePath === filename || filePath.endsWith('/' + filename);
}
