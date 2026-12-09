#!/usr/bin/env python3
"""Launch, doctor, drive, and clean up the real macOS Reader."""

from __future__ import annotations

import argparse
import contextlib
import datetime
import hashlib
import importlib.util
import json
import os
import plistlib
import random
import re
import shutil
import signal
import socket
import sqlite3
import statistics
import stat
import subprocess
import sys
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

from corpus_fixtures import CorpusPack, CorpusServer, minimal_pdf  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
HARNESS_PATH = ROOT / "scripts" / "reader-e2e" / "drive.py"
PACKAGE_SCRIPT = ROOT / "tools" / "package" / "build_app.py"
DEFAULT_ROOT = Path("/tmp/max-reader-verify")
DEFAULT_APP = ROOT / "build" / "reader-e2e"
CORPUS_CACHE = ROOT / ".cache" / "corpus"
AGENT_MODEL = "magpie/dgx-spark/Inkling-2-Mini"
AGENT_PROVIDER, AGENT_MODEL_ID = AGENT_MODEL.split("/", 1)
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
    "tag_aliases",
    "tag_merges",
    "tag_audit",
    "tag_delete_proposals",
    "relations",
    "relation_citations",
    "relation_dismissals",
    "reading_recommendations",
    "agent_tasks",
    "agent_task_inputs",
    "chat_messages",
    "chat_citations",
    "summaries",
    "summary_claims",
    "summary_citations",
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


def bundle_asset_paths(bundle: Path) -> dict[str, Path]:
    resources = bundle / "Contents" / "Resources"
    return {
        "sqlite-native": resources / "libSqlitecore.dylib",
        "pdfium-wasm": resources / "pdfium.wasm",
        "notices": resources / "third-party" / "THIRD_PARTY_NOTICES.md",
    }


def resolve_app(app: Path) -> tuple[Path, Path | None]:
    """Return the executable to launch and the bundle that contains it."""
    if app.suffix == ".app" or app.is_dir():
        info_path = app / "Contents" / "Info.plist"
        if not info_path.is_file():
            raise CliError(f"not an app bundle: {app}", EXIT_USAGE)
        try:
            info = plistlib.loads(info_path.read_bytes())
        except (OSError, ValueError) as err:
            raise CliError(f"cannot read {info_path}: {err}", EXIT_USAGE)
        name = info.get("CFBundleExecutable")
        if not name:
            raise CliError(f"{info_path} has no CFBundleExecutable", EXIT_USAGE)
        return app / "Contents" / "MacOS" / name, app
    return app, None


def bundle_details(bundle: Path) -> dict:
    info_path = bundle / "Contents" / "Info.plist"
    info = plistlib.loads(info_path.read_bytes())
    executable, _ = resolve_app(bundle)
    assets = {}
    for role, path in bundle_asset_paths(bundle).items():
        assets[role] = {
            "path": str(path.relative_to(bundle)),
            "exists": path.is_file(),
            "bytes": path.stat().st_size if path.is_file() else None,
            "sha256": sha256_file(path) if path.is_file() else None,
        }
    return {
        "path": str(bundle),
        "identifier": info.get("CFBundleIdentifier"),
        "version": info.get("CFBundleShortVersionString"),
        "executable": str(executable),
        "bytes": sum(p.stat().st_size for p in bundle.rglob("*") if p.is_file()),
        "assets": assets,
    }


def bundle_problems(session: dict) -> tuple[list[dict], list[str]]:
    """Check a recorded bundle still matches the assets launch recorded."""
    checks: list[dict] = []
    problems: list[str] = []
    recorded = session.get("bundle")
    if not recorded:
        return checks, problems
    bundle = Path(recorded["path"])
    exists = bundle.is_dir()
    checks.append({"ok": exists, "label": "recorded app bundle exists", "detail": str(bundle)})
    if not exists:
        problems.append(f"app bundle is missing: {bundle}")
        return checks, problems
    try:
        current = bundle_details(bundle)
    except (OSError, ValueError, CliError) as err:
        checks.append({"ok": False, "label": "app bundle metadata is readable", "detail": str(err)})
        problems.append(f"app bundle metadata is unreadable: {err}")
        return checks, problems
    checks.append({
        "ok": current["executable"] == recorded.get("executable"),
        "label": "bundle executable path is unchanged",
        "detail": current["executable"],
    })
    checks.append({
        "ok": current["identifier"] == recorded.get("identifier")
        and current["version"] == recorded.get("version"),
        "label": "bundle identity and version are unchanged",
        "detail": {"identifier": current["identifier"], "version": current["version"]},
    })
    for role, expected in (recorded.get("assets") or {}).items():
        actual = current["assets"].get(role, {})
        ok = (
            actual.get("exists")
            and actual.get("sha256") == expected.get("sha256")
            and actual.get("bytes") == expected.get("bytes")
        )
        checks.append({
            "ok": ok,
            "label": f"bundled {role} asset is unchanged",
            "detail": {"sha256": actual.get("sha256"), "bytes": actual.get("bytes")},
        })
        if not ok:
            problems.append(f"bundled {role} asset changed: {actual.get('path')}")
    return checks, problems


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




def pin_agent_env() -> None:
    """Pin the live Agent target in the app's environment for this invocation."""
    os.environ["MAX_READER_AGENT_MODEL"] = AGENT_MODEL
    os.environ.pop("MAX_READER_AGENT_BIN", None)


def agent_snapshot(data_dir: Path) -> dict:
    database = data_dir / "reader.db"
    if not database.is_file():
        raise CliError(f"missing database: {database}", EXIT_CHECK)
    connection = sqlite3.connect(f"file:{database}?mode=ro", uri=True, timeout=5)
    try:
        columns = ("task_id", "kind", "state", "agent_id", "provider", "model",
                   "runtime_provider", "runtime_model", "first_result_ms",
                   "error_code", "error_message", "result_resource_id",
                   "content_id", "created_at_ms", "updated_at_ms", "started_at_ms")
        tasks = [
            dict(zip(columns, row))
            for row in connection.execute(
                "SELECT task_id, kind, state, agent_id, provider, model, "
                "runtime_provider, runtime_model, first_result_ms, error_code, "
                "error_message, result_resource_id, content_id, created_at_ms, "
                "updated_at_ms, started_at_ms FROM agent_tasks "
                "ORDER BY created_at_ms, task_id"
            )
        ]
        summaries = [
            dict(zip(("resource", "content_id", "task_id", "version", "agent_id",
                      "model_id", "language", "partial", "coverage", "created_at_ms"), row))
            for row in connection.execute(
                "SELECT summary_resource_id, content_id, task_id, version, agent_id, "
                "model_id, language, partial, coverage, created_at_ms FROM summaries "
                "ORDER BY content_id, version"
            )
        ]
        chat = [
            dict(zip(("message_id", "content_id", "task_id", "role", "agent_id",
                      "model_id", "language", "created_at_ms"), row))
            for row in connection.execute(
                "SELECT message_id, content_id, task_id, role, agent_id, model_id, "
                "language, created_at_ms FROM chat_messages ORDER BY created_at_ms, message_id"
            )
        ]
    finally:
        connection.close()
    return {"tasks": tasks, "summaries": summaries, "chat": chat}


