#!/usr/bin/env python3
"""Deterministic generator for the pure TypeScript vendor bundles.

Usage:
  prepare_ts_vendors.py [--source-dir DIR] [--out-dir DIR] [--check]

The source directory holds an npm install of the pinned packages
(pdfjs-dist, @mozilla/readability, linkedom, esbuild). The default
source is the measured probe install at
``.scratch/nsh-migration/ts-pdf-vendor``. ``--bootstrap`` creates
that install from the pinned versions below when it is missing.

Outputs (written to ``nsh/vendor`` by default):

- ``pdf.mjs`` / ``pdf.worker.mjs``: the pdfjs-dist 6.5.438 legacy
  builds with the measured QuickJS compatibility patches applied
  (see ``patch_pdfjs``). The worker additionally gets the unbounded
  ``viewBox``, matching the legacy extractor's retention of text
  outside the page bounds.
- ``readability.mjs``: ``@mozilla/readability`` plus LinkeDOM
  bundled with esbuild from the entry embedded below.
- Type declarations and license texts copied or written verbatim.
- ``VENDOR-MANIFEST.json``: versions and sha256 of every output.

``--check`` regenerates into a temporary directory and exits 1 if
any committed file differs or is missing. Nothing is hand edited:
rerun this script after changing a patch or a pinned version.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

PDFJS_VERSION = "6.5.438"
READABILITY_VERSION = "0.6.0"
LINKEDOM_VERSION = "0.18.15"
ESBUILD_VERSION = "0.28.2"

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE_DIR = REPO_ROOT / ".scratch" / "nsh-migration" / "ts-pdf-vendor"
DEFAULT_OUT_DIR = REPO_ROOT / "nsh" / "vendor"
PROBE_VENDOR_DIR = (
    REPO_ROOT / ".scratch" / "nsh-migration" / "ts-only-probe" / "vendor"
)

PINNED_PACKAGE_JSON = {
    "dependencies": {
        "@mozilla/readability": READABILITY_VERSION,
        "esbuild": ESBUILD_VERSION,
        "linkedom": LINKEDOM_VERSION,
        "pdfjs-dist": PDFJS_VERSION,
    }
}

READABILITY_ENTRY = '''import { DOMParser } from "linkedom";
import { Readability } from "@mozilla/readability";

function kindFor(element) {
  const tag = (element.tagName || "").toLowerCase();
  if (tag === "blockquote") return "quote";
  if (tag === "pre") return "code";
  if (tag === "li") return "list_item";
  if (tag === "h1" || tag === "h2" || tag === "h3") return "heading";
  return "paragraph";
}

export function extractReadable(html, url) {
  const document = new DOMParser().parseFromString(html, "text/html");
  const reader = new Readability(document, { charThreshold: 0 });
  const article = reader.parse();
  const content = (article && article.content) || "";
  const contentDocument = new DOMParser().parseFromString(content, "text/html");
  const blocks = Array.from(
    contentDocument.querySelectorAll("p,h1,h2,h3,blockquote,pre,li"),
    (element) => ({ kind: kindFor(element), text: element.textContent || "" }),
  );
  return {
    title: (article && article.title) || document.title || url,
    text: (article && article.textContent) || "",
    content,
    blocks,
  };
}
'''

PDF_D_MTS = '''export function getDocument(options: {
  data: Uint8Array;
  disableAutoFetch?: boolean;
  disableStream?: boolean;
  useWasm?: boolean;
  isOffscreenCanvasSupported?: boolean;
  isImageDecoderSupported?: boolean;
}): {
  promise: Promise<{
    numPages: number;
    getPage(page: number): Promise<{
      getTextContent(): Promise<{ items: { str?: string }[] }>;
    }>;
    destroy(): Promise<void>;
  }>;
  destroy(): Promise<void>;
};
'''

PDF_WORKER_D_MTS = "export const WorkerMessageHandler: object;\n"

READABILITY_D_MTS = '''export function extractReadable(
  html: string,
  url: string,
): {
  title: string;
  text: string;
  content: string;
  blocks: { kind: string; text: string }[];
};
'''

_PATCHES: list[tuple[str, str]] = [
    (
        "module.exports = function (O, key, value, options) {\n"
        "  if (!options) options = {};",
        "module.exports = function (O, key, value, options) {\n"
        "  try {\n"
        "  if (!options) options = {};",
    ),
    (
        "  } return O;\n};",
        "  } } catch (error) { /* Native QuickJS built-ins can be read-only. */ }\n"
        "  return O;\n};",
    ),
    (
        "  /* eslint-disable no-self-assign -- prototype methods protection */\n"
        "  store.get = store.get;\n"
        "  store.has = store.has;\n"
        "  store.set = store.set;\n"
        "  /* eslint-enable no-self-assign -- prototype methods protection */",
        "  /* NSH QuickJS exposes these native methods as read-only. */",
    ),
    (
        "Function.prototype.toString = makeBuiltIn(function toString() {\n"
        "  return isCallable(this) && getInternalState(this).source || inspectSource(this);\n"
        "}, 'toString');",
        "// NSH QuickJS keeps Function.prototype.toString read-only.",
    ),
]

_VIEWBOX_PATCH: tuple[str, str] = (
    "      viewBox: this.view,",
    "      viewBox: [-1000000000, -1000000000, 1000000000, 1000000000],",
)


def apply_patch(text: str, old: str, new: str, label: str) -> str:
    count = text.count(old)
    if count != 1:
        raise ValueError(f"patch {label!r} matched {count} times, expected 1")
    return text.replace(old, new, 1)


def patch_pdfjs(text: str, *, is_worker: bool) -> str:
    for index, (old, new) in enumerate(_PATCHES):
        text = apply_patch(text, old, new, f"quickjs-{index}")
    if is_worker:
        text = apply_patch(text, _VIEWBOX_PATCH[0], _VIEWBOX_PATCH[1], "viewbox")
    return text


def _read_required(path: Path) -> bytes:
    if not path.is_file():
        raise FileNotFoundError(
            f"missing vendor source {path}; run with --bootstrap or "
            f"npm install the pinned packages in {path.parent}"
        )
    return path.read_bytes()


def _check_version(package_dir: Path, expected: str, label: str) -> None:
    manifest = Path(package_dir, "package.json")
    data = json.loads(_read_required(manifest).decode("utf-8"))
    actual = data.get("version")
    if actual != expected:
        raise ValueError(f"{label} version is {actual!r}, expected {expected!r}")


def bootstrap(source_dir: Path) -> None:
    source_dir.mkdir(parents=True, exist_ok=True)
    package_json = source_dir / "package.json"
    package_json.write_text(json.dumps(PINNED_PACKAGE_JSON, indent=2) + "\n", encoding="utf-8")
    npm = shutil.which("npm")
    if npm is None:
        raise FileNotFoundError("npm is required for --bootstrap but was not found on PATH")
    subprocess.run(
        [npm, "install", "--ignore-scripts", "--no-audit", "--no-fund"],
        cwd=str(source_dir),
        check=True,
    )


def generate(source_dir: Path, out_dir: Path) -> dict[str, bytes]:
    node_modules = source_dir / "node_modules"
    pdfjs_dir = node_modules / "pdfjs-dist"
    readability_dir = node_modules / "@mozilla" / "readability"
    linkedom_dir = node_modules / "linkedom"
    _check_version(pdfjs_dir, PDFJS_VERSION, "pdfjs-dist")
    _check_version(readability_dir, READABILITY_VERSION, "@mozilla/readability")
    _check_version(linkedom_dir, LINKEDOM_VERSION, "linkedom")
    _check_version(node_modules / "esbuild", ESBUILD_VERSION, "esbuild")

    legacy = pdfjs_dir / "legacy" / "build"
    pdf_mjs = patch_pdfjs(
        _read_required(legacy / "pdf.mjs").decode("utf-8"), is_worker=False
    ).encode("utf-8")
    worker_mjs = patch_pdfjs(
        _read_required(legacy / "pdf.worker.mjs").decode("utf-8"), is_worker=True
    ).encode("utf-8")

    outputs: dict[str, bytes] = {
        "pdf.mjs": pdf_mjs,
        "pdf.worker.mjs": worker_mjs,
        "pdf.d.mts": PDF_D_MTS.encode("utf-8"),
        "pdf.worker.d.mts": PDF_WORKER_D_MTS.encode("utf-8"),
        "readability.d.mts": READABILITY_D_MTS.encode("utf-8"),
        "PDFJS-LICENSE": _read_required(pdfjs_dir / "LICENSE"),
        "READABILITY-LICENSE": _read_required(readability_dir / "LICENSE.md"),
        "LINKEDOM-LICENSE": _read_required(linkedom_dir / "LICENSE"),
    }
    outputs["readability.mjs"] = _bundle_readability(source_dir, out_dir)
    outputs["VENDOR-MANIFEST.json"] = _manifest(outputs).encode("utf-8") + b"\n"
    return outputs


def _bundle_readability(source_dir: Path, out_dir: Path) -> bytes:
    """Bundle the embedded entry with esbuild, deterministically.

    esbuild embeds cwd-relative source paths as comments, so it is
    run from the repository root with a relative entry path. The
    bundle is therefore byte-stable for a given checkout layout.
    """
    esbuild = source_dir / "node_modules" / ".bin" / "esbuild"
    entry = source_dir / "readability-entry.generated.mjs"
    entry.write_text(READABILITY_ENTRY, encoding="utf-8")
    out_dir.mkdir(parents=True, exist_ok=True)
    outfile = out_dir / "readability.mjs"
    try:
        rel_entry = str(entry.relative_to(REPO_ROOT))
        rel_out = str(outfile.relative_to(REPO_ROOT))
    except ValueError:
        rel_entry, rel_out = str(entry), str(outfile)
    try:
        subprocess.run(
            [str(esbuild), rel_entry, "--bundle", "--format=esm", f"--outfile={rel_out}"],
            cwd=str(REPO_ROOT),
            check=True,
            stdout=subprocess.DEVNULL,
        )
        return outfile.read_bytes()
    finally:
        entry.unlink(missing_ok=True)


def _manifest(outputs: dict[str, bytes]) -> str:
    files = {
        name: {
            "sha256": hashlib.sha256(data).hexdigest(),
            "size": len(data),
        }
        for name, data in sorted(outputs.items())
        if name != "VENDOR-MANIFEST.json"
    }
    manifest = {
        "esbuild": ESBUILD_VERSION,
        "linkedom": LINKEDOM_VERSION,
        "pdfjs-dist": PDFJS_VERSION,
        "readability": READABILITY_VERSION,
        "files": files,
        "patches": [
            "quickjs-define-global-property-try-catch",
            "quickjs-weakmap-self-assign-removed",
            "quickjs-function-tostring-removed",
            "pdfjs-worker-unbounded-viewbox",
        ],
    }
    return json.dumps(manifest, indent=2, sort_keys=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--source-dir", type=Path, default=DEFAULT_SOURCE_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--check", action="store_true", help="verify instead of writing")
    parser.add_argument("--bootstrap", action="store_true", help="npm-install pinned sources if missing")
    args = parser.parse_args(argv)

    source_dir: Path = args.source_dir
    out_dir: Path = args.out_dir
    if args.bootstrap and not (source_dir / "node_modules" / "pdfjs-dist").is_dir():
        bootstrap(source_dir)

    if args.check:
        with tempfile.TemporaryDirectory(prefix="ts-vendors-check-") as tmp:
            outputs = generate(source_dir, Path(tmp) / "vendor")
        problems = []
        for name, data in sorted(outputs.items()):
            current = out_dir / name
            if not current.is_file():
                problems.append(f"missing {name}")
            elif current.read_bytes() != data:
                problems.append(f"differs {name}")
        for extra in sorted(out_dir.glob("*")) if out_dir.is_dir() else []:
            if extra.is_file() and extra.name not in outputs:
                problems.append(f"unexpected {extra.name}")
        if problems:
            print("vendor check failed:", file=sys.stderr)
            for problem in problems:
                print(f"  {problem}", file=sys.stderr)
            return 1
        print(f"vendor check ok ({len(outputs)} files in {out_dir})")
        return 0

    outputs = generate(source_dir, out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, data in sorted(outputs.items()):
        (out_dir / name).write_bytes(data)
    print(f"wrote {len(outputs)} vendor files to {out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
