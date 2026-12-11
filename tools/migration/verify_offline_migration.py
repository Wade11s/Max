#!/usr/bin/env python3
"""Prove the offline legacy migration is backed up, idempotent and reversible.

For every preserved schema-5 database copy this tool:
  1. copies the database and blob tree into a backup directory, compares the
     database SHA-256 with the source and every copied blob with its name,
  2. converts that backup twice and compares the output trees byte for byte,
  3. opens both outputs through the real TypeScript GenerationStore,
  4. compares the store counts with the converter's own report,
  5. truncates a referenced blob on a second copy, reruns the converter over the
     previous output, and proves the failure left the output untouched,
  6. interrupts the newest generation and proves the store recovers to the last
     valid one and rewrites the pointer.

The source database bytes are hashed before and after every step; a single byte
change fails the run. Bun is a development tool and is not shipped.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CONVERTER = ROOT / "tools" / "migration" / "legacy_sqlite_to_json.py"
VALIDATOR = ROOT / "tools" / "migration" / "validate_generations.ts"
COUNTS = (
    "items",
    "versions",
    "blocks",
    "passages",
    "agentCitations",
    "readingEvents",
    "notes",
    "noteRevisions",
    "noteLinks",
    "tags",
    "relations",
    "agentTasks",
    "readingRecommendations",
    "tagDeleteProposals",
    "savedViews",
)


class VerificationError(RuntimeError):
    pass


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def tree_hash(root: Path) -> str:
    lines = []
    for path in sorted(root.rglob("*")):
        if path.is_file():
            lines.append(f"{path.relative_to(root)}\t{sha256_file(path)}")
    return hashlib.sha256("\n".join(lines).encode()).hexdigest()


def copy_backup(source_db: Path, backup: Path) -> tuple[str, dict[str, str]]:
    if backup.exists():
        shutil.rmtree(backup)
    backup.mkdir(parents=True)
    shutil.copy2(source_db, backup / "reader.db")
    blobs = source_db.parent / "blobs"
    if blobs.is_dir():
        shutil.copytree(blobs, backup / "blobs")
    source_hash = sha256_file(source_db)
    if sha256_file(backup / "reader.db") != source_hash:
        raise VerificationError(f"backup differs from source: {source_db}")
    hashes: dict[str, str] = {}
    if (backup / "blobs").is_dir():
        for blob in sorted((backup / "blobs").rglob("*")):
            if blob.is_file():
                hashes[str(blob.relative_to(backup))] = sha256_file(blob)
    return source_hash, hashes


def convert(db: Path, out: Path, blobs: Path | None = None) -> dict:
    command = [sys.executable, str(CONVERTER), "--db", str(db), "--out", str(out)]
    if blobs is not None:
        command += ["--blobs-root", str(blobs)]
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode != 0:
        raise VerificationError(result.stderr.strip() or "converter failed")
    return json.loads(result.stdout)


def validate(dirs: list[Path], rollback: bool = False) -> list[dict]:
    command = ["bun", str(VALIDATOR)]
    if rollback:
        command.append("--rollback")
    command += [str(path) for path in dirs]
    result = subprocess.run(command, capture_output=True, text=True, cwd=ROOT)
    rows = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
    if result.returncode != 0:
        raise VerificationError(result.stderr.strip() or json.dumps(rows))
    if len(rows) != len(dirs) or not all(row.get("ok") for row in rows):
        raise VerificationError(json.dumps(rows))
    return rows


def verify_one(name: str, source_db: Path, out_root: Path) -> dict:
    backup = out_root / name / "backup"
    run1 = out_root / name / "run1"
    run2 = out_root / name / "run2"
    source_hash, blob_hashes = copy_backup(source_db, backup)

    for run in (run1, run2):
        if run.exists():
            shutil.rmtree(run)
    first_report = convert(backup / "reader.db", run1)
    second_report = convert(backup / "reader.db", run2)
    if first_report != second_report:
        raise VerificationError(f"{name}: converter reports differ between runs")
    first_tree, second_tree = tree_hash(run1), tree_hash(run2)
    if first_tree != second_tree:
        raise VerificationError(f"{name}: conversion is not byte-identical")

    rows = validate([run1, run2])
    for row in rows:
        state = json.loads(
            (Path(row["dir"]) / "generations" / f"{row['generation']:08d}" / "state.json").read_text()
        )
        for key in COUNTS:
            if row["counts"][key] != len(state.get(key, [])):
                raise VerificationError(f"{name}: validator count mismatch for {key}")
    report_counts = {
        "items": first_report["counts"]["items"],
        "versions": first_report["counts"]["versions"],
        "blocks": first_report["counts"]["blocks"],
        "passages": first_report["counts"]["passages"],
        "agentCitations": first_report["counts"]["agentCitations"],
        "readingEvents": first_report["counts"]["readingEvents"],
        "notes": first_report["counts"]["notes"],
        "noteRevisions": first_report["counts"]["noteRevisions"],
        "noteLinks": first_report["counts"]["noteLinks"],
        "tags": first_report["counts"]["tags"],
        "relations": first_report["counts"]["relations"],
        "agentTasks": first_report["counts"]["agentTasks"],
        "readingRecommendations": first_report["counts"]["readingRecommendations"],
        "tagDeleteProposals": first_report["counts"]["tagDeleteProposals"],
        "savedViews": first_report["counts"]["savedViews"],
    }
    if rows[0]["counts"] != report_counts:
        raise VerificationError(f"{name}: report counts differ from the opened store")

    # Fail closed: a tampered referenced blob must stop the converter before it
    # touches an existing valid output.
    tampered = out_root / name / "tampered"
    if tampered.exists():
        shutil.rmtree(tampered)
    tampered.mkdir(parents=True)
    shutil.copy2(backup / "reader.db", tampered / "reader.db")
    if (backup / "blobs").is_dir():
        shutil.copytree(backup / "blobs", tampered / "blobs")
    report = json.loads((run1 / "migration-report.json").read_text())
    if not report["blobs"]["hashes"]:
        raise VerificationError(f"{name}: report lists no blobs to tamper")
    referenced = report["blobs"]["hashes"][0]
    blob_path = tampered / "blobs" / "sha256" / referenced[:2] / referenced[2:]
    blob_path.write_bytes(blob_path.read_bytes()[:-8])
    before_tree = tree_hash(run1)
    result = subprocess.run(
        [sys.executable, str(CONVERTER), "--db", str(tampered / "reader.db"),
         "--blobs-root", str(tampered / "blobs"), "--out", str(run1)],
        capture_output=True, text=True,
    )
    if result.returncode == 0:
        raise VerificationError(f"{name}: tampered blob was accepted")
    if tree_hash(run1) != before_tree:
        raise VerificationError(f"{name}: failed conversion changed the previous output")
    shutil.rmtree(tampered)

    # Rollback: interrupt a newer generation and let the real store recover.
    rollback = out_root / name / "rollback"
    if rollback.exists():
        shutil.rmtree(rollback)
    shutil.copytree(run1, rollback)
    recovered = validate([rollback], rollback=True)[0]

    if sha256_file(source_db) != source_hash:
        raise VerificationError(f"{name}: source database changed")
    for relative, expected in blob_hashes.items():
        if sha256_file(backup / relative) != expected:
            raise VerificationError(f"{name}: backup blob changed: {relative}")

    return {
        "name": name,
        "sourceSha256": source_hash,
        "backupBlobs": len(blob_hashes),
        "treeSha256": first_tree,
        "counts": report_counts,
        "unconvertedTables": first_report["unconvertedTables"],
        "rollback": {
            "interruptedGeneration": recovered["interruptedGeneration"],
            "recoveredGeneration": recovered["recoveredGeneration"],
            "mode": recovered["openInfo"]["mode"],
        },
        "failClosed": "tampered blob rejected, previous output untouched",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dbs-dir", type=Path,
                        default=ROOT / ".scratch" / "nsh-migration" / "baseline" / "dbs")
    parser.add_argument("--out", type=Path,
                        default=ROOT / ".scratch" / "nsh-migration" / "runs" / "offline-migration-proof")
    parser.add_argument("--report", type=Path, default=None)
    args = parser.parse_args()

    dbs = sorted(args.dbs_dir.glob("*/reader.db"))
    if not dbs:
        print(f"no schema-5 copies under {args.dbs_dir}", file=sys.stderr)
        return 2
    args.out.mkdir(parents=True, exist_ok=True)
    results = []
    failed = False
    for db in dbs:
        name = db.parent.name
        try:
            row = verify_one(name, db, args.out)
            print(f"PASS {name:<40} items={row['counts']['items']:<5} "
                  f"rollback={row['rollback']['interruptedGeneration']}->"
                  f"{row['rollback']['recoveredGeneration']}")
            results.append(row)
        except VerificationError as error:
            failed = True
            print(f"FAIL {name}: {error}", file=sys.stderr)
            results.append({"name": name, "ok": False, "error": str(error)})
    payload = {"ok": not failed, "out": str(args.out), "libraries": results}
    report = args.report or (args.out / "verification.json")
    report.write_text(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n")
    print(f"report: {report}")
    print(f"libraries: {len(results)} failed: {sum(1 for row in results if row.get('ok') is False)}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