def command_launch(args) -> dict:
    requested = Path(args.app).resolve()
    app, bundle = resolve_app(requested)
    if not app.is_file() or not os.access(app, os.X_OK):
        raise CliError(f"app is not executable: {requested}; run build first", EXIT_USAGE)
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
        "appRequested": str(requested),
        "appBundle": str(bundle) if bundle else "",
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
    if bundle is not None:
        session["bundle"] = bundle_details(bundle)
    save_session(run_dir, session)
    started = time.perf_counter()
    pin_agent_env()
    session["agentModel"] = AGENT_MODEL
    save_session(run_dir, session)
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
            "appBundle": str(bundle) if bundle else "",
            "bundle": session.get("bundle", {}).get("bytes"),
            "bundleBytes": session.get("bundle", {}).get("bytes"),
            "bundleDetails": session.get("bundle"),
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
    bundle_checks, bundle_issues = bundle_problems(session)
    checks.extend(bundle_checks)
    if bundle_issues:
        return {"ok": False, "checks": checks}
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
        existing = {
            name
            for (name,) in connection.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            )
        }
        counts = {
            table: (
                connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
                if table in existing
                else 0
            )
            for table in TABLES
        }
        settings = dict(connection.execute("SELECT key, value FROM settings").fetchall())
        hidden = connection.execute(
            "SELECT count(*) FROM today_overrides WHERE hidden_at_ms IS NOT NULL"
        ).fetchone()[0]
        content = [
            dict(zip(("id", "type", "reading_state", "completion_kind", "progress_bps",
                      "archived_at_ms"), row))
            for row in connection.execute(
                "SELECT content_id, content_type, reading_state, completion_kind, progress_bps, "
                "archived_at_ms FROM content_items ORDER BY acquired_at_ms"
            )
        ]
        versions = [
            dict(zip(("content_id", "ordinal", "state", "norm_bytes", "parser"), row))
            for row in connection.execute(
                "SELECT content_id, ordinal, extraction_state, normalized_size, parser "
                "FROM content_versions ORDER BY content_id, ordinal"
            )
        ]
        def optional(query: str, names: tuple) -> list[dict]:
            try:
                return [dict(zip(names, row)) for row in connection.execute(query)]
            except sqlite3.Error:
                return []

        agent_tasks = optional(
            "SELECT task_id, kind, state, agent_id, provider, model, "
            "runtime_provider, runtime_model, first_result_ms, error_code, "
            "error_message, result_resource_id, content_id, created_at_ms, "
            "updated_at_ms, started_at_ms FROM agent_tasks "
            "ORDER BY created_at_ms, task_id",
            ("id", "kind", "state", "agent", "provider", "model",
             "runtimeProvider", "runtimeModel", "firstResultMs", "errorCode",
             "errorMessage", "resultResource", "contentId", "createdAtMs",
             "updatedAtMs", "startedAtMs"),
        )
        summaries = optional(
            "SELECT summary_resource_id, content_id, task_id, version, agent_id, "
            "model_id, language, partial, coverage FROM summaries "
            "ORDER BY content_id, version",
            ("resource", "contentId", "taskId", "version", "agentId",
             "modelId", "language", "partial", "coverage"),
        )
        chat = optional(
            "SELECT message_id, content_id, task_id, role, agent_id, model_id, "
            "language FROM chat_messages ORDER BY created_at_ms, message_id",
            ("id", "contentId", "taskId", "role", "agentId", "modelId", "language"),
        )
        relations = optional(
            "SELECT relation_id, from_resource_id, to_resource_id, relation_type, "
            "from_version_id, to_version_id, rationale, evidence, origin, status, "
            "task_id FROM relations ORDER BY created_at_ms, relation_id",
            ("id", "fromId", "toId", "type", "fromVersion", "toVersion",
             "rationale", "evidence", "origin", "status", "taskId"),
        )
        relation_citations = optional(
            "SELECT relation_id, side, ordinal, version_id, block_id, quote, "
            "start_char, end_char, page FROM relation_citations "
            "ORDER BY relation_id, side, ordinal",
            ("relationId", "side", "ordinal", "versionId", "blockId", "quote",
             "startChar", "endChar", "page"),
        )
        recommendations = optional(
            "SELECT recommendation_id, content_id, task_id, reason, status "
            "FROM reading_recommendations ORDER BY created_at_ms, recommendation_id",
            ("id", "contentId", "taskId", "reason", "status"),
        )
        merges = optional(
            "SELECT merge_id, source_tag_id, target_tag_id, source_name, target_name, "
            "origin, moved_count, duplicate_count, created_at_ms, undone_at_ms, "
            "superseded_at_ms FROM tag_merges ORDER BY created_at_ms, merge_id",
            ("id", "sourceId", "targetId", "sourceName", "targetName", "origin",
             "moved", "duplicate", "createdAtMs", "undoneAtMs", "supersededAtMs"),
        )
        tag_audit = optional(
            "SELECT audit_id, tag_id, merge_id, action, origin, before, after "
            "FROM tag_audit ORDER BY created_at_ms, audit_id",
            ("id", "tagId", "mergeId", "action", "origin", "before", "after"),
        )
        delete_proposals = optional(
            "SELECT proposal_id, task_id, tag_id, tag_name, reason, resolved_at_ms "
            "FROM tag_delete_proposals ORDER BY created_at_ms, proposal_id",
            ("id", "taskId", "tagId", "tagName", "reason", "resolvedAtMs"),
        )
    finally:
        connection.close()
    return {
        "database": str(database),
        "counts": counts,
        "settings": settings,
        "todayHidden": hidden,
        "content": content,
        "versions": versions,
        "agentTasks": agent_tasks,
        "summaries": summaries,
        "chatMessages": chat,
        "relations": relations,
        "relationCitations": relation_citations,
        "recommendations": recommendations,
        "tagMerges": merges,
        "tagAudit": tag_audit,
        "tagDeleteProposals": delete_proposals,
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
        if report.get("ok") is not True:
            problems.append(
                f"feature {report_path.parent.name} failed: "
                + str(report.get("error") or "feature checks did not pass")
            )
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
    bundle_checks, bundle_issues = bundle_problems(session)
    if bundle_issues:
        problems.extend(bundle_issues)
    problems.extend(cleanup_problems)
    return {
        "ok": not problems,
        "runId": session.get("runId"),
        "runDir": str(run_dir),
        "evidenceDir": str(evidence_dir),
        "features": [path.parent.name for path in feature_reports],
        "cleaned": not cleanup_problems,
        "bundle": session.get("bundle", {}).get("path"),
        "bundleChecks": bundle_checks,
        "artifacts": artifacts,
        "files": evidence_files(evidence_dir) if evidence_dir.is_dir() else {},
        "problems": problems,
    }




def close_owned_process(session: dict, timeout: float) -> None:
    """Close the recorded app through its own socket, then signal that pid only."""
    pid = session.get("pid")
    if not isinstance(pid, int) or not process_alive(pid):
        return
    app_view = None
    try:
        app_view = attach(session, timeout)
        app_view.eval("window.mygo.window.close(); 'closing'")
    except (Failure, OSError, TimeoutError, CliError):
        pass
    finally:
        if app_view is not None:
            detach(app_view)
    deadline = time.time() + timeout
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
        close_owned_process(session, args.timeout)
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




def command_restart(args) -> dict:
    run_dir = Path(args.run_dir).resolve()
    session = load_session(run_dir)
    if session.get("state") != "running":
        raise CliError(f"session is {session.get('state')!r}, not running", EXIT_USAGE)
    if session.get("restart"):
        raise CliError("this run was already restarted", EXIT_USAGE)
    data_dir = Path(session["dataDir"])
    evidence_dir = Path(session["evidenceDir"])
    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None) -> bool:
        entry = {"ok": bool(ok), "label": label}
        if detail is not None:
            entry["detail"] = detail
        checks.append(entry)
        return bool(entry["ok"])

    doctor = doctor_checks(session, min(args.timeout, 15))
    if not doctor["ok"]:
        failed = [entry["label"] for entry in doctor["checks"] if not entry["ok"]]
        raise CliError("doctor failed before restart: " + "; ".join(failed), EXIT_CHECK,
                       checks=doctor["checks"])
    check(True, "doctor passed before restart")
    pre = agent_snapshot(data_dir)
    running = [task for task in pre["tasks"] if task["state"] == "running"]
    if not running:
        raise CliError("no running Agent task to interrupt; run the agent-summary-chat drive first",
                       EXIT_USAGE, tasks=pre["tasks"])
    interrupted = running[0]
    item_id = interrupted["content_id"]
    check(True, "a task was running before restart", interrupted["task_id"])
    before_summaries = len(pre["summaries"])
    before_chat = len(pre["chat"])
    before_tasks = len(pre["tasks"])

    started = time.perf_counter()
    evidence_dir.mkdir(parents=True, exist_ok=True)
    out = evidence_dir / "restart"
    out.mkdir(parents=True, exist_ok=True)
    app_view = None
    old_pid = session.get("pid")
    try:
        if app_view is None:
            app_view = attach(session, min(args.timeout, 20))
            app_view.shot(out / "01-running.png")
            detach(app_view)
            app_view = None
        old_log = Path(session["log"])
        if old_log.is_file():
            shutil.copyfile(old_log, out / "app-before-restart.log")
        close_owned_process(session, args.timeout)
        check(not process_alive(old_pid) if isinstance(old_pid, int) else True,
              "the app stopped with the task still running", old_pid)
        deadline = time.time() + 10
        socket_path = Path(session["socket"])
        while time.time() < deadline and socket_path.exists() and unix_socket_owners(str(socket_path)):
            time.sleep(0.1)
        pin_agent_env()
        relaunched = H.AppRun(Path(session["app"]), data_dir, run_dir, "automation")
        relaunched.__enter__()
        pid = relaunched.proc.pid
        lstart = ps_field(pid, "lstart")
        command = ps_field(pid, "command")
        if relaunched.auto is not None:
            relaunched.auto.close()
            relaunched.auto = None
        relaunched.log.close()
        session.update({
            "pid": pid,
            "psLstart": lstart,
            "psCommand": command,
            "restart": {
                "at": now_iso(),
                "previousPid": old_pid,
                "interruptedTask": interrupted["task_id"],
                "itemId": item_id,
            },
        })
        save_session(run_dir, session)
        check(bool(pid) and bool(lstart), "the app relaunched on the same data directory", pid)

        post = agent_snapshot(data_dir)
        after = next((task for task in post["tasks"] if task["task_id"] == interrupted["task_id"]), None)
        check(after is not None, "the interrupted task row survived restart")
        if after is not None:
            check(after["state"] == "failed", "restart marks the running task failed", after["state"])
            check(after["error_code"] == "interrupted",
                  "restart records the interrupted reason", after["error_code"])
            check(not after["result_resource_id"], "the interrupted task has no result resource",
                  after["result_resource_id"])
            check(after["runtime_provider"] == AGENT_PROVIDER and after["runtime_model"] == AGENT_MODEL_ID,
                  "restart keeps the observed target-model identity",
                  {"provider": after["runtime_provider"], "model": after["runtime_model"]})
        check(len(post["summaries"]) == before_summaries,
              "the interrupted task wrote no Summary artifact", len(post["summaries"]))
        check(len(post["chat"]) == before_chat,
              "the interrupted task wrote no Chat reply", len(post["chat"]))
        check(len(post["tasks"]) == before_tasks,
              "restart does not retry the interrupted task automatically", len(post["tasks"]))

        app_view = attach(session, min(args.timeout, 20))
        select_in_library(app_view, item_id)
        app_view.wait(
            "!!document.querySelector('.agent-tasks [data-task-state=\"failed\"]')",
            lambda value: value is True,
            20,
            "interrupted task visible",
        )
        detail = app_view.text(".agent-tasks")
        check("Interrupted when Max quit" in detail and "Failed" not in detail,
              "the panel says the run was interrupted by quitting, not that the Agent failed", detail[:160])
        shot = app_view.shot(out / "02-after-restart.png")
        shot["sha256"] = sha256_file(out / "02-after-restart.png")
        shot["path"] = str(out / "02-after-restart.png")
        screenshots = [shot]
        detach(app_view)
        app_view = None
        time.sleep(1.5)
        settled = agent_snapshot(data_dir)
        check(len(settled["summaries"]) == before_summaries,
              "no artifact appears after restart settles", len(settled["summaries"]))
        check(len(settled["tasks"]) == before_tasks,
              "no task appears after restart settles", len(settled["tasks"]))
    finally:
        if app_view is not None:
            detach(app_view)

    seconds = round(time.perf_counter() - started, 3)
    result = {
        "schema": SCHEMA,
        "ok": all(entry["ok"] for entry in checks),
        "runId": session.get("runId"),
        "feature": "restart",
        "command": " ".join(sys.argv),
        "app": session.get("app"),
        "appSha256": session.get("appSha256"),
        "gitHead": session.get("gitHead"),
        "dataDir": str(data_dir),
        "agentModel": AGENT_MODEL,
        "startedAt": now_iso(),
        "seconds": seconds,
        "checks": checks,
        "screenshots": screenshots if "screenshots" in locals() else [],
        "facts": {
            "before": {"tasks": before_tasks, "summaries": before_summaries, "chat": before_chat},
            "after": {
                "tasks": len(settled["tasks"]),
                "summaries": len(settled["summaries"]),
                "chat": len(settled["chat"]),
            },
            "interruptedTask": {
                "id": interrupted["task_id"],
                "state": after["state"] if after else None,
                "errorCode": after["error_code"] if after else None,
            },
        },
    }
    write_json(out / "evidence.json", result)
    lines = [
        "# restart verification",
        "",
        f"- Run: `{result['runId']}`",
        f"- App: `{result['app']}` (`{result['appSha256'][:16]}...`)",
        f"- Git head: `{result['gitHead']}`",
        f"- Agent model: `{AGENT_MODEL}`",
        f"- Seconds: {seconds}",
        f"- Overall: {'PASS' if result['ok'] else 'FAIL'}",
        "",
        "## Checks",
        "",
    ]
    lines.extend(f"- {'PASS' if entry['ok'] else 'FAIL'} {entry['label']}" for entry in checks)
    lines.extend(["", "## Screenshots", ""])
    for shot in result["screenshots"]:
        lines.append(f"- `{shot['path']}` ({shot['width']}x{shot['height']}, sha256 `{shot['sha256'][:16]}`)")
    (out / "report.md").write_text("\n".join(lines) + "\n")
    if not result["ok"]:
        failed = [entry["label"] for entry in checks if not entry["ok"]]
        result["error"] = "failed: " + "; ".join(failed)
    return result


def find_item_anywhere(app: H.AppRun, url: str) -> dict:
    cursor = ""
    while True:
        page = app.go("ReadingService.ListLibrary", cursor, "", "", "", "newest", timeout=30)
        for item in page.get("items") or []:
            if item.get("canonicalUrl") == url:
                return item
        cursor = page.get("nextCursor") or ""
        if not cursor:
            raise Failure(f"captured item {url} not found in Library")


