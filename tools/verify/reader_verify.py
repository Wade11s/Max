#!/usr/bin/env python3
"""Launch, doctor, drive, and clean up the real macOS Reader."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
import random
import re
import shutil
import signal
import socket
import sqlite3
import stat
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[2]
HARNESS_PATH = ROOT / "scripts" / "reader-e2e" / "drive.py"
DEFAULT_ROOT = Path("/tmp/max-reader-verify")
DEFAULT_APP = ROOT / "build" / "reader-e2e"
SCHEMA = 1
MAX_SOCKET_PATH = 100

EXIT_PASS = 0
EXIT_CHECK = 1
EXIT_USAGE = 2
EXIT_ENV = 3

TABLES = (
    "content_items",
    "content_versions",
    "notes",
    "note_links",
    "passages",
    "highlights",
    "saved_views",
    "today_overrides",
    "reading_events",
    "tags",
    "tag_assignments",
    "relations",
)


class CliError(RuntimeError):
    def __init__(self, message: str, code: int = EXIT_ENV, **detail):
        super().__init__(message)
        self.code = code
        self.detail = detail


def cycle_error(err: Exception) -> CliError:
    """Keep a CliError's exit code; anything else is an environment failure."""
    if isinstance(err, CliError):
        return err
    code = EXIT_ENV if isinstance(err, (Failure, OSError)) else EXIT_CHECK
    return CliError(str(err) or type(err).__name__, code)


def load_harness():
    if not HARNESS_PATH.is_file():
        raise CliError(f"missing harness: {HARNESS_PATH}", EXIT_ENV)
    spec = importlib.util.spec_from_file_location("reader_e2e_drive", HARNESS_PATH)
    if spec is None or spec.loader is None:
        raise CliError(f"cannot load harness: {HARNESS_PATH}", EXIT_ENV)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


H = load_harness()
Failure = H.Failure


@contextlib.contextmanager
def wall_clock(seconds: float, label: str):
    def expire(_signum, _frame):
        raise TimeoutError(f"{label} exceeded {seconds:g}s")

    previous = signal.signal(signal.SIGALRM, expire)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(json.dumps(value, indent=2) + "\n")
    os.replace(temporary, path)


def read_json(path: Path):
    return json.loads(path.read_text())


def run_id_ok(value: str) -> bool:
    return bool(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,40}", value)) and ".." not in value


def new_run_id() -> str:
    return time.strftime("run-%H%M%S-", time.gmtime()) + "".join(
        random.choice("0123456789abcdef") for _ in range(4)
    )


def session_path(run_dir: Path) -> Path:
    return run_dir / "session.json"


def load_session(run_dir: Path) -> dict:
    path = session_path(run_dir)
    if not path.is_file():
        raise CliError(f"no session at {path}; run launch first", EXIT_USAGE)
    session = read_json(path)
    if session.get("schema") != SCHEMA:
        raise CliError(f"unsupported session schema in {path}", EXIT_USAGE)
    if Path(session["runDir"]).resolve() != run_dir.resolve():
        raise CliError(f"session at {path} names a different run directory", EXIT_USAGE)
    return session


def save_session(run_dir: Path, session: dict) -> None:
    write_json(session_path(run_dir), session)


def expected_scratch(run_dir: Path) -> dict[str, Path]:
    """The only scratch paths launch creates inside a run directory."""
    return {
        "dataDir": run_dir / "data",
        "socket": run_dir / "automation.sock",
        "log": run_dir / "automation.log",
    }


def verified_scratch(session: dict, run_dir: Path) -> dict[str, Path]:
    """Bind the session's scratch paths to this run, or refuse before any delete."""
    paths: dict[str, Path] = {}
    for key, expected in expected_scratch(run_dir.absolute()).items():
        recorded = Path(session.get(key) or "").absolute()
        if recorded != expected:
            raise CliError(
                f"session {key} {recorded} is not this run's {expected}; refusing cleanup",
                EXIT_ENV,
                sessionPath=key,
                recorded=str(recorded),
                expected=str(expected),
            )
        if recorded.is_symlink():
            raise CliError(
                f"session {key} {recorded} is a symbolic link; refusing cleanup",
                EXIT_ENV,
                sessionPath=key,
                recorded=str(recorded),
            )
        paths[key] = recorded
    return paths


