/**
 * Oh My NotepadXX — Template definitions and interfaces.
 */

export interface Template {
  id: string;
  language: string;
  extensions: string[];
  displayName: string;
  description: string;
  content: string;
  cursor?: { line: number; column: number };
}