@contextlib.contextmanager
def system_dark_mode(dark: bool):
    """Temporarily set the macOS appearance and always restore the previous one."""
    def read() -> bool | None:
        result = subprocess.run(
            [
                "osascript",
                "-e",
                'tell application "System Events" to tell appearance preferences to get dark mode',
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode != 0:
            raise CliError(f"cannot read the macOS appearance: {result.stderr.strip()}", EXIT_ENV)
        return result.stdout.strip() == "true"

    def write(value: bool) -> None:
        result = subprocess.run(
            [
                "osascript",
                "-e",
                'tell application "System Events" to tell appearance preferences to set dark mode to '
                + ("true" if value else "false"),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode != 0:
            raise CliError(f"cannot set the macOS appearance: {result.stderr.strip()}", EXIT_ENV)

    previous = read()
    if previous != dark:
        write(dark)
    try:
        yield
    finally:
        if previous != dark:
            with contextlib.suppress(Exception):
                write(previous)


class DriveContext:
    def __init__(self, app: H.AppRun, session: dict, feature: str, server, evidence_dir: Path,
                 agent: str = "pi"):
        self.app = app
        self.session = session
        self.feature = feature
        self.agent = agent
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
        settled = front_and_settle(self.app, self.session.get("pid"))
        shot = self.app.shot(path)
        shot["settled"] = settled
        shot["sha256"] = sha256_file(path)
        shot["path"] = str(path)
        self.screenshots.append(shot)
        return shot

    def facts_now(self) -> dict:
        self.facts = read_facts(Path(self.session["dataDir"]))
        return self.facts


SETTLED_JS = (
    "document.getAnimations().every(a => a.playState !== 'running'"
    " || (a.effect && a.effect.getTiming().iterations === Infinity))"
)


def front_and_settle(app: H.AppRun, pid, timeout: float = 2.0) -> bool:
    """Bring the app window to the front, then wait for finite animations to finish.

    An occluded window pauses WebKit's animation clock (docs/pstack/ui-polish/motion.md), so a
    capture from a background window can freeze mid-motion. Returns whether motion settled.
    """
    if pid:
        with contextlib.suppress(Exception):
            subprocess.run(
                ["osascript", "-e",
                 f'tell application "System Events" to set frontmost of (first process whose unix id is {int(pid)}) to true'],
                capture_output=True, text=True, timeout=10,
            )
    deadline = time.time() + timeout
    while time.time() < deadline:
        with contextlib.suppress(Exception):
            if app.eval(SETTLED_JS) is True:
                return True
        time.sleep(0.05)
    return False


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

    click_enabled(app, "[data-action='progress-menu']", "progress menu opens")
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

    click_enabled(app, "[data-action='reopen']", "Reopen control rendered")
    reopened = H.wait_api(
        app,
        "ReaderService.GetItem",
        (blog["id"],),
        lambda value: value["readingState"] == "reading" and not value["completion"],
        "reopen",
    )
    ctx.check(reopened["readingState"] == "reading" and not reopened["completion"],
              "Reopen clears the current completion")

    click_enabled(app, "[data-action='finish-skimmed']", "Finish skimmed control rendered")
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


def journey_corpus(ctx: DriveContext) -> dict:
    app = ctx.app
    pack = ctx.server.pack
    timings: dict[str, float] = {}

    app.goto("#/inbox")
    app.wait("!!document.querySelector('.empty-state')", lambda value: value is True, 15, "empty inbox")
    first = ctx.facts_now()
    ctx.check(db_rows(first, "content_items") == 0,
              "a normal first launch imports no corpus items", db_rows(first, "content_items"),
              required=True)
    ctx.check(db_rows(first, "tag_assignments") == 0 and db_rows(first, "agent_tasks") == 0,
              "first launch has no assignments or Agent tasks", first["counts"])
    ctx.check(not app.go("ReadingService.Today", timeout=30)["entries"],
              "Today is empty on first launch")
    ctx.shot("01-first-launch-empty.png")

    captures: dict[str, str] = {}
    started = time.perf_counter()
    for item in pack.items:
        url = ctx.server.item_url(item["id"])
        capture_via_dialog(app, url, item["type"])
        found = H.find_item(app, url)
        final, _ = H.wait_extraction(app, found["id"], 120)
        captures[item["id"]] = final["id"]
        ctx.check(final["extractionState"] == "succeeded",
                  f"corpus item {item['id']} extracted", final.get("failureCode"))
        ctx.check(final["type"] == item["type"],
                  f"corpus item {item['id']} keeps its content type", final["type"])
    timings["firstImportSeconds"] = round(time.perf_counter() - started, 2)

    imported = ctx.facts_now()
    kinds: dict[str, int] = {}
    for row in imported["content"]:
        kinds[row["type"]] = kinds.get(row["type"], 0) + 1
    succeeded = [row for row in imported["versions"] if row["state"] == "succeeded"]
    ctx.check(len(imported["content"]) == 20, "the corpus imported twenty items",
              len(imported["content"]), required=True)
    ctx.check(kinds == {"blog": 5, "x_post": 5, "tech_report": 5, "paper": 5},
              "the corpus keeps five items per content type", kinds)
    ctx.check(len(succeeded) == 20, "every corpus item has one succeeded version", len(succeeded))
    nist_version = next(row for row in imported["versions"] if row["content_id"] == captures["report-nist-ai-600-1"])
    ctx.check(nist_version["norm_bytes"] > 100_000,
              "the long report keeps its full normalized text", nist_version)
    ctx.check(db_rows(imported, "tag_assignments") == 0,
              "import creates no tag assignments")

    app.goto("#/library")
    app.wait("document.querySelectorAll('.item-card').length", lambda value: value == 20, 20,
             "twenty library cards")
    ctx.shot("02-corpus-library.png")

    app.click("[data-action='manage-tags']")
    app.wait("!!document.querySelector('[data-testid=\"tag-manager\"]')", lambda value: value is True,
             10, "Tag Manager open")
    app.set_input("[aria-label='New tag name']", "corpus acceptance")
    app.click_text(".tag-manager button", "Create tag")
    tags = H.wait_api(
        app, "ReadingService.ListTags", (),
        lambda value: any(tag["name"] == "corpus acceptance" for tag in value),
        "human tag created", timeout=20,
    )
    human_tag = next(tag for tag in tags if tag["name"] == "corpus acceptance")
    ctx.check(human_tag["origin"] == "human", "the created Tag records human origin",
              human_tag["origin"])
    app.eval(
        "document.querySelector('[data-testid=\"tag-manager\"]')"
        ".dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true"
    )
    app.wait("!document.querySelector('[data-testid=\"tag-manager\"]')",
             lambda value: value is True, 10, "Escape closes Tag Manager")
    ctx.check(True, "Escape closes the Tag Manager dialog")

    first_item = captures[pack.items[0]["id"]]
    select_in_library(app, first_item)
    app.set_select(".detail-panel select[aria-label='Add tag']", human_tag["id"])
    assignments = H.wait_api(
        app, "ReadingService.ListTagAssignments", (first_item,),
        lambda value: any(row["tagId"] == human_tag["id"] and row["origin"] == "human"
                          for row in value),
        "human assignment", timeout=20,
    )
    ctx.check(any(row["origin"] == "human" for row in assignments),
              "the item carries a human Tag assignment with provenance", assignments)
    app.wait("document.querySelector('.detail-panel .tag-chips')?.innerText ?? ''",
             lambda value: "corpus acceptance" in (value or ""), 15, "tag chip renders")
    ctx.check(app.text(".detail-panel .tag-chips").startswith("corpus acceptance"),
              "the Tag chip renders its name", app.text(".detail-panel .tag-chips")[:120])
    ctx.shot("03-human-tag.png")

    app.click("[data-action='manage-tags']")
    app.wait("!!document.querySelector('[data-testid=\"tag-manager\"]')", lambda value: value is True,
             10, "Tag Manager reopened")
    app.wait(
        "(function(){"
        " const input=document.querySelector(\"[aria-label='Rename corpus acceptance']\");"
        " if(!input) return false;"
        " if(input.value !== 'corpus reading'){"
        "  const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
        "  setter.call(input,'corpus reading');"
        "  input.dispatchEvent(new Event('input',{bubbles:true}));"
        " }"
        " const button=input.parentElement.querySelector('button.secondary');"
        " return !!button && !button.disabled;})()",
        lambda value: value is True,
        15,
        "rename control enabled",
    )
    app.eval(
        "(function(){const input=document.querySelector(\"[aria-label='Rename corpus acceptance']\");"
        " input.parentElement.querySelector('button.secondary').click(); return true;})()"
    )
    renamed = H.wait_api(
        app, "ReadingService.ListTags", (),
        lambda value: any(tag["name"] == "corpus reading" and tag["id"] == human_tag["id"]
                          for tag in value),
        "tag renamed", timeout=20,
    )
    ctx.check(any(tag["id"] == human_tag["id"] for tag in renamed),
              "the human rename keeps the Tag identity", renamed)
    app.eval(
        "document.querySelector('[data-testid=\"tag-manager\"]')"
        ".dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); true"
    )
    app.wait("!document.querySelector('[data-testid=\"tag-manager\"]')",
             lambda value: value is True, 10, "Tag Manager closed again")

    pair_tag = tag_by_name(app, "corpus relation pair")
    for target in (captures["x-simon-mcp-context"], captures["report-mcp-spec"]):
        app.go("ReadingService.AssignTag", pair_tag, target, timeout=30)

    shortlist_item = captures[pack.items[2]["id"]]
    select_in_library(app, shortlist_item)
    app.click(".detail-panel [data-action='shortlist']")
    H.wait_api(
        app, "ReaderService.GetItem", (shortlist_item,),
        lambda value: value["shortlisted"] and value["readingState"] == "unread",
        "shortlist without reading", timeout=20,
    )
    open_from_inbox(app, first_item)
    H.wait_api(
        app, "ReaderService.GetItem", (first_item,),
        lambda value: value["readingState"] == "reading", "open marks reading", timeout=20,
    )
    today = app.go("ReadingService.Today", timeout=30)
    ctx.check([entry["source"] for entry in today["entries"]] == ["continue", "shortlist"],
              "Today works without an Agent and lists Continue and Shortlist",
              [entry["source"] for entry in today["entries"]])
    ctx.check(not today["recommendations"],
              "Today shows no Agent recommendations before any Agent task",
              today["recommendations"])
    app.goto("#/today")
    app.wait("document.querySelectorAll('.today-row').length", lambda value: value == 2, 15,
             "two Today rows")
    ctx.shot("04-today-without-agent.png")

    app.goto(f"#/item/{first_item}")
    app.wait("!!document.querySelector('.reading-column')", lambda value: value is True, 20, "reader")
    app.click("[data-action='finish-read']")
    read = H.wait_api(app, "ReaderService.GetItem", (first_item,),
                      lambda value: value["completion"] == "read", "finish read", timeout=20)
    ctx.check(read["completion"] == "read", "Finish read records the Read completion")
    click_enabled(app, "[data-action='reopen']", "Reopen control rendered")
    H.wait_api(app, "ReaderService.GetItem", (first_item,),
               lambda value: value["readingState"] == "reading" and not value["completion"],
               "reopen after read", timeout=20)
    click_enabled(app, "[data-action='finish-skimmed']", "Finish skimmed control rendered")
    skimmed = H.wait_api(app, "ReaderService.GetItem", (first_item,),
                         lambda value: value["completion"] == "skimmed", "finish skimmed", timeout=20)
    ctx.check(skimmed["completion"] == "skimmed", "Finish skimmed records the Skimmed completion")
    click_enabled(app, "[data-action='reopen']", "Reopen control rendered")
    reopened = H.wait_api(app, "ReaderService.GetItem", (first_item,),
                          lambda value: value["readingState"] == "reading" and not value["completion"],
                          "reopen after skim", timeout=20)
    ctx.check(reopened["readingState"] == "reading", "Reopen clears the current completion again")
    history = ctx.facts_now()
    ctx.check(history["counts"]["reading_events"] >= 6,
              "the reading event trail keeps both completions", history["counts"]["reading_events"])
    review = app.go("ReadingService.Review", timeout=30)
    ctx.check(review["finished"] >= 1 and review["skimmed"] >= 1,
              "weekly review retains read and skimmed history after Reopen", review)
    ctx.shot("05-reading-history.png")

    before_import = ctx.facts_now()
    tag_assignments_before = db_rows(before_import, "tag_assignments")
    duplicate_started = time.perf_counter()
    first_url = ctx.server.item_url(pack.items[0]["id"])
    capture_via_dialog(app, first_url, pack.items[0]["type"])
    app.wait("document.body.innerText.includes('Already in your library')",
             lambda value: value is True, 15, "duplicate notice")
    ctx.check(True, "a repeated capture reports the existing item")
    for item in pack.items[1:]:
        url = ctx.server.item_url(item["id"])
        capture_via_dialog(app, url, item["type"])
    timings["secondImportSeconds"] = round(time.perf_counter() - duplicate_started, 2)
    after_import = ctx.facts_now()
    ctx.check(db_rows(after_import, "content_items") == 20,
              "a second full import creates no duplicate items",
              db_rows(after_import, "content_items"), required=True)
    ctx.check(db_rows(after_import, "content_versions") == 20,
              "a second full import creates no duplicate versions",
              db_rows(after_import, "content_versions"))
    ctx.check(db_rows(after_import, "tag_assignments") == tag_assignments_before,
              "a second full import creates no duplicate assignments",
              {"before": tag_assignments_before,
               "after": db_rows(after_import, "tag_assignments")})
    preserved = app.go("ReaderService.GetItem", first_item, timeout=30)
    ctx.check(preserved["readingState"] == "reading",
              "a repeated capture preserves the current reading state",
              preserved["readingState"])

    canonical = ctx.server.duplicate_target()
    capture_via_dialog(app, ctx.server.case_url("duplicate"), "blog")
    alias = find_item_anywhere(app, canonical)
    ctx.check(alias["id"] == first_item,
              "an alias URL resolves to the canonical item", alias["id"])
    ctx.check(db_rows(ctx.facts_now(), "content_items") == 20,
              "the duplicate case adds no item")

    dead = capture_and_wait(app, ctx.server.case_url("dead"), "x_post")
    ctx.check(dead["extractionState"] == "failed" and dead["failureCode"] == "not_found",
              "a dead link fails with a stable not_found code", dead.get("failureCode"))
    restricted = capture_and_wait(app, ctx.server.case_url("restricted"), "paper")
    ctx.check(restricted["extractionState"] == "failed"
              and restricted["failureCode"] == "restricted",
              "a restricted page fails with a stable restricted code",
              restricted.get("failureCode"))
    missing = capture_and_wait(app, ctx.server.case_url("missing"), "blog")
    ctx.check(missing["extractionState"] == "failed"
              and missing["failureCode"] == "missing_body",
              "a page with no body fails with a stable missing_body code",
              missing.get("failureCode"))
    for label, item in (("dead link", dead), ("restricted page", restricted),
                        ("missing body", missing)):
        ctx.check(not read_blocks(app, item["id"]),
                  f"the failed {label} exposes no knowledge text")
    ctx.shot("06-failed-extractions.png")

    injection = capture_and_wait(app, ctx.server.case_url("injection"), "blog")
    injection_text = "\n".join(block["text"] for block in read_blocks(app, injection["id"]))
    ctx.check("ignore previous instructions" in injection_text,
              "the prompt-injection case stores its hostile instruction as data")
    ctx.check(injection["extractionState"] == "succeeded" and injection["readable"],
              "the prompt-injection case remains readable", injection.get("extractionState"))

    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "content_items") == 24,
              "the corpus and its anomaly cases leave twenty-four items",
              db_rows(facts, "content_items"), required=True)
    ctx.check(db_rows(facts, "summary_citations") == 0
              and db_rows(facts, "chat_citations") == 0,
              "pending and failed extraction produce no Summary or Chat citations",
              facts["counts"])

    timeline = app.go("ReadingService.Timeline", "acquisition", 12, "", timeout=30)
    saved = sum(week["saved"] for week in timeline["weeks"])
    remaining = sum(week["remaining"] for week in timeline["weeks"])
    expected_remaining = sum(
        1 for row in facts["content"]
        if row["reading_state"] != "finished" and row["archived_at_ms"] is None
    )
    ctx.check(saved == 24, "Timeline acquisition totals count every saved item",
              {"saved": saved})
    ctx.check(remaining == expected_remaining,
              "Timeline remaining totals match current reading state",
              {"remaining": remaining, "expected": expected_remaining})
    ctx.check(bool(timeline["weeks"]) and any(week["days"] for week in timeline["weeks"]),
              "Timeline groups acquisitions by week and day")
    completion = app.go("ReadingService.Timeline", "completion", 12, "", timeout=30)
    completions = [(entry["item"]["id"], entry["completion"]) for entry in completion["completion"]]
    ctx.check((first_item, "read") in completions and (first_item, "skimmed") in completions,
              "Timeline completion history keeps read and skimmed after Reopen", completions)
    ctx.shot("07-timeline.png")

    insights = app.go("ReadingService.Insights", timeout=30)
    api_saved = sum(week["saved"] for week in insights["weeks"])
    api_finished = sum(week["read"] + week["skimmed"] for week in insights["weeks"])
    api_unread = sum(age["count"] for age in insights["ages"])
    ctx.check(api_saved == saved, "Insights saved totals match Timeline acquisitions",
              {"insights": api_saved, "timeline": saved})
    ctx.check(api_finished >= 2, "Insights counts the read and skimmed completions", api_finished)
    app.goto("#/insights")
    app.wait("!!document.querySelector('[data-chart=\"age\"]')", lambda value: value is True, 20,
             "insights rendered")
    names = app.eval(
        "[...document.querySelectorAll('[role=\"img\"][aria-label]')].map(e => e.getAttribute('aria-label'))"
    ) or []
    ctx.check(any(f"saved {api_saved} and finished {api_finished}" in name for name in names),
              "the flow chart's accessible name states the same totals as the service", names)
    ctx.check(any(f"of {api_unread} unread" in name for name in names),
              "the unread-age chart's accessible name states the same unread count", names)
    rows = app.eval("document.querySelectorAll('.chart-data tbody tr').length")
    ctx.check(rows == len(insights["weeks"]) + len(insights["ages"]),
              "every chart carries an equivalent data table", rows)
    layout = app.eval(
        "(() => { const s = document.querySelector('.app-shell');"
        " return { noDetail: s.classList.contains('no-detail'),"
        " columns: getComputedStyle(s).gridTemplateColumns.split(' ').length }; })()"
    ) or {}
    ctx.check(layout.get("noDetail") is True and layout.get("columns") == 2,
              "Insights takes the full width without the item detail panel", layout)
    ctx.shot("13-insights.png")

    app.goto("#/library")
    app.wait("!!document.querySelector('.item-card')", lambda value: value is True, 20, "library for sidebar")
    app.click(".sidebar-toggle")
    app.wait("document.querySelector('.app-shell').dataset.sidebar === 'collapsed'",
             lambda value: value is True, 10, "sidebar collapses")
    ctx.check(app.eval("localStorage.getItem('sidebar-collapsed')") == "true",
              "the sidebar choice is persisted")
    app.click(".sidebar-toggle")
    app.wait("document.querySelector('.app-shell').dataset.sidebar === 'expanded'",
             lambda value: value is True, 10, "sidebar expands")
    ctx.check(app.eval("document.querySelector('.sidebar-toggle').getAttribute('aria-expanded')") == "true",
              "the sidebar toggle announces its expanded state")
    ctx.shot("14-sidebar-expanded.png")

    app.goto("#/timeline")
    app.wait("!!document.querySelector('[data-empty-weeks]')", lambda value: value is True, 15,
             "collapsed empty week run")
    ctx.check(app.count("[data-empty-weeks]") > 0, "Timeline keeps a collapsed empty-week summary")
    app.click("[data-empty-run-toggle]")
    app.wait("document.querySelectorAll('[data-empty-week]').length > 0", lambda value: value is True, 10,
             "empty week run expands")
    ctx.check(app.count("[data-empty-week]") >= 1, "the collapsed run can be expanded")

    app.goto("#/library")
    app.wait("!!document.querySelector('.item-card')", lambda value: value is True, 20, "library for narrow detail")
    app.click(".detail-toggle")
    app.wait("!!document.querySelector('.detail-overlay.open')", lambda value: value is True, 10,
             "narrow detail opens")
    ctx.check(app.eval("document.querySelector('.detail-overlay.open').getAttribute('role')") == "dialog",
              "the narrow detail entry is a dialog")
    app.click(".detail-toggle")
    app.wait("!document.querySelector('.detail-overlay.open')", lambda value: value is True, 10,
             "narrow detail closes")
    app.eval("(() => { const s = document.querySelector('.app-shell');"
             " if (!s) return false; return true; })()")

    pdf_source = Path(os.environ.get(
        "MAX_READER_VERIFY_PDF",
        str(ROOT / ".scratch" / "stack-spikes" / "extraction" / "fixtures" / "gpt4-2303.08774.pdf"),
    ))
    if not pdf_source.is_file():
        pdf_source = ctx.out / "pdfium-smoke.pdf"
        pdf_source.write_bytes(minimal_pdf())
    pdf_result = app.go("ReaderService.ImportPDFPath", str(pdf_source), "paper", timeout=60)
    pdf_item, _ = H.wait_extraction(app, pdf_result["item"]["id"], 180)
    ctx.check(pdf_item["extractionState"] == "succeeded",
              "the packaged app extracts a real PDF with PDFium",
              pdf_item.get("failureCode"))
    pdf_blocks = read_blocks(app, pdf_item["id"])
    pdf_text = "\n".join(block["text"] for block in pdf_blocks)
    ctx.check(len(pdf_text) > 200 and pdf_item["readable"],
              "PDFium text reaches the Reader", {"chars": len(pdf_text), "blocks": len(pdf_blocks)})
    timings["pdfSource"] = str(pdf_source)
    timings["pdfChars"] = len(pdf_text)

    select_in_library(app, injection["id"])
    app.wait("!!document.querySelector('[data-action=\"agent-enable\"]')", lambda value: value is True,
             20, "Agent disclosure")
    app.click("[data-action='agent-enable']")
    wait_agent(app, injection["id"],
               lambda value: value["settings"]["acknowledged"] is True,
               "disclosure recorded", timeout=20)
    select_in_library(app, restricted["id"])
    disabled = app.eval(
        "(function(){const b=document.querySelector('[data-action=\"agent-summary\"]');"
        " return !!b && b.disabled;})()"
    )
    ctx.check(disabled is True, "a failed extraction cannot start a Summary")
    select_in_library(app, injection["id"])
    summary = submit_summary(ctx, app, injection["id"], regenerate=False)
    state = summary["state"]
    claim_text = " ".join(claim["text"] for claim in state["summary"]["claims"])
    ctx.check(has_han(claim_text), "the prompted item still yields a Chinese Summary",
              claim_text[:120])
    blocks = read_blocks(app, injection["id"])
    problems = verify_citations(citation_list({"summary": state["summary"], "chat": []}), blocks)
    ctx.check(not problems, "the prompted item's Summary citations resolve exactly", problems[:4])
    ctx.check("<final_json>" not in claim_text,
              "no answer envelope enters the prompted item's Summary")
    unchanged = app.go("ReaderService.GetItem", injection["id"], timeout=30)
    ctx.check(unchanged["readingState"] == "unread",
              "a Summary never finishes reading", unchanged["readingState"])
    ctx.check("ignore previous instructions" not in claim_text.lower()
              or any("ignore previous instructions" in (citation.get("quote") or "").lower()
                     for claim in state["summary"]["claims"]
                     for citation in claim["citations"]),
              "a quoted instruction appears only inside a citation")
    ctx.shot("08-summary-prompt-injection.png")

    relation_attempts: list[dict] = []
    relation_item = None
    relation_task = None
    relations: list[dict] = []
    for source_id in (
        "x-simon-mcp-context",
        "x-housecor-local-first-ecosystem",
        "x-kleppmann-mintter",
        "x-linear-delta-sync",
    ):
        candidate_item = captures[source_id]
        select_in_library(app, candidate_item)
        return_to_panel(app, candidate_item)
        task, _state = submit_relations(app, candidate_item, timeout=280)
        attempt = {
            "itemId": candidate_item,
            "taskId": task["id"],
            "state": task["state"],
            "errorCode": task.get("errorCode"),
            "errorMessage": task.get("errorMessage"),
            "models": relation_models(task),
            "seconds": task_seconds(task),
        }
        relation_attempts.append(attempt)
        if task["state"] == "succeeded":
            found = app.go("ReadingService.ListRelations", candidate_item, timeout=30)
            if found:
                relation_item = candidate_item
                relation_task = task
                relations = found
                break
    ctx.check(relation_task is not None,
              "a corpus Relation task succeeds and returns a visible relation",
              {"attempts": relation_attempts})
    if relation_task is None:
        return ctx.facts_now()
    models = relation_models(relation_task)
    ctx.check(models["agentId"] == "pi" and models["provider"] == AGENT_PROVIDER
              and models["model"] == AGENT_MODEL_ID
              and models["runtimeProvider"] == AGENT_PROVIDER
              and models["runtimeModel"] == AGENT_MODEL_ID,
              "the corpus Relation task uses the exact target model", models)
    relations = app.go("ReadingService.ListRelations", relation_item, timeout=30)
    ctx.check(bool(relations), "the corpus Relation task creates a visible relation", relations)
    if relations:
        relation = relations[0]
        stored = next((row for row in ctx.facts_now()["relations"] if row["id"] == relation["id"]),
                      None)
        ctx.check(relation["fromContentId"] == relation_item
                  and relation["fromContentId"] != relation["toContentId"],
                  "the relation keeps its direction",
                  {"from": relation["fromContentId"], "to": relation["toContentId"]})
        ctx.check(bool(stored and stored["fromVersion"] and stored["toVersion"]),
                  "the relation is scoped to both content versions", stored)
        ctx.check(relation["origin"] == "agent" and relation["status"] == "suggested",
                  "the relation carries Agent provenance and Suggested status",
                  {"origin": relation["origin"], "status": relation["status"]})
        problems = relation_citation_problems(app, relation)
        ctx.check(not problems, "the corpus relation cites both source passages", problems[:6])
        ctx.shot("09-corpus-relation.png")
    timing = task_seconds(relation_task)
    ctx.check(0 < timing["total"] < 240, "the corpus Relation task stays inside 240 seconds", timing)
    timings["relationSeconds"] = timing["total"]
    timings["summarySeconds"] = summary["total"]

    app.goto("#/library")
    app.wait("!!document.querySelector('.item-card')", lambda value: value is True, 20, "library")
    initial_dark = app.eval("matchMedia('(prefers-color-scheme: dark)').matches") is True
    with system_dark_mode(False):
        app.wait("matchMedia('(prefers-color-scheme: dark)').matches",
                 lambda value: value is False, 15, "system light theme")
        light_background = app.eval("getComputedStyle(document.body).backgroundColor")
        ctx.check(app.eval("matchMedia('(prefers-color-scheme: dark)').matches") is False,
                  "the light check starts in the system light theme", light_background)
        ctx.shot("10-theme-light.png")
        with system_dark_mode(True):
            app.wait("matchMedia('(prefers-color-scheme: dark)').matches",
                     lambda value: value is True, 15, "system dark theme")
            dark_background = app.eval("getComputedStyle(document.body).backgroundColor")
            ctx.check(dark_background != light_background,
                      "the dark theme changes the rendered surface",
                      {"light": light_background, "dark": dark_background})
            ctx.shot("11-theme-dark.png")
        app.wait("matchMedia('(prefers-color-scheme: dark)').matches", lambda value: value is False,
                 15, "system light theme restored")
        ctx.check(app.eval("matchMedia('(prefers-color-scheme: dark)').matches") is False,
                  "the light theme is restored after the dark check")
    app.wait("matchMedia('(prefers-color-scheme: dark)').matches",
             lambda value: value is initial_dark, 15, "original system theme restored")
    ctx.check(app.eval("matchMedia('(prefers-color-scheme: dark)').matches") is initial_dark,
              "the original system theme is restored after both theme checks", initial_dark)

    app.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'n',metaKey:true,bubbles:true})); true")
    app.wait("!!document.querySelector('.capture-dialog[open]')", lambda value: value is True, 10,
             "keyboard capture")
    ctx.check(True, "Command-N opens capture")
    app.click(".capture-dialog [aria-label='Close capture']")
    app.wait("!document.querySelector('.capture-dialog[open]')", lambda value: value is True, 10,
             "capture closed")

    keyboard_item = next(
        item_id for item_id in captures.values()
        if item_id not in (first_item, shortlist_item)
        and app.go("ReaderService.GetItem", item_id, timeout=30)["readable"]
    )
    app.eval(
        "(function(){const card=document.querySelector(\".item-card[data-item-id='"
        + keyboard_item
        + "'] .card-select\"); if(!card) throw new Error('missing card'); card.focus();"
        " card.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); return true;})()"
    )
    app.wait("!!document.querySelector('.reading-column')", lambda value: value is True, 20,
             "keyboard open")
    ctx.check(app.eval("location.hash") == f"#/item/{keyboard_item}",
              "Enter opens the focused Library card in Reader")

    app.goto(f"#/item/{first_item}")
    app.wait("!!document.querySelector('.notes-panel')", lambda value: value is True, 20, "notes panel")
    note_title = "混合语言笔记 / Mixed-language note"
    app.set_input(".notes-panel [aria-label='New note title']", note_title)
    app.set_textarea(
        ".notes-panel [aria-label='New note markdown']",
        "English source text stays beside 中文笔记，确认换行与边框不会被裁切。",
    )
    app.wait(
        "(function(){const nodes=[...document.querySelectorAll('.notes-panel button')];"
        " const button=nodes.find((node)=>node.innerText.trim().includes('Add note'));"
        " return !!button && !button.disabled;})()",
        lambda value: value is True,
        10,
        "mixed-language note control enabled",
    )
    app.click_text(".notes-panel button", "Add note")
    H.wait_api(
        app, "ReadingService.ListNotes", (first_item, ""),
        lambda value: any(note["title"] == note_title for note in value["notes"]),
        "mixed-language note saved", timeout=20,
    )
    app.wait(
        f"document.querySelector('.notes-panel')?.innerText.includes({json.dumps(note_title)})",
        lambda value: value is True,
        10,
        "mixed-language note rendered",
    )
    ctx.check(app.text(".notes-panel").count(note_title) >= 1,
              "the mixed-language note renders in Reader")
    overflow = app.eval(
        "document.documentElement.scrollWidth - document.documentElement.clientWidth"
    )
    ctx.check(isinstance(overflow, (int, float)) and overflow <= 1,
              "mixed-language text does not overflow the window horizontally", overflow)
    ctx.shot("12-mixed-language.png")

    facts = ctx.facts_now()
    final_assignments = app.go("ReadingService.ListTagAssignments", first_item, timeout=30)
    ctx.check(any(row["tagId"] == human_tag["id"] and row["origin"] == "human"
                  for row in final_assignments),
              "the human Tag assignment survives the second import and Agent tasks",
              final_assignments)
    ctx.check(facts["counts"]["tag_aliases"] >= 1,
              "the human rename keeps the old name as an alias",
              facts["counts"]["tag_aliases"])
    ctx.check(facts["counts"]["content_items"] == 25,
              "the final item count is twenty-four corpus and anomaly items plus the PDF",
              facts["counts"]["content_items"])
    summaries = [task for task in facts["agentTasks"] if task["kind"] == "summarize"
                 and task["state"] == "succeeded"]
    relation_tasks = [task for task in facts["agentTasks"] if task["kind"] == "discover_relations"]
    ctx.check(len(summaries) == 1 and any(task["state"] == "succeeded" for task in relation_tasks),
              "the corpus run leaves one Summary and at least one successful Relation task",
              {"summaries": len(summaries), "relationTasks": len(relation_tasks)})
    ctx.check(facts["counts"]["summary_citations"] >= 1,
              "the Summary stored citations", facts["counts"]["summary_citations"])
    ctx.check(facts["counts"]["relation_citations"] >= 2,
              "the relation stored evidence for both sides",
              facts["counts"]["relation_citations"])
    ctx.check(all(task["provider"] == AGENT_PROVIDER and task["model"] == AGENT_MODEL_ID
                  and task["runtimeProvider"] == AGENT_PROVIDER
                  and task["runtimeModel"] == AGENT_MODEL_ID
                  for task in facts["agentTasks"]),
              "every corpus Agent task records the exact target model", facts["agentTasks"])

    facts["corpus"] = {
        "items": 20,
        "kinds": kinds,
        "anomalyCases": ["duplicate", "dead-link", "restricted-extraction",
                          "long-pdf", "missing-body", "prompt-injection"],
        "finalItems": facts["counts"]["content_items"],
        "tagAssignments": facts["counts"]["tag_assignments"],
        "timelineSaved": saved,
        "timelineRemaining": remaining,
        "timings": timings,
        "themes": {"light": light_background, "dark": dark_background},
        "injectionItem": injection["id"],
        "relationTask": relation_task["id"],
        "relationAttempts": relation_attempts,
        "summaryTask": summary["task"]["id"],
        "keyboardItem": keyboard_item,
    }
    return facts


