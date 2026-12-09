#!/usr/bin/env python3
"""Rebuild and publish the debug app for the current main HEAD."""

from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path
from typing import Callable, Iterator

ROOT = Path(__file__).resolve().parents[2]
PUBLISH = ROOT / "build" / "package-main"
LOG = ROOT / "build" / "package-main.log"
MANIFEST = "asset-manifest.json"
READER_VERIFY = ROOT / "tools" / "verify" / "reader_verify.py"


class SyncError(RuntimeError):
    pass


def timestamp() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def git(root: Path, *arguments: str) -> str:
    result = subprocess.run(
        ["git", *arguments], cwd=root, capture_output=True, text=True
    )
    if result.returncode != 0:
        raise SyncError(
            f"git {' '.join(arguments)} failed: {(result.stderr or result.stdout).strip()[-400:]}"
        )
    return result.stdout.strip()


def stage_path(publish: Path) -> Path:
    return publish.parent / f"{publish.name}-stage-{uuid.uuid4().hex[:12]}"


def backup_path(publish: Path) -> Path:
    return publish.parent / f"{publish.name}-previous"


def published_head(publish: Path) -> str | None:
    try:
        manifest = json.loads((publish / MANIFEST).read_text())
        bundle = Path(manifest["app"]["path"]).resolve()
        if publish.resolve() not in bundle.parents:
            return None
        executable = bundle / manifest["app"]["executable"]
        if not executable.is_file():
            return None
        if sha256(executable) != manifest["app"]["sha256"]:
            return None
        return manifest["gitHead"]
    except (OSError, ValueError, KeyError, TypeError):
        return None


def recover(publish: Path) -> list[str]:
    actions: list[str] = []
    backup = backup_path(publish)
    if backup.exists():
        if publish.exists():
            shutil.rmtree(backup)
            actions.append("discarded-previous")
        else:
            os.replace(backup, publish)
            actions.append("restored-previous")
    for stale in publish.parent.glob(f"{publish.name}-stage-*"):
        shutil.rmtree(stale, ignore_errors=True)
        actions.append(f"removed-{stale.name}")
    return actions


def relocate(stage: Path, publish: Path) -> dict:
    manifest_path = stage / MANIFEST
    try:
        manifest = json.loads(manifest_path.read_text())
        bundle = Path(manifest["app"]["path"]).resolve()
        relative = bundle.relative_to(stage.resolve())
    except (OSError, ValueError, KeyError) as error:
        raise SyncError(f"{manifest_path} does not describe {stage}: {error}") from error
    if not (stage / relative).is_dir():
        raise SyncError(f"the bundle recorded in {manifest_path} is missing")
    manifest["app"]["path"] = str(publish / relative)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n")
    return manifest


def swap(stage: Path, publish: Path) -> None:
    backup = backup_path(publish)
    if backup.exists():
        shutil.rmtree(backup)
    if publish.exists():
        os.replace(publish, backup)
    os.replace(stage, publish)
    shutil.rmtree(backup, ignore_errors=True)


def build_package(stage: Path, timeout: float) -> None:
    command = [
        sys.executable,
        str(READER_VERIFY),
        "package",
        "--out",
        str(stage),
        "--timeout",
        str(timeout),
    ]
    try:
        result = subprocess.run(
            command, cwd=ROOT, capture_output=True, text=True, timeout=timeout + 120
        )
    except subprocess.TimeoutExpired as error:
        raise SyncError(f"package exceeded {error.timeout:g}s") from error
    if result.returncode != 0:
        raise SyncError(
            f"package exited {result.returncode}: "
            f"{(result.stderr or result.stdout).strip()[-1200:]}"
        )


def sync(
    root: Path,
    publish: Path,
    target_branch: str,
    attempts: int,
    timeout: float,
    build: Callable[[Path, float], None] = build_package,
) -> dict:
    recovered = recover(publish)
    published = published_head(publish)
    builds = 0
    while True:
        branch = git(root, "branch", "--show-current")
        head = git(root, "rev-parse", "HEAD")
        status = {
            "at": timestamp(),
            "branch": branch,
            "head": head,
            "recovered": recovered,
            "builds": builds,
        }
        if branch != target_branch:
            return {
                **status,
                "status": "skipped",
                "reason": f"{branch or 'detached HEAD'} is not {target_branch}",
            }
        if published == head:
            return {**status, "status": "unchanged"}
        if builds >= attempts:
            return {
                **status,
                "status": "superseded",
                "reason": f"HEAD moved during {builds} builds",
            }
        stage = stage_path(publish)
        builds += 1
        try:
            build(stage, timeout)
            manifest = relocate(stage, publish)
            if manifest.get("gitHead") != head or git(root, "rev-parse", "HEAD") != head:
                continue
            swap(stage, publish)
            return {
                **status,
                "status": "built",
                "builds": builds,
                "previous": published,
                "bundle": manifest["app"]["path"],
                "bytes": manifest["app"]["bytes"],
            }
        finally:
            if stage.exists():
                shutil.rmtree(stage, ignore_errors=True)


@contextlib.contextmanager
def publish_lock(publish: Path) -> Iterator[None]:
    publish.parent.mkdir(parents=True, exist_ok=True)
    with (publish.parent / f"{publish.name}.lock").open("w") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def detach(arguments: list[str], log: Path) -> None:
    log.parent.mkdir(parents=True, exist_ok=True)
    with log.open("a") as handle:
        subprocess.Popen(
            [sys.executable, str(Path(__file__).resolve()), *arguments],
            cwd=ROOT,
            stdin=subprocess.DEVNULL,
            stdout=handle,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )


def main(argv: list[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--branch", default="main", help="branch that triggers a rebuild")
    parser.add_argument("--trigger", default="manual", help="name recorded in the status")
    parser.add_argument(
        "--attempts", type=int, default=3, help="builds allowed while HEAD keeps moving"
    )
    parser.add_argument("--timeout", type=float, default=600.0, help="seconds per package build")
    parser.add_argument("--detach", action="store_true", help="run in the background and return")
    args = parser.parse_args(arguments)

    if args.detach:
        detach([argument for argument in arguments if argument != "--detach"], LOG)
        return 0

    try:
        with publish_lock(PUBLISH):
            status = sync(ROOT, PUBLISH, args.branch, max(1, args.attempts), args.timeout)
    except (SyncError, OSError) as error:
        status = {"status": "failed", "at": timestamp(), "error": str(error)}
    status["trigger"] = args.trigger
    print(json.dumps(status), flush=True)
    return 0 if status["status"] in ("built", "unchanged", "skipped") else 1


if __name__ == "__main__":
    sys.exit(main())
