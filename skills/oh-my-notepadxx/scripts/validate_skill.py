#!/usr/bin/env python3
"""Validate the `oh-my-notepadxx` skill package against Agent Skills & skill-creator standards.

Stdlib-only. Checks:
- SKILL.md YAML frontmatter (`name` kebab-case <=64 matching dir, `description` <=1024 non-empty third-person)
- SKILL.md total lines < 500
- Every referenced relative path in SKILL.md exists on disk
- All assets/*.json and evals/evals.json parse cleanly
- All scripts/*.py pass AST syntax parsing (no __pycache__ side effects)
"""

from __future__ import annotations

import ast
import json
import re
import sys
from pathlib import Path

KEBAB_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
PATH_REF_RE = re.compile(r"`((?:references|scripts|assets|evals)/[A-Za-z0-9_.\-/]+)`")


def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    lines = text.splitlines()
    if not lines or lines[0].strip() != "---":
        raise ValueError("SKILL.md must begin with YAML frontmatter delimiter '---'.")
    end_idx = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end_idx = i
            break
    if end_idx is None:
        raise ValueError("SKILL.md frontmatter missing closing '---'.")

    fm: dict[str, str] = {}
    for line in lines[1:end_idx]:
        if not line.strip() or line.startswith((" ", "\t")):
            continue
        if ":" not in line:
            raise ValueError(f"Invalid frontmatter line: {line!r}")
        key, val = line.split(":", 1)
        fm[key.strip()] = val.strip().strip('"').strip("'")

    body = "\n".join(lines[end_idx + 1 :])
    return fm, body


def validate_skill(skill_dir: Path) -> list[str]:
    errors: list[str] = []
    skill_md = skill_dir / "SKILL.md"
    if not skill_md.is_file():
        return [f"Missing SKILL.md at {skill_md}"]

    text = skill_md.read_text(encoding="utf-8")
    total_lines = len(text.splitlines())
    if total_lines >= 500:
        errors.append(f"SKILL.md must be < 500 lines, found {total_lines}")

    try:
        fm, body = parse_frontmatter(text)
    except ValueError as exc:
        return [str(exc)]

    name = fm.get("name", "")
    if not name:
        errors.append("Frontmatter 'name' is missing or empty.")
    else:
        if len(name) > 64:
            errors.append(f"Frontmatter 'name' exceeds 64 chars ({len(name)}).")
        if not KEBAB_RE.match(name):
            errors.append(f"Frontmatter 'name' must be kebab-case, got {name!r}.")
        if name != skill_dir.name:
            errors.append(f"Frontmatter 'name' ({name!r}) must match directory name ({skill_dir.name!r}).")

    desc = fm.get("description", "")
    if not desc:
        errors.append("Frontmatter 'description' is missing or empty.")
    else:
        if len(desc) > 1024:
            errors.append(f"Frontmatter 'description' exceeds 1024 chars ({len(desc)}).")
        first_person = re.search(r"\b(I|I'm|I'll|my|we|our|you can ask me)\b", desc)
        if first_person:
            errors.append(f"Frontmatter 'description' should be third-person; found {first_person.group(0)!r}.")

    # Verify relative file references inside SKILL.md stay within skill_dir.
    skill_root = skill_dir.resolve()
    refs = sorted(set(PATH_REF_RE.findall(body)))
    for ref in refs:
        target = (skill_root / ref).resolve()
        if not target.is_relative_to(skill_root):
            errors.append(f"Referenced path in SKILL.md escapes skill directory: {ref}")
        elif not target.exists():
            errors.append(f"Referenced path in SKILL.md does not exist: {ref}")

    # Parse assets/*.json.
    assets_dir = skill_dir / "assets"
    if assets_dir.is_dir():
        for jf in sorted(assets_dir.glob("*.json")):
            try:
                json.loads(jf.read_text(encoding="utf-8"))
            except Exception as exc:
                errors.append(f"Invalid JSON in {jf.relative_to(skill_dir)}: {exc}")
    else:
        errors.append("Missing assets/ directory.")

    # Parse evals/evals.json.
    evals_file = skill_dir / "evals" / "evals.json"
    if evals_file.is_file():
        try:
            data = json.loads(evals_file.read_text(encoding="utf-8"))
            if not isinstance(data, dict) or not isinstance(data.get("evals"), list):
                errors.append("evals/evals.json must be an object with an 'evals' list.")
        except Exception as exc:
            errors.append(f"Invalid JSON in evals/evals.json: {exc}")
    else:
        errors.append("Missing evals/evals.json.")

    # Parse all scripts/*.py with ast.parse (no __pycache__ side effects).
    scripts_dir = skill_dir / "scripts"
    if scripts_dir.is_dir():
        for pyf in sorted(scripts_dir.glob("*.py")):
            try:
                ast.parse(pyf.read_text(encoding="utf-8"), filename=str(pyf))
            except SyntaxError as exc:
                errors.append(f"Syntax error in {pyf.relative_to(skill_dir)}: {exc}")
    else:
        errors.append("Missing scripts/ directory.")

    return errors


def main(argv: list[str] | None = None) -> int:
    if argv:
        skill_dir = Path(argv[0]).resolve()
    else:
        skill_dir = Path(__file__).resolve().parent.parent

    errors = validate_skill(skill_dir)
    if errors:
        print(f"VALIDATION FAILED for {skill_dir}:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(f"VALIDATION PASSED: {skill_dir}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
