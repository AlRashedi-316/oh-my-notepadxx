/**
 * Oh My NotepadXX — Specialized Markdown boilerplate variants.
 * 
 * Note: These variants are kept separate from the base 15-item TEMPLATES array
 * to maintain strict backwards-compatibility with existing tests and registry invariants.
 */

import type { Template } from './types';

export const readmeTemplate: Template = {
  id: 'markdown-readme',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'README.md (Project Documentation)',
  description: 'Comprehensive project README with badges, quick start, configuration, and architecture',
  content: `# Project Name

[License: MIT] | [Build: Passing] | [Version: 1.0.0]

A clear, concise description of what this project does and the problem it solves.

## Key Features

- **Blazing Fast:** Designed for responsiveness and low overhead.
- **Offline First:** Fully functional without continuous internet connectivity.
- **Cross-Platform:** Runs seamlessly across desktop and mobile browsers.
- **Safe & Secure:** Zero-leak privacy model with local persistence.

## Quick Start

### Prerequisites

- Node.js >= 18.0.0
- npm >= 9.0.0

### Installation

\`\`\`bash
# Clone the repository
git clone https://github.com/example/project-name.git

# Navigate to project directory
cd project-name

# Install dependencies
npm install

# Start local development server
npm run dev
\`\`\`

## Configuration

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| \`PORT\` | \`number\` | \`3000\` | HTTP server port |
| \`NODE_ENV\` | \`string\` | \`development\` | Application runtime environment |
| \`STORAGE_PATH\` | \`string\` | \`./data\` | Local persistent data directory |

## Architecture Overview

\`\`\`
src/
├── components/   # UI components and interactive views
├── lib/          # Pure computational engines and utilities
├── hooks/        # React lifecycle and state hooks
└── types/        # TypeScript interfaces and domain models
\`\`\`

## Contributing

1. Fork the repository.
2. Create your feature branch (\`git checkout -b feature/amazing-feature\`).
3. Commit your changes (\`git commit -m 'feat: add amazing feature'\`).
4. Push to the branch (\`git push origin feature/amazing-feature\`).
5. Open a Pull Request.

## License

Distributed under the MIT License. See \`LICENSE\` for more information.
`,
  cursor: { line: 1, column: 15 },
};

export const adrTemplate: Template = {
  id: 'markdown-adr',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'Architecture Decision Record (ADR)',
  description: 'Structured Architecture Decision Record documenting context, options, decision, and consequences',
  get content(): string {
    return `# ADR-001: Architectural Decision Record Title

- **Status:** Proposed <!-- Proposed | Accepted | Superseded | Deprecated -->
- **Date:** ${new Date().toISOString().slice(0, 10)}
- **Deciders:** Engineering Team
- **Technical Story:** Architecture Evolution

## Context and Problem Statement

Describe the context and the problem being addressed. What situation requires an architectural decision, and what constraints exist?

## Decision Drivers

- Driver 1: Performance and sub-millisecond response latency.
- Driver 2: Minimal third-party dependency footprint.
- Driver 3: Developer ergonomics and maintainability.
- Driver 4: Seamless backwards-compatibility.

## Considered Options

1. **Option 1:** [Title of Option 1]
2. **Option 2:** [Title of Option 2]
3. **Option 3:** [Title of Option 3]

## Evaluation Matrix

| Criterion | Option 1 | Option 2 | Option 3 |
| :--- | :--- | :--- | :--- |
| Complexity | Low | Medium | High |
| Performance | Fast | Moderate | Fast |
| Maintenance Overhead | Low | Moderate | High |
| Bundle Size Impact | ~0 KB | ~15 KB | ~120 KB |

## Decision Outcome

Chosen option: **Option 1**, because it satisfies all critical decision drivers with the lowest operational complexity.

### Positive Consequences

- Significantly reduces external bundle weight.
- Simplifies testing and debugging workflows.
- Eliminates vendor lock-in risks.

### Negative Consequences

- Requires maintaining custom logic in-house.
- Requires comprehensive test suite coverage.

## Implementation Plan

- [ ] Draft core engine implementation with pure TypeScript functions.
- [ ] Implement unit test suite with 100% boundary test coverage.
- [ ] Integrate with application UI layer.
- [ ] Verify zero regressions across existing test suite.
`;
  },
  cursor: { line: 1, column: 11 },
};

