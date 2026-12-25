#!/usr/bin/env python3
"""Configure the local Oh My NotepadXX MCP server (`notepadxx-mcp`) safely.

Stdlib-only. Defaults to --dry-run (preview only). Never prints secrets or env
values belonging to other MCP servers.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import secrets
import shutil
import sys
import tempfile
from pathlib import Path
from typing import Any

ENV_VAR = "NOTEPADXX_MCP_TOKEN"
SERVER_KEY = "notepadxx"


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


def find_notepadxx_binary(explicit: str | None = None) -> Path | None:
    if explicit:
        p = Path(explicit).expanduser().resolve()
        return p if _is_executable_file(p) else None

    exe_name = "notepadxx-mcp.exe" if detect_os_name() == "windows" else "notepadxx-mcp"
    candidates: list[Path] = []
    script_dir = Path(__file__).resolve().parent
    # Prefer repo checkout relative to the skill directory before cwd.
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
            return candidate.resolve()

    on_path = shutil.which(exe_name)
    if on_path:
        resolved = Path(on_path).resolve()
        return resolved if _is_executable_file(resolved) else None
    return None


def default_config_path(client: str, os_name: str, root: Path) -> Path | None:
    home = Path.home()
    if client == "antigravity":
        return home / ".gemini" / "config" / "mcp_config.json"
    if client == "claude-desktop":
        if os_name == "macos":
            return home / "Library" / "Application Support" / "Claude" / "claude_desktop_config.json"
        if os_name == "windows":
            appdata = os.environ.get("APPDATA")
            base = Path(appdata) if appdata else home / "AppData" / "Roaming"
            return base / "Claude" / "claude_desktop_config.json"
        return home / ".config" / "Claude" / "claude_desktop_config.json"
    if client == "cursor":
        return root / ".cursor" / "mcp.json"
    if client == "codex":
        return home / ".codex" / "mcp.json"
    return None


def build_server_entry(
    binary: Path,
    client: str,
    root: Path,
    port: int | None,
    read_only: bool,
    token: str | None,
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
        entry["env"] = {ENV_VAR: token or secrets.token_hex(32)}
    return entry


def load_existing_config(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"mcpServers": {}}
    if path.is_dir():
        raise ValueError(f"Config path '{path}' is a directory, expected a JSON file.")
    raw = path.read_text(encoding="utf-8")
    if not raw.strip():
        return {"mcpServers": {}}
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError(f"Config file '{path}' must contain a JSON object at the top level.")
    if "mcpServers" not in data or not isinstance(data["mcpServers"], dict):
        data["mcpServers"] = {}
    return data


def atomic_write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Preview or apply Oh My NotepadXX MCP client configuration."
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
        help="Explicit path to notepadxx-mcp binary (auto-detected if omitted).",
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
        help="Enable --read-only mode on notepadxx-mcp.",
    )
    parser.add_argument(
        "--config-path",
        default=None,
        help="Override target config JSON file path.",
    )
    parser.add_argument(
        "--token",
        default=None,
        help="Optional existing 64-hex pairing token (otherwise generated securely).",
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview configuration without writing to disk (default).",
    )
    mode.add_argument(
        "--apply",
        action="store_true",
        help="Atomically write configuration, preserving existing mcpServers.",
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

    if args.token is not None:
        tok = args.token.strip().lower()
        if len(tok) != 64 or not all(c in "0123456789abcdef" for c in tok):
            print("Error: --token must be exactly 64 ASCII hex characters.", file=sys.stderr)
            return 2
    else:
        tok = secrets.token_hex(32) if args.port != 0 else None

    binary = find_notepadxx_binary(args.binary)
    exe_fallback = "notepadxx-mcp.exe" if os_name == "windows" else "notepadxx-mcp"
    if binary is None:
        print(
            f"Warning: could not auto-locate {exe_fallback}; using placeholder path in preview.",
            file=sys.stderr,
        )
        binary_path = Path(f"/ABS/PATH/TO/NOTEPADXXX/notepadxx-oxide/target/release/{exe_fallback}")
    else:
        binary_path = binary

    target_path = (
        Path(args.config_path).expanduser()
        if args.config_path
        else default_config_path(args.client, os_name, root)
    )
    entry = build_server_entry(
        binary=binary_path,
        client=args.client,
        root=root,
        port=None if args.port == 0 else args.port,
        read_only=args.read_only,
        token=tok,
    )

    preview_entry = dict(entry)
    if "env" in entry and args.token is not None:
        preview_entry["env"] = {ENV_VAR: "<redacted>"}
    preview_payload = {"mcpServers": {SERVER_KEY: preview_entry}}
    print(f"Detected OS: {os_name}")
    print(f"Target client: {args.client}")
    print(f"Binary: {binary_path}")
    print(f"Config path: {target_path if target_path else '<client stdio MCP config>'}")

    if target_path is not None and target_path.is_symlink():
        print(f"Warning: target config path is a symlink: {target_path}", file=sys.stderr)

    if args.apply:
        if target_path is None:
            print(
                "Error: --client other requires --config-path when using --apply.",
                file=sys.stderr,
            )
            return 2
        if target_path.is_dir():
            print(
                f"Error: config path is a directory, not a file: {target_path}",
                file=sys.stderr,
            )
            return 2
        if binary is None:
            print(
                "Error: refusing to --apply with an unresolved notepadxx-mcp binary path. Pass --binary.",
                file=sys.stderr,
            )
            return 2
        try:
            existing = load_existing_config(target_path)
        except json.JSONDecodeError as exc:
            print(f"Error: invalid JSON in '{target_path}': {exc}", file=sys.stderr)
            return 2
        except (ValueError, OSError) as exc:
            print(f"Error: cannot read config '{target_path}': {exc}", file=sys.stderr)
            return 2
        existing_names = sorted(k for k in existing["mcpServers"].keys() if k != SERVER_KEY)
        existing["mcpServers"][SERVER_KEY] = entry
        atomic_write_json(target_path, existing)
        print(f"Applied '{SERVER_KEY}' atomically to {target_path}")
        if existing_names:
            print(f"Preserved {len(existing_names)} existing server(s): {', '.join(existing_names)}")
        if tok is not None:
            print(f"Pairing token ({ENV_VAR}): 64-hex token stored in '{target_path}'.")
        return 0

    print("\n--- DRY RUN (no files modified) ---")
    print("Entry to merge under mcpServers (existing servers are untouched and omitted here):")
    print(json.dumps(preview_payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
