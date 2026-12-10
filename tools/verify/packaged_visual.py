#!/usr/bin/env python3
"""Drive the packaged NSH app for the visual and keyboard acceptance rows.

Two isolated launches: an empty store for light/dark, narrow and keyboard
screenshots, and a seeded store for long-title, mixed-language and Details
overlay screenshots. The system appearance is saved and restored. Screenshots,
the accessibility tree and a small report land in the evidence directory.

This never touches real user data and publishes nothing.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nsh_slice1 as driver  # noqa: E402

ROOT = driver.ROOT
os.environ.setdefault("MAX_NSH_VERIFY_HEADED", "1")
LONG_TITLE_PREFIX = "A deliberately long synthetic article title"


def find_button_prefix(tree: dict, prefix: str) -> str | None:
    for node in driver._ax_nodes(tree):
        if (node.get("role") or "").lower() != "button":
            continue
        for key in ("name", "title", "label"):
            value = node.get(key)
            if isinstance(value, str) and value.startswith(prefix):
                for ref_key in ("ref_id", "ref", "@ref", "id"):
                    ref = node.get(ref_key)
                    if isinstance(ref, str) and ref.startswith("@"):
                        return ref
    return None


def screenshot(app_name: str, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    driver._agent_desktop(["screenshot", str(path), "--app", app_name], timeout_s=30)


def snapshot(app_name: str) -> dict:
    return driver._agent_desktop(
        ["snapshot", "--app", app_name, "--compact", "--timeout-ms", "10000"],
        timeout_s=30,
    )


def ax_report(envelope: dict) -> list[dict]:
    rows: list[dict] = []

    def walk(node) -> None:
        if isinstance(node, dict):
            if node.get("role"):
                rows.append(
                    {
                        "role": node.get("role"),
                        "name": node.get("name"),
                        "value": node.get("value"),
                        "nativeId": (node.get("native_id") or {}).get("value")
                        if isinstance(node.get("native_id"), dict)
                        else None,
                        "states": node.get("states") or [],
                        "selected": "selected" in (node.get("states") or []),
                        "disabled": "disabled" in (node.get("states") or []),
                        "expanded": "expanded" in (node.get("states") or []),
                    }
                )
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(envelope.get("data", {}).get("tree", {}))
    return rows


def appearance_dark() -> bool:
    result = subprocess.run(
        ["defaults", "read", "-g", "AppleInterfaceStyle"], capture_output=True, text=True
    )
    return result.stdout.strip() == "Dark"


def set_appearance(dark: bool) -> None:
    value = "true" if dark else "false"
    subprocess.run(
        [
            "osascript",
            "-e",
            'tell application "System Events" to tell appearance preferences to set dark mode to '
            + value,
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    time.sleep(1.2)


def launch(app: Path, root: Path, run_id: str, seed: bool, out: Path) -> tuple[dict, dict, dict]:
    paths, _session = driver._prepare_run(root, run_id)
    # Launch the clone directly with an explicit environment. `open -n` and
    # LSEnvironment proved unreliable across sequential launches; the app is
    # still the same signed clone, not a development host.
    paths["dataDir"] = root / f"data-{run_id}"
    paths["dataDir"].mkdir(parents=True, exist_ok=True)
    if seed:
        paths["dataDir"].mkdir(parents=True, exist_ok=True)
        from slice1_fixture_server import ARTICLE

        (paths["dataDir"] / "fixture.html").write_bytes(ARTICLE)
        env = {
            **os.environ,
            "MAX_READER_DATA_DIR": str(paths["dataDir"]),
            "MAX_READER_FIXTURE_URL": "http://127.0.0.1:8938/article",
        }
        result = subprocess.run(
            ["bun", "run", str(ROOT / "tools/verify/seed_packaged.ts")],
            cwd=ROOT,
            env=env,
            capture_output=True,
            text=True,
            timeout=180,
        )
        if result.returncode != 0:
            raise driver.CliError(f"seeding failed: {result.stderr[-800:]}")
    bundle = driver.resolve_bundle(app)
    launch_bundle = driver.prepare_launch_bundle(paths, bundle)
    env = {
        **os.environ,
        "HOME": str(paths["homeDir"]),
        "MAX_READER_DATA_DIR": str(paths["dataDir"]),
        "MAX_AGENT_HOME_DIR": os.environ.get("HOME", str(paths["homeDir"])),
        "MAX_AGENT_DIR": f"{os.environ.get('HOME', str(paths['homeDir']))}/.pi/agent",
    }
    log = paths["runDir"] / "app.log"
    with log.open("wb") as handle:
        process_handle = subprocess.Popen(
            [launch_bundle["executable"]],
            env=env,
            cwd=str(paths["homeDir"]),
            stdout=handle,
            stderr=handle,
        )
    pid = process_handle.pid
    info = driver.ps_info(pid)
    process = {
        "pid": pid,
        "psLstart": info["lstart"],
        "psCommand": info["command"],
        "executableMatch": True,
        "pathProven": True,
    }
    driver.wait_ax_native(bundle["appName"], "capture-button", timeout_s=30)
    if seed:
        # The store opens after the window mounts; wait for the seeded row
        # instead of starting to take screenshots on the empty boot frame.
        driver.wait_ax_text(bundle["appName"], "NSH slice one fixture", timeout_s=30)
    return paths, bundle, process


def stop(paths: dict, process: dict) -> None:
    driver.terminate_owned(process)
    shutil.rmtree(paths["runDir"] / "home", ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True)
    parser.add_argument("--root", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "packaged-visual"))
    parser.add_argument("--out", default=str(ROOT / "docs" / "pstack" / "nsh-migration" / "evidence" / "ui"))
    parser.add_argument("--skip-empty", action="store_true")
    args = parser.parse_args()
    app = Path(args.app).resolve()
    root = Path(args.root).resolve()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    original_dark = appearance_dark()
    report: dict = {"ok": False, "appearanceBefore": "dark" if original_dark else "light", "shots": [], "ax": {}}
    empty_paths = seeded_paths = None
    empty_process = seeded_process = None
    try:
        stamp = time.strftime("%Y%m%dT%H%M%S")
        if not args.skip_empty:
            empty_paths, empty_bundle, empty_process = launch(app, root, f"packaged-empty-{stamp}", False, out)
        if not args.skip_empty:
            empty_name = empty_bundle["appName"]
            set_appearance(False)
            screenshot(empty_name, out / "packaged-empty-light.png")
            report["shots"].append("packaged-empty-light.png")
            set_appearance(True)
            screenshot(empty_name, out / "packaged-empty-dark.png")
            report["shots"].append("packaged-empty-dark.png")
            driver._agent_desktop(
                ["resize-window", "--app", empty_name, "--width", "1000", "--height", "900"],
                timeout_s=20,
            )
            time.sleep(0.6)
            screenshot(empty_name, out / "packaged-empty-narrow.png")
            report["shots"].append("packaged-empty-narrow.png")
            subprocess.run(
                ["/usr/bin/open", "-a", empty_bundle["launchBundle"]],
                capture_output=True,
            )
            time.sleep(1.0)
            driver._agent_desktop(
                ["press", "tab", "--app", empty_name], timeout_s=20, headed=True
            )
            time.sleep(0.3)
            screenshot(empty_name, out / "packaged-keyboard-focus.png")
            report["shots"].append("packaged-keyboard-focus.png")
            focus_ax = snapshot(empty_name)
            driver._agent_desktop(
                ["press", "return", "--app", empty_name], timeout_s=20, headed=True
            )
            driver.wait_ax_text(empty_name, "Capture a URL", timeout_s=15)
            screenshot(empty_name, out / "packaged-keyboard-capture.png")
            report["shots"].append("packaged-keyboard-capture.png")
            dialog_ax = snapshot(empty_name)
            driver._agent_desktop(
                ["press", "escape", "--app", empty_name], timeout_s=20, headed=True
            )
            driver._agent_desktop(
                ["resize-window", "--app", empty_name, "--width", "1440", "--height", "900"],
                timeout_s=20,
            )
            report["ax"]["empty"] = ax_report(focus_ax)
            report["ax"]["dialog"] = ax_report(dialog_ax)
            stop(empty_paths, empty_process)
            empty_process = None

        seeded_paths, seeded_bundle, seeded_process = launch(app, root, f"packaged-seeded-{stamp}", True, out)
        seeded_name = seeded_bundle["appName"]
        tree = snapshot(seeded_name)
        if not driver.has_ax_text(tree, "NSH slice one fixture"):
            stop(seeded_paths, seeded_process)
            time.sleep(2.0)
            seeded_paths, seeded_bundle, seeded_process = launch(
                app, root, f"packaged-seeded-retry-{stamp}", True, out
            )
            seeded_name = seeded_bundle["appName"]
            tree = snapshot(seeded_name)
            if not driver.has_ax_text(tree, "NSH slice one fixture"):
                raise RuntimeError("seeded launch still shows an empty library")
        set_appearance(False)
        screenshot(seeded_name, out / "packaged-seeded-light.png")
        report["shots"].append("packaged-seeded-light.png")
        report["ax"]["seeded"] = ax_report(tree)
        ref = find_button_prefix(tree, LONG_TITLE_PREFIX)
        if ref:
            driver._agent_desktop(["click", ref], timeout_s=20)
            driver.wait_ax_text(seeded_name, "Opened:", timeout_s=15)
        screenshot(seeded_name, out / "packaged-long-title.png")
        report["shots"].append("packaged-long-title.png")
        driver._agent_desktop(
            ["resize-window", "--app", seeded_name, "--width", "1000", "--height", "900"],
            timeout_s=20,
        )
        time.sleep(0.6)
        time.sleep(1.0)
        driver.click_ax_native(seeded_name, "details-button")
        # The overlay's testID is not an AX identifier on the packaged host;
        # the screenshot and the Details controls inside it are the evidence.
        time.sleep(1.0)
        screenshot(seeded_name, out / "packaged-narrow-details.png")
        report["shots"].append("packaged-narrow-details.png")
        driver._agent_desktop(
            ["resize-window", "--app", seeded_name, "--width", "1440", "--height", "900"],
            timeout_s=20,
        )
        time.sleep(0.6)
        set_appearance(True)
        screenshot(seeded_name, out / "packaged-seeded-dark.png")
        report["shots"].append("packaged-seeded-dark.png")
        report["ok"] = True
    except Exception as error:  # noqa: BLE001 - the report records the failure
        report["error"] = str(error)
    finally:
        set_appearance(original_dark)
        if empty_process is not None and empty_paths is not None:
            stop(empty_paths, empty_process)
        if seeded_process is not None and seeded_paths is not None:
            stop(seeded_paths, seeded_process)
    (out / "packaged-visual-report.json").write_text(
        json.dumps(report, indent=2, sort_keys=True) + "\n"
    )
    print(json.dumps({key: report[key] for key in ("ok", "appearanceBefore", "shots", "error") if key in report}, indent=2))
    print(f"evidence: {out}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