export const changelogTemplate: Template = {
  id: 'markdown-changelog',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'CHANGELOG.md (Keep a Changelog)',
  description: 'Semantic Versioning changelog with Unreleased, Added, Changed, Fixed, and Security sections',
  content: `# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Multi-file search drawer with live regex, whole-word, and case filters.
- Markdown live preview mode with synchronized syntax highlighting.
- Specialized starter templates for ADRs, API specs, and meeting notes.

### Changed
- Improved keyboard shortcut routing to avoid input interception.
- Optimized Monaco model binding for faster tab switching.

### Deprecated
- Legacy synchronous storage calls.

### Removed
- Unused experimental styling utilities.

### Fixed
- Fixed zero-length regex match infinite loops in search engine.
- Corrected line and column coordinate calculations in match preview.

### Security
- Sanitized HTML preview rendering with strict XSS protections and safe links.

## [1.0.0] - 2026-10-01

### Added
- Initial public release of Oh My NotepadXX.
- Dual-pane split editing (horizontal and vertical).
- 15 curated starter language templates.
- Full offline PWA support and service worker caching.
`,
  cursor: { line: 9, column: 1 },
};

export const meetingTemplate: Template = {
  id: 'markdown-meeting',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'Meeting Minutes & Action Items',
  description: 'Structured meeting notes template with agenda, discussion notes, decisions, and action item tracking',
  get content(): string {
    return `# Meeting Minutes: [Meeting Topic]

- **Date:** ${new Date().toISOString().slice(0, 10)}
- **Time:** 10:00 AM - 11:00 AM UTC
- **Facilitator:** Team Lead
- **Attendees:**
  - Alice (Product)
  - Bob (Engineering)
  - Charlie (Design)
- **Goal:** Align on release milestones and architecture deliverables.

## Agenda

1. Review sprint progress and blockers.
2. Architecture review for upcoming deliverables.
3. Open Q&A and next steps.

## Discussion Notes

### Topic 1: Sprint Progress
- Core engines completed ahead of schedule.
- Test coverage across all modules remains at 100%.

### Topic 2: Architecture Review
- Decided to isolate rich templates from base 15-item registry to prevent regressions.
- Evaluated Monaco colorizer performance; latency verified under 5ms.

## Key Decisions

1. **Decision 1:** Proceed with Phase 2 delivery roadmap without delay.
2. **Decision 2:** Retain strict zero-conflict shortcut registry invariant.

## Action Items

| Task | Assignee | Due Date | Status |
| :--- | :--- | :--- | :--- |
| Implement SearchDrawer component | Bob | Tomorrow | In Progress |
| Verify XSS sanitization suite | Alice | Friday | Not Started |
| Update user manual documentation | Charlie | Next Monday | Not Started |

## Next Meeting

- **Date:** Next Tuesday, 10:00 AM UTC
- **Agenda:** Final verification and release sign-off
`;
  },
  cursor: { line: 1, column: 20 },
};

export const meetingNotesTemplate: Template = meetingTemplate;

