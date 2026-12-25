// [Sprint 4 - F18] Dedicated Mermaid Diagram Starter Template
import type { Template } from './types';

export const mermaidTemplate: Template = {
  id: 'mermaid',
  language: 'mermaid',
  extensions: ['mmd', 'mermaid'],
  displayName: 'Mermaid Diagram',
  description: 'Flowchart, sequence, class, and state diagrams with offline rendering',
  content: `%% Oh My NotepadXX — Mermaid Diagram Starter Template
%% Offline rendering with Flowchart, Sequence, Class, and State diagrams

flowchart TD
    Start([Start Project]) --> Planning[Sprint Planning]
    Planning --> Dev{Development}
    Dev -->|Unit Tests Pass| Review[Code Review]
    Dev -->|Tests Fail| Fix[Fix Bugs]
    Fix --> Dev
    Review --> Deploy([Deploy Offline PWA])

%% --- Uncomment below to preview other diagram types ---

%% sequenceDiagram
%%     autonumber
%%     actor User
%%     participant Editor as Monaco Editor
%%     participant Preview as Offline Renderer
%%     User->>Editor: Type Diagram Code
%%     Editor->>Preview: Stream AST Updates
%%     Preview-->>User: Render Local SVG

%% classDiagram
%%     class EditorPane {
%%         +String fileId
%%         +Boolean previewMode
%%         +render()
%%     }
%%     class MermaidPreview {
%%         +renderSvg(source)
%%     }
%%     EditorPane --> MermaidPreview : displays

%% stateDiagram-v2
%%     [*] --> Idle
%%     Idle --> Recording : Start Macro
%%     Recording --> Paused : Pause
%%     Paused --> Recording : Resume
%%     Recording --> Idle : Stop
%%     Idle --> [*]
`,
  cursor: { line: 5, column: 1 },
};
