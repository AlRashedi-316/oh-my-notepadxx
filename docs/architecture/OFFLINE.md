# Oh My NotepadXX offline package

## Recipient: no installation or internet required

Extract the **entire** ZIP (Windows) or tar.gz (Linux/macOS) into a writable local
folder. Keep `app/`, `notices/`, and the executable together. Use the archive for
your OS and CPU: `amd64` means Intel/AMD x64; `arm64` means ARM64/Apple Silicon.
An installed supported browser is required, but **not** Python, Node, Go, npm,
an installer, or a prior online application visit.

- Windows: run `notepadxx-offline.exe` (double-click, or run in PowerShell).
- Linux/macOS: open a terminal in the extracted folder and run
  `./notepadxx-offline`. tar preserves executable permissions; if your extractor
  does not, use `chmod +x notepadxx-offline`.
- Add `--no-open` to suppress the default-browser opener. On headless Linux,
  systems without `xdg-open`, or failed default-browser association, open
  **http://127.0.0.1:4173/** yourself.

Keep the server terminal open. **Ctrl+C** stops it gracefully. Restart the same
launcher and use the same browser/profile to retain notes. Reopening the same
build reuses only a launcher with the matching app/build identity. A different
build, Vite preview, or unrelated process on port 4173 is an actionable conflict:
stop that process, then retry. The launcher never picks a random port, switches
to `localhost`, binds publicly, or uses a tunnel. Do not open `app/index.html`
with `file://`.

Notes/settings live in the browser's storage at this origin, **not** in the
archive folder. Browser/profile changes, private mode, or clearing site data
can remove/separate them. Download files and workspace backups regularly.
Browser async storage cannot guarantee the final keystroke after sudden power
loss. A service worker can continue serving a previously installed app build;
follow its explicit update flow rather than clearing note storage. Packaging
alone does not repair or certify the application's persistence/PWA behavior.

## Security and platform limitations

The launcher checks actual app bytes against its compiled build ID before
starting, validates the exact loopback Host, disallows cross-origin requests,
confines file access with Go `os.OpenRoot`, provides no directory listings, and
never executes user document content on the server. The identity endpoint
`/__notepadxx_offline_identity` distinguishes accidental port conflicts; it is
not authentication against a malicious local process. Do not modify packaged
files while the server is running. Archive checksums detect changes only when
compared with a separately trusted checksum; they are not digital signatures.

Binaries are unsigned. Windows SmartScreen, macOS Gatekeeper/quarantine, or
organization policy may prevent startup. Prefer your normal administrator
approval process; no security-policy bypass is bundled. Windows/Linux browser
and never-online runtime verification must be performed after the stable app
gate; macOS runtime is unavailable in the development environment. Cross-build
success is **not** real-platform validation. Default browser argv is
`rundll32.exe url.dll,FileProtocolHandler URL`, `xdg-open URL`, or `open URL`;
no shell command interpolation is used.

For Go 1.27-built launchers, Go's documented OS floors are Windows 10 / Server
2016, Linux kernel 3.2 (WSL 2, not WSL 1), and **macOS 13 Ventura**. A supported
browser may impose a newer OS requirement. Targets deliberately use baseline
`GOAMD64=v1` and `GOARM64=v8.0`. These documented minima are not claims of actual
runtime testing on every OS/CPU. Sources: https://go.dev/wiki/MinimumRequirements
and https://go.dev/doc/go1.27#darwin.

The retained baseline binaries used **Go 1.24.4**, an old patch version outside
Go's supported major-release window by October 2026. A separately authorized
development-only download has now provisioned official **Go 1.27.1**, without
global installation or replacing system Go. Its Linux/amd64 archive was
verified against the official feed: 70,553,950 bytes, SHA256
`63d339f0da5ab53635a56f2490a7984dfe12dfcff22ad749f63edaf590168445`;
the extracted executable reported `go version go1.27.1 linux/amd64`.
The packager and recipient launcher do not fetch toolchains or updates. Existing
baseline archives were not regenerated and must not be used as final releases.
`notices/GO-LICENSE.txt` and `GO-COPYRIGHT.txt` include Go/runtime redistribution
attribution. Official toolchains also contribute `GO-PATENTS.txt` when their
root PATENTS exists and unmodified standalone third-party notices throughout
`src/` and `lib/` under `GO-NOTICES/`; the manifest records this policy and file
provenance. Missing PATENTS is reported rather than fabricated. Project notices
and installed dependency licenses are bundled too.
The checkout provides an upstream MIT *claim* but no standalone upstream
license file. Some installed packages lack standalone license text: see the
manifest. These are release-review gaps, not a claim of legal completeness.

The outline grammar notices are separate from Microsoft's container license:
JavaScript 0.25.0 (2014), TypeScript 0.23.2 (2017), and Python 0.25.0 (2016)
carry Max Brunsfeld's MIT terms. `scripts/offline/licenses/grammar-pins.json`
records the upstream `@vscode/tree-sitter-wasm` 0.3.1 lockfile pins, license
sources and installed WASM SHA256 values. Packaging copies these verified
notice texts without fetching anything; changed container versions/WASM bytes
require reviewed pins before packaging. WASM hashes identify distributed bytes,
not proof that the source build was reproducible. No upstream application MIT
grant is invented from its NOTICE claim.

