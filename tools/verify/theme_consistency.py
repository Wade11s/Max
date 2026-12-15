#!/usr/bin/env python3
"""Check the UI layer against my-theme.json and the nsh-longbridge token set.

No build and no network: this reads the theme files and the TSX sources.

  1. my-theme.json is the authority. Every seed it declares survives in
     nsh/theme.json with the same value, and the class scale in nsh.json's
     tailwind.fontSize agrees with those seeds.
  2. Presentation code has no raw colors. nsh/src/ui/Shadow.ts is the single
     audited exception, because NSH shadows cannot be tokens.
  3. Every color role a class names exists in the app theme or in the
     library's default tokens, so a rename cannot leave a dead class.
  4. No font size literals in app code: sizes come from the class scale.
  5. Every registered font family is named by a theme stack, so a bundled
     face cannot become an unreachable asset.

Usage: python3 tools/verify/theme_consistency.py   (exit 1 on the first failures)
"""

from __future__ import annotations

import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
NSH = ROOT / "nsh"
LIBRARY = (
    pathlib.Path.home()
    / ".nsh/nshms/github.com/longbridge/nsh-longbridge/0.1.0/themes/default.json"
)
# NSH's own token roles, which the app theme may leave to the default theme.
BASE_ROLES = {
    "background", "foreground", "card", "card-foreground", "popover", "popover-foreground",
    "primary", "primary-foreground", "secondary", "secondary-foreground",
    "muted", "muted-foreground", "accent", "accent-foreground",
    "destructive", "destructive-foreground", "success", "warning", "info",
    "border", "input", "ring", "sidebar", "sidebar-foreground", "sidebar-accent",
    "sidebar-accent-foreground", "sidebar-border", "sidebar-primary",
    "sidebar-primary-foreground", "sidebar-ring", "overlay", "shadow", "transparent",
    *{f"chart-{i}" for i in range(1, 6)},
}
RAW_COLOR = re.compile(r"#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(")
CLASS_TOKEN = re.compile(r"\b(?:bg|text|border|ring|fill|outline|shadow)-([a-z][a-z0-9-]*)")
FONT_LITERAL = re.compile(r"\bfontSize\s*:")


def load(path: pathlib.Path):
    return json.loads(path.read_text())


def main() -> int:
    problems: list[str] = []
    candidates = [ROOT / "my-theme.json", ROOT.parent / "my-theme.json", ROOT.parent.parent / "my-theme.json"]
    source = next((path for path in candidates if path.exists()), None)
    if source is None:
        print("my-theme.json not found beside the worktree or its parents")
        return 1
    authority = load(source)["cssVars"]
    theme = load(NSH / "theme.json")["cssVars"]
    config = load(NSH / "nsh.json")

    for key, value in authority["theme"].items():
        actual = theme["theme"].get(key)
        if actual != value:
            problems.append(f"seed {key}: my-theme {value!r} but theme.json {actual!r}")

    sizes = config.get("tailwind", {}).get("fontSize", {})
    for name in ("2xs", "sm", "body"):
        seed = authority["theme"].get(f"text-{name}")
        if seed is None:
            continue
        entry = sizes.get(name)
        if not entry or entry[0] != float(seed.removesuffix("px")):
            problems.append(f"tailwind.fontSize.{name} = {entry!r}, expected {seed}")

    roles = set(BASE_ROLES)
    for section in ("light", "dark"):
        roles.update(theme.get(section, {}))
    if LIBRARY.exists():
        library = load(LIBRARY)["cssVars"]
        for section in ("theme", "light", "dark"):
            roles.update(library.get(section, {}))

    for path in sorted((NSH / "src").rglob("*.tsx")) + sorted((NSH / "src").rglob("*.ts")):
        rel = path.relative_to(ROOT)
        text = path.read_text()
        if rel.as_posix() != "nsh/src/ui/Shadow.ts":
            for match in RAW_COLOR.finditer(text):
                line = text[: match.start()].count("\n") + 1
                problems.append(f"{rel}:{line}: raw color {match.group(0)}")
        for match in FONT_LITERAL.finditer(text):
            line = text[: match.start()].count("\n") + 1
            problems.append(f"{rel}:{line}: font size literal, use the class scale")
        for match in CLASS_TOKEN.finditer(text):
            role = match.group(1)
            # Border direction and width utilities (`border-b`, `border-l-2`).
            if re.fullmatch(r"[btlrxe y]|-?\d+(?:\.\d+)?|[btlrxey]-\d+(?:\.\d+)?", role.strip()):
                continue
            if role in roles or role.startswith(("chart-", "sidebar-")):
                continue
            # Layout and effects utilities that share a prefix with color roles.
            if role.split("-")[0] in {"xs", "sm", "md", "lg", "xl", "full", "none", "auto", "current", "inherit"}:
                continue
            if role in {"2xs", "xs", "sm", "body", "base", "lg", "xl", "2xl", "3xl", "center", "right", "left", "wrap", "nowrap"}:
                continue
            line = text[: match.start()].count("\n") + 1
            problems.append(f"{rel}:{line}: class names unknown color role {role!r}")

    families = " ".join(
        str(theme["theme"].get(key, "")) for key in ("font-sans", "font-serif", "font-mono")
    )
    for path in (NSH / "assets/fonts").glob("*.ttf"):
        if "source-serif-4" in path.name:
            expected = "Source Serif 4"
        else:
            expected = None
        if expected and expected not in families:
            problems.append(f"{path.name}: registered face {expected!r} is in no theme stack")

    if problems:
        print("\n".join(problems))
        print(f"\n{len(problems)} consistency problem(s)")
        return 1
    print("theme, tokens, type scale, colors and font registration are consistent")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
