# Scripts & Packaging Utilities

> **Directory:** `/scripts`  
> **Repository:** [Oh My NotepadXX](../README.md)  
> **Author:** Ali AlRashedi  
> **Date:** October 2026

---

## Directory Overview

This directory contains build helper scripts and offline archive packagers:

```
scripts/
├── README.md                    # This scripts guide
├── copy-excalidraw-assets.mjs   # Copies local Excalidraw font families into public/fonts/
├── verify-precache.mjs          # Verifies service worker precached URLs and flags duplicates
├── package-offline.py           # Python offline release packager
└── offline/                     # Go loopback server and pinned grammar license manifests
    ├── main.go                  # Local loopback server entrypoint (127.0.0.1)
    ├── main_test.go             # Unit tests for the Go loopback server
    ├── go.mod                   # Go module definition
    └── licenses/                # Grammar license files and SHA-256 pin manifest
```

---

## Script Descriptions & Usage

### 1. `copy-excalidraw-assets.mjs`
Runs automatically via `predev` and `prebuild` in [`package.json`](../package.json) to copy the 9 Excalidraw font families from `@excalidraw/excalidraw` into `public/fonts/`:
```bash
node scripts/copy-excalidraw-assets.mjs
```

### 2. `verify-precache.mjs`
Runs automatically at the end of `pnpm run build` (or via `pnpm run verify:precache`) to inspect `dist/sw.js`. Confirms that all precached asset URLs are unique and exits with an error code if duplicates are detected or zero URLs are found:
```bash
node scripts/verify-precache.mjs
```

### 3. `package-offline.py`
Packages an already-built `dist/` directory and the local Go loopback launcher into standalone archives for Linux, macOS, and Windows (never builds or modifies the web application):
```bash
python3 scripts/package-offline.py
```
- Bundles existing production `dist/` assets together with platform launchers and third-party license notices.
- Generates SHA-256 checksums and outputs archives under `offline-packages/`.

### 4. `offline/` (Go Loopback Server)
Lightweight local HTTP server (`127.0.0.1`) used by the standalone desktop archives to serve the bundled PWA assets:
```bash
cd scripts/offline
go test ./...
go run main.go
```
