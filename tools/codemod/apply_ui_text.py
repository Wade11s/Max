#!/usr/bin/env python3
"""Route NSH Text elements through the app's default-family wrapper."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
NSH = ROOT / "nsh"
WRAPPER = NSH / "src" / "ui" / "Text.tsx"
NSH_IMPORT = re.compile(r'import\s*\{(?P<specifiers>[^}]*)\}\s*from\s*"nsh";')
TEXT_ELEMENT = re.compile(r"<Text(?=[\s>/])")
TEXT_OPEN = re.compile(r"<Text(?=[\s>/])[^>]*>")
STATIC_CLASS = re.compile(r'class="([^"]*)"')


def targets() -> list[Path]:
    return sorted((NSH / "src").rglob("*.tsx")) + [NSH / "Agent.live-entry.tsx"]


def migrate(path: Path, source: str) -> str:
    if path == WRAPPER or not TEXT_ELEMENT.search(source):
        return source
    result = source
    match = NSH_IMPORT.search(result)
    if match is not None:
        specifiers = [part.strip() for part in match.group("specifiers").split(",")]
        if "Text" in specifiers:
            remaining = [part for part in specifiers if part and part != "Text"]
            relative = Path(os.path.relpath(WRAPPER, path.parent)).with_suffix("").as_posix()
            if not relative.startswith("."):
                relative = f"./{relative}"
            wrapper_import = f'import {{ Text }} from "{relative}";'
            replacement = ""
            if remaining:
                replacement = f'import {{ {", ".join(remaining)} }} from "nsh";\n'
            replacement += wrapper_import
            result = result[: match.start()] + replacement + result[match.end() :]

    def override_family(opening: re.Match[str]) -> str:
        tag = opening.group(0)
        class_match = STATIC_CLASS.search(tag)
        if class_match is None:
            return tag
        tokens = class_match.group(1).split()
        families = [family for family in ("serif", "mono") if f"font-{family}" in tokens]
        if not families:
            return tag
        if len(families) > 1:
            raise ValueError(f"{path}: one Text cannot use both {families}")
        family = families[0]
        tokens = [token for token in tokens if token != f"font-{family}"]
        tag = tag[: class_match.start()] + f'class="{" ".join(tokens)}"' + tag[class_match.end() :]
        if "family=" not in tag:
            tag = tag.replace("<Text", f'<Text family="{family}"', 1)
        return tag

    return TEXT_OPEN.sub(override_family, result)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="fail if a migration is pending")
    args = parser.parse_args()
    changed: list[Path] = []
    migrated = 0
    for path in targets():
        source = path.read_text()
        result = migrate(path, source)
        if result == source:
            if path != WRAPPER and TEXT_ELEMENT.search(source):
                migrated += 1
            continue
        changed.append(path)
        if not args.check:
            path.write_text(result)
    for path in changed:
        print(f'{"NEEDS" if args.check else "MIGRATED"} {path.relative_to(ROOT)}')
    print(f"{len(changed)} pending, {migrated} already routed")
    return 1 if args.check and changed else 0


if __name__ == "__main__":
    sys.exit(main())