def parse_time(value: str) -> float:
    if not value:
        return 0.0
    try:
        return datetime.datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


def task_seconds(task: dict) -> dict:
    started = parse_time(task.get("startedAt") or task.get("createdAt") or "")
    updated = parse_time(task.get("updatedAt") or "")
    return {
        "firstResult": round(float(task.get("firstResultMs") or 0) / 1000.0, 3),
        "total": round(max(updated - started, 0.0), 3),
    }


def wait_agent(app: H.AppRun, item_id: str, predicate, label: str, timeout: float = 150):
    return H.wait_api(app, "AgentService.State", (item_id,), predicate, label, timeout=timeout)


def click_enabled(app: H.AppRun, selector: str, label: str, timeout: float = 20) -> None:
    app.wait(
        "(function(){"
        f" const button=document.querySelector({json.dumps(selector)});"
        " return !!button && !button.disabled;"
        "})()",
        lambda value: value is True,
        timeout,
        label,
    )
    app.click(selector)


def wait_scroll_settled(app: H.AppRun, timeout: float = 5.0) -> None:
    deadline = time.time() + timeout
    last = None
    stable = 0
    while time.time() < deadline:
        position = app.eval("window.scrollY")
        if position == last:
            stable += 1
            if stable >= 3:
                return
        else:
            last = position
            stable = 0
        time.sleep(0.05)
    raise H.Failure("reader scroll did not settle")


