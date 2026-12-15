#!/usr/bin/env python3
"""Migrate app Button callers to nsh-longbridge. Rerunnable and idempotent.

Maps the app wrapper's props onto the library's:
  variant="primary" -> variant="default"
  variant="danger"  -> variant="destructive"
  busy={...}        -> loading={...}
  size="default"    -> size="md"
and rewrites ui/Button imports to "nsh-longbridge". It also drops the
redundant `text-left` alignment class on row-button labels (the library
checker reads `text-left` as a missing token; start alignment is the
default in these rows). Everything else
(testID, accessibilityLabel, selected, expanded, class, children) is
the library's own host/props and is left untouched.
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
IMPORT_RE = re.compile(r'from\s+"(?:\.\.?/)*ui/Button"|from\s+"\./Button"')
OPEN_RE = re.compile(r"<Button\b")


def opening_tag_end(src: str, start: int) -> int:
    depth = 0
    quote = ""
    i = start
    while i < len(src):
        ch = src[i]
        if quote:
            if ch == quote and src[i - 1] != "\\":
                quote = ""
        elif ch in "\"'":
            quote = ch
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        elif ch == ">" and depth == 0:
            return i + 1
        i += 1
    raise ValueError("unterminated <Button tag")


def migrate_segment(seg: str) -> str:
    seg = seg.replace('variant="primary"', 'variant="default"')
    seg = seg.replace('variant="danger"', 'variant="destructive"')
    seg = seg.replace('variant={"primary"}', 'variant="default"')
    seg = seg.replace('variant={"danger"}', 'variant="destructive"')
    seg = re.sub(r"\bbusy=", "loading=", seg)
    seg = seg.replace('size="default"', 'size="md"')
    return seg


def migrate(src: str) -> str:
    src = IMPORT_RE.sub('from "nsh-longbridge"', src)
    src = src.replace("text-left ", "")
    out = []
    pos = 0
    for m in OPEN_RE.finditer(src):
        end = opening_tag_end(src, m.start())
        out.append(src[pos : m.start()])
        out.append(migrate_segment(src[m.start() : end]))
        pos = end
    out.append(src[pos:])
    return "".join(out)


def main() -> int:
    files = sorted(ROOT.glob("nsh/src/**/*.tsx")) + [ROOT / "nsh/App.tsx"]
    changed = []
    for path in files:
        if not path.exists():
            continue
        src = path.read_text()
        new = migrate(src)
        if new != src:
            path.write_text(new)
            changed.append(str(path.relative_to(ROOT)))
    for name in changed:
        print(f"migrated {name}")
    print(f"{len(changed)} file(s) changed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
