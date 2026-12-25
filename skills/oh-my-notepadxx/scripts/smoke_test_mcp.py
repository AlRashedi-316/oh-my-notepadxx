#!/usr/bin/env python3
"""Smoke-test `notepadxx-mcp` over stdio JSON-RPC 2.0 in --read-only mode.

Stdlib-only. Verifies:
1. MCP `initialize` handshake and `notifications/initialized`
2. `tools/list` exposes exactly 27 tools
3. `browse_whiteboard_marketplace` is allowed under --read-only (returns bridge-inactive error, NOT read-only denial)
4. `rename_tab` and `install_whiteboard_library` are denied under --read-only
5. `/etc/passwd` read is blocked by --root containment
6. `.git/blocked.txt` write path is blocked by `.git/` policy (or --read-only)
"""

from __future__ import annotations

import argparse
import json
import queue
import subprocess
import sys
import threading
from pathlib import Path
from typing import Any

READ_TIMEOUT_SECS = 15.0


class ProcessIO:
    def __init__(self, proc: subprocess.Popen[str]) -> None:
        self.proc = proc
        self._stdout_q: queue.Queue[str | None] = queue.Queue()
        self._stderr_chunks: list[str] = []
        self._stdout_thread = threading.Thread(target=self._read_stdout, daemon=True)
        self._stderr_thread = threading.Thread(target=self._drain_stderr, daemon=True)
        self._stdout_thread.start()
        self._stderr_thread.start()

    def _read_stdout(self) -> None:
        assert self.proc.stdout is not None
        try:
            for line in self.proc.stdout:
                self._stdout_q.put(line)
        finally:
            self._stdout_q.put(None)

    def _drain_stderr(self) -> None:
        assert self.proc.stderr is not None
        for line in self.proc.stderr:
            self._stderr_chunks.append(line)

    def stderr_text(self) -> str:
        return "".join(self._stderr_chunks)

    def send_frame(self, obj: dict[str, Any]) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(obj) + "\n")
        self.proc.stdin.flush()

    def recv_frame(self, timeout: float = READ_TIMEOUT_SECS) -> dict[str, Any]:
        try:
            line = self._stdout_q.get(timeout=timeout)
        except queue.Empty as exc:
            raise RuntimeError(
                f"Timed out after {timeout:.1f}s waiting for notepadxx-mcp response. stderr:\n{self.stderr_text()}"
            ) from exc
        if line is None:
            self._stderr_thread.join(timeout=1.0)
            raise RuntimeError(f"Unexpected EOF from notepadxx-mcp. stderr:\n{self.stderr_text()}")
        return json.loads(line)


def call_tool(io: ProcessIO, req_id: int, name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    io.send_frame(
        {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments},
        },
    )
    resp = io.recv_frame()
    if "result" not in resp:
        raise RuntimeError(f"Tool '{name}' returned RPC error: {resp.get('error')}")
    return resp["result"]


def result_text(result: dict[str, Any]) -> str:
    content = result.get("content", [])
    if content and isinstance(content, list) and isinstance(content[0], dict):
        return str(content[0].get("text", ""))
    return ""


def check(label: str, passed: bool, detail: str = "") -> bool:
    status = "PASS" if passed else "FAIL"
    suffix = f" — {detail}" if detail else ""
    print(f"[{status}] {label}{suffix}")
    return passed


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Smoke-test notepadxx-mcp over stdio JSON-RPC 2.0.")
    parser.add_argument("--binary", required=True, help="Path to notepadxx-mcp binary.")
    parser.add_argument("--root", required=True, help="Workspace root directory for --root.")
    args = parser.parse_args(argv)

    binary = Path(args.binary).expanduser().resolve()
    root = Path(args.root).expanduser().resolve()
    if not binary.is_file():
        print(f"Error: binary not found: {binary}", file=sys.stderr)
        return 2
    if not root.is_dir():
        print(f"Error: --root directory not found: {root}", file=sys.stderr)
        return 2

    cmd = [str(binary), "--root", str(root), "--read-only"]
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )

    io = ProcessIO(proc)
    all_ok = True
    try:
        # 1. Initialize handshake.
        io.send_frame(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "oh-my-notepadxx-smoke", "version": "1.0.0"},
                },
            },
        )
        init_resp = io.recv_frame()
        server_info = init_resp.get("result", {}).get("serverInfo", {})
        all_ok &= check(
            "initialize handshake",
            server_info.get("name") == "notepadxx-mcp",
            f"serverInfo={server_info}",
        )
        io.send_frame({"jsonrpc": "2.0", "method": "notifications/initialized"})

        # 2. tools/list == 27.
        io.send_frame({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tools_resp = io.recv_frame()
        tools = tools_resp.get("result", {}).get("tools", [])
        tool_names = {t.get("name") for t in tools if isinstance(t, dict)}
        all_ok &= check(
            "tools/list exposes 27 tools",
            len(tools) == 27 and "browse_whiteboard_marketplace" in tool_names and "install_whiteboard_library" in tool_names,
            f"count={len(tools)}",
        )

        # 3. browse_whiteboard_marketplace is allowed under --read-only (fails only because bridge is off).
        browse_res = call_tool(io, 3, "browse_whiteboard_marketplace", {"query": "aws", "limit": 5})
        browse_txt = result_text(browse_res)
        all_ok &= check(
            "browse_whiteboard_marketplace allowed in --read-only",
            "denied in --read-only" not in browse_txt.lower(),
            browse_txt[:100],
        )

        # 4. rename_tab denied in --read-only.
        rename_res = call_tool(io, 4, "rename_tab", {"tab_id": "missing-tab", "name": "new.txt"})
        rename_txt = result_text(rename_res)
        all_ok &= check(
            "rename_tab denied in --read-only",
            rename_res.get("isError") is True and "--read-only" in rename_txt,
            rename_txt,
        )

        # 5. install_whiteboard_library denied in --read-only.
        install_res = call_tool(
            io,
            5,
            "install_whiteboard_library",
            {"libraryUrl": "https://libraries.excalidraw.com/libraries/example/pack.excalidrawlib"},
        )
        install_txt = result_text(install_res)
        all_ok &= check(
            "install_whiteboard_library denied in --read-only",
            install_res.get("isError") is True and "--read-only" in install_txt,
            install_txt,
        )

        # 6. /etc/passwd blocked by --root jail.
        etc_res = call_tool(io, 6, "open_tab", {"path": "/etc/passwd"})
        etc_txt = result_text(etc_res)
        all_ok &= check(
            "/etc/passwd blocked by --root containment",
            etc_res.get("isError") is True and "escapes workspace root" in etc_txt.lower(),
            etc_txt,
        )

        # 7. .git/blocked.txt blocked by .git/ policy.
        git_res = call_tool(io, 7, "open_tab", {"path": ".git/blocked.txt", "content": "nope"})
        git_txt = result_text(git_res)
        all_ok &= check(
            ".git/blocked.txt blocked by .git/ policy",
            git_res.get("isError") is True and ".git" in git_txt,
            git_txt,
        )
    finally:
        if proc.stdin:
            proc.stdin.close()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)

    if all_ok:
        print("\nAll smoke tests passed.")
        return 0
    print("\nOne or more smoke tests failed.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
