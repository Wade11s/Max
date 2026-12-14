#!/usr/bin/env python3
"""Drive final packaged mode probes through native Accessibility actions."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import subprocess
import time

ROOT = Path("/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/mode-probes")
MODES = {
    "mixed": {
        "app": ROOT / "mixed/.nsh/out/MaxModeMixed.app",
        "name": "MaxModeMixed",
        "ready": "Max mode probe",
        "probes": [
            ("Run storage probe", "storage", "Storage probe ok"),
            ("Run HTML extraction", "html", "HTML extraction ok"),
            ("Run PDF extraction", "pdf", "PDF extraction ok"),
            ("Run subprocess probe", "stream", "Subprocess probe ok"),
            ("Fail subprocess probe", "failure", "Subprocess failure probe ok"),
            ("Cancel subprocess probe", "cancel", "Subprocess cancel probe ok"),
        ],
    },
    "rust": {
        "app": ROOT / "rust/.nsh/out/MaxModeRust.app",
        "name": "MaxModeRust",
        "ready": "Max mode probe / Rust",
        "probes": [
            ("Storage", "storage", "Probe storage: ok"),
            ("HTML", "html", "Probe html: ok"),
            ("PDF", "pdf", "Probe pdf: ok"),
            ("Process", "process", "Probe process: ok"),
        ],
    },
}


def call(args: list[str], allow_fail: bool = False) -> dict:
    completed = subprocess.run(["agent-desktop", *args], capture_output=True, text=True)
    try:
        payload = json.loads(completed.stdout)
    except json.JSONDecodeError:
        payload = {"raw": completed.stdout, "stderr": completed.stderr}
    if not allow_fail and (completed.returncode or not payload.get("ok", False)):
        raise RuntimeError(f"{args}: {payload}")
    return payload.get("data", payload)


def names(value):
    if isinstance(value, dict):
        if "name" in value:
            yield str(value["name"])
        for child in value.values():
            yield from names(child)
    elif isinstance(value, list):
        for child in value:
            yield from names(child)


def snapshot(app: str, out: Path) -> list[str]:
    data = call(["snapshot", "--app", app, "--compact"])
    out.write_text(json.dumps(data, indent=2) + "\n")
    return list(names(data))


def wait_for(app: str, expected: str, out: Path, timeout: float = 30) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if any(expected in name for name in snapshot(app, out)):
                return True
        except RuntimeError:
            pass
        time.sleep(0.25)
    return False


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=sorted(MODES))
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    cfg = MODES[args.mode]
    app = cfg["name"]
    args.out.mkdir(parents=True, exist_ok=True)
    results = []
    subprocess.run(["open", "-n", str(cfg["app"])], check=True, capture_output=True)
    try:
        if not wait_for(app, cfg["ready"], args.out / "ready.json"):
            raise RuntimeError(f"{app} did not become ready")
        for name, label, expected in cfg["probes"]:
            found = call(["find", "--app", app, "--role", "button", "--name", name, "--exact", "--first"])
            ref = found.get("match", {}).get("ref_id")
            if not ref:
                raise RuntimeError(f"no button ref for {name}: {found}")
            action = call(["click", ref])
            ok = wait_for(app, expected, args.out / f"{label}.json")
            result = {"name": name, "ok": ok, "action": action}
            if not ok:
                results.append(result)
                raise RuntimeError(f"{expected} was not observed")
            windows = call(["list-windows", "--app", app])
            screenshot = args.out / f"{label}.png"
            capture = call(["screenshot", "--app", app, "--window-id", windows[0]["id"], str(screenshot)], allow_fail=True)
            result["screenshot"] = str(screenshot) if screenshot.exists() else None
            result["capture"] = capture
            results.append(result)
    finally:
        close = subprocess.run(["agent-desktop", "close-app", app], capture_output=True, text=True)
        (args.out / "cleanup.json").write_text(close.stdout + close.stderr)
        (args.out / "results.json").write_text(json.dumps(results, indent=2) + "\n")
    print(json.dumps({"mode": args.mode, "ok": all(row["ok"] for row in results), "results": results}, indent=2))
    return 0 if all(row["ok"] for row in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
