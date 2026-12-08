#!/usr/bin/env python3
"""Check the helper contracts of tools/verify/reader_verify.py."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DRIVER = ROOT / "tools" / "verify" / "reader_verify.py"
DEFAULT_APP = ROOT / "build" / "reader-e2e"
DEFAULT_ROOT = Path("/tmp/max-reader-verify-selftest")


class Selftest:
    def __init__(self, app: Path, root: Path):
        self.app = app.resolve()
        self.root = root.resolve()
        self.checks: list[dict] = []
        self.processes: list[subprocess.Popen] = []

    def check(self, ok: bool, label: str, detail=None) -> None:
        entry = {"ok": bool(ok), "label": label}
        if detail is not None:
            entry["detail"] = detail
        self.checks.append(entry)
        print(("PASS " if ok else "FAIL ") + label, file=sys.stderr)

    def run(self, *args, timeout: float = 60.0) -> subprocess.CompletedProcess:
        return subprocess.run(
            [sys.executable, str(DRIVER), *map(str, args)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    def payload(self, result: subprocess.CompletedProcess) -> dict:
        try:
            return json.loads(result.stdout)
        except json.JSONDecodeError:
            return {"ok": False, "error": result.stdout + result.stderr}

    def ps(self, pid: int, field: str) -> str:
        return subprocess.run(
            ["ps", "-p", str(pid), "-o", f"{field}="],
            capture_output=True,
            text=True,
        ).stdout.strip()

    def session(self, run: Path, pid: int, command: str, **extra) -> dict:
        data = run / "data"
        evidence = run / "evidence"
        data.mkdir(parents=True, exist_ok=True)
        evidence.mkdir(parents=True, exist_ok=True)
        value = {
            "schema": 1,
            "runId": run.name,
            "state": "running",
            "createdAt": "selftest",
            "app": str(self.app),
            "appSha256": hashlib.sha256(self.app.read_bytes()).hexdigest(),
            "gitHead": "selftest",
            "root": str(self.root),
            "runDir": str(run),
            "dataDir": str(data),
            "socket": str(run / "automation.sock"),
            "log": str(run / "automation.log"),
            "evidenceDir": str(evidence),
            "pid": pid,
            "psLstart": self.ps(pid, "lstart") if pid > 0 else "gone",
            "psCommand": command,
            "window": 1,
        }
        value.update(extra)
        (run / "session.json").write_text(json.dumps(value))
        return value

    def spawn_socket_owner(self, path: Path) -> subprocess.Popen:
        code = (
            "import socket,sys,time\n"
            "s=socket.socket(socket.AF_UNIX)\n"
            "s.bind(sys.argv[1]); s.listen()\n"
            "print('ready', flush=True)\n"
            "time.sleep(120)\n"
        )
        child = subprocess.Popen(
            [sys.executable, "-c", code, str(path)],
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
        )
        self.processes.append(child)
        assert child.stdout is not None
        child.stdout.readline()
        return child

    def spawn_sleeper(self) -> subprocess.Popen:
        child = subprocess.Popen(["sleep", "120"])
        self.processes.append(child)
        time.sleep(0.2)
        return child

    def feature_record(self, run: Path, feature: str = "capture-inbox") -> Path:
        out = run / "evidence" / feature
        out.mkdir(parents=True, exist_ok=True)
        (out / "evidence.json").write_text(
            json.dumps({"ok": True, "feature": feature, "screenshots": []})
        )
        (out / "report.md").write_text(f"# {feature}\n")
        return out

    def cleanup_record(self, run: Path) -> dict:
        log = run / "evidence" / "app.log"
        log.parent.mkdir(parents=True, exist_ok=True)
        log.write_text("selftest app log\n")
        value = {
            "schema": 1,
            "runId": run.name,
            "dataDir": str(run / "data"),
            "socket": str(run / "automation.sock"),
            "logSha256": hashlib.sha256(log.read_bytes()).hexdigest(),
            "checks": [{"ok": True, "label": "data directory removed"}],
        }
        (run / "evidence" / "cleanup.json").write_text(json.dumps(value))
        return value

    def stale_database(self, run: Path) -> None:
        connection = sqlite3.connect(run / "data" / "reader.db")
        empty = (
            "content_versions", "notes", "note_links", "passages", "highlights",
            "saved_views", "reading_events", "tags", "tag_assignments", "relations",
            "agent_tasks", "agent_task_inputs", "chat_messages", "chat_citations",
            "summaries", "summary_claims", "summary_citations",
        )
        connection.executescript(
            "CREATE TABLE content_items (reading_state TEXT, completion_kind TEXT,"
            " progress_bps INTEGER, archived_at_ms INTEGER, acquired_at_ms INTEGER);"
            "INSERT INTO content_items VALUES ('unread', NULL, 0, NULL, 1);"
            "CREATE TABLE today_overrides (hidden_at_ms INTEGER);"
            "CREATE TABLE settings (key TEXT, value TEXT);"
            + "".join(f"CREATE TABLE {name} (id INTEGER);" for name in empty)
        )
        connection.commit()
        connection.close()

    def close_processes(self) -> None:
        for child in self.processes:
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait(timeout=5)

    def run_checks(self) -> dict:
        shutil.rmtree(self.root, ignore_errors=True)
        self.root.mkdir(parents=True)
        if not self.app.is_file():
            raise SystemExit(f"selftest: build the app first: {self.app} is missing")

        result = self.run("drive", "--run-dir", self.root / "none", "--feature", "nope")
        self.check(result.returncode == 2, "unknown feature exits 2", result.stderr.strip()[-200:])
        result = self.run("doctor", "--run-dir", self.root / "none")
        self.check(result.returncode == 2, "missing session exits 2", result.returncode)
        result = self.run("doctor", "--run-dir", self.root / "none", "--timeout", "0")
        self.check(result.returncode == 2, "timeout outside 1..900 exits 2", result.returncode)
        result = self.run(
            "launch", "--root", self.root / ("x" * 90), "--run-id", "too-long"
        )
        self.check(result.returncode == 2, "socket path over budget exits 2",
                   self.payload(result).get("error"))
        result = self.run(
            "launch", "--app", self.root / "missing-app", "--root", self.root, "--run-id", "missing"
        )
        self.check(
            result.returncode == 2 and not (self.root / "runs" / "missing").exists(),
            "launch of a missing app exits 2 and creates no run",
            self.payload(result).get("error"),
        )

        run = self.root / "runs" / "stale"
        run.mkdir(parents=True)
        self.session(run, 0, "gone")
        self.stale_database(run)
        result = self.run("drive", "--run-dir", run, "--feature", "capture-inbox")
        self.check(
            result.returncode == 2 and not (run / "evidence" / "capture-inbox").exists(),
            "drive refuses a non-fresh run with exit 2 and writes no evidence",
            {"exit": result.returncode, "error": self.payload(result).get("error")},
        )

        run = self.root / "runs" / "evidence"
        run.mkdir(parents=True)
        self.session(run, 0, "gone", state="cleaned")
        shutil.rmtree(run / "data")
        self.feature_record(run)
        result = self.run("restart", "--run-dir", run)
        self.check(
            result.returncode == 2,
            "restart refuses a cleaned session with exit 2",
            result.returncode,
        )
        result = self.run("evidence", "--run-dir", run)
        payload = self.payload(result)
        self.check(
            result.returncode == 1
            and payload.get("ok") is False
            and payload.get("cleaned") is False
            and any("cleanup record" in problem for problem in payload.get("problems", [])),
            "evidence fails when the cleanup record is missing",
            payload.get("problems"),
        )
        self.cleanup_record(run)
        result = self.run("restart", "--run-dir", run)
        self.check(
            result.returncode == 2,
            "restart refuses a cleaned session with exit 2",
            result.returncode,
        )
        result = self.run("evidence", "--run-dir", run)
        payload = self.payload(result)
        self.check(
            result.returncode == 0
            and payload.get("ok") is True
            and payload.get("cleaned") is True,
            "evidence passes on a cleaned run",
            payload.get("problems"),
        )
        failed_feature = self.feature_record(run, "failed-feature")
        failed_report = failed_feature / "evidence.json"
        failed_report.write_text(json.dumps(
            {"ok": False, "error": "injected feature failure", "feature": "failed-feature",
             "screenshots": []}
        ))
        result = self.run("evidence", "--run-dir", run)
        payload = self.payload(result)
        self.check(
            result.returncode == 1
            and payload.get("ok") is False
            and any("failed-feature failed" in problem for problem in payload.get("problems", [])),
            "evidence fails when a feature verdict failed",
            payload.get("problems"),
        )
        shutil.rmtree(failed_feature)
        (run / "data").mkdir()
        owner = self.spawn_socket_owner(run / "automation.sock")
        result = self.run("restart", "--run-dir", run)
        self.check(
            result.returncode == 2,
            "restart refuses a cleaned session with exit 2",
            result.returncode,
        )
        result = self.run("evidence", "--run-dir", run)
        payload = self.payload(result)
        problems = " ".join(payload.get("problems", []))
        self.check(
            result.returncode == 1
            and payload.get("cleaned") is False
            and "data directory survived" in problems
            and "automation socket survived" in problems
            and owner.poll() is None,
            "evidence fails when data or the socket survived cleanup",
            payload.get("problems"),
        )
        shutil.rmtree(run / "data")
        (run / "automation.sock").unlink()
        record = json.loads((run / "evidence" / "cleanup.json").read_text())
        record["checks"] = [{"ok": False, "label": "launched process exited"}]
        (run / "evidence" / "cleanup.json").write_text(json.dumps(record))
        result = self.run("restart", "--run-dir", run)
        self.check(
            result.returncode == 2,
            "restart refuses a cleaned session with exit 2",
            result.returncode,
        )
        result = self.run("evidence", "--run-dir", run)
        payload = self.payload(result)
        self.check(
            result.returncode == 1
            and payload.get("ok") is False
            and payload.get("cleaned") is False
            and any("cleanup checks failed" in problem
                    for problem in payload.get("problems", [])),
            "evidence fails when the cleanup record reports a failed check",
            payload.get("problems"),
        )

        sentinel = self.root / "sentinel-data"
        sentinel.mkdir()
        (sentinel / "keep.txt").write_text("keep")
        run = self.root / "runs" / "outside"
        run.mkdir(parents=True)
        sleeper = self.spawn_sleeper()
        self.session(run, sleeper.pid, self.ps(sleeper.pid, "command"), dataDir=str(sentinel))
        result = self.run("cleanup", "--run-dir", run, "--timeout", "5")
        self.check(
            result.returncode == 3
            and (sentinel / "keep.txt").is_file()
            and (run / "data").is_dir()
            and sleeper.poll() is None,
            "cleanup refuses a data directory outside the run and leaves it alone",
            self.payload(result).get("error"),
        )

        for label, relative in (("data", "data"), ("log", "automation.log"), ("socket", "automation.sock")):
            target = self.root / f"symlink-{label}-target"
            if label == "data":
                target.mkdir()
                (target / "keep.txt").write_text("keep")
            else:
                target.write_text("keep")
            run = self.root / "runs" / f"symlink-{label}"
            run.mkdir(parents=True)
            self.session(run, 0, "gone")
            if label == "data":
                shutil.rmtree(run / "data")
            (run / relative).symlink_to(target, target_is_directory=label == "data")
            result = self.run("cleanup", "--run-dir", run, "--timeout", "5")
            self.check(
                result.returncode == 3
                and target.exists()
                and (run / "data").exists(),
                f"cleanup refuses a symlinked {label} path and leaves its target alone",
                self.payload(result).get("error"),
            )

        result = self.run(
            "cycle", "--feature", "capture-inbox", "--app", self.root / "missing-app",
            "--root", self.root,
        )
        self.check(
            result.returncode == 2 and self.payload(result).get("code") == 2,
            "cycle keeps the missing app exit 2",
            self.payload(result).get("error"),
        )
        stub = self.root / "stub-app"
        stub.write_text("#!/bin/sh\nexit 7\n")
        stub.chmod(0o755)
        result = self.run(
            "cycle", "--feature", "capture-inbox", "--app", stub,
            "--root", self.root, "--timeout", "2", timeout=60,
        )
        self.check(
            result.returncode == 3 and self.payload(result).get("code") == 3,
            "cycle keeps the launch environment exit 3",
            {"exit": result.returncode, "error": self.payload(result).get("error")},
        )

        alt = self.root / "alt-app"
        shutil.copy2(self.app, alt)
        launched = self.payload(
            self.run("launch", "--app", alt, "--root", self.root, "--run-id", "custom-app",
                     timeout=90)
        )
        custom_run = Path(launched["runDir"]) if launched.get("ok") is True else None
        self.check(
            custom_run is not None and launched.get("app") == str(alt.resolve()),
            "launch starts the app named by --app",
            {"app": launched.get("app"), "error": launched.get("error")},
        )
        if custom_run is not None:
            first = self.payload(
                self.run("drive", "--run-dir", custom_run, "--feature", "capture-inbox")
            )
            self.check(first.get("ok") is True, "the custom app drives a feature",
                       first.get("error"))
            if first.get("ok") is True:
                second = self.run(
                    "drive", "--run-dir", custom_run, "--feature", "reader-controls",
                    timeout=120,
                )
                self.check(
                    second.returncode == 2
                    and not (custom_run / "evidence" / "reader-controls").exists(),
                    "a second drive on a used run exits 2 and writes no evidence",
                    {"exit": second.returncode, "error": self.payload(second).get("error")},
                )
            cleaned = self.payload(self.run("cleanup", "--run-dir", custom_run, timeout=60))
            self.check(
                cleaned.get("ok") is True
                and not (custom_run / "data").exists()
                and not (custom_run / "automation.sock").exists(),
                "cleanup removes the custom app's scratch",
                cleaned.get("error"),
            )

        run = self.root / "runs" / "timeout"
        run.mkdir(parents=True)
        owner = self.spawn_socket_owner(run / "automation.sock")
        self.session(run, owner.pid, self.ps(owner.pid, "command"))
        started = time.perf_counter()
        result = self.run("doctor", "--run-dir", run, "--timeout", "2", timeout=30)
        elapsed = time.perf_counter() - started
        self.check(
            result.returncode == 1 and elapsed < 8,
            "unresponsive socket is cut off by --timeout",
            {"exit": result.returncode, "seconds": round(elapsed, 2)},
        )

        run = self.root / "runs" / "foreign"
        run.mkdir(parents=True)
        owner = self.spawn_socket_owner(run / "automation.sock")
        self.session(run, 999999, "gone", psLstart="gone")
        result = self.run("cleanup", "--run-dir", run, "--timeout", "5")
        self.check(
            result.returncode == 3
            and (run / "automation.sock").exists()
            and owner.poll() is None,
            "cleanup refuses a foreign socket and leaves it alone",
            self.payload(result).get("error"),
        )

        run = self.root / "runs" / "reuse"
        run.mkdir(parents=True)
        sleeper = subprocess.Popen(["sleep", "120"])
        self.processes.append(sleeper)
        time.sleep(0.2)
        self.session(run, sleeper.pid, str(self.app))
        result = self.run("cleanup", "--run-dir", run, "--timeout", "5")
        self.check(
            result.returncode == 3 and sleeper.poll() is None,
            "cleanup refuses a reused pid and leaves it alive",
            self.payload(result).get("error"),
        )

        run_id = "crash"
        launched = self.payload(
            self.run("launch", "--app", self.app, "--root", self.root, "--run-id", run_id,
                     timeout=90)
        )
        self.check(launched.get("ok") is True, "launch starts a real app", launched.get("error"))
        if launched.get("ok") is not True:
            return {
                "ok": all(entry["ok"] for entry in self.checks),
                "checks": self.checks,
                "root": str(self.root),
            }
        run_dir = Path(launched["runDir"])
        pid = launched["pid"]
        os.kill(pid, signal.SIGKILL)
        deadline = time.time() + 10
        while time.time() < deadline and self.ps(pid, "stat"):
            time.sleep(0.1)
        self.check(
            (run_dir / "automation.sock").exists() or (run_dir / "data").exists(),
            "crashed app leaves a stale socket or data directory",
        )
        result = self.run("cleanup", "--run-dir", run_dir, timeout=60)
        cleaned = self.payload(result)
        self.check(
            result.returncode == 0
            and cleaned.get("ok") is True
            and not (run_dir / "automation.sock").exists()
            and not (run_dir / "data").exists(),
            "cleanup removes a crashed app's socket and data directory",
            cleaned.get("error"),
        )
        self.check(
            (run_dir / "evidence" / "app.log").is_file()
            and (run_dir / "evidence" / "cleanup.json").is_file(),
            "crash cleanup keeps the app log and cleanup record",
        )
        second = self.payload(self.run("cleanup", "--run-dir", run_dir, timeout=30))
        self.check(
            second.get("ok") is True and second.get("alreadyCleaned") is True,
            "cleanup is idempotent",
            second.get("error"),
        )
        return {
            "ok": all(entry["ok"] for entry in self.checks),
            "checks": self.checks,
            "root": str(self.root),
        }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--app", default=str(DEFAULT_APP))
    parser.add_argument("--root", default=str(DEFAULT_ROOT))
    parser.add_argument("--keep", action="store_true", help="keep the selftest root")
    args = parser.parse_args()
    test = Selftest(Path(args.app), Path(args.root))
    try:
        result = test.run_checks()
    finally:
        test.close_processes()
        if not args.keep:
            shutil.rmtree(test.root, ignore_errors=True)
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