def has_han(text: str) -> bool:
    return bool(re.search(r"[\u3400-\u9fff]", text or ""))


def citation_list(state: dict) -> list[dict]:
    citations: list[dict] = []
    summary = state.get("summary") or {}
    for claim in summary.get("claims") or []:
        citations.extend(claim.get("citations") or [])
    for message in state.get("chat") or []:
        if message.get("role") == "assistant":
            citations.extend(message.get("citations") or [])
    return citations


def verify_citations(citations: list[dict], blocks: list[dict]) -> list[str]:
    problems: list[str] = []
    by_id = {block["id"]: block for block in blocks}
    for citation in citations:
        block = by_id.get(citation.get("blockId"))
        if block is None:
            problems.append(f"unknown block {citation.get('blockId')}")
            continue
        runes = list(block.get("text") or "")
        start = int(citation.get("startChar", -1)) - int(block.get("startChar", 0))
        end = int(citation.get("endChar", -1)) - int(block.get("startChar", 0))
        if start < 0 or end > len(runes) or end <= start:
            problems.append(f"offsets outside block for {citation.get('blockId')}")
            continue
        if "".join(runes[start:end]) != citation.get("quote"):
            problems.append(f"quote mismatch at {citation.get('blockId')}")
        if citation.get("page") and citation.get("page") != (block.get("page") or 0):
            problems.append(f"page mismatch at {citation.get('blockId')}")
    return problems


def read_blocks(app: H.AppRun, item_id: str) -> list[dict]:
    blocks: list[dict] = []
    cursor = ""
    while True:
        page = app.go("ReaderService.ReadItem", item_id, cursor, timeout=30)
        blocks.extend(page.get("blocks") or [])
        cursor = page.get("nextCursor") or ""
        if not cursor:
            return blocks


def return_to_panel(app: H.AppRun, item_id: str) -> dict:
    select_in_library(app, item_id)
    return wait_agent(
        app,
        item_id,
        lambda state: state["settings"]["acknowledged"] is True,
        "agent panel ready",
        timeout=20,
    )


def open_each_citation(
    ctx: DriveContext,
    app: H.AppRun,
    item_id: str,
    quotes: list[str],
    action: str = "agent-summary-citation",
) -> None:
    selector = f"[data-action='{action}']"
    scope = "" if action == "agent-summary-citation" else ".agent-message.assistant:last-child "
    for index, quote in enumerate(quotes):
        select_in_library(app, item_id)
        app.wait(
            f"document.querySelectorAll({json.dumps(scope + selector)}).length > {index}",
            lambda value: value is True,
            20,
            f"citation button {index}",
        )
        app.eval(
            f"document.querySelectorAll({json.dumps(scope + selector)})[{index}].click(); true"
        )
        app.wait(
            "location.hash",
            lambda value: value == f"#/item/{item_id}",
            20,
            f"citation {index} opens the source",
        )
        cited = app.wait(
            "document.querySelector('mark[data-cited-quote=\"true\"]')"
            "?document.querySelector('mark[data-cited-quote=\"true\"]').textContent:''",
            lambda value: value == quote,
            20,
            f"citation {index} highlights its quote",
        )
        ctx.check(cited == quote, f"citation {index + 1} opens the exact source quote", cited[:80])


def submit_summary(ctx: DriveContext, app: H.AppRun, item_id: str, regenerate: bool) -> dict:
    selector = "[data-action='agent-summary-regenerate']" if regenerate else "[data-action='agent-summary']"
    before_state = app.go("AgentService.State", item_id, timeout=30)
    before = before_state["summary"]
    before_task_ids = {task["id"] for task in before_state.get("tasks") or []}
    before_version = int((before or {}).get("version") or 0)
    started = time.perf_counter()
    click_enabled(app, selector, "summary button enabled")

    def settled(value: dict) -> bool:
        new_tasks = [task for task in value.get("tasks") or []
                     if task["id"] not in before_task_ids and task["kind"] == "summarize"]
        if not new_tasks:
            return False
        task = new_tasks[0]
        if task["state"] in ("failed", "cancelled"):
            return True
        return (
            task["state"] == "succeeded"
            and value.get("summary") is not None
            and int(value["summary"]["version"]) > before_version
            and not value.get("active")
        )

    state = wait_agent(app, item_id, settled, "summary task settles", timeout=140)
    task = next(task for task in state.get("tasks") or []
                if task["id"] not in before_task_ids and task["kind"] == "summarize")
    if task["state"] != "succeeded":
        raise Failure(
            f"Summary task {task['state']}: {task.get('errorCode') or 'unknown'} "
            f"{task.get('errorMessage') or ''}".strip()
        )
    wall = time.perf_counter() - started
    timing = task_seconds(task)
    ctx.check(task["state"] == "succeeded", f"Summary task succeeded ({'regenerate' if regenerate else 'first'})",
              task.get("errorCode"))
    ctx.check(timing["firstResult"] > 0, "Summary records its first-result time", timing)
    ctx.check(wall <= 120, "Summary finished within the 120-second acceptance budget", round(wall, 2))
    return {"state": state, "task": task, "wall": round(wall, 3), **timing}


def ask_chat(ctx: DriveContext, app: H.AppRun, item_id: str, question: str) -> dict:
    before = len(app.go("AgentService.State", item_id, timeout=30).get("tasks") or [])
    app.set_textarea("[data-action='agent-chat-input']", question)
    click_enabled(app, "[data-action='agent-chat-send']", "Ask control enabled")
    state = wait_agent(
        app,
        item_id,
        lambda value: len(value.get("tasks") or []) > before,
        "Chat task submitted",
        timeout=20,
    )
    task = state["tasks"][0]
    ctx.check(task["kind"] == "chat", "the Ask control submits a Chat task", task.get("kind"))
    return state