def ps_field(pid: int, field: str) -> str:
    try:
        result = subprocess.run(
            ["ps", "-p", str(pid), "-o", f"{field}="],
            capture_output=True,
            text=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return result.stdout.strip()


def process_alive(pid: int | None) -> bool:
    if not pid:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return "Z" not in ps_field(pid, "stat").upper()


def is_same_launch(session: dict) -> bool:
    pid = session.get("pid")
    if not isinstance(pid, int) or not process_alive(pid):
        return False
    if ps_field(pid, "lstart") != session.get("psLstart"):
        return False
    return ps_field(pid, "command") == session.get("psCommand")


def unix_socket_owners(path: str) -> set[int]:
    try:
        result = subprocess.run(
            ["lsof", "-n", "-P", "-U", "-Fpn"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError):
        raise CliError("lsof is unavailable; socket ownership cannot be checked")
    if result.returncode not in (0, 1):
        raise CliError(f"lsof failed: {result.stderr.strip()}")
    owners: set[int] = set()
    pid = None
    for line in result.stdout.splitlines():
        if line.startswith("p"):
            pid = int(line[1:])
        elif line.startswith("n") and pid is not None:
            name = line[1:].split("->", 1)[0]
            if name == path:
                owners.add(pid)
    return owners


def open_files(pid: int) -> list[str]:
    try:
        result = subprocess.run(
            ["lsof", "-n", "-P", "-a", "-p", str(pid), "-F", "n"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.SubprocessError) as err:
        raise CliError(f"lsof is unavailable: {err}")
    return [line[1:] for line in result.stdout.splitlines() if line.startswith("n")]


def socket_is_live(path: Path, timeout: float = 0.5) -> bool:
    if not path.exists():
        return False
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    probe.settimeout(timeout)
    try:
        probe.connect(str(path))
        return True
    except OSError:
        return False
    finally:
        probe.close()


def unlink_unowned_socket(path: Path) -> None:
    if not path.exists():
        return
    owners = unix_socket_owners(str(path))
    if owners:
        raise CliError(
            f"refusing to unlink {path}: owned by pid {sorted(owners)}",
            EXIT_ENV,
            socketOwners=sorted(owners),
        )
    path.unlink()


def attach(session: dict, timeout: float) -> H.AppRun:
    run = H.AppRun(
        Path(session["app"]),
        Path(session["dataDir"]),
        Path(session["runDir"]),
        "attached",
    )
    run.auto = H.Automation(Path(session["socket"]), timeout=timeout)
    run.auto.sock.settimeout(timeout)
    windows = run.auto.call("windows")["windows"]
    page = next((window for window in windows if window["kind"] == "page"), None)
    if page is None:
        detach(run)
        raise CliError("app has no page window", EXIT_CHECK)
    run.window = page["id"]
    return run


def detach(run: H.AppRun) -> None:
    if run.auto is not None:
        with contextlib.suppress(Exception):
            run.auto.close()
        run.auto = None




def command_build(args) -> dict:
    out = Path(args.out).resolve()
    started = time.perf_counter()
    out.parent.mkdir(parents=True, exist_ok=True)
    steps = []
    if not args.skip_frontend:
        steps.append(
            (["bun", "run", "build:web"], f"frontend build failed; run it from {ROOT}", None)
        )
    elif not (ROOT / "frontend" / "dist" / "index.html").is_file():
        raise CliError(
            "frontend/dist/index.html is missing; run bun run build:web or drop --skip-frontend",
            EXIT_USAGE,
        )
    steps.append(
        (
            ["go", "build", "-tags", "e2e", "-o", str(out), "./cmd/reader"],
            "go build failed",
            {**os.environ, "CGO_ENABLED": "1"},
        )
    )
    try:
        with wall_clock(args.timeout, "build"):
            for command, message, env in steps:
                result = subprocess.run(
                    command,
                    cwd=ROOT,
                    env=env,
                    capture_output=True,
                    text=True,
                )
                if result.returncode != 0:
                    raise CliError(
                        f"{message}: {result.stderr.strip()[-800:]}",
                        EXIT_ENV,
                        command=command,
                    )
    except TimeoutError as err:
        raise CliError(str(err), EXIT_ENV)
    if not out.is_file() or not os.access(out, os.X_OK):
        raise CliError(f"build did not produce an executable at {out}", EXIT_ENV)
    return {
        "ok": True,
        "app": str(out),
        "bytes": out.stat().st_size,
        "sha256": sha256_file(out),
        "frontend": "built" if not args.skip_frontend else "skipped",
        "seconds": round(time.perf_counter() - started, 3),
    }




def command_launch(args) -> dict:
    app = Path(args.app).resolve()
    if not app.is_file() or not os.access(app, os.X_OK):
        raise CliError(f"app is not executable: {app}; run build first", EXIT_USAGE)
    root = Path(args.root).resolve()
    run_id = args.run_id or new_run_id()
    if not run_id_ok(run_id):
        raise CliError(f"invalid run id: {run_id!r}", EXIT_USAGE)
    run_dir = root / "runs" / run_id
    data_dir = run_dir / "data"
    evidence_dir = run_dir / "evidence"
    socket_path = run_dir / "automation.sock"
    log_path = run_dir / "automation.log"
    if len(str(socket_path)) > MAX_SOCKET_PATH:
        raise CliError(
            f"socket path is {len(str(socket_path))} bytes, over the {MAX_SOCKET_PATH} budget; "
            "use a shorter --root",
            EXIT_USAGE,
        )
    if run_dir.exists():
        raise CliError(
            f"run directory already exists: {run_dir}; cleanup it or pass a new --run-id",
            EXIT_USAGE,
        )
    run_dir.mkdir(parents=True)
    data_dir.mkdir()
    session = {
        "schema": SCHEMA,
        "runId": run_id,
        "state": "starting",
        "createdAt": now_iso(),
        "app": str(app),
        "appSha256": sha256_file(app),
        "gitHead": subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True
        ).stdout.strip(),
        "root": str(root),
        "runDir": str(run_dir),
        "dataDir": str(data_dir),
        "socket": str(socket_path),
        "log": str(log_path),
        "evidenceDir": str(evidence_dir),
        "pid": None,
        "psLstart": "",
        "psCommand": "",
    }
    save_session(run_dir, session)
    started = time.perf_counter()
    app_run = None
    try:
        with wall_clock(args.timeout, "launch"):
            app_run = H.AppRun(app, data_dir, run_dir, "automation")
            app_run.__enter__()
            pid = app_run.proc.pid
            lstart = ps_field(pid, "lstart")
            command = ps_field(pid, "command")
            if not lstart or not command:
                raise CliError(f"cannot identify the launched process {pid}")
        if app_run.auto is not None:
            app_run.auto.close()
            app_run.auto = None
        app_run.log.close()
        session.update(
            {
                "state": "running",
                "pid": pid,
                "psLstart": lstart,
                "psCommand": command,
                "window": app_run.window,
                "readyAt": now_iso(),
                "launchSeconds": round(time.perf_counter() - started, 3),
            }
        )
        save_session(run_dir, session)
        return {
            "ok": True,
            "runId": run_id,
            "runDir": str(run_dir),
            "pid": pid,
            "socket": str(socket_path),
            "dataDir": str(data_dir),
            "evidenceDir": str(evidence_dir),
            "app": str(app),
            "appSha256": session["appSha256"],
            "gitHead": session["gitHead"],
            "seconds": session["launchSeconds"],
        }
    except BaseException as err:
        session["state"] = "failed"
        session["error"] = str(err)
        if app_run is not None and app_run.proc is not None and app_run.proc.poll() is None:
            failed_pid = app_run.proc.pid
            session["pid"] = failed_pid
            session["psLstart"] = ps_field(failed_pid, "lstart")
            session["psCommand"] = ps_field(failed_pid, "command")
        save_session(run_dir, session)
        if app_run is not None:
            with contextlib.suppress(Exception):
                app_run.close()
        with contextlib.suppress(Exception):
            unlink_unowned_socket(socket_path)
        if isinstance(err, TimeoutError):
            raise CliError(str(err), EXIT_ENV, runDir=str(run_dir))
        raise




def doctor_checks(session: dict, timeout: float) -> dict:
    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None) -> bool:
        entry = {"ok": bool(ok), "label": label}
        if detail is not None:
            entry["detail"] = detail
        checks.append(entry)
        return bool(ok)

    state = session.get("state")
    check(state == "running", "session state is running", state)
    run_dir = Path(session["runDir"])
    data_dir = Path(session["dataDir"])
    socket_path = Path(session["socket"])
    app = Path(session["app"])
    check(run_dir.is_dir(), "run directory exists", str(run_dir))
    check(data_dir.is_dir(), "isolated data directory exists", str(data_dir))
    check(
        data_dir.is_relative_to(run_dir),
        "data directory lives under the run directory",
        str(data_dir),
    )
    check(app.is_file(), "recorded app binary exists", str(app))
    if app.is_file():
        app_sha = sha256_file(app)
        check(
            app_sha == session.get("appSha256"),
            "app binary matches the build launch recorded",
            app_sha,
        )
    matches = is_same_launch(session)
    check(matches, "recorded pid is alive and still the launched process",
          session.get("pid"))
    if not matches:
        return {"ok": False, "checks": checks}
    check(
        socket_path.exists() and stat.S_ISSOCK(socket_path.stat().st_mode),
        "automation socket path exists",
        str(socket_path),
    )
    try:
        owners = unix_socket_owners(str(socket_path))
        check(
            session["pid"] in owners,
            "socket is owned by the recorded pid",
            {"owners": sorted(owners), "pid": session["pid"]},
        )
    except CliError as err:
        check(False, "socket ownership is readable", str(err))
    try:
        names = open_files(session["pid"])
        database = data_dir / "reader.db"
        check(
            any(Path(name).resolve() == database.resolve() for name in names),
            "recorded pid has this run's reader.db open",
            str(database),
        )
    except CliError as err:
        check(False, "process open files are readable", str(err))
    app_view = None
    try:
        with wall_clock(timeout, "doctor"):
            app_view = attach(session, timeout)
            check(True, "automation socket answers", socket_path.name)
            windows = app_view.auto.call("windows")["windows"]
            check(
                any(window["kind"] == "page" and window["title"] == "Reader" for window in windows),
                "Reader page window is present",
                [window.get("title") for window in windows],
            )
            ready = app_view.wait(
                "document.documentElement.dataset.appReady",
                lambda value: value == "true",
                timeout,
                "app ready",
            )
            check(ready == "true", "app reports ready", ready)
    except TimeoutError as err:
        check(False, "automation answered within the timeout", str(err))
    except Failure as err:
        check(False, "automation answered", str(err))
    finally:
        if app_view is not None:
            detach(app_view)
    return {"ok": all(entry["ok"] for entry in checks), "checks": checks}


def command_doctor(args) -> dict:
    run_dir = Path(args.run_dir).resolve()
    session = load_session(run_dir)
    result = doctor_checks(session, args.timeout)
    result.update(
        {
            "runId": session.get("runId"),
            "runDir": str(run_dir),
            "pid": session.get("pid"),
            "socket": session.get("socket"),
            "dataDir": session.get("dataDir"),
            "state": session.get("state"),
        }
    )
    if not result["ok"]:
        failed = [entry["label"] for entry in result["checks"] if not entry["ok"]]
        result["error"] = "unhealthy: " + "; ".join(failed)
    return result




def read_facts(data_dir: Path) -> dict:
    database = data_dir / "reader.db"
    if not database.is_file():
        raise CliError(f"missing database: {database}", EXIT_CHECK)
    try:
        connection = sqlite3.connect(
            f"file:{database}?mode=ro", uri=True, timeout=5
        )
    except sqlite3.Error as err:
        raise CliError(f"cannot read {database} read-only: {err}", EXIT_CHECK)
    try:
        counts = {
            table: connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in TABLES
        }
        settings = dict(connection.execute("SELECT key, value FROM settings").fetchall())
        hidden = connection.execute(
            "SELECT count(*) FROM today_overrides WHERE hidden_at_ms IS NOT NULL"
        ).fetchone()[0]
        content = [
            dict(zip(("reading_state", "completion_kind", "progress_bps", "archived_at_ms"), row))
            for row in connection.execute(
                "SELECT reading_state, completion_kind, progress_bps, archived_at_ms "
                "FROM content_items ORDER BY acquired_at_ms"
            )
        ]
    finally:
        connection.close()
    return {
        "database": str(database),
        "counts": counts,
        "settings": settings,
        "todayHidden": hidden,
        "content": content,
    }


def evidence_files(evidence_dir: Path) -> dict:
    return {str(path.relative_to(evidence_dir)): sha256_file(path)
            for path in sorted(evidence_dir.rglob("*")) if path.is_file()}


def command_evidence(args) -> dict:
    run_dir = Path(args.run_dir).resolve()
    session = load_session(run_dir)
    evidence_dir = Path(session["evidenceDir"])
    problems: list[str] = []
    artifacts: list[dict] = []
    feature_reports = sorted(evidence_dir.glob("*/evidence.json"))
    if not feature_reports:
        problems.append(f"no feature evidence under {evidence_dir}")
    for report_path in feature_reports:
        report = read_json(report_path)
        for shot in report.get("screenshots", []):
            path = Path(shot["path"])
            if not path.is_file():
                problems.append(f"missing screenshot {path}")
            elif sha256_file(path) != shot["sha256"]:
                problems.append(f"screenshot changed {path}")
            else:
                artifacts.append({"path": str(path), "sha256": shot["sha256"]})
        for side in ("evidence.json", "report.md"):
            path = report_path.parent / side
            if not path.is_file():
                problems.append(f"missing {path}")
    expected = expected_scratch(run_dir)
    cleanup_problems: list[str] = []
    cleanup_path = evidence_dir / "cleanup.json"
    cleanup = None
    if not cleanup_path.is_file():
        cleanup_problems.append(f"missing cleanup record {cleanup_path}")
    else:
        try:
            cleanup = read_json(cleanup_path)
        except (OSError, ValueError) as err:
            cleanup_problems.append(f"unreadable cleanup record {cleanup_path}: {err}")
    if cleanup is not None:
        log = evidence_dir / "app.log"
        if not log.is_file():
            cleanup_problems.append(f"missing app log {log}")
        elif sha256_file(log) != cleanup.get("logSha256"):
            cleanup_problems.append(f"app log does not match the recorded logSha256 {log}")
        recorded_checks = cleanup.get("checks")
        if not isinstance(recorded_checks, list) or not recorded_checks:
            cleanup_problems.append("cleanup record has no checks")
        elif not all(isinstance(entry, dict) and entry.get("ok") for entry in recorded_checks):
            failed = [entry.get("label") for entry in recorded_checks
                      if not (isinstance(entry, dict) and entry.get("ok"))]
            cleanup_problems.append(f"cleanup checks failed: {failed}")
        for key in ("dataDir", "socket"):
            recorded = cleanup.get(key)
            if not isinstance(recorded, str) or not recorded:
                cleanup_problems.append(f"cleanup record has no {key}")
            elif Path(recorded).resolve() != expected[key].resolve():
                cleanup_problems.append(
                    f"cleanup record {key} {recorded} is not this run's {expected[key]}"
                )
    for key, label in (("dataDir", "data directory"), ("socket", "automation socket")):
        if expected[key].exists():
            cleanup_problems.append(f"{label} survived cleanup: {expected[key]}")
    if session.get("state") != "cleaned":
        cleanup_problems.append(f"session state is {session.get('state')!r}, not cleaned")
    problems.extend(cleanup_problems)
    return {
        "ok": not problems,
        "runId": session.get("runId"),
        "runDir": str(run_dir),
        "evidenceDir": str(evidence_dir),
        "features": [path.parent.name for path in feature_reports],
        "cleaned": not cleanup_problems,
        "artifacts": artifacts,
        "files": evidence_files(evidence_dir) if evidence_dir.is_dir() else {},
        "problems": problems,
    }




def command_cleanup(args) -> dict:
    run_dir = Path(args.run_dir).resolve()
    session = load_session(run_dir)
    scratch = verified_scratch(session, run_dir)
    data_dir = scratch["dataDir"]
    socket_path = scratch["socket"]
    log_path = scratch["log"]
    evidence_dir = Path(session["evidenceDir"])
    evidence_dir.mkdir(parents=True, exist_ok=True)
    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None) -> bool:
        entry = {"ok": bool(ok), "label": label}
        if detail is not None:
            entry["detail"] = detail
        checks.append(entry)
        return bool(entry["ok"])

    if session.get("state") == "cleaned":
        log = evidence_dir / "app.log"
        if log.is_file():
            fingerprint = sha256_file(log)
            cleanup_path = evidence_dir / "cleanup.json"
            recorded = read_json(cleanup_path).get("logSha256") if cleanup_path.is_file() else None
            check(fingerprint == recorded, "evidence log survived cleanup", str(log))
        return {
            "ok": True,
            "alreadyCleaned": True,
            "runId": session.get("runId"),
            "runDir": str(run_dir),
            "evidenceDir": str(evidence_dir),
            "checks": checks,
        }

    pid = session.get("pid") if isinstance(session.get("pid"), int) else None
    started = time.perf_counter()
    owners = unix_socket_owners(str(socket_path)) if socket_path.exists() else set()
    foreign = owners - ({pid} if pid else set())
    if foreign:
        raise CliError(
            f"refusing to touch {socket_path}: owned by pid {sorted(foreign)}, not {pid}",
            EXIT_ENV,
            socketOwners=sorted(foreign),
        )
    owned = is_same_launch(session)
    if pid and process_alive(pid) and not owned:
        check(False, "recorded pid was reused by another process", pid)
        raise CliError(
            f"pid {pid} is alive but is not the process launch recorded; refusing to signal it",
            EXIT_ENV,
        )
    if owned:
        app_view = None
        try:
            app_view = attach(session, args.timeout)
            app_view.eval("window.mygo.window.close(); 'closing'")
        except (Failure, OSError, TimeoutError, CliError):
            pass
        finally:
            if app_view is not None:
                detach(app_view)
        deadline = time.time() + args.timeout
        while time.time() < deadline and process_alive(pid):
            time.sleep(0.1)
        if process_alive(pid):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGTERM)
            deadline = time.time() + 5
            while time.time() < deadline and process_alive(pid):
                time.sleep(0.1)
        if process_alive(pid):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)
            deadline = time.time() + 5
            while time.time() < deadline and process_alive(pid):
                time.sleep(0.1)
        check(not process_alive(pid), "launched process exited", pid)
    else:
        check(pid is None or not process_alive(pid), "launched process was already gone", pid)
    if socket_path.exists():
        owners = unix_socket_owners(str(socket_path))
        if owners:
            check(False, "automation socket has no live owner", sorted(owners))
            raise CliError(
                f"refusing to unlink {socket_path}: owned by pid {sorted(owners)}",
                EXIT_ENV,
            )
        socket_path.unlink()
    check(not socket_path.exists(), "automation socket removed", str(socket_path))
    log_sha = None
    if log_path.is_file():
        shutil.copyfile(log_path, evidence_dir / "app.log")
        log_sha = sha256_file(evidence_dir / "app.log")
        log_path.unlink()
        check(True, "app log copied to evidence", str(evidence_dir / "app.log"))
    if data_dir.exists():
        shutil.rmtree(data_dir)
    check(not data_dir.exists(), "isolated data directory removed", str(data_dir))
    seconds = round(time.perf_counter() - started, 3)
    session.update(
        {
            "state": "cleaned",
            "cleanedAt": now_iso(),
            "cleanupSeconds": seconds,
        }
    )
    save_session(run_dir, session)
    cleanup_record = {
        "schema": SCHEMA,
        "runId": session.get("runId"),
        "app": session.get("app"),
        "appSha256": session.get("appSha256"),
        "gitHead": session.get("gitHead"),
        "dataDir": str(data_dir),
        "pid": pid,
        "socket": str(socket_path),
        "cleanedAt": session["cleanedAt"],
        "seconds": seconds,
        "logSha256": log_sha,
        "checks": checks,
    }
    write_json(evidence_dir / "cleanup.json", cleanup_record)
    return {
        "ok": all(entry["ok"] for entry in checks),
        "alreadyCleaned": False,
        "runId": session.get("runId"),
        "runDir": str(run_dir),
        "evidenceDir": str(evidence_dir),
        "checks": checks,
        "seconds": seconds,
    }




