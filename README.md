# Oh My NotepadXX

Free, offline-first browser code editor and Excalidraw whiteboard with Rust/WASM acceleration and an optional 27-tool local MCP server.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![React 19.2](https://img.shields.io/badge/React-19.2-61dafb.svg)
![TypeScript 5.9](https://img.shields.io/badge/TypeScript-5.9-3178c6.svg)
![Rust WASM](https://img.shields.io/badge/Rust-WASM-orange.svg)
![MCP 27 Tools](https://img.shields.io/badge/MCP-27%20Tools-success.svg)

**[Live Web App](https://ohnotepadxx.alrashedi.cc)** · **[Docs](https://ohnotepadocs.alrashedi.cc)** · **[Website](https://alrashedi.cc)** · **[Releases](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest)** · **[Local MCP Setup](docs/MCP_SETUP.md)**

---

## What is Oh My NotepadXX?

Oh My NotepadXX is a client-side code editor, Markdown workspace, and interactive Excalidraw whiteboard built on Monaco Editor. Every script, worker, font, diagram library, and WebAssembly binary is bundled locally with zero external CDN dependencies, so it runs offline as a PWA. For AI-assisted editing and diagramming, it ships an optional Rust MCP server (`notepadxx-mcp`) with 27 tools over local `stdio` and an opt-in loopback WebSocket bridge.

---

## Step-by-Step Download & Setup

### Step 1 — Open the Web App

Open [https://ohnotepadxx.alrashedi.cc](https://ohnotepadxx.alrashedi.cc). Nothing to install and no account required. All tabs, macros, and whiteboards stay in your browser's local storage.

### Step 2 — Download `notepadxx-mcp` (Optional, for AI Tools)

Download the prebuilt binary for your OS from the [latest GitHub Release](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest):

| Platform | Binary |
| :--- | :--- |
| Windows (x86_64) | `notepadxx-mcp-windows-x86_64.exe` |
| macOS (Apple Silicon) | `notepadxx-mcp-macos-arm64` |
| Linux (x86_64) | `notepadxx-mcp-linux-x86_64` |
| Checksums | `SHA256SUMS.txt` |

Verify and make it runnable:

```bash
# macOS / Linux
chmod +x notepadxx-mcp-*
./notepadxx-mcp-linux-x86_64 --help   # or notepadxx-mcp-macos-arm64
```

On Windows PowerShell, run `.\notepadxx-mcp-windows-x86_64.exe --help`.

Pair it with the browser app in 4 steps via **Help → MCP Setup**:
1. Keep **Option 1 — Local MCP** active (free, offline, unlimited).
2. Confirm port `31600` and generate a 64-hex `NOTEPADXX_MCP_TOKEN`.
3. Paste the generated JSON config into your AI client (Antigravity, Claude Desktop, Cursor, Codex, or other stdio host) using full absolute paths, then reload the client.
4. Click **Connect & Test**.

See [docs/MCP_SETUP.md](docs/MCP_SETUP.md) for checksum verification and full client config examples.

### Step 3 — Install the Agent Skill (`skills/oh-my-notepadxx/`)

Clone the repo or copy `skills/oh-my-notepadxx/` into your AI tool's skills folder (Antigravity, Claude Code, Codex, or Cursor). Then preview your MCP config or run the stdio smoke test (Python 3 stdlib only):

```bash
python3 skills/oh-my-notepadxx/scripts/setup_mcp.py --help
python3 skills/oh-my-notepadxx/scripts/smoke_test_mcp.py --binary /ABS/PATH/TO/notepadxx-mcp --root /ABS/PATH/TO/WORKSPACE
```

See [skills/oh-my-notepadxx/SKILL.md](skills/oh-my-notepadxx/SKILL.md) for tool references, Excalidraw rules, and troubleshooting.

### Optional — Native Desktop App (`notepadxx-oxide`)

If you want a standalone native binary alongside the web app, grab `notepadxx-oxide-linux-x86_64`, `notepadxx-oxide-macos-arm64`, or `notepadxx-oxide-windows-x86_64.exe` from the same [Releases](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest) page and check it against `SHA256SUMS.txt`.

---

## Quick Start (Developers)

```bash
pnpm install --frozen-lockfile
pnpm run dev        # Start local Vite dev server
pnpm run build      # Type-check, build PWA, and verify precache
pnpm test           # Run Vitest unit & integration suite
pnpm run lint       # Run ESLint
npx tsc -b          # Type-check TypeScript project references
```

For the Rust workspace and local MCP server:

```bash
cd notepadxx-oxide
cargo build --release -p notepadxx-mcp
cargo test --workspace
```

---

## Key Features

- **Dual-pane editing:** Side-by-side or stacked split panes with independent word wrap, focus tracking, and tab swapping.
- **Ribbon toolbar & Tell Me (`Alt+Q`):** Office-style ribbon plus inline search across open tabs, commands, templates, preferences, and built-in help topics.
- **Excalidraw whiteboard & Mermaid:** Interactive canvas with bundled fonts, Mermaid-to-Excalidraw conversion, and local stencil libraries.
- **22 starter templates:** Categorized templates across programming languages, web, Markdown variants, Mermaid diagrams, and data/config formats.
- **Tree-sitter outlines & Rust/WASM engine:** Structural code outlines, rope buffer acceleration, and automatic JS fallback when needed.
- **Exports & previews:** Sandboxed HTML and DOMPurify-sanitized Markdown previews plus PDF, HTML, SVG, and PNG export.
- **Script Runner & Macros:** Run quick buffer transforms and automate repetitive edits locally.
- **Local Git status:** Inspect workspace diffs and repository status without external network calls.
- **Zero-CDN offline PWA:** All assets precached locally by Workbox; CI enforces zero external CDN requests and `< 1 MB` blocking preload JS.
- **`notepadxx-oxide` & `notepadxx-mcp` (27 tools):** Native Rust desktop companion plus 19 offline `stdio` MCP tools and 8 opt-in loopback (`127.0.0.1`) live whiteboard bridge tools.

---

## Repository Structure

```text
.
├── .github/                  # Issue forms, PR template, CI & Oxide CI workflows
├── docs/                     # Public documentation
│   ├── MCP_SETUP.md          # Download/build and MCP client configuration guide
│   ├── MCP_ARCHITECTURE_AND_ROADMAP.md
│   ├── MARKDOWN_README_TEMPLATE.md
│   ├── architecture/         # KNOWLEDGE_BASE.md, OFFLINE.md
│   └── testing/              # TEST_INFRA.md, TEST_READY.md
├── notepadxx-oxide/          # Rust workspace (core, wasm, desktop, mcp)
├── public/                   # Static icons, fonts, headers, and version metadata
├── scripts/                  # Asset copy, precache check, and offline Go packager
├── skills/oh-my-notepadxx/   # Reusable Agent Skill for notepadxx-mcp
├── src/                      # React 19 + Monaco + Excalidraw web application
├── tests/                    # Vitest unit/integration and Playwright e2e suites
├── CHANGELOG.md
├── CONTRIBUTING.md
├── LICENSE
├── NOTICE.md
├── SECURITY.md
└── wrangler.example.jsonc    # Generic Cloudflare Workers SPA template
```

---

## Documentation

- [MCP Setup Guide](docs/MCP_SETUP.md)
- [MCP Architecture & Roadmap](docs/MCP_ARCHITECTURE_AND_ROADMAP.md)
- [Documentation Index](docs/README.md)
- [Agent Skill](skills/oh-my-notepadxx/SKILL.md)
- [Contributing Guide](CONTRIBUTING.md)
- [Security Policy](SECURITY.md)
- [Changelog](CHANGELOG.md)

---

## License & Credits

Released under the [MIT License](LICENSE).

- **Primary Author & Maintainer:** Ali AlRashedi ([@AlRashedi-316](https://github.com/AlRashedi-316), [alrashedi.cc](https://alrashedi.cc)) — Oh My NotepadXX (`v1.4.1`)
- **Upstream Base:** Derived from [NotepadXX](https://github.com/almahdi/notepadxx) by Ali Almahdi

See [NOTICE.md](NOTICE.md) for full derivation and attribution details.
