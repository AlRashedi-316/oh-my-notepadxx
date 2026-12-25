#!/usr/bin/env python3
"""Development-only, stdlib packager. Never builds or modifies the web application."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from unittest.mock import patch

REPO = Path(__file__).resolve().parent.parent
TARGETS = [f"{system}-{arch}" for system in ("windows", "linux", "darwin") for arch in ("amd64", "arm64")]


def sha256(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def files_in(folder):
    files = []
    for file in folder.rglob("*"):
        if file.is_symlink():
            raise ValueError(f"Symlinks are not allowed in packaged content: {file}")
        if file.is_file():
            files.append(file)
        elif not file.is_dir():
            raise ValueError(f"Not a regular file: {file}")
    return sorted(files, key=lambda file: file.relative_to(folder).as_posix())


def app_digest(folder):
    digest = hashlib.sha256()
    for file in files_in(folder):
        digest.update(f"{file.relative_to(folder).as_posix()}\0{sha256(file)}\n".encode())
    return digest.hexdigest()


def freeze_app(source, snapshot):
    before = app_digest(source)
    shutil.copytree(source, snapshot, symlinks=True)
    build = app_digest(snapshot)
    if before != build or app_digest(source) != build:
        raise ValueError("dist changed during snapshot; rerun after the shared build gate is stable.")
    return build


def copy_frozen_app(snapshot, destination, build):
    shutil.copytree(snapshot, destination)
    if app_digest(destination) != build:
        raise ValueError("Frozen app copy changed; refusing mismatched build identity.")


def grammar_notices(node_modules, destination, licenses=None):
    licenses = licenses or REPO / "scripts" / "offline" / "licenses"
    pins = json.loads((licenses / "grammar-pins.json").read_text(encoding="utf-8"))
    container = node_modules / pins["container"]
    if not container.is_dir():
        raise ValueError("Installed pinned grammar container required to verify grammar attribution.")
    metadata = json.loads((container / "package.json").read_text(encoding="utf-8"))
    if metadata.get("version") != pins["version"]:
        raise ValueError("Tree-sitter container version changed; refresh verified grammar pins/notices first.")
    for grammar in pins["grammars"]:
        if sha256(container / "wasm" / (grammar["name"] + ".wasm")) != grammar["wasm_sha256"]:
            raise ValueError(f"Grammar bytes changed: {grammar['name']}; refresh verified pins/notices first.")
        file = licenses / (grammar["name"] + "-LICENSE.txt")
        text = file.read_text(encoding="utf-8")
        if grammar["license"] != "MIT" or grammar["copyright"] not in text or "Permission is hereby granted" not in text:
            raise ValueError(f"Missing declared grammar license terms: {grammar['name']}")
        shutil.copy2(file, destination / file.name)
    shutil.copy2(licenses / "grammar-pins.json", destination / "grammar-pins.json")
    return pins["grammars"]


def dependency_notices(node_modules, destination):
    """Broad attribution: all installed packages, including build-time dependencies.

    Not a legal completeness claim: packages without installed notice text are listed.
    Walk the real pnpm store too, but never follow arbitrary directory symlinks.
    """
    if not node_modules.is_dir():
        raise ValueError("Installed node_modules required to gather dependency notices (no install is performed).")
    records = []
    missing = []
    with destination.open("w", encoding="utf-8") as output:
        output.write("Installed dependency attribution (includes build-time packages).\n"
                     "Generated locally; metadata is not a substitute for missing license text.\n\n")
        for directory, subdirs, names in os.walk(node_modules, followlinks=False):
            subdirs.sort()
            if "package.json" not in names:
                continue
            folder = Path(directory)
            pkg_json = folder / "package.json"
            if pkg_json.is_symlink():
                raise ValueError(f"Symlinks are not allowed in dependency notices: {pkg_json}")
            try:
                metadata = json.loads(pkg_json.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                continue
            if not metadata.get("name") or not metadata.get("version"):
                continue
            label = f"{metadata['name']}@{metadata['version']}"
            notice_files = []
            for name in sorted(names):
                if name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "COPYRIGHT")):
                    candidate = folder / name
                    if candidate.is_symlink():
                        raise ValueError(f"Symlinks are not allowed in dependency notices: {candidate}")
                    if candidate.is_file():
                        notice_files.append(candidate)
            record = {"package": label, "license": metadata.get("license"),
                      "location": folder.relative_to(node_modules).as_posix(),
                      "notice_files": [file.name for file in notice_files]}
            records.append(record)
            output.write(f"\n{'=' * 72}\n{json.dumps(record, ensure_ascii=False)}\n")
            for file in notice_files:
                output.write(f"\n--- {file.name} ---\n{file.read_text(encoding='utf-8', errors='replace')}\n")
            if not notice_files:
                missing.append(label)
                output.write("No standalone license/notice file found in installed package.\n")
    if not records:
        raise ValueError("No installed dependency metadata found; refusing notice-free archive.")
    return records, sorted(set(missing))


def make_archive(folder, destination, windows):
    if destination.exists():
        raise FileExistsError(f"Refusing to overwrite existing archive: {destination}")
    if windows:
        with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
            for file in files_in(folder):
                archive.write(file, f"{folder.name}/{file.relative_to(folder).as_posix()}")
    else:
        with tarfile.open(destination, "w:gz", compresslevel=9) as archive:
            def normalize_tarinfo(tarinfo):
                if tarinfo.issym() or tarinfo.islnk():
                    raise ValueError(f"Symlinks and hardlinks are not allowed in archive: {tarinfo.name}")
                tarinfo.uid = 0
                tarinfo.gid = 0
                tarinfo.uname = ""
                tarinfo.gname = ""
                return tarinfo
            archive.add(folder, arcname=folder.name, recursive=True, filter=normalize_tarinfo)


def go_notices(goroot, copyright_file, destination):
    if copyright_file.is_symlink():
        raise ValueError(f"Symlinks are not allowed in Go notices: {copyright_file}")
    shutil.copy2(copyright_file, destination / "GO-COPYRIGHT.txt")
    license_file = goroot / "LICENSE"
    if license_file.is_symlink():
        raise ValueError(f"Symlinks are not allowed in Go notices: {license_file}")
    if license_file.is_file():
        shutil.copy2(license_file, destination / "GO-LICENSE.txt")
    else:
        # Debian omits GOROOT/LICENSE; its installed copyright includes Go's
        # full redistribution terms. Preserve that authoritative file whole.
        text = copyright_file.read_text(encoding="utf-8")
        if "The Go Authors" not in text or "Redistribution and use in source and binary forms" not in text:
            raise ValueError("GOROOT/LICENSE absent and copyright lacks full Go redistribution terms.")
        shutil.copy2(copyright_file, destination / "GO-LICENSE.txt")
    text = copyright_file.read_text(encoding="utf-8")
    for filename in sorted(set(re.findall(r"/usr/share/common-licenses/([A-Za-z0-9_-]+(?:\.[0-9]+)*)", text))):
        common = Path("/usr/share/common-licenses") / filename
        if common.is_symlink():
            raise ValueError(f"Symlinks are not allowed in Go notices: {common}")
        shutil.copy2(common, destination / ("GO-COMMON-LICENSE-" + filename + ".txt"))
    # Official binary distributions supply their own license tree, unlike the
    # Debian fallback. Preserve patent terms when present; never invent them.
    patents = goroot / "PATENTS"
    if patents.is_symlink():
        raise ValueError(f"Symlinks are not allowed in Go notices: {patents}")
    if patents.is_file():
        shutil.copy2(patents, destination / "GO-PATENTS.txt")
    copied = []
    for subtree in (goroot / "src", goroot / "lib"):
        if not subtree.is_dir():
            continue
        for file in sorted(subtree.rglob("*")):
            if file.is_symlink():
                raise ValueError(f"Symlinks are not allowed in Go notices: {file}")
            if file.is_file() and file.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE", "COPYRIGHT", "PATENTS")):
                relative = file.relative_to(goroot)
                output = destination / "GO-NOTICES" / relative
                output.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(file, output)
                copied.append(relative.as_posix())
    return {"copyright_source": str(copyright_file),
            "license_source": str(license_file if license_file.is_file() else copyright_file),
            "root_patents_present": patents.is_file(), "source_notice_paths": copied,
            "policy": "Unmodified toolchain LICENSE/copyright, PATENTS when present, and standalone license/notice/copyright/patent files throughout src and lib. Not a legal completeness certification."}


def self_test(installed_go_copyright):
    with tempfile.TemporaryDirectory(prefix="notepadxx-packager-test-") as temp:
        root = Path(temp)
        app = root / "bundle" / "app"
        app.mkdir(parents=True)
        (app / "index.html").write_text("test", encoding="utf-8")
        first = app_digest(app)
        assert first == "eab14a08ce20ea27b0732def1b56b8697c2579f597160ed946f0b02c0b5ce009"
        (app / "index.html").write_text("changed", encoding="utf-8")
        assert app_digest(app) != first
        binary = app.parent / "notepadxx-offline"
        binary.write_bytes(b"test executable")
        binary.chmod(0o755)
        make_archive(app.parent, root / "test.zip", True)
        make_archive(app.parent, root / "test.tar.gz", False)
        with zipfile.ZipFile(root / "test.zip") as archive:
            assert archive.read("bundle/app/index.html") == b"changed"
        with tarfile.open(root / "test.tar.gz") as archive:
            assert archive.getmember("bundle/notepadxx-offline").mode & 0o111
            for member in archive.getmembers():
                assert member.uid == 0 and member.gid == 0
                assert member.uname == "" and member.gname == ""
        try:
            make_archive(app.parent, root / "test.zip", True)
        except FileExistsError:
            pass
        else:
            raise AssertionError("overwrote an archive")
        notices = root / "notices"
        notices.mkdir()
        copyright_file = root / "copyright"
        copyright_file.write_text("The Go Authors\nRedistribution and use in source and binary forms\n", encoding="utf-8")
        go_notices(root / "missing-goroot", copyright_file, notices)
        assert (notices / "GO-LICENSE.txt").read_bytes() == copyright_file.read_bytes()
        real_notices = root / "real-go-notices"
        real_notices.mkdir()
        go_notices(root / "debian-without-goroot-license", installed_go_copyright, real_notices)
        assert (real_notices / "GO-LICENSE.txt").read_bytes() == installed_go_copyright.read_bytes()
        assert (real_notices / "GO-COPYRIGHT.txt").read_bytes() == installed_go_copyright.read_bytes()
        if "common-licenses/Apache-2.0" in installed_go_copyright.read_text():
            assert "Apache License" in (real_notices / "GO-COMMON-LICENSE-Apache-2.0.txt").read_text()
        official = root / "official-go"
        (official / "src/vendor/example").mkdir(parents=True)
        (official / "LICENSE").write_text("official BSD terms", encoding="utf-8")
        (official / "PATENTS").write_text("official patent terms", encoding="utf-8")
        (official / "src/vendor/example/LICENSE").write_text("third-party terms", encoding="utf-8")
        policy = go_notices(official, installed_go_copyright, notices)
        assert policy["root_patents_present"] and policy["source_notice_paths"] == ["src/vendor/example/LICENSE"]
        assert (notices / "GO-PATENTS.txt").read_text() == "official patent terms"
        assert (notices / "GO-NOTICES/src/vendor/example/LICENSE").read_text() == "third-party terms"
        copyright_file.write_text("missing terms", encoding="utf-8")
        try:
            go_notices(root / "missing-goroot", copyright_file, notices)
        except ValueError:
            pass
        else:
            raise AssertionError("accepted missing Go license terms")
        try:
            (app / "linked.txt").symlink_to(binary)
        except (OSError, NotImplementedError):
            pass  # Windows developer hosts may prohibit unprivileged symlinks.
        else:
            try:
                app_digest(app)
            except ValueError:
                pass
            else:
                raise AssertionError("accepted packaged symlink")
    with tempfile.TemporaryDirectory(prefix="notepadxx-frozen-test-") as temp:
        root = Path(temp)
        source = root / "dist"
        source.mkdir()
        (source / "index.html").write_bytes(b"one frozen build")
        snapshot = root / "snapshot"
        build = freeze_app(source, snapshot)
        for index, target in enumerate(TARGETS):
            # Simulate QA replacing dist between every target, not only editing it.
            source.rename(root / f"retired-{index}")
            source.mkdir()
            (source / "index.html").write_bytes(f"other build {index}".encode())
            folder = root / target
            folder.mkdir()
            copy_frozen_app(snapshot, folder / "app", build)
            archive = root / (target + ".zip")
            make_archive(folder, archive, True)
            with zipfile.ZipFile(archive) as bundle:
                assert bundle.read(target + "/app/index.html") == b"one frozen build"
            assert app_digest(folder / "app") == build
        original_copy = shutil.copytree
        def concurrent_copy(src, dst, **kwargs):
            result = original_copy(src, dst, **kwargs)
            (src / "index.html").write_bytes(b"concurrent build")
            return result
        with patch.object(shutil, "copytree", concurrent_copy):
            try:
                freeze_app(source, root / "raced-snapshot")
            except ValueError:
                pass
            else:
                raise AssertionError("accepted concurrent dist mutation during freezing")
        (snapshot / "index.html").write_bytes(b"corrupted snapshot")
        try:
            copy_frozen_app(snapshot, root / "bad-copy", build)
        except ValueError:
            pass
        else:
            raise AssertionError("accepted mismatched target hash")
        pins = json.loads((REPO / "scripts/offline/licenses/grammar-pins.json").read_text())
        python = next(item for item in pins["grammars"] if item["name"] == "tree-sitter-python")
        assert python["version"] == "0.25.0" and python["license"] == "MIT"
        assert python["copyright"] == "Copyright (c) 2016 Max Brunsfeld"
        notices = root / "grammar-notices"
        notices.mkdir()
        grammars = grammar_notices(REPO / "node_modules", notices)
        assert len(grammars) == 7, "Installed pinned grammar dependencies required for this tooling check."
        assert python["copyright"] in (notices / "tree-sitter-python-LICENSE.txt").read_text()
        with patch(f"{__name__}.sha256", return_value="changed"):
            try:
                grammar_notices(REPO / "node_modules", notices)
            except ValueError:
                pass
            else:
                raise AssertionError("accepted grammar bytes outside declared pins")
        test_licenses = root / "invalid-licenses"
        shutil.copytree(REPO / "scripts/offline/licenses", test_licenses)
        (test_licenses / "tree-sitter-python-LICENSE.txt").write_text("MIT without attribution", encoding="utf-8")
        try:
            grammar_notices(REPO / "node_modules", notices, test_licenses)
        except ValueError:
            pass
        else:
            raise AssertionError("accepted Python grammar without copyright/terms")
        upstream = (REPO / "NOTICE.md").read_text()
        assert "Upstream License Claim" in upstream
        assert not (notices / "UPSTREAM-LICENSE.txt").exists(), "Do not fabricate an upstream grant."
        dependencies, _ = dependency_notices(REPO / "node_modules", root / "installed-notices.txt")
        by_name = {item["package"]: item for item in dependencies}
        for package in ("@vscode/tree-sitter-wasm@0.3.1", "web-tree-sitter@0.27.0", "fflate@0.8.3", "isomorphic-git@1.43.1"):
            assert by_name[package]["license"] == "MIT" and by_name[package]["notice_files"], package
    print("Packager self-test passed: known digest, archives/permissions/overwrite, Go Debian fallback/terms, symlinks, six frozen targets despite dist replacement, freeze-race rejection, target-hash rejection, pinned JS/TS/Python MIT notices and unchanged upstream claim.")


def package(args):
    source = args.dist.resolve()
    output = args.output.resolve()
    if output != REPO / "offline-packages" and REPO in output.parents:
        raise ValueError("Repository output must be its ignored offline-packages directory.")
    if source == output or source in output.parents or output in source.parents:
        raise ValueError("dist and output must be separate directories.")
    for required in ("index.html", "sw.js"):
        if not (source / required).is_file():
            raise ValueError(f"Existing dist lacks {required}: {source}; ask the integration owner to build first.")
    if not args.go_copyright.is_file():
        raise ValueError(f"Go redistribution notice is required: {args.go_copyright}")
    env = dict(os.environ, CGO_ENABLED="0", GOTOOLCHAIN="local", GOPROXY="off", GOSUMDB="off", GOVCS="off", GOWORK="off", GOFLAGS="-mod=readonly", GOAMD64="v1", GOARM64="v8.0", GOEXPERIMENT="")
    env.pop("GOROOT", None)  # Derive it from the explicitly selected executable.
    version = subprocess.check_output([args.go, "version"], env=env, text=True).strip()
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".packaging-", dir=output) as temp:
        workspace = Path(temp)
        snapshot = workspace / "app"
        build = freeze_app(source, snapshot)
        notices = workspace / "notices"
        notices.mkdir()
        for filename in ("NOTICE.md", "LICENSE"):
            shutil.copy2(REPO / filename, notices / filename)
        goroot = Path(subprocess.check_output([args.go, "env", "GOROOT"], env=env, text=True).strip())
        go_notice_policy = go_notices(goroot, args.go_copyright, notices)
        dependencies, missing = dependency_notices(REPO / "node_modules", notices / "DEPENDENCIES.txt")
        grammars = grammar_notices(REPO / "node_modules", notices)
        (notices / "dependency-index.json").write_text(json.dumps(dependencies, indent=2) + "\n", encoding="utf-8")
        limitations = [
            "Baseline artifact: not a final deliverable; application integration/acceptance has not been rerun." if args.status == "baseline" else "Candidate artifact: status flag is not evidence of passed application or real-OS acceptance.",
            (f"Built using {version}; Go 1.24 is unsupported by October 2026. Rebuild with a maintained, patched offline-provisioned Go toolchain before release."
             if version.startswith("go version go1.24.") else
             f"Built using {version}; recheck support/patch currency before release. Packaging never downloads or silently switches compilers; recipients require no toolchain."),
            "Unsigned binaries: Windows SmartScreen/macOS quarantine or organizational policy may block launch; actual macOS runtime was not verified.",
            "Upstream project has a MIT license claim in NOTICE.md but no standalone upstream license text in this checkout; attribution completeness needs release review.",
            "Dependency notices cover installed packages, including development dependencies; packages without standalone notice text require license review. See manifest list.",
            "Loopback identity detects accidental port conflicts, not a malicious local process impersonating this application. Treat local executable/app folders as trusted.",
            "No fresh-browser never-online or real-OS/browser runtime acceptance is implied by cross-compilation.",
        ]
        summary = []
        for target in args.targets:
            system, arch = target.split("-")
            folder = workspace / f"oh-my-notepadxx-{args.status}-{build[:12]}-{target}"
            folder.mkdir()
            copy_frozen_app(snapshot, folder / "app", build)
            shutil.copytree(notices, folder / "notices")
            offline_doc = REPO / "docs" / "architecture" / "OFFLINE.md"
            if not offline_doc.is_file():
                offline_doc = REPO / "OFFLINE.md"
            shutil.copy2(offline_doc, folder / "OFFLINE.md")
            binary = folder / ("notepadxx-offline.exe" if system == "windows" else "notepadxx-offline")
            target_env = dict(env, GOOS=system, GOARCH=arch)
            subprocess.run([args.go, "build", "-trimpath", "-buildvcs=false", "-ldflags", f"-s -w -X main.buildID={build}", "-o", str(binary), "."],
                           cwd=REPO / "scripts" / "offline", env=target_env, check=True)
            binary.chmod(0o755)
            manifest = {
                "application": "oh-my-notepadxx", "build_id": build, "status": args.status,
                "target": target, "go_toolchain": version, "cgo_enabled": False,
                "origin": "http://127.0.0.1:4173/", "identity_protocol": 1,
                "limitations": limitations, "dependencies_without_notice_text": missing,
                "grammar_attribution": grammars,
                "go_notice_policy": go_notice_policy,
                "files": {file.relative_to(folder).as_posix(): {"sha256": sha256(file), "bytes": file.stat().st_size}
                          for file in files_in(folder)},
            }
            (folder / "BUILD-MANIFEST.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            (folder / "SHA256SUMS").write_text("".join(f"{sha256(file)}  {file.relative_to(folder).as_posix()}\n"
                                                        for file in files_in(folder)), encoding="utf-8")
            extension = ".zip" if system == "windows" else ".tar.gz"
            archive = output / (folder.name + extension)
            make_archive(folder, archive, system == "windows")
            checksum = sha256(archive)
            archive.with_name(archive.name + ".sha256").write_text(f"{checksum}  {archive.name}\n", encoding="utf-8")
            row = {"path": str(archive), "bytes": archive.stat().st_size, "sha256": checksum,
                   "binary_bytes": binary.stat().st_size, "target": target, "build_id": build, "status": args.status}
            summary.append(row)
            print(json.dumps(row), flush=True)
        summary_path = output / f"summary-{args.status}-{build[:12]}.json"
        if summary_path.exists():
            raise FileExistsError(f"Refusing to overwrite summary: {summary_path}")
        summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
        print(f"Dependency records: {len(dependencies)}; missing standalone notice text: {len(missing)}.")


def resolve_go_copyright(path: Path | None = None) -> Path:
    if path and path.is_file():
        return path
    candidates = []
    doc_dir = Path("/usr/share/doc")
    if doc_dir.is_dir():
        candidates.extend(sorted(doc_dir.glob("golang-*-go/copyright"), reverse=True))
    candidates.extend([
        Path("/usr/share/doc/golang-go/copyright"),
        Path("/usr/share/doc/golang-1.24-go/copyright"),
    ])
    goroot = os.environ.get("GOROOT")
    if goroot:
        candidates.append(Path(goroot) / "LICENSE")
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    return path or Path("/usr/share/doc/golang-1.24-go/copyright")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=REPO / "dist")
    parser.add_argument("--output", type=Path, default=REPO / "offline-packages")
    parser.add_argument("--go", default="/usr/bin/go")
    parser.add_argument("--go-copyright", type=Path, default=None)
    parser.add_argument("--status", choices=("baseline", "candidate"), default="baseline")
    parser.add_argument("--targets", nargs="+", choices=TARGETS, default=TARGETS)
    parser.add_argument("--self-test", action="store_true")
    args = parser.parse_args()
    args.go_copyright = resolve_go_copyright(args.go_copyright)
    try:
        if args.self_test:
            self_test(args.go_copyright)
        else:
            package(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Packaging failed: {error}\n")


if __name__ == "__main__":
    main()