class DriveContext:
    def __init__(self, app: H.AppRun, session: dict, feature: str, server, evidence_dir: Path):
        self.app = app
        self.session = session
        self.feature = feature
        self.server = server
        self.out = evidence_dir / feature
        self.out.mkdir(parents=True, exist_ok=True)
        self.checks: list[dict] = []
        self.screenshots: list[dict] = []
        self.facts: dict = {}

    def check(self, ok: bool, label: str, detail=None, required: bool = False) -> None:
        entry = {"ok": bool(ok), "label": label}
        if detail is not None:
            entry["detail"] = detail
        self.checks.append(entry)
        print(("PASS " if ok else "FAIL ") + label, file=sys.stderr)
        if required and not ok:
            raise Failure(f"{label}: {detail!r}")

    def require(self, ok: bool, label: str, detail=None) -> None:
        self.check(ok, label, detail, required=True)

    def shot(self, name: str) -> dict:
        path = self.out / name
        shot = self.app.shot(path)
        shot["sha256"] = sha256_file(path)
        shot["path"] = str(path)
        self.screenshots.append(shot)
        return shot

    def facts_now(self) -> dict:
        self.facts = read_facts(Path(self.session["dataDir"]))
        return self.facts


def capture_via_dialog(app: H.AppRun, url: str, content_type: str = "") -> None:
    app.click(".capture-button")
    app.wait(
        "!!document.querySelector('.capture-dialog[open]')",
        lambda value: value is True,
        10,
        "capture dialog",
    )
    app.set_input(".capture-dialog .field input", url)
    if content_type:
        app.set_select(".capture-dialog .field select", content_type)
    app.eval("document.querySelector('.capture-form').requestSubmit(); true")
    app.wait(
        "!document.querySelector('.capture-dialog[open]')",
        lambda value: value is True,
        60,
        "capture submit",
    )


