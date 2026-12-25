# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `1.4.x` | Yes |
| `< 1.4.0` | No |

## Reporting a Vulnerability

Do not open a public GitHub issue for security vulnerabilities.

Report vulnerabilities privately through GitHub Security Advisories:
https://github.com/AlRashedi-316/oh-my-notepadxx/security/advisories/new

Include:
- Affected version and component (web app, `notepadxx-oxide`, `notepadxx-mcp`, or `scripts/offline`)
- Steps to reproduce or a minimal proof of concept
- Expected impact and any suggested mitigation

## Security Design

Oh My NotepadXX is built around a local-first threat model:

- **Zero external CDN dependencies:** Application code, Monaco workers, fonts, Excalidraw assets, Mermaid, and Tree-sitter WASM binaries are bundled locally and verified by CI.
- **Strict parent CSP and opaque iframe sandbox:** HTML previews render in a sandboxed iframe, and Markdown/SVG outputs are sanitized with DOMPurify.
- **Loopback-only MCP bridge:** The optional `notepadxx-mcp --bridge-port` WebSocket bridge binds strictly to `127.0.0.1`, requires a 64-character hex pairing token (256-bit CSPRNG by default, compared in constant time), and validates `Origin` and `Host` headers against an explicit allowlist.
- **Workspace containment:** `notepadxx-mcp` canonicalizes paths under `--root`, rejects symlink and `..` escapes, prohibits writes inside `.git/`, supports `--read-only`, and runs script transforms in an isolated `--sandbox-worker` subprocess.
- **Verify release downloads:** Always check downloaded binaries against `SHA256SUMS.txt` on the corresponding [GitHub Release](https://github.com/AlRashedi-316/oh-my-notepadxx/releases/latest).
