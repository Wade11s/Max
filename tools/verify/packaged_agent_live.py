#!/usr/bin/env python3
"""Run one real Find connections task in the packaged app.

Seeds two short corpus articles through the real ReaderService, launches the
packaged clone with an explicit environment, acknowledges the Agent disclosure,
opens the first item and clicks Find connections. It records the real provider
outcome and the stored task and relation state. It never substitutes a stub.

The model is read from MAX_AGENT_MODEL by the app, so the run uses the model the
operator configured without changing the app default.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import nsh_slice1 as driver  # noqa: E402
from corpus_acceptance import resolve_cache  # noqa: E402
from corpus_fixtures import CorpusPack, CorpusServer  # noqa: E402

ROOT = driver.ROOT
MAIN_ID = "x-linear-delta-sync"
SECOND_ID = "x-housecor-local-first-ecosystem"


def click_name(app_name: str, title: str) -> None:
    envelope = driver.wait_ax_role_ref(app_name, "button", title, timeout_s=30)[0]
    ref = driver.find_ax_ref(envelope, role="button", name=title)
    if not ref:
        raise driver.AgentError(f"no button for {title}")
    driver._agent_desktop(["click", ref], timeout_s=30)


def screen_texts(app_name: str) -> list[str]:
    window_id = driver.focus_app_window(app_name)
    envelope = driver._agent_desktop(
        ["snapshot", "--app", app_name, "--window-id", window_id, "--compact", "--timeout-ms", "10000"],
        timeout_s=30,
    )
    values: list[str] = []
    for node in driver._ax_nodes(envelope):
        for key in ("name", "value", "title", "label"):
            value = node.get(key)
            if isinstance(value, str):
                values.append(value)
    return values


def launch(app: Path, root: Path, run_id: str, data_dir: Path, model: str) -> tuple[dict, dict, dict]:
    paths, _session = driver._prepare_run(root, run_id)
    paths["dataDir"] = data_dir
    bundle = driver.resolve_bundle(app)
    launch_bundle = driver.prepare_launch_bundle(paths, bundle)
    env = {
        **os.environ,
        "HOME": str(paths["homeDir"]),
        "MAX_READER_DATA_DIR": str(data_dir),
        "MAX_AGENT_HOME_DIR": os.environ.get("HOME", str(paths["homeDir"])),
        "MAX_AGENT_DIR": f"{os.environ.get('HOME', str(paths['homeDir']))}/.pi/agent",
        "MAX_AGENT_MODEL": model,
    }
    command = ["/usr/bin/open", "-n", launch_bundle["bundle"]]
    for key in (
        "HOME",
        "MAX_READER_DATA_DIR",
        "MAX_AGENT_HOME_DIR",
        "MAX_AGENT_DIR",
        "MAX_AGENT_MODEL",
    ):
        command.extend(["--env", f"{key}={env[key]}"])
    subprocess.run(command, check=True, capture_output=True, text=True, timeout=20)
    executable = Path(launch_bundle["executable"])
    deadline = time.time() + 15
    pid = 0
    while time.time() < deadline:
        pids = driver.find_pids_by_executable(executable)
        if pids:
            pid = pids[-1]
            break
        time.sleep(0.1)
    if pid == 0:
        raise driver.CliError("launched packaged app process was not found")
    info = driver.ps_info(pid)
    record = {
        "pid": pid,
        "psLstart": info["lstart"],
        "psCommand": info["command"],
    }
    driver.focus_app_window(bundle["appName"])
    driver.wait_ax_native(bundle["appName"], "capture-button", timeout_s=30)
    driver.wait_ax_text(bundle["appName"], "Linear", timeout_s=30)
    return paths, bundle, record


def store_report(data_dir: Path) -> dict:
    pointer = json.loads((data_dir / "current.json").read_text())
    state = json.loads(
        (data_dir / "generations" / f"{pointer['generation']:08d}" / "state.json").read_text()
    )
    return {
        "items": [item.get("title") for item in state.get("items", [])],
        "tasks": [
            {
                "id": task.get("id"),
                "kind": task.get("kind"),
                "state": task.get("state"),
                "provider": task.get("provider"),
                "modelId": task.get("modelId"),
                "errorCode": task.get("errorCode"),
                "errorMessage": task.get("errorMessage"),
            }
            for task in state.get("agentTasks", [])
        ],
        "relations": [
            {
                "type": relation.get("relationType"),
                "status": relation.get("status"),
                "rationale": relation.get("rationale"),
            }
            for relation in state.get("relations", [])
        ],
        "recommendations": len(state.get("readingRecommendations") or []),
        "recommendationRows": [
            {
                "id": row.get("id"),
                "contentId": row.get("contentId"),
                "taskId": row.get("taskId"),
                "reason": row.get("reason"),
                "status": row.get("status"),
            }
            for row in state.get("readingRecommendations") or []
        ],
        "tags": [
            {
                "id": tag.get("id"),
                "name": tag.get("name"),
                "origin": tag.get("origin"),
                "mergedInto": tag.get("mergedInto"),
            }
            for tag in state.get("tags", [])
        ],
        "tagAssignments": [
            {
                "id": row.get("id"),
                "tagId": row.get("tagId"),
                "resourceId": row.get("resourceId"),
                "origin": row.get("origin"),
                "reason": row.get("reason"),
                "taskId": row.get("taskId"),
                "mergeId": row.get("mergeId"),
                "mergeRole": row.get("mergeRole"),
            }
            for row in state.get("tagAssignments", [])
        ],
        "tagMerges": [
            {
                "id": row.get("id"),
                "sourceTagId": row.get("sourceTagId"),
                "targetTagId": row.get("targetTagId"),
                "sourceName": row.get("sourceName"),
                "targetName": row.get("targetName"),
                "origin": row.get("origin"),
                "moved": row.get("moved"),
                "duplicate": row.get("duplicate"),
                "undoneAtMs": row.get("undoneAtMs"),
            }
            for row in state.get("tagMerges", [])
        ],
        "tagDeleteProposals": [
            {
                "id": row.get("id"),
                "taskId": row.get("taskId"),
                "tagId": row.get("tagId"),
                "tagName": row.get("tagName"),
                "reason": row.get("reason"),
                "resolvedAtMs": row.get("resolvedAtMs"),
            }
            for row in state.get("tagDeleteProposals") or []
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app", required=True)
    parser.add_argument("--root", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "agent-live"))
    parser.add_argument("--model", default="openrouter/meta/muse-ember-1.1:free")
    parser.add_argument("--timeout-s", type=float, default=300)
    parser.add_argument("--agent", choices=("pi", "fx"), default="pi")
    parser.add_argument("--mode", choices=("discover", "cancel"), default="discover")
    args = parser.parse_args()
    app = Path(args.app).resolve()
    root = Path(args.root).resolve()
    run_id = time.strftime("discover-%Y%m%dT%H%M%S")
    data_dir = root / f"data-{run_id}"
    data_dir.mkdir(parents=True, exist_ok=True)
    pack = CorpusPack(ROOT, resolve_cache(None))
    server = CorpusServer(pack)
    report: dict = {"ok": False, "model": args.model, "agent": args.agent, "mode": args.mode, "steps": []}
    process = None
    try:
        seed = subprocess.run(
            [
                "bun",
                "run",
                str(ROOT / "tools/verify/seed_corpus_store.ts"),
                str(data_dir),
                server.base,
                MAIN_ID,
                SECOND_ID,
            ],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=180,
        )
        if seed.returncode != 0:
            raise driver.CliError(f"seed failed: {seed.stderr[-800:]}")
        report["seeded"] = json.loads(seed.stdout.strip().splitlines()[-1])
        titles = [row["title"] for row in report["seeded"]]
        subprocess.run(
            [
                "bun",
                "run",
                str(ROOT / "tools/verify/set_agent_default.ts"),
                str(data_dir),
                "discover_relations",
                args.agent,
            ],
            cwd=ROOT,
            check=True,
            capture_output=True,
        )
        paths, bundle, process = launch(app, root, run_id, data_dir, args.model)
        name = bundle["appName"]
        report["steps"].append("launched")
        click_name(name, titles[0])
        driver.wait_ax_text(name, "Opened:", timeout_s=20)
        report["steps"].append("opened item")
        driver.click_ax_native(name, "nav-agent-button")
        driver.wait_ax_native(name, "agent-enable-button", timeout_s=20)
        driver.click_ax_native(name, "agent-enable-button")
        time.sleep(1.0)
        report["steps"].append("acknowledged")
        if args.agent == "fx":
            # The disclosure page is the only place the default is changed.
            try:
                driver.click_ax_native(name, "agent-default-relations")
                time.sleep(0.3)
            except driver.AgentError:
                pass
        if args.mode == "cancel":
            for _ in range(5):
                driver._agent_desktop(
                    ["press", "pagedown", "--app", name], timeout_s=20, headed=True
                )
                time.sleep(0.2)
            _envelope, ref = driver.wait_ax_role_ref(
                name, "textfield", "Ask about this item", timeout_s=20
            )
            driver._agent_desktop(["focus", ref], timeout_s=20)
            time.sleep(0.2)
            driver._agent_desktop(
                ["type", ref, "Write a 3000-word essay about local-first software."],
                timeout_s=20,
            )
            driver.click_ax_native(name, "agent-send-button")
            report["steps"].append("sent chat")
            deadline = time.time() + 30
            cancelled = False
            while time.time() < deadline:
                try:
                    driver.click_ax_native(name, "agent-cancel-button")
                    cancelled = True
                    break
                except driver.AgentError:
                    time.sleep(0.5)
            report["steps"].append("cancelled" if cancelled else "cancel button missing")
            time.sleep(2.0)
            driver.screenshot_app(name, root / f"{run_id}.png")
            report["store"] = store_report(data_dir)
            report["ok"] = cancelled and any(
                task_bundle.get("state") == "cancelled" for task_bundle in report["store"]["tasks"]
            )
            out = root / f"{run_id}.json"
            out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
            print(json.dumps(report, indent=2, sort_keys=True)[:5000])
            print(f"report: {out}")
            return 0 if report["ok"] else 1
        driver.click_ax_native(name, "nav-library-button")
        click_name(name, titles[0])
        driver.wait_ax_native(name, "find-connections-button", timeout_s=20)
        driver.click_ax_native(name, "find-connections-button")
        report["steps"].append("submitted")
        deadline = time.time() + args.timeout_s
        outcome = ""
        while time.time() < deadline:
            try:
                texts = screen_texts(name)
            except driver.AgentError:
                texts = []
            errors = [
                value
                for value in texts
                if "Could not find connections" in value
                or "invalid_output" in value
                or "provider_failed" in value
                or "spawn_failed" in value
                or "timed out" in value
            ]
            if errors:
                outcome = errors[0]
                break
            if any("· suggested" in value or "· pinned" in value for value in texts):
                outcome = "relation shown"
                break
            current = store_report(data_dir)
            terminal = [
                task for task in current["tasks"]
                if task.get("kind") == "discover_relations" and task.get("state") != "running"
            ]
            if terminal:
                task = terminal[-1]
                if task.get("state") == "succeeded" and current["relations"]:
                    outcome = "relation stored"
                    break
                if task.get("state") == "failed":
                    outcome = task.get("errorMessage") or task.get("errorCode") or "task failed"
                    break
            time.sleep(2.0)
        report["screenOutcome"] = outcome
        try:
            driver.screenshot_app(name, root / f"{run_id}.png")
        except driver.AgentError as error:
            report["screenshotError"] = str(error)
        report["store"] = store_report(data_dir)
        report["ok"] = outcome in {"relation shown", "relation stored"} and bool(report["store"]["relations"])
    except Exception as error:  # noqa: BLE001 - the report records the failure
        report["error"] = str(error)
    finally:
        server.close()
        if process is not None:
            driver.terminate_owned(process)
            time.sleep(1.0)
        try:
            report["storeAfter"] = store_report(data_dir)
        except Exception as error:  # noqa: BLE001
            report["storeAfter"] = {"error": str(error)}
        out = root / f"{run_id}.json"
        out.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps(report, indent=2, sort_keys=True)[:5000])
    print(f"report: {out}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