def capture_and_wait(app: H.AppRun, url: str, content_type: str = "") -> dict:
    capture_via_dialog(app, url, content_type)
    item = H.find_item(app, url)
    final, _ = H.wait_extraction(app, item["id"], 120)
    return final


def open_from_inbox(app: H.AppRun, item_id: str) -> None:
    app.goto("#/inbox")
    selector = f".reading-row[data-item-id='{item_id}'] .row-open"
    app.wait(
        f"!!document.querySelector({json.dumps(selector)})",
        lambda value: value is True,
        15,
        "inbox row",
    )
    app.click(selector)
    app.wait(
        "!!document.querySelector('.reading-column')",
        lambda value: value is True,
        20,
        "reader",
    )


def select_in_library(app: H.AppRun, item_id: str) -> None:
    app.goto("#/library")
    app.wait(
        "!!document.querySelector('.item-card')",
        lambda value: value is True,
        15,
        "library cards",
    )
    app.click(f".item-card[data-item-id='{item_id}']")
    app.wait(
        "!!document.querySelector('.detail-panel')",
        lambda value: value is True,
        10,
        "detail panel",
    )


def db_rows(facts: dict, table: str) -> int:
    return int(facts["counts"].get(table, -1))


def journey_capture(ctx: DriveContext) -> dict:
    app = ctx.app
    app.goto("#/inbox")
    app.wait(
        "!!document.querySelector('.empty-state')",
        lambda value: value is True,
        15,
        "empty inbox",
    )
    empty = app.text(".empty-state")
    ctx.check(
        "Nothing waiting here yet" in empty,
        "Inbox is empty on a fresh data directory",
        empty[:120],
        required=True,
    )
    ctx.shot("01-empty-inbox.png")
    app.click(".capture-button")
    app.wait(
        "!!document.querySelector('.capture-dialog[open]')",
        lambda value: value is True,
        10,
        "capture dialog",
    )
    ctx.check(
        "Reader stores the fetched original" in app.text(".capture-dialog"),
        "Capture dialog shows the local-only hint",
    )
    ctx.check(
        bool(app.eval(
            "!!(document.querySelector('.capture-dialog .field input')"
            "&&document.querySelector('.capture-dialog .field select'))"
        )),
        "Capture dialog exposes the URL and type fields",
    )
    ctx.shot("02-capture-dialog.png")
    app.click(".capture-dialog [aria-label='Close capture']")
    app.wait(
        "!document.querySelector('.capture-dialog[open]')",
        lambda value: value is True,
        10,
        "capture dialog closed",
    )

    blog_url = f"{ctx.server.base}/blog.html"
    blog = capture_and_wait(app, blog_url)
    ctx.check(blog["extractionState"] == "succeeded", "captured blog extraction succeeded",
              blog.get("failureCode"))
    ctx.check(blog["type"] == "blog", "Auto infers the blog content type", blog["type"])
    ctx.check(bool(blog["title"]), "captured blog has a title", blog["title"])
    app.goto("#/inbox")
    app.wait(
        "document.querySelectorAll('.reading-row').length",
        lambda value: value == 1,
        15,
        "one inbox row",
    )
    app.wait(
        "document.querySelector('.reading-row .row-title')"
        "?document.querySelector('.reading-row .row-title').innerText:''",
        lambda value: value == blog["title"],
        15,
        "inbox row title",
    )
    row = app.text(".reading-row")
    ctx.check(blog["title"] in row and "Extracting" not in row,
              "Inbox row renders the captured and extracted item", row[:160])
    ctx.shot("03-inbox-row.png")

    before = H.find_item(app, blog_url)
    capture_via_dialog(app, blog_url, "blog")
    app.wait(
        "document.body.innerText.includes('Already in your library')",
        lambda value: value is True,
        10,
        "duplicate toast",
    )
    after = H.find_item(app, blog_url)
    ctx.check(before["id"] == after["id"], "re-capturing the same URL keeps one canonical item")

    restricted_url = f"{ctx.server.base}/restricted"
    restricted = capture_and_wait(app, restricted_url)
    ctx.check(restricted["extractionState"] == "failed", "a restricted page fails extraction")
    ctx.check(restricted["failureCode"] == "restricted", "the failure carries a stable code",
              restricted.get("failureCode"))
    app.goto(f"#/item/{restricted['id']}")
    app.wait(
        "document.body.innerText.includes('Extraction failed')",
        lambda value: value is True,
        15,
        "failure reader",
    )
    ctx.shot("04-restricted-reader.png")

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "content_items") == 2, "SQLite holds two canonical items",
              db_rows(facts, "content_items"), required=True)
    ctx.check(db_rows(facts, "content_versions") == 2, "SQLite holds one version per item",
              db_rows(facts, "content_versions"))
    return facts


