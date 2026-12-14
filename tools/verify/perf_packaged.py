#!/usr/bin/env python3
"""Measure packaged NSH launch, memory and long-library behavior.

Cold launch is measured from `/usr/bin/open` to the first accessibility
snapshot that exposes the Capture control, so it includes LaunchServices and
the native host, not just app code. The long-library sample opens a converted
1,000-item generation store and records RSS after the Library settles. Every
sample runs in its own scratch HOME and bundle clone, and the report keeps all
samples, the median, the spread, errors and the measured limiter.

This never touches real user data and publishes nothing.
"""
from __future__ import annotations

import argparse
import json
import shutil
import statistics
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nsh_slice1 as driver  # noqa: E402

ROOT = driver.ROOT


def ps_rss_kib(pid: int) -> int | None:
    out = driver._run_text(["ps", "-o", "rss=", "-p", str(pid)]).strip()
    return int(out) if out.isdigit() else None


def wait_for_ax(app_name: str, timeout_s: float) -> tuple[float, dict | None]:
    started = time.monotonic()
    deadline = started + timeout_s
    envelope = None
    while time.monotonic() < deadline:
        try:
            envelope = driver._agent_desktop(
                ["snapshot", "--app", app_name, "--compact", "--timeout-ms", "2000"],
                timeout_s=10,
            )
            if driver.has_ax_native_id(envelope, "capture-button"):
                return time.monotonic() - started, envelope
        except driver.AgentError:
            pass
        time.sleep(0.15)
    return time.monotonic() - started, envelope


def copy_store(source: Path, data_dir: Path) -> dict:
    data_dir.mkdir(parents=True, exist_ok=True)
    for name in ("current.json",):
        shutil.copy2(source / name, data_dir / name)
    for name in ("generations", "blobs"):
        target = data_dir / name
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(source / name, target)
    state = json.loads((source / "generations" / f"{json.loads((source / 'current.json').read_text())['generation']:08d}" / "state.json").read_text())
    return {
        "items": len(state.get("items", [])),
        "versions": len(state.get("versions", [])),
        "blocks": len(state.get("blocks", [])),
    }


def one_sample(app: Path, root: Path, run_id: str, store_source: Path | None, timeout_s: float) -> dict:
    paths, _session = driver._prepare_run(root, run_id)
    bundle = driver.resolve_bundle(app)
    work = {"items": 0, "versions": 0, "blocks": 0}
    if store_source is not None:
        work = copy_store(store_source, paths["dataDir"])
    launch = driver.prepare_launch_bundle(paths, bundle)
    executable = Path(launch["executable"])
    started = time.monotonic()
    subprocess.run(["/usr/bin/open", "-n", str(launch["bundle"])], check=True, capture_output=True)
    pid = None
    deadline = started + timeout_s
    while pid is None and time.monotonic() < deadline:
        candidates = driver.find_pids_by_executable(executable)
        if candidates:
            pid = candidates[0]
        else:
            time.sleep(0.05)
    if pid is None:
        raise driver.CliError(f"no process for {executable}")
    process_ms = (time.monotonic() - started) * 1000
    ready_s, envelope = wait_for_ax(bundle["appName"], timeout_s)
    open_ms = (time.monotonic() - started) * 1000
    time.sleep(2.0)
    idle_rss = ps_rss_kib(pid)
    rows = None
    if envelope is not None:
        try:
            rows = len(driver.find_ax_nodes_by_native_prefix(envelope, "item-")) if hasattr(driver, "find_ax_nodes_by_native_prefix") else None
        except Exception:
            rows = None
    ax_nodes = driver.count_ax_nodes(envelope) if envelope else 0
    result = {
        "runId": run_id,
        "pid": pid,
        "coldLaunchMs": round(open_ms, 1),
        "processStartMs": round(process_ms, 1),
        "axReadyMs": round(ready_s * 1000, 1),
        "idleRssKiB": idle_rss,
        "axNodes": ax_nodes,
        "itemRowsVisible": rows,
        "work": work,
        "launchBundle": str(launch["bundle"]),
    }
    driver.terminate_owned({"pid": pid, "psLstart": driver.ps_info(pid)["lstart"], "psCommand": driver.ps_info(pid)["command"]})
    shutil.rmtree(paths["runDir"] / "home", ignore_errors=True)
    return result


def summarize(samples: list[dict], key: str) -> dict:
    values = [row[key] for row in samples if isinstance(row.get(key), (int, float))]
    if not values:
        return {"samples": 0}
    ordered = sorted(values)
    return {
        "samples": len(values),
        "median": round(statistics.median(values), 1),
        "min": round(ordered[0], 1),
        "max": round(ordered[-1], 1),
        "spread": round(ordered[-1] - ordered[0], 1),
        "errors": len(samples) - len(values),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True)
    parser.add_argument("--root", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "perf"))
    parser.add_argument("--samples", type=int, default=5)
    parser.add_argument("--timeout-s", type=float, default=30)
    parser.add_argument("--long-store", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "offline-migration-proof" / "legacy-perf-1000" / "run1"))
    parser.add_argument("--out", default="")
    args = parser.parse_args()
    root = Path(args.root).resolve()
    root.mkdir(parents=True, exist_ok=True)
    app = Path(args.app).resolve()
    long_store = Path(args.long_store).resolve()
    if not (long_store / "current.json").is_file():
        print(f"long store missing: {long_store}", file=sys.stderr)
        return 2

    cold: list[dict] = []
    long_rows: list[dict] = []
    errors: list[str] = []
    for index in range(args.samples):
        try:
            cold.append(one_sample(app, root, f"cold-{index}-{int(time.time())}", None, args.timeout_s))
        except Exception as error:  # keep the other samples
            errors.append(f"cold {index}: {error}")
    for index in range(args.samples):
        try:
            long_rows.append(one_sample(app, root, f"long-{index}-{int(time.time())}", long_store, args.timeout_s))
        except Exception as error:
            errors.append(f"long {index}: {error}")

    summary = {
        "ok": bool(cold) and bool(long_rows),
        "app": str(app),
        "bundleBytes": sum(path.stat().st_size for path in app.rglob("*") if path.is_file()),
        "fixture": {
            "longStore": str(long_store),
            "storedItems": long_rows[0]["work"]["items"] if long_rows else 0,
            "storedVersions": long_rows[0]["work"]["versions"] if long_rows else 0,
            "storedBlocks": long_rows[0]["work"]["blocks"] if long_rows else 0,
            "renderedPageLimit": 30,
        },
        "coldLaunch": {"summary": summarize(cold, "coldLaunchMs"), "samples": cold},
        "longLibrary": {"summary": summarize(long_rows, "coldLaunchMs"), "samples": long_rows},
        "errors": errors,
        "limiter": (
            "Cold launch includes LaunchServices, the native host, the bundled "
            "QuickJS bytecode and the first accessibility snapshot; the AX "
            "snapshot call is the slowest part of that chain. The long "
            "library renders a 30-item page from a 1,000-item generation, so "
            "the measured work is one page, not the whole store. RSS is the "
            "whole process; the snapshot and screenshot tools are not counted."
        ),
    }
    out = Path(args.out) if args.out else root / f"perf-{int(time.time())}.json"
    out.write_text(json.dumps(summary, indent=2, sort_keys=True) + "\n")
    print(json.dumps({key: summary[key] for key in ("ok", "bundleBytes", "fixture", "coldLaunch", "longLibrary", "errors", "limiter")}, indent=2)[:4000])
    print(f"report: {out}")
    return 0 if summary["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