## Developer: package an existing dist, without building the app

Development requires local Go >=1.24, Python >=3.11, existing `dist/`, installed
dependency notice files, and Go license/copyright files. Recipient requirements
are different: none of those development tools are shipped or required.

From the repository root:

```sh
GO_TOOLCHAIN=/path/to/go1.27
CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOWORK=off "$GO_TOOLCHAIN/bin/go" -C scripts/offline test -count=1 -v ./...
CGO_ENABLED=0 GOTOOLCHAIN=local GOPROXY=off GOSUMDB=off GOWORK=off "$GO_TOOLCHAIN/bin/go" -C scripts/offline vet ./...
python3 scripts/package-offline.py --self-test --go "$GO_TOOLCHAIN/bin/go" --go-copyright "$GO_TOOLCHAIN/LICENSE"
```

Completed Go 1.27.1 tooling checks: 9 Go tests (including 29 HTTP boundary
subcases and an ephemeral-loopback functional server), `go vet`, Python
self-tests, and all six target cross-builds. `checkbuild/CHECKBUILD-PROOF.json`
records command logs, exact binary SHA256/size, embedded compiler/CGO/target
metadata, source hashes and copied notice hashes. Both Linux ELF binaries were
checked to have no dynamic interpreter. Windows/macOS still use native OS
facilities; CGO-disabled does not mean macOS is a literally static executable.
The check binaries have identity `tooling-check-go1.27.1`, contain **no app
assets**, and are not launchable app deliverables or real-OS/browser acceptance.

The default creates six archives under ignored `offline-packages/`: Windows
ZIP and Linux/macOS tar.gz for amd64 and arm64. No app build, server startup,
package installation, repository staging, or remote operation occurs. Builds
disable CGO, proxy/sumdb/VCS downloads and automatic toolchain switching. `app/`
is a checked snapshot of current `dist/`; source is never moved. SHA256 sidecars,
per-file `SHA256SUMS`, and `BUILD-MANIFEST.json` identify exact app/binary bytes,
target, toolchain, artifact status and review limitations. App identity is
SHA256 of sorted UTF-8 `relative-path + NUL + file-SHA256 + newline` records.

The packager freezes **one** asset snapshot before any target generation:
source-before, snapshot and source-after hashes must agree or packaging aborts.
All six targets copy only that private snapshot, and each copy must match the
same build ID. A later QA replacement of live `dist/` cannot mix target assets.
This is a consistency check, not a filesystem lock: coordinate the initial
freeze with QA's stable gate. Self-tests simulate source replacement between
all six targets, a build during freezing and a corrupted target snapshot.

Existing `b83a0be7c7cd` archives are retained **BASELINE ONLY**, built before
the final TDL UI integration and new grammar notices; they must not be presented
as final artifacts. Do not generate the final candidate until all TDL UI work
is integrated and QA has built and verified fresh assets sequentially.

**Baseline is NOT a final deliverable.** Only after QA's sequential production
build and acceptance gate, repackage its fresh dist:

```sh
python3 scripts/package-offline.py --status candidate --go "$GO_TOOLCHAIN/bin/go" --go-copyright "$GO_TOOLCHAIN/LICENSE"
```

`candidate` is a label, not proof of acceptance. Existing archives are never
overwritten; use a fresh approved external output directory for repeated runs
with identical bytes, or coordinate management of generated outputs. Optional
arguments: `--dist PATH`, `--output PATH`, `--targets linux-amd64`, `--go PATH`,
`--go-copyright PATH` (update this path for a newer installed toolchain).
Repository outputs are restricted to `offline-packages/`.

A conductor may **sequentially**, after parallel owners finish, add an optional
npm script `"package:offline": "python3 scripts/package-offline.py --status candidate"`.
It must not hide a concurrent `npm run build`; packaging does not edit
`package.json`. Add explicit maintained `--go` and matching `--go-copyright`
arguments to that optional script before release; its legacy defaults select
system Go and Debian notices, not the isolated Go 1.27.1 provision.

## Required release verification (not yet claimed)

1. Verify archive SHA256, extract to a fresh folder and inspect its manifest.
2. Use a genuinely never-provisioned profile with external internet denied
   **before first launch**, while loopback remains permitted. Do not use blanket
   browser offline mode for the first navigation: it also blocks the server.
3. Create Unicode/multiline notes; edit, download, backup and restore; compare
   exact bytes. Exercise all five Monaco workers, fonts, templates and formerly
   unused Mermaid/language chunks; capture asset/worker/page failures and egress.
4. Stop with Ctrl+C, close/restart the browser/profile and launcher; verify exact
   recovered bytes and the unchanged origin. Test same-build reuse, different
   build and unrelated port conflicts; test the explicit PWA update flow.
5. Run this on available real Windows Chrome/Edge and Linux Chrome/Firefox;
   separately validate macOS Chrome/Safari/Edge and native startup/quarantine.
   Record unavailable CPU/OS/browser combinations as gaps, not green results.