def journey_reader(ctx: DriveContext) -> dict:
    app = ctx.app
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    ctx.require(blog["extractionState"] == "succeeded", "reader fixture extracted")
    open_from_inbox(app, blog["id"])
    opened = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "reading",
        "open marks reading",
    )
    ctx.check(opened["readingState"] == "reading", "opening the Reader marks the item Reading")
    ctx.check("Capture should be boring" in app.text(".reading-column"),
              "Reader renders the normalized article text")
    ctx.shot("01-reader-open.png")

    app.click("[data-action='progress-50']")
    progress = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["progressBps"] == 5000,
        "progress 50",
    )
    ctx.check(progress["progressBps"] == 5000, "the 50% control records 5000 basis points")
    ctx.check("50%" in app.text(".progress-label"), "Reader shows 50% progress",
              app.text(".progress-label"))

    app.click("[data-action='finish-read']")
    finished = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "finished" and value["completion"] == "read",
        "finish read",
    )
    ctx.check(finished["completion"] == "read", "Finish read records the Read completion")
    ctx.check("Finished" in app.text(".reading-state-line"), "Reader shows the Finished state")
    ctx.shot("02-reader-finished.png")

    app.click("[data-action='reopen']")
    reopened = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "reading" and not value["completion"],
        "reopen",
    )
    ctx.check(reopened["readingState"] == "reading" and not reopened["completion"],
              "Reopen clears the current completion")

    app.click("[data-action='finish-skimmed']")
    skimmed = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "finished" and value["completion"] == "skimmed",
        "finish skimmed",
    )
    ctx.check(skimmed["completion"] == "skimmed", "Finish skimmed records Skimmed")

    app.click("[data-action='archive']")
    archived = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["archived"],
        "archive",
    )
    ctx.check(archived["archived"], "Archive marks the item archived")
    ctx.check(skimmed["completion"] == archived["completion"],
              "Archive leaves the completion untouched", archived["completion"])
    app.wait(
        "!!document.querySelector('.toast-undo')",
        lambda value: value is True,
        8,
        "archive undo",
    )
    ctx.shot("03-reader-archived.png")
    app.click(".toast-undo")
    restored = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: not value["archived"],
        "archive undo",
    )
    ctx.check(not restored["archived"], "Archive Undo restores the item")

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "content_items") == 1, "SQLite keeps one item",
              db_rows(facts, "content_items"))
    ctx.check(facts["content"][0]["reading_state"] == "finished",
              "SQLite stores the finished reading state", facts["content"][0])
    ctx.check(facts["content"][0]["completion_kind"] == "skimmed",
              "SQLite stores the skimmed completion", facts["content"][0])
    ctx.check(facts["content"][0]["archived_at_ms"] is None,
              "SQLite shows the undo cleared the archive", facts["content"][0])
    events = facts["counts"]["reading_events"]
    ctx.check(events >= 6, "SQLite keeps the reading event trail", events)
    return facts


def journey_today(ctx: DriveContext) -> dict:
    app = ctx.app
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    report = capture_and_wait(app, f"{ctx.server.base}/report.html", "tech_report")
    ctx.require(blog["extractionState"] == "succeeded", "continue fixture extracted")
    ctx.require(report["extractionState"] == "succeeded", "shortlist fixture extracted")

    open_from_inbox(app, blog["id"])
    H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "reading",
        "blog reading",
    )
    select_in_library(app, report["id"])
    app.click(".detail-panel [data-action='shortlist']")
    H.wait_api(
        app,
        "ReaderService.GetItem",
        (report["id"],),
        lambda value: value["shortlisted"] and value["readingState"] == "unread",
        "report shortlisted without opening",
    )

    app.goto("#/today")
    app.wait(
        "document.querySelectorAll('.today-row').length",
        lambda value: value == 2,
        15,
        "two today rows",
    )
    today = H.wait_api(
        app,
        "ReadingService.Today",
        (),
        lambda value: [entry["item"]["id"] for entry in value["entries"]]
        == [blog["id"], report["id"]],
        "today order",
    )
    ctx.check([entry["source"] for entry in today["entries"]] == ["continue", "shortlist"],
              "Today shows Continue Reading and Shortlist", [entry["source"] for entry in today["entries"]])
    ctx.shot("01-today.png")

    app.click(f".today-row[data-item-id='{report['id']}'] [data-action='move-up']")
    moved = H.wait_api(
        app,
        "ReadingService.Today",
        (),
        lambda value: value["entries"][0]["item"]["id"] == report["id"],
        "today reorder",
    )
    ctx.check(moved["entries"][0]["item"]["id"] == report["id"],
              "the up control moves the shortlist item to the top")
    ctx.check(moved["entries"][0]["source"] == "shortlist",
              "the moved row keeps its Shortlist source")

    app.click(f".today-row[data-item-id='{blog['id']}'] [data-action='hide-today']")
    hidden = H.wait_api(
        app,
        "ReadingService.Today",
        (),
        lambda value: all(entry["item"]["id"] != blog["id"] for entry in value["entries"])
        and any(entry["item"]["id"] == blog["id"] for entry in value["hidden"]),
        "today hide",
    )
    ctx.check(len(hidden["hidden"]) == 1, "Remove hides the row and lists it under Hidden")
    kept = app.go("ReaderService.GetItem", blog["id"])
    ctx.check(kept["readingState"] == "reading", "Remove does not change the reading state",
              kept["readingState"])
    app.eval("document.querySelector('.hidden-today summary').click(); true")
    app.wait(
        f"!!document.querySelector(\".hidden-today [data-item-id='{blog['id']}'] [data-action='unhide-today']\")",
        lambda value: value is True,
        10,
        "hidden today row",
    )
    app.click(f".hidden-today [data-item-id='{blog['id']}'] [data-action='unhide-today']")
    restored = H.wait_api(
        app,
        "ReadingService.Today",
        (),
        lambda value: [entry["item"]["id"] for entry in value["entries"]]
        == [report["id"], blog["id"]],
        "today restore",
    )
    ctx.check(restored["entries"][1]["item"]["id"] == blog["id"],
              "Unhide restores the row in its slot")
    ctx.shot("02-today-restored.png")

    app.set_input("[aria-label='Stale threshold in days']", "10")
    H.wait_button(app, ".stale-threshold button", "Save", "stale save ready")
    review = H.wait_api(
        app,
        "ReadingService.Review",
        (),
        lambda value: value["staleDays"] == 10,
        "stale threshold",
    )
    ctx.check(review["staleDays"] == 10, "the stale threshold is editable and saved")
    ctx.check(app.text("[data-review-count='saved']") == str(review["saved"]),
              "the weekly review shows the API saved count")

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "today_overrides") == 2,
              "SQLite keeps one Today override per row", db_rows(facts, "today_overrides"))
    ctx.check(facts["todayHidden"] == 0, "SQLite shows no row left hidden", facts["todayHidden"])
    ctx.check(facts["settings"].get("review.stale_days") == "10",
              "SQLite stores the stale threshold", facts["settings"])
    return facts