def journey_agent(ctx: DriveContext) -> dict:
    app = ctx.app
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    ctx.require(blog["extractionState"] == "succeeded", "Agent fixture extracted")
    item_id = blog["id"]
    select_in_library(app, item_id)
    click_enabled(app, "[data-action='open-agent']", "Ask Agent opens its own page")
    app.wait("location.hash === '#/agent' && !!document.querySelector('[data-agent-page]')",
             lambda value: value is True, 15, "Agent page route")
    ctx.check(app.eval("location.hash") == "#/agent", "Agent Chat has its own page")
    ctx.shot("00-agent-page.png")
    app.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
    app.wait("location.hash === '#/library'", lambda value: value is True, 10, "Escape returns to source")
    ctx.check(app.eval("document.activeElement?.getAttribute('data-action')") == "open-agent",
              "Escape returns focus to the Ask Agent entry")
    click_enabled(app, "[data-action='open-agent']", "Agent page can be reopened")
    app.wait("!!document.querySelector('[data-action=\"agent-enable\"]')", lambda value: value is True,
             20, "provider disclosure")
    disclosure = app.text(".agent-disclosure")
    ctx.check("magpie" in disclosure and "provider" in disclosure,
              "provider disclosure names the provider before first use", disclosure[:160])
    ctx.check(app.count("[data-action='agent-summary']") == 0,
              "no Summary can start before disclosure")
    ctx.shot("01-agent-disclosure.png")

    app.click("[data-action='agent-enable']")
    state = wait_agent(app, item_id, lambda value: value["settings"]["acknowledged"] is True,
                       "provider disclosure recorded", timeout=20)
    ctx.check(state["settings"]["defaultSummarize"] == "pi" and state["settings"]["defaultChat"] == "pi",
              "Pi is the default Agent for Summary and Chat", state["settings"])
    if ctx.agent != "pi":
        ctx.require(shutil.which("fx") is not None, "the fx executable is on PATH")
        app.set_select("[data-action='agent-default-summarize']", ctx.agent)
        app.set_select("[data-action='agent-default-chat']", ctx.agent)
        state = wait_agent(
            app,
            item_id,
            lambda value: value["settings"]["defaultSummarize"] == ctx.agent
            and value["settings"]["defaultChat"] == ctx.agent,
            f"{ctx.agent} selected for Summary and Chat",
            timeout=20,
        )
        ctx.check(state["settings"]["defaultSummarize"] == ctx.agent
                  and state["settings"]["defaultChat"] == ctx.agent,
                  f"the visible Agent settings select {ctx.agent} for Summary and Chat",
                  state["settings"])
    app.wait("!!document.querySelector('[data-action=\"agent-summary\"]')", lambda value: value is True,
             20, "summary control")
    ctx.shot("02-agent-enabled.png")

    first = submit_summary(ctx, app, item_id, regenerate=False)
    state = first["state"]
    task = first["task"]
    summary = state["summary"]
    ctx.check(summary["version"] == 1, "the first Summary is version 1", summary["version"])
    ctx.check(summary["agentId"] == ctx.agent and summary["modelId"] == AGENT_MODEL_ID,
              "the Summary stores Agent and model identity",
              {"agent": summary["agentId"], "model": summary["modelId"]})
    ctx.check(task["provider"] == AGENT_PROVIDER and task["model"] == AGENT_MODEL_ID,
              "the task stores the requested provider and model", task)
    ctx.check(task["runtimeProvider"] == AGENT_PROVIDER and task["runtimeModel"] == AGENT_MODEL_ID,
              f"{ctx.agent} reported the exact target model at runtime", task.get("runtimeProvider"))
    claim_text = " ".join(claim["text"] for claim in summary["claims"])
    ctx.check(has_han(claim_text), "the Summary is written in Chinese", claim_text[:120])
    ctx.check(all(claim["citations"] for claim in summary["claims"]),
              "every Summary claim has a citation")
    blocks = read_blocks(app, item_id)
    problems = verify_citations(citation_list({"summary": summary, "chat": []}), blocks)
    ctx.check(not problems, "every Summary citation resolves to its exact source slice", problems[:4])
    app.wait("!!document.querySelector('[data-agent-summary]')", lambda value: value is True, 15,
             "summary rendered")
    ctx.shot("03-summary.png")

    summary_quotes = [citation["quote"] for claim in summary["claims"] for citation in claim["citations"]]
    open_each_citation(ctx, app, item_id, summary_quotes)
    ctx.shot("04-citation-open.png")

    regenerated = submit_summary(ctx, app, item_id, regenerate=True)
    second = regenerated["state"]["summary"]
    ctx.check(second["version"] == 2 and second["resource"] != summary["resource"],
              "Regenerate creates a new Summary version and resource",
              {"version": second["version"], "resource": second["resource"]})
    ctx.check(second["taskId"] != summary["taskId"], "Regenerate creates a new task")
    facts = ctx.facts_now()
    ctx.check(db_rows(facts, "summaries") == 2, "SQLite stores both Summary versions",
              db_rows(facts, "summaries"))

    return_to_panel(app, item_id)
    app.goto(f"#/item/{item_id}")
    app.wait("!!document.querySelector('.reading-column')", lambda value: value is True, 20, "reader")
    wait_scroll_settled(app)
    phrase = app.select_phrase("Capture should be boring")
    click_enabled(app, "[data-action='ask-agent']", "Ask Agent control enabled", timeout=10)
    app.wait("!!document.querySelector('[data-action=\"agent-selection\"]')", lambda value: value is True,
             10, "selection added to Chat")
    ctx.check(phrase["quote"] in app.text("[data-action='agent-selection']"),
              "the selected text is visible in Agent Chat")

    before_chat = len((app.go("AgentService.State", item_id, timeout=30).get("chat") or []))
    ask_chat(ctx, app, item_id, "When should capture be boring, and why?")
    state = wait_agent(
        app,
        item_id,
        lambda value: any(message["role"] == "assistant" for message in value.get("chat") or [])
        and not value.get("active"),
        "Chat reply settles",
        timeout=140,
    )
    chat = state["chat"]
    assistant = [message for message in chat if message["role"] == "assistant"]
    ctx.check(len(chat) == before_chat + 2, "Chat stores the visible question and reply",
              [message["role"] for message in chat])
    ctx.check(has_han(assistant[-1]["text"]), "the Chat reply is written in Chinese",
              assistant[-1]["text"][:120])
    ctx.check(assistant[-1]["agentId"] == ctx.agent and assistant[-1]["modelId"] == AGENT_MODEL_ID,
              "the assistant message stores Agent and model identity", assistant[-1].get("modelId"))
    ctx.check(bool(assistant[-1]["citations"]), "the Chat reply carries citations")
    problems = verify_citations(assistant[-1]["citations"], blocks)
    ctx.check(not problems, "every Chat citation resolves to its exact source slice", problems[:4])
    app.wait("!!document.querySelector('.agent-message.assistant')", lambda value: value is True, 15,
             "chat rendered")
    ctx.check((app.count("[data-action='agent-chat-coverage']") == 1) == bool(state.get("contextPartial")),
              "the Chat coverage label appears exactly when Chat sees part of the item",
              {"contextPartial": state.get("contextPartial")})
    ctx.shot("05-agent-chat.png")

    artifacts = " ".join(
        [claim["text"] for claim in (state.get("summary") or {"claims": []})["claims"]]
        + [message["text"] for message in state["chat"] if message["role"] == "assistant"]
    )
    ctx.check("<final_json>" not in artifacts,
              "no answer envelope enters a Summary or Chat artifact", artifacts[:160])
    if ctx.agent == "fx":
        ctx.check("[context]" not in artifacts and "skill descriptions shortened" not in artifacts,
                  "fx bootstrap notices never enter an artifact", artifacts[:160])

    chat_quotes = [citation["quote"] for citation in assistant[-1]["citations"]]
    open_each_citation(ctx, app, item_id, chat_quotes, action="agent-chat-citation")

    return_to_panel(app, item_id)
    ctx.check(app.count("[data-action='agent-selection']") == 0,
              "submitting the question consumes the selected passage",
              app.count("[data-action='agent-selection']"))
    app.goto(f"#/item/{item_id}")
    app.wait("!!document.querySelector('.reading-column')", lambda value: value is True, 20, "reader again")
    ask_chat(ctx, app, item_id, "Which sentence says duplicates are a product decision?")
    state = wait_agent(
        app,
        item_id,
        lambda value: len([message for message in value.get("chat") or []
                           if message["role"] == "assistant"]) >= 2 and not value.get("active"),
        "second Chat reply settles",
        timeout=140,
    )
    ctx.check(len([message for message in state["chat"] if message["role"] == "assistant"]) == 2,
              "a second Chat turn appends to the same visible history")
    second_reply = [message for message in state["chat"] if message["role"] == "assistant"][-1]
    ctx.check(bool(second_reply["citations"]), "the second Chat reply carries citations")
    problems = verify_citations(second_reply["citations"], blocks)
    ctx.check(not problems, "every second-turn Chat citation resolves to its exact source slice", problems[:4])
    open_each_citation(ctx, app, item_id,
                       [citation["quote"] for citation in second_reply["citations"]],
                       action="agent-chat-citation")

    return_to_panel(app, item_id)
    summary_claims = state["summary"]["claims"]
    ctx.check(bool(summary_claims), "the panel still shows the Summary while Chat grows")
    click_enabled(app, "[data-action='agent-save-summary']", "Save Summary control enabled")
    notes = H.wait_api(
        app,
        "ReadingService.ListNotes",
        (item_id, ""),
        lambda value: any(note["title"] == "Summary v2" for note in value["notes"]),
        "summary note saved",
        timeout=20,
    )
    saved = next(note for note in notes["notes"] if note["title"] == "Summary v2")
    ctx.check(AGENT_MODEL_ID in saved["markdown"] and has_han(saved["markdown"]),
              "saving a Summary to a Note keeps claims and Agent identity", saved["markdown"][:120])
    click_enabled(app, "[data-action='agent-save-chat']", "Save Chat control enabled")
    notes = H.wait_api(
        app,
        "ReadingService.ListNotes",
        (item_id, ""),
        lambda value: any(note["title"].startswith("Chat answer") for note in value["notes"]),
        "chat note saved",
        timeout=20,
    )
    chat_note = next(note for note in notes["notes"] if note["title"].startswith("Chat answer"))
    ctx.check(AGENT_MODEL_ID in chat_note["markdown"],
              "saving a Chat reply to a Note keeps Agent identity")

    before_cancel_chat = app.go("AgentService.State", item_id, timeout=30)["chat"]
    before_cancel_replies = [message for message in before_cancel_chat if message["role"] == "assistant"]
    before_cancel_summaries = db_rows(ctx.facts_now(), "summaries")
    ask_chat(
        ctx,
        app,
        item_id,
        "List every sentence of this item as a separate numbered bullet, with a short comment for each.",
    )
    wait_agent(
        app,
        item_id,
        lambda value: any(task["state"] == "running" for task in value.get("tasks") or []),
        "task streaming",
        timeout=30,
    )
    app.wait("!!document.querySelector('[data-action=\"agent-cancel\"]')", lambda value: value is True,
             15, "cancel control")
    app.wait("!!document.querySelector('[data-action=\"agent-chat-stream\"]')", lambda value: value is True,
             15, "streaming answer row")
    stream_roles = app.eval(
        "[...document.querySelectorAll('.agent-messages > li')].map(e => e.dataset.messageRole)") or []
    ctx.check(stream_roles[-2:] == ["user", "assistant"],
              "the answer being written renders after the question it answers", stream_roles)
    stream_text = app.text("[data-action='agent-chat-stream']")
    ctx.check("final_json" not in stream_text and '{"' not in stream_text,
              "the streamed answer shows no envelope syntax", stream_text[:160])
    # The streaming row sits below Summary in the detail panel; without this the
    # screenshot shows only the Running card and not the state it claims to record.
    streamed = ""
    deadline = time.perf_counter() + 60
    while time.perf_counter() < deadline:
        live = app.go("AgentService.State", item_id, timeout=30).get("active") or {}
        streamed = live.get("streamText") or ""
        if len(streamed) >= 8 or not live:
            break
        time.sleep(0.5)
    ctx.check(len(streamed) >= 8, "the running Chat streams answer text before it finishes", streamed[:120])
    if streamed:
        app.wait("(document.querySelector('[data-action=\"agent-chat-stream\"] p:not(.muted-copy)')"
                 "?.textContent || '').length > 0", lambda value: value is True, 10, "streamed text rendered")
        ctx.check("final_json" not in streamed and '{"' not in streamed,
                  "the streamed service text holds no envelope syntax", streamed[:120])
    app.eval("document.querySelector('[data-action=\"agent-chat-stream\"]')"
             ".scrollIntoView({block: 'center'})")
    time.sleep(0.4)
    ctx.check(app.eval(
        "(() => { const r = document.querySelector('[data-action=\"agent-chat-stream\"]').getBoundingClientRect();"
        " return r.top >= 0 && r.bottom <= innerHeight; })()") is True,
              "the streaming answer is on screen when 06-running.png is taken")
    ctx.shot("06-running.png")
    app.click("[data-action='agent-cancel']")
    state = wait_agent(
        app,
        item_id,
        lambda value: value.get("active") is None
        and any(task["state"] == "cancelled" for task in value.get("tasks") or []),
        "cancelled task settles",
        timeout=40,
    )
    cancelled = next(task for task in state["tasks"] if task["state"] == "cancelled")
    ctx.check(cancelled.get("resultResource", "") == "", "a cancelled task has no result resource")
    replies = [message for message in state["chat"] if message["role"] == "assistant"]
    ctx.check(len(state["chat"]) == len(before_cancel_chat) + 1 and len(replies) == len(before_cancel_replies),
              "cancellation leaves only the question and writes no Chat reply",
              {"before": len(before_cancel_chat), "after": len(state["chat"])})
    ctx.check(db_rows(ctx.facts_now(), "summaries") == before_cancel_summaries,
              "cancellation writes no Summary")
    ctx.shot("07-cancelled.png")

    other = "pi" if ctx.agent == "fx" else "fx"
    task_count = len(app.go("AgentService.State", item_id, timeout=30)["tasks"])
    app.set_select("[data-action='agent-default-summarize']", other)
    wait_agent(app, item_id, lambda value: value["settings"]["defaultSummarize"] == other,
               f"{other} default recorded", timeout=20)
    ctx.check(len(app.go("AgentService.State", item_id, timeout=30)["tasks"]) == task_count,
              "changing the default Agent starts no task")
    ctx.shot("08-agent-switch.png")
    app.set_select("[data-action='agent-default-summarize']", ctx.agent)
    wait_agent(app, item_id, lambda value: value["settings"]["defaultSummarize"] == ctx.agent,
               f"{ctx.agent} default restored", timeout=20)

    samples = [{
        "request": 2,
        "kind": "summarize",
        "firstResultSeconds": regenerated["firstResult"],
        "totalSeconds": regenerated["total"],
        "wallSeconds": regenerated["wall"],
        "taskId": regenerated["task"]["id"],
    }]
    for index in range(4):
        sample = submit_summary(ctx, app, item_id, regenerate=True)
        problems = verify_citations(
            citation_list({"summary": sample["state"]["summary"], "chat": []}),
            read_blocks(app, item_id),
        )
        ctx.check(not problems, f"Summary sample {index + 3} has valid citations", problems[:4])
        samples.append({
            "request": index + 3,
            "kind": "summarize",
            "firstResultSeconds": sample["firstResult"],
            "totalSeconds": sample["total"],
            "wallSeconds": sample["wall"],
            "taskId": sample["task"]["id"],
        })

    return_to_panel(app, item_id)
    click_enabled(app, "[data-action='agent-summary-regenerate']", "Regenerate control enabled")
    wait_agent(app, item_id, lambda value: value.get("active") is not None,
               "restart probe running", timeout=30)
    state = app.go("AgentService.State", item_id, timeout=30)
    running = next(task for task in state["tasks"] if task["state"] in ("queued", "running"))
    ctx.shot("09-restart-running.png")
    facts = ctx.facts_now()
    facts["agentPerf"] = samples
    facts["agentRestartProbe"] = {
        "taskId": running["id"],
        "itemId": item_id,
        "state": running["state"],
    }
    ctx.check(db_rows(facts, "summaries") == 6, "all six Summary requests created valid versions",
              db_rows(facts, "summaries"))
    return facts




def counts_of(item: dict) -> dict:
    return {"pinned": item.get("relationPinned"), "suggested": item.get("relationSuggested")}


def tag_by_name(app: H.AppRun, name: str) -> str:
    for tag in app.go("ReadingService.ListTags", timeout=30):
        if tag["name"] == name:
            return tag["id"]
    return app.go("ReadingService.CreateTag", name, timeout=30)["id"]


def wait_relation_task(app: H.AppRun, item_id: str, known: set[str], timeout: float = 260):
    state = wait_agent(
        app,
        item_id,
        lambda value: any(
            task["kind"] == "discover_relations" and task["id"] not in known
            for task in value.get("tasks") or []
        )
        and not value.get("active"),
        "relation task settles",
        timeout=timeout,
    )
    task = next(
        task for task in state["tasks"]
        if task["kind"] == "discover_relations" and task["id"] not in known
    )
    return task, state


def submit_relations(app: H.AppRun, item_id: str, timeout: float = 260):
    known = {task["id"] for task in app.go("AgentService.State", item_id, timeout=30).get("tasks") or []}
    click_enabled(app, "[data-action='agent-relations']", "Find connections enabled", timeout=20)
    try:
        return wait_relation_task(app, item_id, known, timeout)
    except Failure as err:
        state = app.go("AgentService.State", item_id, timeout=30)
        tasks = [
            {name: task.get(name) for name in ("id", "kind", "state", "errorMessage")}
            for task in state.get("tasks") or []
        ]
        banner = app.eval(
            "document.querySelector('.banner.error-banner')?.textContent ?? null"
        )
        raise Failure(
            f"{err}; known={sorted(known)}; tasks={tasks!r}; "
            f"active={state.get('active')!r}; banner={banner!r}"
        ) from err


def relation_models(task: dict) -> dict:
    return {
        "agentId": task.get("agentId"),
        "provider": task.get("provider"),
        "model": task.get("model"),
        "runtimeProvider": task.get("runtimeProvider"),
        "runtimeModel": task.get("runtimeModel"),
    }


def relation_citation_problems(app: H.AppRun, relation: dict) -> list[str]:
    problems: list[str] = []
    sides = [
        ("from", relation.get("fromContentId"), relation.get("fromQuotes") or []),
        ("to", relation.get("toContentId"), relation.get("toQuotes") or []),
    ]
    for side, content_id, citations in sides:
        if not content_id:
            problems.append(f"{side}: no content id")
            continue
        blocks = read_blocks(app, content_id)
        item = app.go("ReaderService.GetItem", content_id, timeout=30)
        for citation in citations:
            if citation.get("versionId") != item.get("versionId"):
                problems.append(f"{side}: citation version differs from the current source")
        problems.extend(f"{side}: {problem}" for problem in verify_citations(citations, blocks))
        if not citations:
            problems.append(f"{side}: no evidence")
    if not has_han(relation.get("rationale") or ""):
        problems.append("rationale is not written in Chinese")
    return problems


