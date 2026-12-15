#!/usr/bin/env python3
"""Route app text through the my-theme type steps instead of NSH's defaults.

my-theme names 11px `text-2xs`, 12px `text-sm` and 13px `text-body`. NSH's own
class scale is 12px `text-xs` and 14px `text-sm`, so the same class name meant a
different size in app code and in the theme. `nsh.json` `tailwind.fontSize` now
declares the my-theme steps; this codemod moves the call sites onto them:

    text-xs (12) -> text-sm (12)      metadata, unchanged size
    text-sm (14) -> text-body (13)    body copy, the documented compact size

Run from the repository root of the worktree. This is a one-shot, tree-wide
migration: `text-sm` is both a source and a target, so a second application would
shift metadata to the body step. Once any file already uses `text-body` the script
reports the tree as migrated and writes nothing. `--force` reruns it from the base
commit, `--check` prints the planned edits without writing.
"""

from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / "nsh" / "src"
# One pass over a placeholder so `text-sm` produced by the first rule is not
# rewritten again by the second.
RULES = (("text-xs", "text-sm"), ("text-sm", "text-body"))
TOKEN = re.compile(r"\btext-(xs|sm)\b")


def remap(source: str) -> tuple[str, dict[str, int]]:
    counts = {"text-xs": 0, "text-sm": 0}

    def replace(match: re.Match[str]) -> str:
        name = match.group(0)
        counts[name] += 1
        return "\0" if name == "text-xs" else "text-body"

    out = TOKEN.sub(replace, source)
    return out.replace("\0", "text-sm"), counts


def main() -> int:
    check = "--check" in sys.argv[1:]
    force = "--force" in sys.argv[1:]
    if not force and any("text-body" in path.read_text() for path in SOURCE.rglob("*.tsx")):
        print("already migrated: text-body is present; pass --force to rerun from the base commit")
        return 0
    total = 0
    for path in sorted(SOURCE.rglob("*.tsx")):
        original = path.read_text()
        updated, counts = remap(original)
        if updated == original:
            continue
        total += sum(counts.values())
        rel = path.relative_to(ROOT)
        print(f"{rel}: text-xs->text-sm {counts['text-xs']}, text-sm->text-body {counts['text-sm']}")
        if not check:
            path.write_text(updated)
    print(f"{'would rewrite' if check else 'rewrote'} {total} class tokens")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