def journey_library(ctx: DriveContext) -> dict:
    app = ctx.app
    paper = capture_and_wait(app, f"{ctx.server.base}/paper.html", "paper")
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    ctx.require(paper["type"] == "paper", "paper fixture typed as Paper", paper["type"])
    ctx.require(blog["extractionState"] == "succeeded", "blog fixture extracted")
    app.goto("#/library")
    app.wait(
        "document.querySelectorAll('.item-card').length",
        lambda value: value == 2,
        15,
        "two library cards",
    )
    ctx.shot("01-library.png")

    app.click_text(".segmented button", "Paper")
    app.wait(
        "document.querySelectorAll('.item-card').length",
        lambda value: value == 1,
        10,
        "paper filter",
    )
    filtered = app.text(".item-card")
    ctx.check(paper["title"] in filtered and blog["title"] not in filtered,
              "the Paper segment filters the Library")

    app.set_input("[aria-label='Saved view name']", "Papers to read")
    app.click_text(".save-view-form button", "Save view")
    views = H.wait_api(
        app,
        "ReadingService.ListSavedViews",
        (),
        lambda value: any(view["name"] == "Papers to read" for view in value),
        "saved view",
    )
    saved = next(view for view in views if view["name"] == "Papers to read")
    ctx.check(saved["type"] == "paper", "the saved view stores the Paper filter",
              saved["type"])
    app.click(".saved-view .pin-button")
    pinned = H.wait_api(
        app,
        "ReadingService.ListSavedViews",
        (),
        lambda value: any(view["id"] == saved["id"] and view["pinned"] for view in value),
        "pin view",
    )
    ctx.check(any(view["id"] == saved["id"] and view["pinned"] for view in pinned),
              "the saved view pins")

    app.click_text(".segmented button", "All types")
    app.wait(
        "document.querySelectorAll('.item-card').length",
        lambda value: value == 2,
        10,
        "all types",
    )
    app.click(".saved-view-name")
    app.wait(
        "document.querySelectorAll('.item-card').length",
        lambda value: value == 1,
        10,
        "apply saved view",
    )
    ctx.check(paper["title"] in app.text(".item-card"),
              "applying the saved view restores the Paper filter")
    ctx.shot("02-library-saved-view.png")

    app.click(".saved-view .tag-remove")
    H.wait_api(
        app,
        "ReadingService.ListSavedViews",
        (),
        lambda value: all(view["id"] != saved["id"] for view in value),
        "delete saved view",
    )
    ctx.check(
        all(view["id"] != saved["id"] for view in app.go("ReadingService.ListSavedViews")),
        "the delete control removes only that saved view",
    )

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "saved_views") == 0, "SQLite has no saved view after deletion",
              db_rows(facts, "saved_views"))
    ctx.check(db_rows(facts, "content_items") == 2, "deleting a view keeps both items",
              db_rows(facts, "content_items"))
    return facts


def journey_notes(ctx: DriveContext) -> dict:
    app = ctx.app
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    ctx.require(blog["extractionState"] == "succeeded", "notes fixture extracted")
    open_from_inbox(app, blog["id"])
    app.set_input(".notes-panel [aria-label='New note title']", "Quiet machine note")
    app.set_textarea(
        ".notes-panel [aria-label='New note markdown']",
        "A durable note with a source link and a clear question.",
    )
    app.click_text(".notes-panel button", "Add note")
    first = H.wait_api(
        app,
        "ReadingService.ListNotes",
        (blog["id"], ""),
        lambda value: any(note["title"] == "Quiet machine note" for note in value["notes"]),
        "note saved",
    )
    ctx.check(first["notes"][0]["revision"] == 1, "a new note starts at revision 1")

    passage = app.select_phrase("Capture should be boring")
    app.wait(
        "!!document.querySelector('.selection-toolbar')",
        lambda value: value is True,
        8,
        "selection toolbar",
    )
    ctx.shot("01-selection-toolbar.png")
    app.click_text(".selection-toolbar button", "Save Passage")
    selections = H.wait_api(
        app,
        "ReadingService.ListSelections",
        (blog["id"],),
        lambda value: len(value["passages"]) >= 1,
        "passage saved",
    )
    ctx.check(selections["passages"][0]["quote"] == passage["quote"],
              "the saved passage keeps the exact quote", selections["passages"][0]["quote"])

    app.select_phrase("Duplicates are a product decision")
    app.wait(
        "!!document.querySelector('.selection-toolbar')",
        lambda value: value is True,
        8,
        "selection toolbar again",
    )
    app.click_text(".selection-toolbar button", "Highlight")
    H.wait_api(
        app,
        "ReadingService.ListSelections",
        (blog["id"],),
        lambda value: len(value["highlights"]) >= 1,
        "highlight saved",
    )
    ctx.check(True, "Highlight saves a second kind of selection")

    app.select_phrase("Retry creates a new immutable attempt")
    app.wait(
        "!!document.querySelector('.selection-toolbar')",
        lambda value: value is True,
        8,
        "selection toolbar for note",
    )
    app.click_text(".selection-toolbar button", "Note")
    app.set_input("[aria-label='Selection note title']", "Retry note")
    app.set_textarea(
        "[aria-label='Selection note markdown']",
        "> Retry creates a new immutable attempt\n\nThe note keeps the source link.",
    )
    app.click_text(".selection-toolbar button", "Save note")
    notes = H.wait_api(
        app,
        "ReadingService.ListNotes",
        (blog["id"], ""),
        lambda value: any(note["title"] == "Retry note" and len(note["sources"]) == 2
                          for note in value["notes"]),
        "selection note",
    )
    retry = next(note for note in notes["notes"] if note["title"] == "Retry note")
    kinds = sorted({source["kind"] for source in retry["sources"]})
    ctx.check(kinds == ["content", "passage"], "a selection note has typed content and passage sources", kinds)
    passage_source = next(source for source in retry["sources"] if source["kind"] == "passage")
    ctx.check(bool(passage_source.get("blockId")) and bool(passage_source.get("quote")),
              "the passage source carries a block id and quote", passage_source)

    app.goto("#/notes")
    app.wait(
        "!!document.querySelector('.note-item')",
        lambda value: value is True,
        15,
        "notes view",
    )
    listed = app.text(".note-list")
    ctx.check("Quiet machine note" in listed and "Retry note" in listed,
              "Notes view lists both notes", listed[:160])
    app.click_text(".note-item", "Retry note")
    app.wait(
        "!!document.querySelector('[data-action=\"open-source-passage\"]')",
        lambda value: value is True,
        10,
        "note passage source",
    )
    app.click("[data-action='open-source-passage']")
    app.wait(
        "location.hash",
        lambda value: value == f"#/item/{blog['id']}",
        15,
        "note passage opens the source item",
    )
    cited = app.wait(
        "document.querySelector('[data-cited=\"true\"]')"
        "?document.querySelector('[data-cited=\"true\"]').innerText:''",
        lambda value: "Retry creates a new immutable attempt" in (value or ""),
        15,
        "cited block",
    )
    ctx.check("Retry creates a new immutable attempt" in cited,
              "Open passage returns to the cited block")
    ctx.shot("02-notes-source.png")

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "notes") == 2, "SQLite stores both notes", db_rows(facts, "notes"))
    ctx.check(db_rows(facts, "passages") == 2,
              "SQLite stores the saved passage and the note's source passage",
              db_rows(facts, "passages"))
    ctx.check(db_rows(facts, "highlights") == 1, "SQLite stores the highlight",
              db_rows(facts, "highlights"))
    ctx.check(db_rows(facts, "note_links") == 2, "SQLite links the selection note to both sources",
              db_rows(facts, "note_links"))
    ctx.check(db_rows(facts, "notes") >= 2 and db_rows(facts, "note_links") >= 2,
              "note rows and source links are persisted side effects")
    return facts


