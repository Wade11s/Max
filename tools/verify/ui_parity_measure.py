#!/usr/bin/env python3
"""Measure the approved shell geometry and nav type from AppKit screenshots."""

from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path
import statistics
import sys

from PIL import Image

BASELINE = {
    "sidebar_width_pt": 216.0,
    "inspector_width_pt": 344.0,
    "nav_row_pitch_pt": 29.0,
    "nav_label_text_height_pt": 9.5,
}

LIGHT = {
    "sidebar": (238, 238, 235),
    "panel": (251, 251, 250),
    "border": (227, 227, 224),
}
DARK = {
    "sidebar": (29, 30, 32),
    "panel": (26, 27, 29),
    "border": (44, 45, 48),
}


def column_colors(image: Image.Image) -> list[tuple[int, int, int]]:
    """Return each column's dominant color, sampling every other row."""
    return [
        Counter(image.getpixel((x, y)) for y in range(0, image.height, 2)).most_common(1)[0][0]
        for x in range(image.width)
    ]


def pane_widths(
    colors: list[tuple[int, int, int]], scale: float, dark: bool
) -> tuple[float, float]:
    theme = DARK if dark else LIGHT
    sidebar_roles = {theme["sidebar"], theme["border"]}
    sidebar_end = int(100 * scale)
    while sidebar_end < len(colors) and colors[sidebar_end] in sidebar_roles:
        sidebar_end += 1

    panel_roles = {theme["panel"], theme["border"]}
    # The outermost device pixel is antialiased against the rounded window edge.
    inspector_start = len(colors) - 2
    while inspector_start >= 0 and colors[inspector_start] in panel_roles:
        inspector_start -= 1
    inspector_start += 1
    return sidebar_end / scale, (len(colors) - inspector_start) / scale


def text_bands(image: Image.Image, scale: float, dark: bool) -> list[tuple[float, float]]:
    """Find horizontal ink runs in the sidebar's icon-and-label lane."""
    counts: list[int] = []
    for y in range(image.height):
        count = 0
        for x in range(round(20 * scale), round(180 * scale)):
            red, green, blue = image.getpixel((x, y))
            if (max(red, green, blue) > 110) if dark else (min(red, green, blue) < 160):
                count += 1
        counts.append(count)

    bands: list[tuple[float, float]] = []
    start: int | None = None
    for y, count in enumerate(counts + [0]):
        if count >= 2 and start is None:
            start = y
        elif count < 2 and start is not None:
            height = (y - start) / scale
            if 2 <= height <= 20:
                bands.append((start / scale, height))
            start = None
    return bands


def nav_metrics(bands: list[tuple[float, float]]) -> tuple[float, float]:
    """Use the five primary rows; Timeline is the third and has no descender."""
    for index in range(len(bands) - 4):
        rows = bands[index : index + 5]
        pitches = [rows[next][0] - row[0] for next, row in enumerate(rows[:-1], 1)]
        if all(24 <= pitch <= 36 for pitch in pitches):
            pitch = statistics.median(pitches)
            # Half-point values arise from 2x glyph rounding, not half-point layout.
            pitch = float(int(pitch + 0.5))
            return pitch, rows[2][1]
    raise ValueError("could not find Today through Notes as five regular text bands")


def measure(path: Path) -> dict[str, float]:
    image = Image.open(path).convert("RGB")
    scale = image.width / 1440
    if abs(scale - round(scale)) > 0.001 or scale < 1:
        raise ValueError(f"expected an integer-scale 1440pt screenshot, got {image.size}")
    dark = sum(image.getpixel((4, image.height // 2))) < 200
    colors = column_colors(image)
    sidebar, inspector = pane_widths(colors, scale, dark)
    pitch, label_height = nav_metrics(text_bands(image, scale, dark))
    return {
        "sidebar_width_pt": sidebar,
        "inspector_width_pt": inspector,
        "nav_row_pitch_pt": pitch,
        "nav_label_text_height_pt": label_height,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("screenshots", type=Path, nargs="+")
    args = parser.parse_args()
    failed = False
    for path in args.screenshots:
        try:
            measured = measure(path)
        except (OSError, ValueError) as error:
            print(f"FAIL {path}: {error}")
            failed = True
            continue
        print(path)
        for name, expected in BASELINE.items():
            actual = measured[name]
            status = "PASS" if actual == expected else "FAIL"
            failed |= actual != expected
            print(f"  {status} {name}: measured={actual:g} baseline={expected:g}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
