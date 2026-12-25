import { describe, it, expect } from 'vitest';
import { TOPICS, getTopic } from '@/help/topics';
import { HELP_TOPIC_INDEX } from '@/help/topic-index';

describe('Help Topics & Excalidraw Documentation Specification (Issue 8)', () => {
  it('asserts that no topic in TOPICS contains the literal string "(1)" in its name', () => {
    expect(TOPICS.length).toBe(26);
    for (const topic of TOPICS) {
      expect(topic.name).not.toContain('(1)');
    }
  });

  it('asserts the whiteboard topic exists and contains all 8 required sections', () => {
    const wb = getTopic('whiteboard');
    expect(wb).toBeDefined();
    expect(wb?.name).toBe('NOTEPADXX-WHITEBOARD — Offline Excalidraw Whiteboard & Mermaid Studio');
    expect(wb?.sections.length).toBe(8);

    const sectionTitles = wb?.sections.map((s) => s.title);
    expect(sectionTitles).toEqual([
      'EXCALIDRAW OVERVIEW & DESIGN PHILOSOPHY',
      'CORE TOOLS & GEOMETRIC PRIMITIVES',
      'AESTHETICS, SHADING & TYPOGRAPHY',
      'DYNAMIC 2-POINT ARROWS & SMART ROUTING',
      'EXCALIDRAW LIBRARIES ARCHITECTURE (.excalidrawlib)',
      'BIDIRECTIONAL MERMAID INTEGRATION',
      'EXPORT & IMPORT CAPABILITIES',
      'KEYBOARD SHORTCUT REFERENCE',
    ]);

    expect(wb?.description).toContain('.excalidrawlib');
    expect(wb?.seeAlso).toEqual(['overview', 'templates', 'commands', 'offline', 'limitations', 'export']);
  });

  it('asserts the whiteboard topic documents libraries architecture with favorites, save selection, and offline persistence', () => {
    const wb = getTopic('whiteboard');
    expect(wb).toBeDefined();

    const allContent = wb?.sections.map((s) => s.content).join('\n') ?? '';
    expect(allContent).toContain('Favorites');
    expect(allContent).toContain('Save Selection');
    expect(allContent).toContain('protected');
    expect(allContent).toContain('delete');
    expect(allContent).toContain('offline');

    const librarySection = wb?.sections.find((s) => s.title === 'EXCALIDRAW LIBRARIES ARCHITECTURE (.excalidrawlib)');
    expect(librarySection).toBeDefined();
    expect(librarySection?.content).toContain('Favorites');
    expect(librarySection?.content).toContain('Save Selection');
    expect(librarySection?.content).toContain('protected');
    expect(librarySection?.content).toContain('delete');
    expect(librarySection?.content).toContain('offline');
  });
});

describe('Help Topics - Check for Update Documentation', () => {
  it('documents Check for Update in settings topic under Help menu and About modal', () => {
    const settings = getTopic('settings');
    expect(settings).toBeDefined();
    const updateSection = settings?.sections.find((s) => s.title === 'APPLICATION UPDATES');
    expect(updateSection).toBeDefined();
    expect(updateSection?.content).toContain('Help tab in the ribbon toolbar');
    expect(updateSection?.content).toContain('About modal');
  });

  it('documents Check for Updates in about topic and official website', () => {
    const about = getTopic('about');
    expect(about).toBeDefined();
    const updateSection = about?.sections.find((s) => s.title === 'APPLICATION UPDATES');
    expect(updateSection).toBeDefined();
    expect(updateSection?.content).toContain('About modal');
    expect(updateSection?.content).toContain('Help menu in the ribbon toolbar');
    expect(updateSection?.content).toContain('https://ohnotepadocs.alrashedi.cc');
  });
});

describe('Help Topics - Privacy and Local-First Architecture', () => {
  it('asserts the privacy topic exists and contains all 4 required sections', () => {
    const privacy = getTopic('privacy');
    expect(privacy).toBeDefined();
    expect(privacy?.name).toContain('LOCAL-FIRST ARCHITECTURE & DATA PRIVACY');
    expect(privacy?.synopsis).toContain('notepadxx --privacy | /help privacy');
    expect(privacy?.sections.length).toBe(4);

    const sectionTitles = privacy?.sections.map((s) => s.title);
    expect(sectionTitles).toEqual([
      'LOCAL-FIRST DATA GUARANTEE',
      'STORAGE ENGINES & INDEXEDDB',
      'ZERO NETWORK TELEMETRY & EGRESS',
      'OPEN SOURCE & MIT LICENSE',
    ]);
  });

  it('asserts privacy topic is accessible via aliases telemetry and egress', () => {
    expect(getTopic('telemetry')?.id).toBe('privacy');
    expect(getTopic('egress')?.id).toBe('privacy');
    expect(getTopic('data-privacy')?.id).toBe('privacy');
  });
});

describe('Help Topics - MCP Local AI Agent Documentation', () => {
  it('asserts the mcp topic documents active 4-step Local MCP setup and is accessible via aliases', () => {
    const mcp = getTopic('mcp');
    expect(mcp).toBeDefined();
    expect(mcp?.name).toBe('NOTEPADXX-MCP — Local AI Agent Integration');
    expect(mcp?.sections.length).toBe(3);

    const allContent = [mcp?.description ?? '', ...(mcp?.sections.map((s) => `${s.title}\n${s.content}`) ?? [])].join('\n');
    expect(allContent).toContain('Help -> MCP Setup');
    expect(allContent).toContain('27');
    expect(allContent).toContain('Other / Any MCP Client');
    expect(allContent).toContain('127.0.0.1');
    expect(allContent).not.toContain('Coming Soon');
    expect(allContent).not.toContain('disabled in the UI');

    expect(getTopic('mcp-server')?.id).toBe('mcp');
    expect(getTopic('notepadxx-mcp')?.id).toBe('mcp');
    expect(getTopic('ai-agent')?.id).toBe('mcp');
  });
});

describe('HELP_TOPIC_INDEX sync', () => {
  it('matches TOPICS id and name entries in order', () => {
    expect(HELP_TOPIC_INDEX).toEqual(TOPICS.map(({ id, name }) => ({ id, name })));
  });
});

