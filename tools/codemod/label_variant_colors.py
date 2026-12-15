#!/usr/bin/env python3
"""Let a Button variant own its label color.

`<Button variant="ghost"><Text class="text-foreground">…` pinned the label to a
token the variant does not control, so hover, pressed and theme changes reached
the fill and not the words. Inside a `Button` or `RowButton`, drop the redundant
foreground classes from direct `Text` children; the variant's own state tokens
then style the label. Quiet `text-muted-foreground` labels are a deliberate
choice and stay.

Run from the worktree root. Idempotent: stripped classes are not re-added.
`--check` prints the files it would change.
"""

from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / "nsh" / "src"
BUTTON = re.compile(r"<(Row)?Button\b[^>]*>(.*?)</(Row)?Button>", re.DOTALL)
LABEL_CLASS = re.compile(r' class="text-(?:primary|secondary)-foreground"| class="text-foreground"')


def main() -> int:
    check = "--check" in sys.argv[1:]
    changed = 0
    for path in sorted(SOURCE.rglob("*.tsx")):
        original = path.read_text()

        def strip(match: re.Match[str]) -> str:
            return LABEL_CLASS.sub("", match.group(0))

        updated = BUTTON.sub(strip, original)
        if updated == original:
            continue
        changed += 1
        print(path.relative_to(ROOT))
        if not check:
            path.write_text(updated)
    print(f"{'would change' if check else 'changed'} {changed} files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
