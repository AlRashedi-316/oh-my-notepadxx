## Description

Brief summary of the changes in this pull request.

## Related Issues

Closes #(issue number)

## Area

- [ ] Web app (`src/`)
- [ ] Rust / WASM / MCP (`notepadxx-oxide/`)
- [ ] Agent skill (`skills/oh-my-notepadxx/`)
- [ ] Tests (`tests/`)
- [ ] Docs, CI, or scripts (`docs/`, `.github/`, `scripts/`)

## Verification

- [ ] `pnpm run lint` (0 errors)
- [ ] `npx tsc -b` (0 errors)
- [ ] `pnpm test` (passes)
- [ ] `pnpm run build` (clean production build; blocking preload JS < 1 MB; zero CDN leaks)
- [ ] `cargo test --workspace --all-features` (if `notepadxx-oxide/` changed)