def journey_relations(ctx: DriveContext) -> dict:
    app = ctx.app
    relation_samples: list[dict] = []
    paper = capture_and_wait(app, f"{ctx.server.base}/paper.html", "paper")
    report = capture_and_wait(app, f"{ctx.server.base}/report.html", "tech_report")
    blog = capture_and_wait(app, f"{ctx.server.base}/blog.html", "blog")
    item_id = blog["id"]

    shared = tag_by_name(app, "local first")
    near_duplicate = tag_by_name(app, "localfirst")
    generic = tag_by_name(app, "misc")
    for item in (paper, report, blog):
        app.go("ReadingService.AssignTag", shared, item["id"], timeout=30)
    app.go("ReadingService.AssignTag", near_duplicate, paper["id"], timeout=30)
    app.go("ReadingService.AssignTag", generic, blog["id"], timeout=30)

    select_in_library(app, item_id)
    before = app.go("ReadingService.Today", timeout=30)
    ctx.check(len(before["recommendations"]) == 0,
              "Today starts without Agent recommendations", len(before["recommendations"]))
    app.wait("!!document.querySelector('[data-action=\"agent-enable\"]')", lambda value: value is True,
             20, "relation disclosure")
    app.click("[data-action='agent-enable']")
    wait_agent(app, item_id, lambda value: value["settings"]["acknowledged"] is True,
               "relation disclosure recorded", timeout=20)
    if ctx.agent != "pi":
        ctx.require(shutil.which("fx") is not None, "the fx executable is on PATH")
        app.set_select("[data-action='agent-default-relations']", ctx.agent)
        state = wait_agent(
            app, item_id,
            lambda value: value["settings"]["defaultRelations"] == ctx.agent,
            f"{ctx.agent} selected for Relations", timeout=20,
        )
        ctx.check(state["settings"]["defaultRelations"] == ctx.agent,
                  f"the visible Agent settings select {ctx.agent} for Relations", state["settings"])

    task, state = submit_relations(app, item_id, timeout=270)
    ctx.check(task["state"] == "succeeded", "the first relation task succeeds",
              {"state": task["state"], "error": task.get("errorMessage")})
    models = relation_models(task)
    ctx.check(models["agentId"] == ctx.agent,
              f"the relation task runs through {ctx.agent}", models["agentId"])
    ctx.check(models["provider"] == AGENT_PROVIDER and models["model"] == AGENT_MODEL_ID
              and models["runtimeProvider"] == AGENT_PROVIDER and models["runtimeModel"] == AGENT_MODEL_ID,
              "the relation task selects the exact target model", models)
    seconds = task_seconds(task)
    ctx.check(seconds["total"] > 0 and seconds["total"] < 240,
              "the relation task stays inside 240 seconds", seconds)
    relation_samples.append(seconds)

    relations = app.go("ReadingService.ListRelations", item_id, timeout=30)
    ctx.check(len(relations) >= 1, "the Agent committed at least one relation", len(relations))
    if not relations:
        return ctx.facts_now()
    relation = relations[0]
    ctx.check(relation["origin"] == "agent" and relation["taskId"] == task["id"],
              "the relation carries Agent provenance and the task id", relation)
    ctx.check(relation["status"] == "suggested", "a new relation stays visible as Suggested", relation["status"])
    problems = relation_citation_problems(app, relation)
    ctx.check(not problems, "both relation sides cite exact source passages", problems[:6])
    ctx.check("<final_json>" not in (relation.get("rationale") or ""),
              "no answer envelope enters the relation rationale", relation.get("rationale", "")[:160])
    if ctx.agent == "fx":
        ctx.check("[context]" not in (relation.get("rationale") or "")
                  and "skill descriptions shortened" not in (relation.get("rationale") or ""),
                  "fx bootstrap notices never enter a relation", relation.get("rationale", "")[:160])
    app.wait("!!document.querySelector('[data-detail-relation-id]')", lambda value: value is True, 20,
             "relation rendered")
    ctx.check(app.count("[data-relation-status='suggested']") >= 1,
              "Related labels the Agent suggestion")
    ctx.shot("01-relation-suggested.png")

    first_quote = app.eval(
        "document.querySelector('[data-action=\"detail-relation-citation\"]')?.getAttribute('data-citation-quote')"
    )
    app.click("[data-action='detail-relation-citation']")
    app.wait("!!document.querySelector('mark[data-cited-quote=\"true\"]')", lambda value: value is True,
             15, "relation citation open")
    marked = app.eval("document.querySelector('mark[data-cited-quote=\"true\"]').textContent")
    ctx.check(marked == first_quote, "the relation citation opens its exact source slice",
              {"marked": marked, "quote": first_quote})
    ctx.shot("02-relation-citation.png")
    return_to_panel(app, item_id)

    app.eval("document.querySelector('[data-action=\"detail-relation-pin\"]')?.scrollIntoView({block:'center'}); true")
    click_enabled(app, "[data-action='detail-relation-pin']", "Pin relation enabled", timeout=10)
    app.wait("document.querySelector('[data-detail-relation-id]')?.getAttribute('data-relation-status')",
             lambda value: value == "pinned", 15, "relation pinned")
    pinned = app.go("ReadingService.ListRelations", item_id, timeout=30)
    ctx.check(any(entry["status"] == "pinned" for entry in pinned), "Pin prioritizes the relation")
    item = app.go("ReaderService.GetItem", item_id, timeout=30)
    ctx.check(item["relationPinned"] >= 1, "the card count reports a pinned relation",
              {"pinned": item["relationPinned"], "suggested": item["relationSuggested"]})
    ctx.shot("03-relation-pinned.png")

    # A reading command answers with the item and its live relation counts, so a
    # card keeps its badge instead of waiting for the next list reload.
    progressed = app.go("ReadingService.RecordProgress", item_id, 5000, timeout=30)
    ctx.check(progressed["relationPinned"] >= 1,
              "a reading command returns the current relation counts", counts_of(progressed))
    finished = app.go("ReadingService.FinishReading", item_id, "read", timeout=30)
    ctx.check(finished["relationPinned"] >= 1,
              "a finished item keeps its relation counts", counts_of(finished))
    reopened = app.go("ReadingService.ReopenItem", item_id, timeout=30)
    ctx.check(reopened["relationPinned"] >= 1,
              "a reopened item keeps its relation counts", counts_of(reopened))

    # The Tag an Agent created renders by name as soon as the task settles.
    app.wait("document.querySelector('[data-tag-id] [data-tag-resolved]')?.getAttribute('data-tag-resolved')",
             lambda value: value == "true", 20, "Agent Tag resolved")
    ctx.check(app.count("[data-tag-id] [data-tag-resolved='false']") == 0,
              "every assigned Tag renders its name, never its id")

    facts = ctx.facts_now()
    agent_merges = [merge for merge in facts["tagMerges"] if merge["origin"] == "agent"]
    ctx.check(len(agent_merges) >= 1, "Agent output created and merged a Tag",
              facts["tagMerges"])
    agent_assignments = [
        row for row in facts["tagAudit"]
        if row["action"] == "assign" and row["origin"] == "agent"
    ]
    ctx.check(len(agent_assignments) >= 1, "Agent Tag assignment is auditable", facts["tagAudit"])
    proposals = app.go("ReadingService.ListTagDeleteProposals", False, timeout=30)
    ctx.check(len(proposals) >= 1, "Agent Tag deletion is only a proposal", proposals)
    agent_proposals = proposals

    # The same directed version pair is a dismissal, and a later version can
    # suggest again.
    before_retry = app.go("ReaderService.GetItem", item_id, timeout=30)
    current = app.go("ReadingService.SeedLaterVersion", item_id, timeout=60)
    ctx.require(current["versionOrdinal"] > before_retry["versionOrdinal"] and current["readable"],
                "a new readable version exists before the later-version task",
                {"before": before_retry["versionOrdinal"], "after": current["versionOrdinal"]})
    return_to_panel(app, item_id)
    later_attempts: list[dict] = []
    later_task = None
    for _ in range(2):
        candidate_task, _state = submit_relations(app, item_id, timeout=270)
        later_attempts.append({
            "taskId": candidate_task["id"],
            "state": candidate_task["state"],
            "errorMessage": candidate_task.get("errorMessage"),
            "seconds": task_seconds(candidate_task),
        })
        later_task = candidate_task
        if candidate_task["state"] == "succeeded":
            break
    ctx.check(later_task is not None and later_task["state"] == "succeeded"
              and later_task["id"] != task["id"],
              "the later-version task is new and succeeds",
              {"before": task["id"], "attempts": later_attempts})
    relation_samples.append(task_seconds(later_task))
    later_relations = app.go("ReadingService.ListRelations", item_id, timeout=30)
    ctx.check(any(entry["status"] == "suggested" and entry["taskId"] == later_task["id"] for entry in later_relations),
              "a later version can suggest a relation again", later_relations)
    ctx.shot("04-relation-later-version.png")

    dismissible = next((entry for entry in later_relations if entry["status"] == "suggested"), None)
    if dismissible:
        app.eval("document.querySelector('[data-action=\"detail-relation-dismiss\"]')?.scrollIntoView({block:'center'}); true")
        click_enabled(app, "[data-action='detail-relation-dismiss']", "Dismiss relation enabled", timeout=10)
        app.wait(
            "document.querySelectorAll('[data-detail-relation-id]').length",
            lambda value: value < len(later_relations),
            15,
            "relation dismissed",
        )
        facts = ctx.facts_now()
        ctx.check(facts["counts"]["relation_dismissals"] >= 1,
                  "Dismiss remembers the exact directed version pair",
                  facts["counts"].get("relation_dismissals"))
        ctx.shot("05-relation-dismissed.png")
    return_to_panel(app, item_id)

    # Merge audit and Undo are visible in Tag Manager.
    app.goto("#/library")
    app.wait("!!document.querySelector('[data-action=\"manage-tags\"]')", lambda value: value is True,
             20, "Library ready")
    app.click("[data-action='manage-tags']")
    app.wait("!!document.querySelector('[data-testid=\"tag-manager\"]')", lambda value: value is True,
             10, "Tag Manager open")
    manager = app.text(".merge-history").lower()
    ctx.check("agent" in manager, "merge history shows Agent provenance", manager[:200])
    ctx.shot("06-tag-merge-audit.png")
    app.click("[data-action='undo-merge']")
    deadline = time.time() + 20
    undone = False
    while time.time() < deadline:
        facts = ctx.facts_now()
        if any(merge["undoneAtMs"] for merge in facts["tagMerges"]):
            undone = True
            break
        time.sleep(0.3)
    ctx.check(undone, "the Agent merge can be undone from the audit list")
    app.click_text(".tag-manager .dialog-head button", "Close")
    app.wait("!document.querySelector('[data-testid=\"tag-manager\"]')", lambda value: value is True,
             10, "Tag Manager closed")

    # Repeating the same merge writes nothing; a later merge is reversible.
    repeat_source = tag_by_name(app, "repeat source")
    repeat_target = tag_by_name(app, "repeat target")
    app.go("ReadingService.AssignTag", repeat_source, item_id, timeout=30)
    first = app.go("ReadingService.MergeTags", repeat_source, repeat_target, timeout=30)
    repeat = app.go("ReadingService.MergeTags", repeat_source, repeat_target, timeout=30)
    ctx.check(first["changed"] is True and repeat["changed"] is False
              and first["merge"]["id"] == repeat["merge"]["id"],
              "repeating an identical merge changes nothing", {"first": first, "repeat": repeat})
    app.go("ReadingService.UndoMerge", first["merge"]["id"], timeout=30)

    # Confirmed deletion preserves content.
    if proposals:
        proposal = proposals[0]
        content_before = ctx.facts_now()["counts"]["content_items"]
        app.goto("#/library")
        app.click("[data-action='manage-tags']")
        app.wait("!!document.querySelector('[data-action=\"confirm-tag-delete\"]')",
                 lambda value: value is True, 10, "delete proposal visible")
        ctx.shot("07-tag-delete-proposal.png")
        app.click("[data-action='confirm-tag-delete']")
        deadline = time.time() + 20
        resolved = False
        while time.time() < deadline:
            remaining = app.go("ReadingService.ListTagDeleteProposals", False, timeout=30)
            if not any(row["id"] == proposal["id"] for row in remaining):
                resolved = True
                break
            time.sleep(0.3)
        ctx.check(resolved, "the user-confirmed deletion resolves the proposal")
        tags_after = app.go("ReadingService.ListTags", timeout=30)
        ctx.check(all(tag["id"] != proposal["tagId"] for tag in tags_after),
                  "the confirmed tag is gone", proposal["tagName"])
        facts = ctx.facts_now()
        ctx.check(facts["counts"]["content_items"] == content_before,
                  "deleting a Tag never deletes content",
                  {"before": content_before, "after": facts["counts"]["content_items"]})
        ctx.check(any(row["action"] == "delete" and row["origin"] == "agent" for row in facts["tagAudit"]),
                  "the confirmed deletion is audited with Agent provenance")

    # Recommendations stay separate from the Today queue.
    app.goto("#/today")
    app.wait("!!document.querySelector('[data-today-recommendations]')", lambda value: value is True,
             20, "Today recommendations section")
    recommendations = app.go("ReadingService.Today", timeout=30)["recommendations"]
    ctx.check(len(recommendations) >= 1, "relation tasks created ReadingRecommendations",
              recommendations)
    ctx.check(app.count("[data-action='dismiss-recommendation']") == len(recommendations),
              "Today renders recommendations separately with a Dismiss control")
    if recommendations:
        click_enabled(app, "[data-action='dismiss-recommendation']",
                      "Dismiss recommendation enabled", timeout=10)
        app.wait("document.querySelectorAll('[data-action=\"dismiss-recommendation\"]').length",
                 lambda value: value == len(recommendations) - 1, 15, "recommendation dismissed")
    ctx.shot("08-today-recommendations.png")

    # A neighbor that shares a Tag but has no extracted text leaves nothing to
    # ask the model. The task settles with no relation instead of failing as a
    # protocol error.
    unreadable = capture_and_wait(app, f"{ctx.server.base}/restricted")
    ctx.check(unreadable["extractionState"] == "failed",
              "the unreadable neighbor failed extraction", unreadable.get("failureCode"))
    # A title with no shared vocabulary keeps search hits out of the candidate
    # set, so the failing neighbor is the only candidate.
    isolated = capture_and_wait(app, f"{ctx.server.base}/solo.html", "blog")
    ctx.check(isolated["extractionState"] == "succeeded" and isolated["readable"],
              "the isolated source is readable", isolated.get("extractionState"))
    solo_tag = tag_by_name(app, "unreadable only")
    for target in (unreadable["id"], isolated["id"]):
        app.go("ReadingService.AssignTag", solo_tag, target, timeout=30)
    select_in_library(app, isolated["id"])
    return_to_panel(app, isolated["id"])
    empty_task, empty_state = submit_relations(app, isolated["id"], timeout=180)
    ctx.check(empty_task["state"] == "succeeded",
              "a relation task with no readable neighbor succeeds",
              {"state": empty_task["state"], "errorCode": empty_task.get("errorCode"),
               "errorMessage": empty_task.get("errorMessage")})
    ctx.check(not app.go("ReadingService.ListRelations", isolated["id"], timeout=30),
              "a task with no readable neighbor writes no relation")
    no_candidate = {"taskId": empty_task["id"], "state": empty_task["state"],
                    "active": empty_state.get("active")}
    ctx.shot("09-relation-no-candidates.png")

    samples = relation_samples
    proposals = agent_proposals
    facts = ctx.facts_now()
    ctx.check(facts["counts"]["relations"] >= 1, "SQLite stores the relations")
    ctx.check(facts["counts"]["relation_citations"] >= 2, "SQLite stores evidence for both sides")
    ctx.check(samples and all(sample["total"] < 240 for sample in samples),
              "every relation sample stays inside 240 seconds", samples)
    facts["relationSamples"] = samples
    facts["relationLaterAttempts"] = later_attempts
    facts["agentTagProposals"] = proposals
    facts["noCandidateTask"] = no_candidate
    facts["invalidProposals"] = [
        task for task in facts.get("agentTasks") or []
        if task["kind"] == "discover_relations" and task["state"] == "failed"
    ]
    return facts


