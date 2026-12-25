# Contributing to Oh My NotepadXX

Thanks for contributing. Oh My NotepadXX is a local-first, zero-CDN browser code editor and whiteboard paired with the `notepadxx-oxide` Rust/WASM workspace and the optional `notepadxx-mcp` local MCP server.

## Workflow

1. Fork the repository and create a branch from `main`.
2. Make focused changes and add tests for new behavior or bug fixes.
3. Run the local checks below before opening a pull request against `main`.

## Local Checks

### Web App (TypeScript / React / Vite)

```bash
pnpm install
pnpm run lint
npx tsc -b
pnpm test
pnpm run build
```

For UI or offline-asset changes, also run the Playwright end-to-end suite:

```bash
pnpm exec playwright install chromium
pnpm exec playwright test -c tests/playwright.config.ts --project=chromium
```

### Rust & WASM (`notepadxx-oxide`)

```bash
cd notepadxx-oxide
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features -- -D warnings
cargo test --workspace --all-features
```

To rebuild the browser WASM bundle from the repo root:

```bash
pnpm run build:wasm
```

## Architecture Invariants

Keep these constraints intact in every pull request:

- **Zero CDN dependencies:** Bundle all scripts, fonts, workers, WASM binaries, and diagram assets locally. Do not add `<script src="https://...">`, external stylesheet links, or remote `importScripts` calls.
- **Initial payload budget:** Blocking preload JS in `dist/index.html` must stay under 1 MB (enforced by CI).
- **WASM size budget:** The compiled `notepadxx-wasm` binary must stay under 2 MB (enforced by CI).
- **Scalable CSS units:** Use `rem` (not fixed `px` font sizes) so editor and UI typography scale cleanly with accessibility settings.
- **Local-first security:** Keep `notepadxx-mcp` confined to `--root`, block `.git/` writes, and preserve loopback-only binding (`127.0.0.1`) for the optional WebSocket bridge.

## Reporting Bugs & Suggesting Features

Use the GitHub issue forms for [bug reports](.github/ISSUE_TEMPLATE/bug_report.yml) and [feature requests](.github/ISSUE_TEMPLATE/feature_request.yml). For security vulnerabilities, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

By contributing to this repository, you agree that your contributions will be licensed under the [MIT License](LICENSE).