export const apiSpecTemplate: Template = {
  id: 'markdown-apispec',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'REST API Specification',
  description: 'RESTful API documentation template with endpoints, request/response schemas, and error codes',
  content: `# API Specification: [Service Name]

- **Version:** v1.0
- **Base URL:** \`https://api.example.com/v1\`
- **Authentication:** Bearer Token (\`Authorization: Bearer <TOKEN>\`)

## Common Headers

| Header | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| \`Authorization\` | \`string\` | Yes | Bearer authentication token |
| \`Content-Type\` | \`string\` | Yes | \`application/json\` |
| \`X-Request-ID\` | \`string\` | No | UUID for distributed request tracing |

---

## Endpoints

### 1. List Items

Retrieves a paginated list of items.

- **Method:** \`GET\`
- **Path:** \`/items\`
- **Query Parameters:**
  - \`page\` (\`number\`, optional, default: \`1\`): Page offset
  - \`limit\` (\`number\`, optional, default: \`20\`): Items per page
  - \`query\` (\`string\`, optional): Search keyword

#### Response \`200 OK\`

\`\`\`json
{
  "data": [
    {
      "id": "item_123",
      "name": "Sample Item",
      "status": "active",
      "createdAt": "2026-10-06T12:00:00Z"
    }
  ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1
  }
}
\`\`\`

---

### 2. Create Item

Creates a new item resource.

- **Method:** \`POST\`
- **Path:** \`/items\`

#### Request Body

\`\`\`json
{
  "name": "New Resource",
  "description": "Resource description",
  "tags": ["frontend", "editor"]
}
\`\`\`

#### Response \`201 Created\`

\`\`\`json
{
  "id": "item_456",
  "name": "New Resource",
  "description": "Resource description",
  "tags": ["frontend", "editor"],
  "createdAt": "2026-10-06T12:05:00Z"
}
\`\`\`

---

## Error Responses

All error responses adhere to standard RFC 7807 problem details format:

\`\`\`json
{
  "type": "https://api.example.com/errors/not-found",
  "title": "Resource Not Found",
  "status": 404,
  "detail": "The requested item 'item_999' could not be found."
}
\`\`\`

| Status Code | Description |
| :--- | :--- |
| \`400 Bad Request\` | Malformed JSON payload or invalid parameters |
| \`401 Unauthorized\` | Missing or expired Bearer token |
| \`403 Forbidden\` | Insufficient permissions for requested action |
| \`404 Not Found\` | Requested resource does not exist |
| \`429 Too Many Requests\` | Rate limit exceeded (limit: 100 req/min) |
| \`500 Internal Error\` | Unexpected server error |
`,
  cursor: { line: 1, column: 22 },
};

export const markdownMermaidTemplate: Template = {
  id: 'markdown-mermaid',
  language: 'markdown',
  extensions: ['md', 'markdown'],
  displayName: 'Markdown Architecture & Flowchart (with Mermaid)',
  description: 'Rich Markdown document containing architecture overview, comparison table, and interactive Mermaid flowchart',
  content: `# System Architecture & Flowchart

Overview of the system architecture, flowcharts, and technical specification.

## High-Level Topology

| Component | Responsibility | Tech Stack |
| :--- | :--- | :--- |
| **Web Client** | Dual-pane code editor & live preview | React, Monaco, Tailwind |
| **Parsing Engine** | Syntax checking & diagram generation | Mermaid.js, DOMPurify |
| **Canvas Layer** | Movable vector shapes & interactive canvas | Excalidraw, Rough.js |

## Architecture Flowchart

\`\`\`mermaid
flowchart TD
    Client["Web Client (NotepadXX)"] --> Monaco["Monaco Code Editor"]
    Client --> Markdown["Markdown & Mermaid Preview"]
    Markdown --> Excalidraw["Interactive Whiteboard Canvas"]
    Excalidraw --> Shapes["Vector Shapes & Connectors"]
\`\`\`

## Component Interactions

1. **Code Modification:** Edits in Monaco editor trigger fast debounced re-renders.
2. **Visual Whiteboard:** Diagram blocks can be converted into interactive Excalidraw whiteboards.
3. **Local Persistence:** All diagram node coordinates and canvas modifications persist in IndexedDB.
`,
  cursor: { line: 1, column: 34 },
};

export const MARKDOWN_VARIANTS: Template[] = [
  readmeTemplate,
  adrTemplate,
  changelogTemplate,
  meetingTemplate,
  apiSpecTemplate,
  markdownMermaidTemplate,
];

/**
 * Retrieves a markdown template variant by its ID or friendly alias.
 */
export function getMarkdownVariant(idOrAlias: string): Template | undefined {
  const clean = idOrAlias.trim().toLowerCase();
  if (clean === 'mermaid') {
    return markdownMermaidTemplate;
  }
  return MARKDOWN_VARIANTS.find(
    (t) =>
      t.id.toLowerCase() === clean ||
      t.id.replace('markdown-', '').toLowerCase() === clean ||
      t.displayName.toLowerCase().includes(clean)
  );
}
