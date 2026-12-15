#!/usr/bin/env python3
"""Convert Max Reader's Fontsource WOFF2 assets to native TTF files."""

from pathlib import Path
import sys

from fontTools.ttLib import TTFont

FONT_NAMES = (
    "geist-latin-400-normal",
    "geist-latin-500-normal",
    "geist-latin-600-normal",
    "geist-mono-latin-400-normal",
    "source-serif-4-latin-400-italic",
    "source-serif-4-latin-400-normal",
    "source-serif-4-latin-600-normal",
)


def main() -> int:
    if len(sys.argv) != 2:
        print(f"usage: {sys.argv[0]} <font-directory>", file=sys.stderr)
        return 2
    directory = Path(sys.argv[1])
    for name in FONT_NAMES:
        source = directory / f"{name}.woff2"
        target = directory / f"{name}.ttf"
        if source.exists():
            font = TTFont(source)
            font.flavor = None
            font.recalcTimestamp = False
            font.save(target)
            action = "converted"
        elif target.exists():
            action = "kept"
        else:
            print(f"missing {source} and {target}", file=sys.stderr)
            return 1
        with target.open("rb") as stream:
            if stream.read(4) != b"\x00\x01\x00\x00":
                print(f"not a TrueType font: {target}", file=sys.stderr)
                return 1
        print(f"{action} {target}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
