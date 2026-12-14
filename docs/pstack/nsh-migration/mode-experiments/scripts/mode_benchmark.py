#!/usr/bin/env python3
"""Alternate packaged NSH mode launch and RSS measurements.

Uses real .app processes and their native Accessibility Tree. No DOM, MyGo
socket, or protocol mock is involved. Scratch data directories are deleted
between launches so each run starts empty.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

ROOT = Path("/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/mode-probes")
MODES = {
    "mixed": {
        "app": ROOT / "mixed/.nsh/out/MaxModeMixed.app",
        "name": "MaxModeMixed",
        "data": ROOT / "mixed/.runtime/data",
        "text": "Max mode probe",
    },
    "rust": {
        "app": ROOT / "rust/.nsh/out/MaxModeRust.app",
        "name": "MaxModeRust",
        "data": ROOT / "rust/.runtime/data",
        "text": "Max mode probe / Rust",
    },
}


def command(args: list[str], check: bool = True) -> dict:
    completed = subprocess.run(args, capture_output=True, text=True)
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError:
        payload = {"raw": completed.stdout, "stderr": completed.stderr}
    if check and (completed.returncode or not payload.get("ok", False)):
        raise RuntimeError(f"{args}: {payload}")
    return payload.get("data", payload)


def names(value) -> list[str]:
    if isinstance(value, dict):
        if "name" in value:
            yield_name = str(value["name"])
            yield yield_name
        for child in value.values():
            yield from names(child)
    elif isinstance(value, list):
        for child in value:
            yield from names(child)


def close(app: str) -> None:
    subprocess.run(["agent-desktop", "close-app", app], capture_output=True, text=True)


def snapshot(app: str) -> list[str]:
    data = command(["agent-desktop", "snapshot", "--app", app, "--compact"])
    return list(names(data))


def measure(mode: str, sample: int) -> dict:
    cfg = MODES[mode]
    close(cfg["name"])
    if cfg["data"].exists():
        shutil.rmtree(cfg["data"])
    cfg["data"].mkdir(parents=True)
    initial_empty = not any(cfg["data"].iterdir())
    started = time.perf_counter()
    subprocess.run(["open", "-n", str(cfg["app"])], check=True, capture_output=True)
    ready = False
    deadline = started + 45
    while time.perf_counter() < deadline:
        try:
            if cfg["text"] in snapshot(cfg["name"]):
                ready = True
                break
        except RuntimeError:
            pass
        time.sleep(0.05)
    elapsed = time.perf_counter() - started
    if not ready:
        raise RuntimeError(f"{mode} did not show {cfg['text']!r} within 45 seconds")
    windows = command(["agent-desktop", "list-windows", "--app", cfg["name"]])
    window = windows[0]
    pid = window["pid"]
    rss_ready = int(subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)], text=True).strip())
    cpu_ready = subprocess.check_output(["ps", "-o", "time=", "-p", str(pid)], text=True).strip()
    time.sleep(1.0)
    rss_idle = int(subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)], text=True).strip())
    close(cfg["name"])
    return {
        "mode": mode,
        "sample": sample,
        "seconds": round(elapsed, 6),
        "rssReadyKiB": rss_ready,
        "rssIdleOneSecondKiB": rss_idle,
        "cpuTimeAtReady": cpu_ready,
        "pid": pid,
        "window": window,
        "emptyDataDirAtStart": initial_empty,
        "workConfirmed": cfg["text"],
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--samples", type=int, default=5)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.samples < 5:
        raise SystemExit("--samples must be at least 5")
    started = subprocess.check_output(["uptime"], text=True).strip()
    rows = []
    try:
        for sample in range(1, args.samples + 1):
            for mode in ("mixed", "rust"):
                row = measure(mode, sample)
                rows.append(row)
                print(json.dumps(row), flush=True)
    finally:
        for cfg in MODES.values():
            close(cfg["name"])
    ended = subprocess.check_output(["uptime"], text=True).strip()
    result = {
        "samplesPerMode": args.samples,
        "uptimeBefore": started,
        "uptimeAfter": ended,
        "cores": int(subprocess.check_output(["sysctl", "-n", "hw.ncpu"], text=True).strip()),
        "rows": rows,
        "errors": [],
        "packages": {
            mode: {
                "app": str(cfg["app"]),
                "bytes": sum(p.stat().st_size for p in cfg["app"].rglob("*") if p.is_file()),
            }
            for mode, cfg in MODES.items()
        },
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({"out": str(args.out), "samples": len(rows)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
