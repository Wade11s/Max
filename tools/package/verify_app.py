#!/usr/bin/env python3
"""Verify a packaged debug app against its asset manifest.

This is the rerunnable proof for PR-09's package checks: bundle paths, SQLite
and PDFium hashes, shipped notices, the e2e automation binary, and a freshly
built release binary that excludes the automation plugin.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REQUIRED_NOTICES = {
    "mygo": "mygo",
    "sqlite": "sqlite",
    "readeck-readability": "readeck readability",
    "pdfium": "pdfium",
    "wazero": "wazero",
    "acp-go-sdk": "acp go sdk",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def automation_symbols(binary: Path) -> int:
    return binary.read_bytes().count(b"mygo/plugins/automation")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", default="build/package/asset-manifest.json")
    args = parser.parse_args(argv)
    manifest_path = (ROOT / args.manifest).resolve()
    manifest = json.loads(manifest_path.read_text())
    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None) -> None:
        checks.append({"ok": bool(ok), "label": label, "detail": detail})

    app = Path(manifest["app"]["path"])
    check(app.is_dir(), "app bundle exists", str(app))
    info = plistlib.loads((app / "Contents" / "Info.plist").read_bytes())
    check(info.get("CFBundleIdentifier") == manifest["app"]["identifier"],
          "bundle identifier matches the manifest", info.get("CFBundleIdentifier"))
    executable = app / "Contents" / "MacOS" / info["CFBundleExecutable"]
    check(executable.is_file(), "bundle executable exists", str(executable))
    check(sha256(executable) == manifest["app"]["sha256"],
          "bundle executable matches the manifest", sha256(executable))
    check("e2e" in manifest["app"]["buildTags"].split(","),
          "bundle records the e2e build tag", manifest["app"]["buildTags"])
    check(automation_symbols(executable) > 0,
          "debug executable links the automation plugin")

    total = sum(path.stat().st_size for path in app.rglob("*") if path.is_file())
    check(total == manifest["app"]["bytes"], "bundle byte count is unchanged",
          {"recorded": manifest["app"]["bytes"], "actual": total})
    check(total <= 250 * 1024 * 1024, "bundle stays under 250 MiB",
          round(total / 1048576, 2))

    for asset in manifest["assets"]:
        path = app / asset["file"]
        check(path.is_file(), f"{asset['role']} asset is present", asset["file"])
        if path.is_file():
            check(path.stat().st_size == asset["bytes"],
                  f"{asset['role']} asset size is unchanged", path.stat().st_size)
            check(sha256(path) == asset["sha256"],
                  f"{asset['role']} asset hash is unchanged", sha256(path))
    pdfium = next(asset for asset in manifest["assets"] if asset["role"] == "pdfium-wasm")
    source = Path(
        subprocess.run(
            ["go", "list", "-m", "-f", "{{.Dir}}", "github.com/klippa-app/go-pdfium"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    ) / "internal" / "pdfium_wasm" / "pdfium.wasm"
    check(source.is_file() and sha256(source) == pdfium["sha256"],
          "PDFium module matches go-pdfium", sha256(source) if source.is_file() else None)
    check(source.read_bytes() in executable.read_bytes(),
          "the full PDFium module is linked into the executable")

    mygo = Path(
        subprocess.run(
            ["go", "list", "-m", "-f", "{{.Dir}}", "github.com/egoist/mygo"],
            cwd=ROOT,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    )
    plugin = json.loads(
        (mygo / "plugins" / "sqlite" / "internal" / "sqlitecore" / "mygo-plugin.json").read_text()
    )
    expected_sqlite = plugin["libraries"][0]["files"]["darwin-arm64"]["sha256"]
    sqlite_asset = next(asset for asset in manifest["assets"] if asset["role"] == "sqlite-native")
    check(sqlite_asset["sha256"] == expected_sqlite,
          "SQLite native library matches MyGo's published build", expected_sqlite)

    notice_root = app / "Contents" / "Resources" / "third-party"
    check((notice_root / "THIRD_PARTY_NOTICES.md").is_file(),
          "third-party notice index is in the bundle", str(notice_root))
    notice_text = (notice_root / "THIRD_PARTY_NOTICES.md").read_text().lower()
    for name, display in REQUIRED_NOTICES.items():
        license_path = notice_root / "licenses" / f"{name}.txt"
        check(license_path.is_file() and license_path.stat().st_size > 0,
              f"{name} license text is in the bundle", str(license_path))
        check(display in notice_text,
              f"{name} is named in the notice index", display)

    with tempfile.TemporaryDirectory() as temp:
        release = Path(temp) / "reader-release"
        subprocess.run(
            ["go", "build", "-trimpath", "-ldflags", "-s -w", "-o", str(release), "./cmd/reader"],
            cwd=ROOT,
            env={**os.environ, "CGO_ENABLED": "1"},
            check=True,
        )
        check(automation_symbols(release) == 0,
              "a fresh release build excludes the automation plugin",
              automation_symbols(release))

    result = {
        "ok": all(entry["ok"] for entry in checks),
        "manifest": str(manifest_path),
        "bundle": str(app),
        "bundleBytes": total,
        "bundleMiB": round(total / 1048576, 2),
        "checks": checks,
    }
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
