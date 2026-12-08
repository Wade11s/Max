#!/usr/bin/env python3
"""Build the local debug macOS app with its native assets and notices.

The package is a debug `MyGo` app whose executable is compiled with `-tags e2e`
so the verification driver can open the automation socket. The SQLite native
library comes from MyGo's build. The PDFium WebAssembly module is copied from
go-pdfium and hash-checked against the source file. The full module must
appear in the app binary. Third-party notices ship in the bundle.

This script publishes nothing, signs ad hoc for local launch, and skips the
disk image and notarization.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MAX_BUNDLE_BYTES = 250 * 1024 * 1024
REQUIRED_NOTICES = {
    "mygo": "MyGo",
    "sqlite": "SQLite",
    "readeck-readability": "readeck readability",
    "pdfium": "PDFium",
    "wazero": "wazero",
    "acp-go-sdk": "ACP Go SDK",
}


class PackageError(RuntimeError):
    pass


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def run(
    command: list[str], env: dict | None = None, label: str = "", timeout: float | None = None
) -> str:
    try:
        result = subprocess.run(
            command,
            cwd=ROOT,
            env={**os.environ, **(env or {})},
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as error:
        raise PackageError(f"{label or command[0]} exceeded {error.timeout:g}s") from error
    if result.returncode != 0:
        message = result.stderr.strip() or result.stdout.strip()
        raise PackageError(f"{label or command[0]} failed: {message[-1200:]}")
    return result.stdout


def bundle_bytes(bundle: Path) -> int:
    return sum(path.stat().st_size for path in bundle.rglob("*") if path.is_file())


def go_module_path(module: str) -> tuple[Path, str]:
    fields = run(
        ["go", "list", "-m", "-f", "{{.Dir}}\t{{.Version}}", module], label=f"go list {module}"
    ).strip()
    directory, version = fields.split("\t", 1)
    return Path(directory), version


def production_automation_symbols(binary: Path) -> int:
    data = binary.read_bytes()
    return data.count(b"mygo/plugins/automation")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default="build/package", help="output directory")
    parser.add_argument("--skip-frontend", action="store_true", help="reuse frontend/dist")
    parser.add_argument("--timeout", type=float, default=600.0, help="build timeout in seconds")
    args = parser.parse_args(argv)

    started = time.perf_counter()
    out = (ROOT / args.out).resolve()
    work = out / "_work"
    work.mkdir(parents=True, exist_ok=True)
    started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    if sys.platform != "darwin":
        raise PackageError("the debug package targets macOS")

    if not args.skip_frontend:
        run(["bun", "run", "build:web"], label="frontend build")
    if not (ROOT / "frontend" / "dist" / "index.html").is_file():
        raise PackageError("frontend/dist/index.html is missing; run bun run build:web")

    e2e_binary = work / "reader-e2e"
    run(
        [
            "go",
            "build",
            "-tags",
            "e2e",
            "-trimpath",
            "-ldflags",
            "-s -w",
            "-o",
            str(e2e_binary),
            "./cmd/reader",
        ],
        env={"CGO_ENABLED": "1"},
        label="e2e go build",
    )
    if production_automation_symbols(e2e_binary) == 0:
        raise PackageError("the e2e binary does not link the MyGo automation plugin")

    run(
        [
            "bun",
            "x",
            "mygo",
            "build",
            "-debug",
            "-skip-dmg",
            "-skip-notarize",
            "-skip-build-command",
            "-o",
            str(out),
        ],
        label="mygo build",
        timeout=args.timeout,
    )
    candidates = [path for path in out.glob("darwin-*/*.app") if path.is_dir()]
    if len(candidates) != 1:
        raise PackageError(f"expected one built .app under {out}, found {candidates}")
    bundle = candidates[0]
    info_path = bundle / "Contents" / "Info.plist"
    info = plistlib.loads(info_path.read_bytes())
    executable_name = info.get("CFBundleExecutable")
    if not executable_name:
        raise PackageError("the bundle has no CFBundleExecutable")
    executable = bundle / "Contents" / "MacOS" / executable_name
    resources = bundle / "Contents" / "Resources"
    release_binary = work / "reader-release"
    shutil.copy2(executable, release_binary)

    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None) -> None:
        checks.append({"ok": bool(ok), "label": label, "detail": detail})
        if not ok:
            raise PackageError(f"{label}: {detail!r}")

    release_symbols = production_automation_symbols(release_binary)
    debug_symbols = production_automation_symbols(e2e_binary)
    check(release_symbols == 0, "release build excludes the automation plugin", release_symbols)
    check(debug_symbols > 0, "debug build links the automation plugin", debug_symbols)

    shutil.copyfile(e2e_binary, executable)
    executable.chmod(0o755)

    pdfium_dir, pdfium_version = go_module_path("github.com/klippa-app/go-pdfium")
    pdfium_source = pdfium_dir / "internal" / "pdfium_wasm" / "pdfium.wasm"
    if not pdfium_source.is_file():
        raise PackageError(f"missing PDFium module: {pdfium_source}")
    pdfium_target = resources / "pdfium.wasm"
    shutil.copyfile(pdfium_source, pdfium_target)
    pdfium_sha = sha256(pdfium_target)
    check(
        pdfium_sha == sha256(pdfium_source),
        "bundled PDFium module matches go-pdfium",
        pdfium_sha,
    )
    check(
        pdfium_source.read_bytes() in executable.read_bytes(),
        "the same PDFium module is linked into the app binary",
        pdfium_sha[:16],
    )

    sqlite_target = resources / "libSqlitecore.dylib"
    check(sqlite_target.is_file(), "MyGo SQLite native library is in the bundle", str(sqlite_target))
    mygo_dir, mygo_version = go_module_path("github.com/egoist/mygo")
    plugin = json.loads(
        (mygo_dir / "plugins" / "sqlite" / "internal" / "sqlitecore" / "mygo-plugin.json").read_text()
    )
    sqlite_expected = plugin["libraries"][0]["files"]["darwin-arm64"]["sha256"]
    sqlite_sha = sha256(sqlite_target)
    check(
        sqlite_sha == sqlite_expected,
        "SQLite native library matches MyGo's published darwin-arm64 build",
        sqlite_sha,
    )

    notice_dir = resources / "third-party"
    notice_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "THIRD_PARTY_NOTICES.md", notice_dir / "THIRD_PARTY_NOTICES.md")
    shutil.copytree(
        ROOT / "third_party" / "licenses", notice_dir / "licenses", dirs_exist_ok=True
    )
    notices = []
    for name, label in REQUIRED_NOTICES.items():
        path = notice_dir / "licenses" / f"{name}.txt"
        check(path.is_file() and path.stat().st_size > 0, f"{label} notice is in the bundle", name)
        notices.append(
            {
                "component": label,
                "file": str(path.relative_to(bundle)),
                "bytes": path.stat().st_size,
                "sha256": sha256(path),
            }
        )

    run(
        ["codesign", "--force", "--deep", "--sign", "-", str(bundle)],
        label="ad hoc signing",
    )
    run(
        ["codesign", "--verify", "--deep", "--strict", str(bundle)],
        label="signature verification",
    )
    check(bundle.is_dir(), "debug app bundle exists", str(bundle))

    total = bundle_bytes(bundle)
    check(
        total <= MAX_BUNDLE_BYTES,
        "app bundle stays under 250 MiB",
        {"bytes": total, "mib": round(total / 1048576, 2)},
    )

    build_info = run(["go", "version", "-m", str(executable)], label="read build info")
    tags = next(
        (line.strip().split("=", 1)[1] for line in build_info.splitlines() if line.strip().startswith("build\t-tags=")),
        "",
    )
    check("e2e" in tags.split(","), "packaged executable was built with -tags e2e", tags)

    manifest = {
        "schema": 1,
        "kind": "max-reader-debug-package",
        "createdAt": started_at,
        "gitHead": run(["git", "rev-parse", "HEAD"], label="git head").strip(),
        "gitDirty": bool(run(["git", "status", "--porcelain"], label="git status").strip()),
        "app": {
            "path": str(bundle),
            "identifier": info.get("CFBundleIdentifier"),
            "version": info.get("CFBundleShortVersionString"),
            "executable": str(executable.relative_to(bundle)),
            "buildTags": tags,
            "automation": True,
            "bytes": total,
            "mib": round(total / 1048576, 2),
            "sha256": sha256(executable),
        },
        "assets": [
            {
                "role": "sqlite-native",
                "file": str(sqlite_target.relative_to(bundle)),
                "bytes": sqlite_target.stat().st_size,
                "sha256": sqlite_sha,
                "source": f"github.com/egoist/mygo {mygo_version} sqlitecore darwin-arm64",
            },
            {
                "role": "pdfium-wasm",
                "file": str(pdfium_target.relative_to(bundle)),
                "bytes": pdfium_target.stat().st_size,
                "sha256": pdfium_sha,
                "source": f"github.com/klippa-app/go-pdfium {pdfium_version} internal/pdfium_wasm/pdfium.wasm",
                "linkedIntoBinary": True,
            },
        ],
        "notices": notices,
        "checks": checks,
        "seconds": round(time.perf_counter() - started, 3),
    }
    manifest_path = out / "asset-manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    print(json.dumps({**manifest, "manifest": str(manifest_path)}, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except PackageError as error:
        print(json.dumps({"ok": False, "error": str(error)}), file=sys.stderr)
        raise SystemExit(1)