FEATURES = {
    "capture-inbox": journey_capture,
    "reader-controls": journey_reader,
    "today-queue": journey_today,
    "library-views": journey_library,
    "notes-selections": journey_notes,
}


def render_report(result: dict) -> str:
    lines = [
        f"# {result['feature']} verification",
        "",
        f"- Run: `{result['runId']}`",
        f"- Feature: `{result['feature']}`",
        f"- Command: `{result['command']}`",
        f"- App: `{result['app']}` (`{result['appSha256'][:16]}...`)",
        f"- Git head: `{result['gitHead']}`",
        f"- Data directory: `{result['dataDir']}`",
        f"- Fixtures: `{result['fixtureBase']}`",
        f"- Seconds: {result['seconds']}",
        f"- Overall: {'PASS' if result['ok'] else 'FAIL'}",
        "",
        "## Checks",
        "",
    ]
    for entry in result["checks"]:
        lines.append(f"- {'PASS' if entry['ok'] else 'FAIL'} {entry['label']}")
    lines.extend(["", "## Side effects", "", "| Fact | Value |", "| --- | --- |"])
    counts = result.get("facts", {}).get("counts", {})
    for table in TABLES:
        lines.append(f"| `{table}` rows | {counts.get(table)} |")
    lines.append(f"| `today_overrides` hidden | {result.get('facts', {}).get('todayHidden')} |")
    lines.append(f"| `review.stale_days` | {result.get('facts', {}).get('settings', {}).get('review.stale_days')} |")
    lines.extend(["", "## Screenshots", ""])
    for shot in result["screenshots"]:
        lines.append(
            f"- `{shot['path']}` ({shot['width']}x{shot['height']}, {shot['bytes']} bytes, "
            f"sha256 `{shot['sha256'][:16]}`)"
        )
    lines.append("")
    return "\n".join(lines)


def journey_names() -> str:
    return ", ".join(FEATURES)


def command_drive(args) -> dict:
    run_dir = Path(args.run_dir).resolve()
    session = load_session(run_dir)
    if session.get("state") != "running":
        raise CliError(f"session is {session.get('state')!r}, not running", EXIT_USAGE)
    before = read_facts(Path(session["dataDir"]))
    if before["counts"]["content_items"] != 0:
        raise CliError("run is not fresh: content_items is not empty", EXIT_USAGE,
                       counts=before["counts"])
    doctor = doctor_checks(session, min(args.timeout, 15))
    if not doctor["ok"]:
        failed = [entry["label"] for entry in doctor["checks"] if not entry["ok"]]
        raise CliError("doctor failed before drive: " + "; ".join(failed), EXIT_CHECK,
                       checks=doctor["checks"])
    evidence_dir = Path(session["evidenceDir"])
    evidence_dir.mkdir(parents=True, exist_ok=True)
    feature_dir = evidence_dir / args.feature
    if (feature_dir / "evidence.json").is_file():
        raise CliError(f"{args.feature} already has evidence in {feature_dir}; launch a new run",
                       EXIT_USAGE)
    started = time.perf_counter()
    started_at = now_iso()
    server = None
    app_view = None
    ctx = None
    error = None
    fixture_base = ""
    try:
        with wall_clock(args.timeout, "drive"):
            server = H.FixtureServer()
            fixture_base = server.base
            app_view = attach(session, min(args.timeout, 30))
            ready = app_view.wait(
                "document.documentElement.dataset.appReady",
                lambda value: value == "true",
                15,
                "app ready",
            )
            if ready != "true":
                raise CliError("app did not report ready", EXIT_CHECK)
            ctx = DriveContext(app_view, session, args.feature, server, evidence_dir)
            facts = FEATURES[args.feature](ctx)
    except TimeoutError as err:
        error = str(err)
        if ctx is not None:
            ctx.check(False, "drive finished within the timeout", error)
    except CliError:
        raise
    except (Failure, OSError) as err:
        error = str(err)
        if ctx is not None:
            ctx.check(False, "drive completed without an exception", error)
    except Exception as err:
        error = f"{type(err).__name__}: {err}"
        if ctx is not None:
            ctx.check(False, "drive completed without an exception", error)
    finally:
        if server is not None:
            server.close()
        if app_view is not None:
            detach(app_view)
    if ctx is None:
        ctx = DriveContext.__new__(DriveContext)
        ctx.checks = [{"ok": False, "label": "drive started", "detail": error}]
        ctx.screenshots = []
        ctx.facts = {}
        ctx.out = feature_dir
    fixture_closed = True
    if fixture_base:
        port = int(fixture_base.rsplit(":", 1)[1])
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        probe.settimeout(0.5)
        try:
            fixture_closed = probe.connect_ex(("127.0.0.1", port)) != 0
        finally:
            probe.close()
    ctx.check(fixture_closed, "fixture server port is closed after drive")
    if not ctx.facts:
        with contextlib.suppress(CliError):
            ctx.facts = read_facts(Path(session["dataDir"]))
    seconds = round(time.perf_counter() - started, 3)
    result = {
        "schema": SCHEMA,
        "ok": error is None and bool(ctx.checks) and all(entry["ok"] for entry in ctx.checks),
        "runId": session.get("runId"),
        "feature": args.feature,
        "command": " ".join(
            ["python3", "tools/verify/reader_verify.py", "drive", "--run-dir", str(run_dir),
             "--feature", args.feature]
        ),
        "app": session.get("app"),
        "appSha256": session.get("appSha256"),
        "gitHead": session.get("gitHead"),
        "dataDir": session.get("dataDir"),
        "fixtureBase": fixture_base,
        "startedAt": started_at,
        "finishedAt": now_iso(),
        "seconds": seconds,
        "checks": ctx.checks,
        "screenshots": ctx.screenshots,
        "facts": ctx.facts,
    }
    if error:
        result["error"] = error
    write_json(feature_dir / "evidence.json", result)
    (feature_dir / "report.md").write_text(render_report(result) + "\n")
    if not result["ok"]:
        failed = [entry["label"] for entry in result["checks"] if not entry["ok"]]
        result["error"] = result.get("error") or "failed: " + "; ".join(failed)
    return result




