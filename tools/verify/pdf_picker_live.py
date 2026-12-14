#!/usr/bin/env python3
"""Choose a real PDF in NSOpenPanel and verify the packaged import."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import time
from pathlib import Path

import nsh_slice1 as driver
from corpus_fixtures import minimal_pdf

ROOT = driver.ROOT


def read_store(data_dir: Path) -> dict:
    pointer = json.loads((data_dir / "current.json").read_text())
    return json.loads(
        (data_dir / "generations" / f"{pointer['generation']:08d}" / "state.json").read_text()
    )


def choose_in_open_panel(app_name: str, fixture: Path) -> None:
    script = r'''
on run argv
  set appName to item 1 of argv
  set fixturePath to item 2 of argv
  tell application "System Events"
    tell process appName
      set frontmost to true
      delay 1.0
      keystroke "g" using {command down, shift down}
      delay 1.5
      keystroke fixturePath
      delay 1.5
      key code 36
      delay 2.0
      key code 36
      delay 2.0
      key code 36
    end tell
  end tell
end run
'''
    subprocess.run(
        ["osascript", "-", app_name, str(fixture)],
        input=script,
        text=True,
        capture_output=True,
        check=True,
        timeout=20,
    )


def confirm_open_panel(app_name: str, data_dir: Path) -> None:
    for _ in range(2):
        deadline = time.time() + 4
        while time.time() < deadline:
            try:
                if read_store(data_dir).get("items"):
                    return
            except (FileNotFoundError, json.JSONDecodeError):
                pass
            time.sleep(0.25)
        windows = driver._agent_desktop(
            ["list-windows", "--app", app_name], timeout_s=15
        ).get("data", [])
        if not any(window.get("title") == "Open" for window in windows):
            return
        driver._agent_desktop(
            ["press", "return", "--app", app_name], timeout_s=20, headed=True
        )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True)
    parser.add_argument("--root", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "pdf-picker-live"))
    parser.add_argument("--run-id", default="")
    args = parser.parse_args()
    os.environ.setdefault("MAX_NSH_VERIFY_HEADED", "1")
    app = Path(args.app).resolve()
    root = Path(args.root).resolve()
    run_id = args.run_id or time.strftime("pdf-picker-%Y%m%dT%H%M%S")
    paths, _session = driver._prepare_run(root, run_id)
    paths["dataDir"].mkdir(parents=True, exist_ok=True)
    fixture = Path(f"/tmp/max-pdf-fixture-{os.getpid()}.pdf")
    fixture.write_bytes(minimal_pdf())
    bundle = driver.resolve_bundle(app)
    launch_bundle = driver.prepare_launch_bundle(paths, bundle)
    env = {
        **os.environ,
        "HOME": str(paths["homeDir"]),
        "MAX_READER_DATA_DIR": str(paths["dataDir"]),
    }
    log = paths["runDir"] / "evidence" / "app.log"
    log.parent.mkdir(parents=True, exist_ok=True)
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
    record = {"pid": pid, "psLstart": info["lstart"], "psCommand": info["command"]}
    report: dict = {"ok": False, "app": str(app), "runDir": str(paths["runDir"])}
    try:
        driver.focus_app_window(bundle["appName"])
        driver.wait_ax_native(bundle["appName"], "capture-pdf-button", timeout_s=30)
        driver.screenshot_app(bundle["appName"], paths["runDir"] / "evidence" / "before-picker.png")
        driver.click_ax_native(bundle["appName"], "capture-pdf-button")
        deadline = time.time() + 10
        while True:
            windows = driver._agent_desktop(
                ["list-windows", "--app", bundle["appName"]], timeout_s=15
            ).get("data", [])
            if any(window.get("title") == "Open" for window in windows):
                break
            if time.time() >= deadline:
                raise RuntimeError("NSOpenPanel did not open")
            time.sleep(0.2)
        time.sleep(1.0)
        choose_in_open_panel(bundle["appName"], fixture)
        confirm_open_panel(bundle["appName"], paths["dataDir"])
        deadline = time.time() + 30
        state = None
        while time.time() < deadline:
            try:
                state = read_store(paths["dataDir"])
                if state.get("items"):
                    break
            except (FileNotFoundError, json.JSONDecodeError):
                pass
            time.sleep(0.25)
        if state is None or len(state.get("items", [])) != 1:
            raise RuntimeError("NSOpenPanel selection did not create exactly one item")
        item = state["items"][0]
        version = next(
            row for row in state["versions"] if row["id"] == item["currentVersionId"]
        )
        blocks = [row for row in state["blocks"] if row["versionId"] == version["id"]]
        blob = (
            paths["dataDir"] / "blobs" / "sha256" /
            version["normalizedHash"][:2] / version["normalizedHash"][2:]
        )
        text = blob.read_text(encoding="utf-8")
        report.update({
            "item": {
                "id": item["id"],
                "title": item["title"],
                "contentType": item["contentType"],
            },
            "version": {
                "id": version["id"],
                "state": version["state"],
                "originalMediaType": version["originalMediaType"],
                "normalizedSize": version["normalizedSize"],
                "parser": version["parser"],
                "textLength": len(text),
                "textSha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
            },
            "blocks": [
                {
                    "page": row.get("page"),
                    "startRune": row.get("startRune"),
                    "endRune": row.get("endRune"),
                    "textPrefix": row.get("text", "")[:160] or text[:160],
                }
                for row in blocks
            ],
        })
        driver.wait_ax_text(bundle["appName"], item["title"], timeout_s=20)
        driver.screenshot_app(bundle["appName"], paths["runDir"] / "evidence" / "after-import.png")
        report["ok"] = (
            item["title"].startswith("max-pdf-fixture-")
            and item["title"].endswith(".pdf")
            and item["contentType"] == "paper"
            and version["state"] == "succeeded"
            and version["originalMediaType"] == "application/pdf"
            and version["normalizedSize"] == 7359
            and bool(blocks)
            and blocks[0].get("page") == 1
        )
    except (
        OSError,
        RuntimeError,
        ValueError,
        KeyError,
        StopIteration,
        json.JSONDecodeError,
        subprocess.SubprocessError,
        driver.AgentError,
        driver.CliError,
    ) as error:
        report["error"] = str(error)
        try:
            driver.screenshot_app(
                bundle["appName"], paths["runDir"] / "evidence" / "failure.png"
            )
        except driver.AgentError:
            pass
    finally:
        driver.terminate_owned(record)
        fixture.unlink(missing_ok=True)
        out = paths["runDir"] / "evidence" / "report.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps(report, indent=2, sort_keys=True))
    print(f"report: {paths['runDir'] / 'evidence' / 'report.json'}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
