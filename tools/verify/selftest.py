#!/usr/bin/env python3
"""Check the helper contracts of tools/verify/reader_verify.py.

Run after `reader_verify.py build`. It exercises argument rejection, socket
timeouts, socket ownership, pid reuse, crash cleanup, cleanup idempotence, and
evidence survival. It never touches the user's app data or the repo's build
output beyond reading the binary.

    python3 tools/verify/selftest.py
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import signal
import socket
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

        # An unresponsive socket must time out, not hang.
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

        # A socket this run did not create must survive cleanup.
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

        # A live pid that is not the recorded command must not be signalled.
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

        # A crash leaves a stale socket and data dir. Cleanup still converges.
        run_id = "crash"
        launched = self.payload(self.run("launch", "--root", self.root, "--run-id", run_id))
        self.check(launched.get("ok") is True, "launch starts a real app", launched.get("error"))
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
