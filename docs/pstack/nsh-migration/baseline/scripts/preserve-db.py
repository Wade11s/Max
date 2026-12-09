#!/usr/bin/env python3
"""Copy an isolated run data dir before cleanup deletes it.

Usage: preserve-db.py <run-data-dir> <dest-dir> <journey-label>

Uses the SQLite backup API from a mode=ro connection for a consistent
reader.db copy, copies blobs/ verbatim, hashes everything, and writes
manifest.json in dest. The source run is not modified.
"""
import hashlib
import json
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    if len(sys.argv) != 4:
        print("usage: preserve-db.py <run-data-dir> <dest-dir> <journey>", file=sys.stderr)
        return 2
    src = Path(sys.argv[1]).resolve()
    dest = Path(sys.argv[2]).resolve()
    journey = sys.argv[3]
    if not (src / "reader.db").is_file():
        print(f"missing {src}/reader.db", file=sys.stderr)
        return 2
    dest.mkdir(parents=True, exist_ok=True)
    out_db = dest / "reader.db"
    src_con = sqlite3.connect(f"file:{src / 'reader.db'}?mode=ro", uri=True)
    dst_con = sqlite3.connect(str(out_db))
    try:
        src_con.backup(dst_con)
    finally:
        dst_con.close()
        src_con.close()
    blob_files = []
    src_blobs = src / "blobs"
    if src_blobs.is_dir():
        for f in sorted(src_blobs.rglob("*")):
            if f.is_file():
                rel = f.relative_to(src)
                target = dest / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, target)
                blob_files.append(
                    {"path": str(rel), "bytes": target.stat().st_size, "sha256": sha256(target)}
                )
    git_head = subprocess.run(
        ["git", "rev-parse", "HEAD"], capture_output=True, text=True
    ).stdout.strip()
    manifest = {
        "journey": journey,
        "sourceDataDir": str(src),
        "preservedAt": subprocess.run(
            ["date", "-u", "+%Y-%m-%dT%H:%M:%SZ"], capture_output=True, text=True
        ).stdout.strip(),
        "gitHead": git_head,
        "db": {"path": "reader.db", "bytes": out_db.stat().st_size, "sha256": sha256(out_db)},
        "sourceDbFiles": [
            {"path": f.name, "bytes": f.stat().st_size, "sha256": sha256(f)}
            for f in sorted(src.iterdir())
            if f.is_file()
        ],
        "blobs": blob_files,
        "blobCount": len(blob_files),
        "blobBytes": sum(b["bytes"] for b in blob_files),
    }
    (dest / "preserve-manifest.json").write_text(
        json.dumps(manifest, indent=1, sort_keys=True) + "\n"
    )
    print(json.dumps(manifest, indent=1, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