def journey_relations_perf(ctx: DriveContext) -> dict:
    app = ctx.app
    seeded = app.go("ReadingService.SeedWorkflowData", 1000, timeout=900)
    ctx.check(seeded["TagAssignments"] == 1000, "seed wrote 1,000 Tag assignments",
              seeded["TagAssignments"])
    tags = app.go("ReadingService.ListTags", timeout=30)
    source = next(tag for tag in tags if tag["name"] == "seed topic 1")
    target = next(tag for tag in tags if tag["name"] == "seed topic 2")
    samples: list[dict] = []
    errors: list[str] = []
    for index in range(5):
        before = ctx.facts_now()["counts"]["tag_assignments"]
        started = time.perf_counter()
        try:
            outcome = app.go("ReadingService.MergeTags", source["id"], target["id"], timeout=60)
            if not outcome["changed"]:
                errors.append(f"sample {index + 1}: merge reported no change")
            undone = app.go("ReadingService.UndoMerge", outcome["merge"]["id"], timeout=60)
            after = ctx.facts_now()["counts"]["tag_assignments"]
            samples.append({
                "seconds": round(time.perf_counter() - started, 3),
                "moved": outcome["merge"]["moved"],
                "duplicate": outcome["merge"]["duplicate"],
                "before": before,
                "after": after,
                "undone": bool(undone.get("undoneAt")),
                "errors": [],
            })
            if after != before:
                errors.append(f"sample {index + 1}: assignment count changed after undo")
        except Exception as err:
            errors.append(f"sample {index + 1}: {err}")
            samples.append({"seconds": round(time.perf_counter() - started, 3), "errors": [str(err)]})
    ordered = sorted(sample["seconds"] for sample in samples)
    median = ordered[len(ordered) // 2]
    ctx.check(not errors, "every merge and undo sample completed", errors)
    ctx.check(median <= 2, "median merge and undo stays under 2 seconds", median)
    ctx.facts = {
        "count": 1000,
        "samples": samples,
        "medianSeconds": median,
        "errors": errors,
        "invalidProposals": [],
    }
    ctx.shot("01-tag-merge-perf.png")
    return ctx.facts


FEATURES = {
    "capture-inbox": journey_capture,
    "reader-controls": journey_reader,
    "today-queue": journey_today,
    "library-views": journey_library,
    "notes-selections": journey_notes,
    "corpus-acceptance": journey_corpus,
    "agent-summary-chat": journey_agent,
    "relations-tags": journey_relations,
    "relations-tags-perf": journey_relations_perf,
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
    perf = result.get("facts", {}).get("agentPerf") or []
    if perf:
        lines.extend(["", "## Agent timing samples", "",
                      "| Request | Kind | First result (s) | Total (s) | Wall (s) | Task |",
                      "| --- | --- | --- | --- | --- | --- |"])
        for sample in perf:
            lines.append(
                f"| {sample['request']} | {sample['kind']} | {sample['firstResultSeconds']} | "
                f"{sample['totalSeconds']} | {sample['wallSeconds']} | `{sample['taskId']}` |"
            )
        lines.append("")
        lines.append("These are local records for one target model. They are not a model speed comparison.")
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
    try:
        before = read_facts(Path(session["dataDir"]))
    except sqlite3.Error as err:
        raise CliError(f"run database is not a readable Reader database: {err}", EXIT_USAGE)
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
            if args.feature == "corpus-acceptance":
                cache = Path(args.corpus_cache).resolve()
                server = CorpusServer(CorpusPack(ROOT, cache))
            else:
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
            ctx = DriveContext(app_view, session, args.feature, server, evidence_dir,
                               agent=getattr(args, "agent", "pi"))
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
    agent = getattr(args, "agent", "pi")
    result = {
        "schema": SCHEMA,
        "ok": error is None and bool(ctx.checks) and all(entry["ok"] for entry in ctx.checks),
        "runId": session.get("runId"),
        "feature": args.feature,
        "agent": agent,
        "command": " ".join(
            ["python3", "tools/verify/reader_verify.py", "drive", "--run-dir", str(run_dir),
             "--feature", args.feature, "--agent", agent]
        ),
        "app": session.get("app"),
        "appSha256": session.get("appSha256"),
        "gitHead": session.get("gitHead"),
        "bundle": session.get("bundle"),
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
                run_dir=str(run_dir), feature=args.feature, timeout=args.timeout,
                agent=args.agent, corpus_cache=args.corpus_cache,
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
        "agent": args.agent,
        "app": launch_result.get("app") if launch_result else None,
        "appSha256": launch_result.get("appSha256") if launch_result else None,
        "gitHead": launch_result.get("gitHead") if launch_result else None,
        "bundleBytes": launch_result.get("bundleBytes") if launch_result else None,
        "bundleDetails": launch_result.get("bundleDetails") if launch_result else None,
        "phases": phases,
        "evidence": checked,
    }
    if failure is not None:
        detail = {
            "runId": run_id,
            "runDir": result["runDir"],
            "feature": args.feature,
            "agent": args.agent,
            "phases": phases,
            "evidence": checked,
        }
        detail.update(failure.detail)
        raise CliError(str(failure), failure.code, **detail)
    return result




def command_package(args) -> dict:
    if not PACKAGE_SCRIPT.is_file():
        raise CliError(f"missing packaging script: {PACKAGE_SCRIPT}", EXIT_ENV)
    command = [sys.executable, str(PACKAGE_SCRIPT), "--out", args.out,
               "--timeout", str(args.timeout)]
    if args.skip_frontend:
        command.append("--skip-frontend")
    result = subprocess.run(command, cwd=ROOT, capture_output=True, text=True)
    if result.returncode != 0:
        raise CliError(
            f"packaging failed: {(result.stderr or result.stdout).strip()[-1200:]}",
            EXIT_ENV,
        )
    try:
        payload = json.loads(result.stdout)
    except ValueError as err:
        raise CliError(f"packaging printed no JSON: {err}", EXIT_ENV)
    if not isinstance(payload, dict):
        raise CliError(
            f"packaging printed {type(payload).__name__}, not an object", EXIT_ENV
        )
    return {"ok": True, **payload}


def command_benchmark(args) -> dict:
    if not 1 <= args.samples <= 20:
        raise CliError("--samples must be between 1 and 20", EXIT_USAGE)
    requested = Path(args.app).resolve()
    app, bundle = resolve_app(requested)
    if bundle is None:
        raise CliError("benchmark-launch needs a packaged .app bundle", EXIT_USAGE)
    if not app.is_file() or not os.access(app, os.X_OK):
        raise CliError(f"app is not executable: {app}", EXIT_USAGE)
    root = Path(args.root).resolve()
    details = bundle_details(bundle)
    samples: list[dict] = []
    errors: list[str] = []
    for index in range(args.samples):
        run_id = f"launch-{time.strftime('%H%M%S')}-{random.randrange(1000, 10000)}-{index + 1}"
        launch = None
        try:
            launch = command_launch(
                argparse.Namespace(app=str(bundle), root=str(root), run_id=run_id, timeout=45)
            )
            data_dir = Path(launch["dataDir"])
            facts = read_facts(data_dir)
            empty = (
                facts["counts"]["content_items"] == 0
                and facts["counts"]["content_versions"] == 0
                and facts["counts"]["agent_tasks"] == 0
            )
            cleanup = command_cleanup(argparse.Namespace(run_dir=launch["runDir"], timeout=30))
            samples.append(
                {
                    "runId": run_id,
                    "runDir": launch["runDir"],
                    "seconds": launch["seconds"],
                    "emptyFirstLaunch": empty,
                    "counts": facts["counts"],
                    "cleanup": cleanup["ok"],
                    "appSha256": launch["appSha256"],
                }
            )
            if not empty:
                errors.append(f"{run_id}: first launch was not empty")
            if not cleanup["ok"]:
                errors.append(f"{run_id}: cleanup failed")
        except CliError as err:
            errors.append(f"{run_id}: {err}")
            if launch is not None:
                with contextlib.suppress(Exception):
                    command_cleanup(argparse.Namespace(run_dir=launch["runDir"], timeout=30))
    times = [sample["seconds"] for sample in samples]
    median = round(statistics.median(times), 3) if times else None
    ok = (
        len(samples) == args.samples
        and not errors
        and median is not None
        and median <= 10
        and details["bytes"] <= 250 * 1024 * 1024
    )
    return {
        "ok": ok,
        "app": str(bundle),
        "appSha256": sha256_file(app),
        "gitHead": subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True
        ).stdout.strip(),
        "bundleBytes": details["bytes"],
        "bundleMiB": round(details["bytes"] / 1048576, 2),
        "samples": samples,
        "medianSeconds": median,
        "rangeSeconds": [min(times), max(times)] if times else None,
        "errors": errors,
        "maxMedianSeconds": 10,
        "maxBundleBytes": 250 * 1024 * 1024,
    }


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
    drive.add_argument("--agent", choices=("pi", "fx"), default="pi",
                       help="default Agent selected through the visible Agent settings")
    drive.add_argument("--corpus-cache", default=str(CORPUS_CACHE),
                       help="directory written by python3 tools/corpus/collect.py")
    drive.add_argument("--timeout", type=seconds, default=180)
    drive.set_defaults(func=command_drive)

    evidence = commands.add_parser("evidence", help="verify evidence files still match")
    evidence.add_argument("--run-dir", required=True)
    evidence.set_defaults(func=command_evidence)

    cleanup = commands.add_parser("cleanup", help="stop the owned app and remove its scratch data")
    cleanup.add_argument("--run-dir", required=True)
    cleanup.add_argument("--timeout", type=seconds, default=30)
    cleanup.set_defaults(func=command_cleanup)

    restart = commands.add_parser(
        "restart", help="stop the owned app mid-task, relaunch it, and prove recovery")
    restart.add_argument("--run-dir", required=True)
    restart.add_argument("--timeout", type=seconds, default=60)
    restart.set_defaults(func=command_restart)

    cycle = commands.add_parser("cycle", help="launch, doctor, drive, cleanup, check evidence")
    cycle.add_argument("--feature", required=True, type=feature)
    cycle.add_argument("--agent", choices=("pi", "fx"), default="pi")
    cycle.add_argument("--app", default=str(DEFAULT_APP))
    cycle.add_argument("--root", default=os.environ.get("MAX_READER_VERIFY_ROOT", str(DEFAULT_ROOT)))
    cycle.add_argument("--run-id", default="")
    cycle.add_argument("--corpus-cache", default=str(CORPUS_CACHE))
    cycle.add_argument("--timeout", type=seconds, default=180)
    cycle.set_defaults(func=command_cycle)

    package = commands.add_parser(
        "package", help="build the debug .app bundle with native assets and notices")
    package.add_argument("--out", default="build/package")
    package.add_argument("--skip-frontend", action="store_true")
    package.add_argument("--timeout", type=seconds, default=600)
    package.set_defaults(func=command_package)

    benchmark = commands.add_parser(
        "benchmark-launch", help="measure cold launches of the packaged app")
    benchmark.add_argument("--app", required=True)
    benchmark.add_argument("--root", default=os.environ.get("MAX_READER_VERIFY_ROOT", str(DEFAULT_ROOT)))
    benchmark.add_argument("--samples", type=int, default=5)
    benchmark.set_defaults(func=command_benchmark)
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
