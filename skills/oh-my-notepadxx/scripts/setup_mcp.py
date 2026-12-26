#!/usr/bin/env python3
"""Read-only configuration helper for the local Oh My NotepadXX MCP server (`notepadxx-mcp`).

Stdlib-only. Never modifies files, never reads existing MCP client configs, and
never generates, accepts, or prints pairing tokens.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import sys
from pathlib import Path
from typing import Any

ENV_VAR = "NOTEPADXX_MCP_TOKEN"
SERVER_KEY = "notepadxx"
TOKEN_PLACEHOLDER = "<SET_NOTEPADXX_MCP_TOKEN_HERE>"


def detect_os_name() -> str:
    sys_name = platform.system().lower()
    if sys_name.startswith("win"):
        return "windows"
    if sys_name == "darwin":
        return "macos"
    return "linux"


def _is_executable_file(path: Path) -> bool:
    if not path.is_file():
        return False
    if detect_os_name() == "windows":
        return True
    return os.access(path, os.X_OK)


def find_notepadxx_binary(explicit: str | None = None) -> tuple[Path | None, str]:
    """Return (resolved_path_or_none, source_description) without executing anything."""
    if explicit:
        p = Path(explicit).expanduser().resolve()
        return (p, "explicit --binary") if _is_executable_file(p) else (None, "explicit --binary not executable")

    exe_name = "notepadxx-mcp.exe" if detect_os_name() == "windows" else "notepadxx-mcp"
    on_path = shutil.which(exe_name)
    if on_path:
        resolved = Path(on_path).resolve()
        if _is_executable_file(resolved):
            return resolved, "PATH"

    candidates: list[Path] = []
    script_dir = Path(__file__).resolve().parent
    for parent in script_dir.parents:
        candidates.append(parent / "notepadxx-oxide" / "target" / "release" / exe_name)
        candidates.append(parent / "notepadxx-oxide" / "target" / "debug" / exe_name)
    cwd = Path.cwd()
    candidates.extend([
        cwd / "notepadxx-oxide" / "target" / "release" / exe_name,
        cwd / "notepadxx-oxide" / "target" / "debug" / exe_name,
    ])

    for candidate in candidates:
        if _is_executable_file(candidate):
            return candidate.resolve(), "local build"

    return None, "not found on PATH or in local build output"


def default_config_path(client: str, os_name: str, root: Path) -> str:
    return "<manual edit required — see references/setup-and-troubleshooting.md for your client's config path>"


def build_server_entry(
    binary: Path,
    client: str,
    root: Path,
    port: int | None,
    read_only: bool,
) -> dict[str, Any]:
    root_arg = "${workspaceFolder}" if client == "cursor" else str(root)
    args = ["--root", root_arg]
    if read_only:
        args.append("--read-only")

    entry: dict[str, Any] = {
        "command": str(binary),
        "args": args,
    }
    if port is not None:
        args.extend(["--bridge-port", str(port), "--bridge-token-env", ENV_VAR])
        entry["env"] = {ENV_VAR: TOKEN_PLACEHOLDER}
    return entry


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Read-only helper that prints a redacted Oh My NotepadXX MCP client "
            "configuration template. Never writes files or prints real tokens."
        )
    )
    parser.add_argument(
        "--client",
        required=True,
        choices=["antigravity", "claude-desktop", "cursor", "codex", "other"],
        help="Target MCP client.",
    )
    parser.add_argument(
        "--root",
        default=".",
        help="Workspace root directory for --root (default: current directory).",
    )
    parser.add_argument(
        "--binary",
        default=None,
        help="Explicit path to notepadxx-mcp binary (checked read-only if provided).",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=31600,
        help="Loopback WebSocket bridge port (default: 31600). Use 0 to disable bridge.",
    )
    parser.add_argument(
        "--read-only",
        action="store_true",
        help="Include --read-only mode in the printed notepadxx-mcp args.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    os_name = detect_os_name()
    root = Path(args.root).expanduser().resolve()
    if not root.is_dir():
        print(f"Error: --root directory does not exist: {root}", file=sys.stderr)
        return 2

    if args.port != 0 and not (1 <= args.port <= 65535):
        print(f"Error: --port must be 0 (disabled) or 1..65535, got {args.port}", file=sys.stderr)
        return 2

    binary, binary_source = find_notepadxx_binary(args.binary)
    exe_fallback = "notepadxx-mcp.exe" if os_name == "windows" else "notepadxx-mcp"
    if binary is None:
        binary_path = Path(f"/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/{exe_fallback}")
    else:
        binary_path = binary

    target_path = default_config_path(args.client, os_name, root)
    port = None if args.port == 0 else args.port
    entry = build_server_entry(
        binary=binary_path,
        client=args.client,
        root=root,
        port=port,
        read_only=args.read_only,
    )
    template_payload = {"mcpServers": {SERVER_KEY: entry}}

    print(f"Detected OS: {os_name}")
    print(f"Target client: {args.client}")
    print(f"Binary ({binary_source}): {binary_path}")
    print(f"Suggested config path: {target_path}")
    print("\n--- READ-ONLY TEMPLATE (no files modified) ---")
    print("Review and merge this entry under mcpServers manually:")
    print(json.dumps(template_payload, indent=2))
    if port is not None:
        print(
            f"\nToken setup: replace {TOKEN_PLACEHOLDER} locally in your client config "
            "using a 64-character lowercase hex token generated in Oh My NotepadXX "
            "(Tools & Settings -> MCP) or in your own shell (for example: openssl rand -hex 32). "
            "Do not paste real tokens into chat."
        )
    if binary is None:
        print(
            "\nBinary setup: build from source with `cargo build --release -p notepadxx-mcp` "
            "(inside `notepadxx-oxide/`), or download the matching release binary yourself and "
            "verify its SHA-256 checksum against `SHA256SUMS.txt` before running it."
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
