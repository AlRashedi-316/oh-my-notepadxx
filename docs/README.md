# Documentation

Reference docs for Oh My NotepadXX, the `notepadxx-oxide` Rust/WASM workspace, and the local `notepadxx-mcp` server.

## Contents

- [MCP Setup Guide](MCP_SETUP.md): Download or build `notepadxx-mcp`, configure Antigravity, Claude Desktop, Cursor, Codex, or other MCP clients, and run smoke checks.
- [MCP Architecture and Roadmap](MCP_ARCHITECTURE_AND_ROADMAP.md): Design specification for `notepadxx-oxide/crates/mcp`, tool catalog, security boundaries, and phased roadmap.
- [System Architecture (`KNOWLEDGE_BASE.md`)](architecture/KNOWLEDGE_BASE.md): Dual-pane layout management, FNV-1a dirty state tracking, sandboxed previews, and Tree-sitter AST outlines.
- [Offline Packaging & Bundling (`OFFLINE.md`)](architecture/OFFLINE.md): Local worker bundling, Workbox precaching, and standalone offline archive packaging.
- [Testing Infrastructure (`TEST_INFRA.md`)](testing/TEST_INFRA.md): Vitest unit/integration suites, Playwright browser specs, and CI setup.
- [Test Readiness (`TEST_READY.md`)](testing/TEST_READY.md): Pre-flight verification checklists and test commands.
- [Markdown & README Template](MARKDOWN_README_TEMPLATE.md): Standalone Markdown syntax reference and copy-ready README template.

## Related Guides

- [Main README](../README.md)
- [Agent Skill (`skills/oh-my-notepadxx`)](../skills/oh-my-notepadxx/SKILL.md)
- [Scripts & Packaging](../scripts/README.md)
- [Contributing](../CONTRIBUTING.md)
- [Security Policy](../SECURITY.md)
- [Changelog](../CHANGELOG.md)