def command_cycle(args) -> dict:
    app = Path(args.app).resolve()
    root = Path(args.root).resolve()
    run_id = args.run_id or new_run_id()
    phases: dict[str, dict] = {}
    launch_result = None
    failure: CliError | None = None
    candidate = root / "runs" / run_id
    existed_before = candidate.exists()
    try:
        started = time.perf_counter()
        launch_result = command_launch(
            argparse.Namespace(
                app=str(app),
                root=str(root),
                run_id=run_id,
                timeout=min(args.timeout, 45),
            )
        )
        phases["launch"] = {"ok": True, "seconds": round(time.perf_counter() - started, 3),
                            "pid": launch_result["pid"]}
        run_dir = Path(launch_result["runDir"])
        started = time.perf_counter()
        doctor = command_doctor(argparse.Namespace(run_dir=str(run_dir), timeout=15))
        phases["doctor"] = {"ok": doctor["ok"], "seconds": round(time.perf_counter() - started, 3)}
        if not doctor["ok"]:
            raise CliError(doctor.get("error", "doctor failed"), EXIT_CHECK)
        started = time.perf_counter()
        drive = command_drive(
            argparse.Namespace(
                run_dir=str(run_dir), feature=args.feature, timeout=args.timeout
            )
        )
        phases["drive"] = {"ok": drive["ok"], "seconds": round(time.perf_counter() - started, 3),
                           "checks": len(drive["checks"]),
                           "screenshots": len(drive["screenshots"])}
        if not drive["ok"]:
            raise CliError(drive.get("error", "drive failed"), EXIT_CHECK)
    except Exception as err:
        failure = cycle_error(err)
    finally:
        if launch_result is None and not existed_before and session_path(candidate).is_file():
            launch_result = {"runDir": str(candidate)}
        if launch_result is not None:
            started = time.perf_counter()
            try:
                cleanup = command_cleanup(
                    argparse.Namespace(run_dir=launch_result["runDir"], timeout=30)
                )
                phases["cleanup"] = {
                    "ok": cleanup["ok"],
                    "seconds": round(time.perf_counter() - started, 3),
                }
                if not cleanup["ok"]:
                    failure = failure or CliError("cleanup failed", EXIT_CHECK,
                                                  checks=cleanup.get("checks"))
            except Exception as err:
                phases["cleanup"] = {"ok": False, "seconds": round(time.perf_counter() - started, 3),
                                     "error": str(err)}
                failure = failure or cycle_error(err)
    checked = None
    if launch_result is not None:
        started = time.perf_counter()
        with contextlib.suppress(Exception):
            checked = command_evidence(
                argparse.Namespace(run_dir=launch_result["runDir"])
            )
        phases["evidence"] = {
            "ok": bool(checked and checked["ok"]),
            "seconds": round(time.perf_counter() - started, 3),
        }
    result = {
        "ok": failure is None
        and launch_result is not None
        and checked is not None
        and checked["ok"],
        "runId": run_id,
        "runDir": launch_result["runDir"] if launch_result else None,
        "feature": args.feature,
        "phases": phases,
        "evidence": checked,
    }
    if failure is not None:
        detail = {
            "runId": run_id,
            "runDir": result["runDir"],
            "feature": args.feature,
            "phases": phases,
            "evidence": checked,
        }
        detail.update(failure.detail)
        raise CliError(str(failure), failure.code, **detail)
    return result




def seconds(value: str) -> float:
    try:
        parsed = float(value)
    except ValueError as err:
        raise argparse.ArgumentTypeError(f"not a number: {value}") from err
    if not 1 <= parsed <= 900:
        raise argparse.ArgumentTypeError("timeout must be between 1 and 900 seconds")
    return parsed


def feature(value: str) -> str:
    if value not in FEATURES:
        raise argparse.ArgumentTypeError(f"unknown feature: {value}; choose {journey_names()}")
    return value


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = root.add_subparsers(dest="command", required=True)

    build = commands.add_parser("build", help="build the e2e app and its frontend once")
    build.add_argument("--out", default=str(DEFAULT_APP))
    build.add_argument("--timeout", type=seconds, default=300)
    build.add_argument("--skip-frontend", action="store_true",
                       help="reuse the existing frontend/dist build")
    build.set_defaults(func=command_build)

    launch = commands.add_parser("launch", help="start the app in an isolated run directory")
    launch.add_argument("--app", default=str(DEFAULT_APP))
    launch.add_argument("--root", default=os.environ.get("MAX_READER_VERIFY_ROOT", str(DEFAULT_ROOT)))
    launch.add_argument("--run-id", default="")
    launch.add_argument("--timeout", type=seconds, default=45)
    launch.set_defaults(func=command_launch)

    doctor = commands.add_parser("doctor", help="read-only health check of a launched run")
    doctor.add_argument("--run-dir", required=True)
    doctor.add_argument("--timeout", type=seconds, default=15)
    doctor.set_defaults(func=command_doctor)

    drive = commands.add_parser("drive", help="drive one mapped feature and capture evidence")
    drive.add_argument("--run-dir", required=True)
    drive.add_argument("--feature", required=True, type=feature)
    drive.add_argument("--timeout", type=seconds, default=180)
    drive.set_defaults(func=command_drive)

    evidence = commands.add_parser("evidence", help="verify evidence files still match")
    evidence.add_argument("--run-dir", required=True)
    evidence.set_defaults(func=command_evidence)

    cleanup = commands.add_parser("cleanup", help="stop the owned app and remove its scratch data")
    cleanup.add_argument("--run-dir", required=True)
    cleanup.add_argument("--timeout", type=seconds, default=30)
    cleanup.set_defaults(func=command_cleanup)

    cycle = commands.add_parser("cycle", help="launch, doctor, drive, cleanup, check evidence")
    cycle.add_argument("--feature", required=True, type=feature)
    cycle.add_argument("--app", default=str(DEFAULT_APP))
    cycle.add_argument("--root", default=os.environ.get("MAX_READER_VERIFY_ROOT", str(DEFAULT_ROOT)))
    cycle.add_argument("--run-id", default="")
    cycle.add_argument("--timeout", type=seconds, default=180)
    cycle.set_defaults(func=command_cycle)
    return root


def main(argv: list[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        result = args.func(args)
    except CliError as err:
        payload = {"ok": False, "error": str(err), "code": err.code}
        payload.update(err.detail)
        print(json.dumps(payload, indent=2))
        return err.code
    except (Failure, TimeoutError, OSError) as err:
        print(json.dumps({"ok": False, "error": str(err), "code": EXIT_ENV}, indent=2))
        return EXIT_ENV
    print(json.dumps(result, indent=2))
    if isinstance(result, dict) and result.get("ok") is True:
        return EXIT_PASS
    return EXIT_CHECK


if __name__ == "__main__":
    sys.exit(main())
