#!/usr/bin/env python3
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import plistlib
import re
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_ROOT = ROOT / ".scratch" / "nsh-migration" / "runs"
DATA_REL = Path("Library") / "Application Support" / "Max Reader"
DB_NAMES = ("reader.db",)
DB_SUFFIXES = (".db", ".sqlite", ".sqlite3")
DEFAULT_APP_CANDIDATES = (ROOT / "nsh" / ".nsh" / "out" / "Max Reader.app",)
DEFAULT_APP_NAME = "Max Reader"

EXIT_PASS = 0
EXIT_FAIL = 1
EXIT_USAGE = 2
EXIT_ENV = 3

ROWS = (
    ("launch-isolated-data-dir", "Launch in scratch HOME at exact MAX_READER_DATA_DIR"),
    ("schema5-integrity", "Generation store opens with integrity and relationship checks"),
    ("capture-immutable-version", "Capture finalizes one immutable version"),
    ("reader-blocks", "Reader blocks cover the version without overlap"),
    ("saved-selection", "One saved selection stores its rune range and quote"),
    ("citation-same-rune-range", "One citation resolves to the same rune range as the selection"),
    ("reopen-persistence", "Close and reopen render the same facts from the generation store"),
)
ROW_IDS = tuple(row_id for row_id, _ in ROWS)

REQUIRED_TABLES = ("content_items", "content_versions", "text_blocks", "passages")
CITATION_TABLES = ("summary_citations", "chat_citations", "relation_citations")
SUCCEEDED_STATES = {"succeeded", "ready", "finalized", "complete", "completed", "ok", "success"}

_RUN_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")


class CliError(RuntimeError):
    def __init__(self, message: str, code: int = EXIT_ENV, **detail):
        super().__init__(message)
        self.code = code
        self.detail = detail


class AgentError(RuntimeError):
    def __init__(self, message: str, code: str = "", disposition=None):
        super().__init__(message)
        self.code = code
        self.disposition = disposition


class BundleError(RuntimeError):
    def __init__(self, kind: Literal["missing", "invalid", "legacy"], message: str):
        super().__init__(message)
        self.kind = kind


class FactsError(RuntimeError):
    pass



def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def digest_id(value) -> str:
    return sha256_text(str(value))[:16]


def run_id_ok(run_id: str) -> bool:
    return bool(_RUN_ID_RE.match(run_id or ""))


def write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False) + "\n", encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def git_head() -> str:
    try:
        out = subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True, timeout=10
        )
        return out.stdout.strip()
    except Exception:
        return ""


def expected_paths(run_dir: Path) -> dict[str, Path]:
    run_dir = Path(run_dir)
    home = run_dir / "home"
    return {
        "runDir": run_dir,
        "homeDir": home,
        "dataDir": home / DATA_REL,
        "evidenceDir": run_dir / "evidence",
        "sliceDir": run_dir / "evidence" / "slice1",
        "session": run_dir / "session.json",
        "agentLog": run_dir / "agent-desktop.log",
        "appLog": run_dir / "evidence" / "app.log",
    }


def validate_root(root: Path) -> Path:
    root = Path(root).resolve()
    scratch = (ROOT / ".scratch").resolve()
    temp_dir = Path(tempfile.gettempdir()).resolve()
    allowed = (scratch, temp_dir, Path("/tmp").resolve(), Path("/private/tmp").resolve())
    if not any(root == p or p in root.parents for p in allowed):
        raise CliError(
            f"run root {root} is outside {scratch} and the system temp area; refusing to use it",
            EXIT_USAGE,
        )
    return root


def new_run_id() -> str:
    return "slice1-" + datetime.now().strftime("%H%M%S") + "-" + str(os.getpid())



def save_session(paths: dict[str, Path], session: dict) -> None:
    write_json(paths["session"], session)


def load_session(run_dir: Path) -> dict:
    paths = expected_paths(Path(run_dir).resolve())
    if not paths["session"].is_file():
        raise CliError(f"missing session: {paths['session']}", EXIT_USAGE)
    try:
        session = read_json(paths["session"])
    except (OSError, ValueError) as err:
        raise CliError(f"unreadable session {paths['session']}: {err}", EXIT_USAGE)
    bound = {
        "runDir": paths["runDir"],
        "homeDir": paths["homeDir"],
        "dataDir": paths["dataDir"],
        "evidenceDir": paths["evidenceDir"],
    }
    for key, expected in bound.items():
        recorded = session.get(key)
        if not isinstance(recorded, str) or Path(recorded).resolve() != expected.resolve():
            raise CliError(
                f"session {key} is {recorded!r}, not this run's {expected}; refusing to touch it",
                EXIT_ENV,
            )
    if session.get("schema") != "nsh-slice1":
        raise CliError("session schema is not nsh-slice1; refusing to touch it", EXIT_ENV)
    return session


def fresh_session(paths: dict[str, Path], run_id: str, bundle: dict | None) -> dict:
    return {
        "schema": "nsh-slice1",
        "runId": run_id,
        "state": "starting",
        "createdAt": now_iso(),
        "runDir": str(paths["runDir"]),
        "homeDir": str(paths["homeDir"]),
        "dataDir": str(paths["dataDir"]),
        "evidenceDir": str(paths["evidenceDir"]),
        "gitHead": git_head(),
        "bundle": bundle or {},
        "pid": None,
        "psLstart": "",
        "psCommand": "",
    }



def resolve_bundle(requested: Path) -> dict:
    bundle = Path(requested)
    if not bundle.exists():
        raise BundleError("missing", f"NSH .app not found: {bundle}")
    if bundle.suffix != ".app" or not bundle.is_dir():
        raise BundleError("invalid", f"not a .app bundle directory: {bundle}")
    bundle = bundle.resolve()
    contents = bundle / "Contents"
    if (contents / "Resources" / "pdfium.wasm").is_file() and (
        contents / "Resources" / "libSqlitecore.dylib"
    ).is_file():
        raise BundleError(
            "legacy",
            f"refusing legacy MyGo bundle signature at {bundle} "
            "(pdfium.wasm beside libSqlitecore.dylib); point --app at the NSH .app",
        )
    plist_path = contents / "Info.plist"
    if not plist_path.is_file():
        raise BundleError("invalid", f"missing {plist_path}")
    try:
        with plist_path.open("rb") as handle:
            plist = plistlib.load(handle)
    except Exception as err:
        raise BundleError("invalid", f"unreadable Info.plist in {bundle}: {err}")
    executable_name = plist.get("CFBundleExecutable") or ""
    executable = contents / "MacOS" / executable_name
    if not executable_name or not executable.is_file() or not os.access(executable, os.X_OK):
        raise BundleError("invalid", f"bundle executable is not present and executable: {executable}")
    return {
        "bundle": str(bundle),
        "executable": str(executable),
        "bundleId": str(plist.get("CFBundleIdentifier") or ""),
        "appName": str(plist.get("CFBundleName") or bundle.stem),
        "executableSha256": sha256_file(executable),
    }


def pick_default_bundle() -> tuple[dict | None, BundleError | None, list[str]]:
    tried = [str(p) for p in DEFAULT_APP_CANDIDATES]
    for candidate in DEFAULT_APP_CANDIDATES:
        if candidate.exists():
            try:
                return resolve_bundle(candidate), None, tried
            except BundleError as err:
                return None, err, tried
    return None, None, tried



def _agent_desktop(args: list[str], timeout_s: float = 30, runner=None, headed: bool = False) -> dict:
    run = runner or subprocess.run
    env = {k: v for k, v in os.environ.items() if k != "MYGO_AUTOMATION"}
    try:
        command = ["agent-desktop"]
        if headed and os.environ.get("MAX_NSH_VERIFY_HEADED") == "1":
            command.append("--headed")
        result = run(
            [*command, *args],
            capture_output=True,
            text=True,
            timeout=timeout_s,
            env=env,
        )
    except FileNotFoundError:
        raise AgentError("agent-desktop is not on PATH")
    except subprocess.TimeoutExpired:
        raise AgentError(f"agent-desktop {' '.join(args[:1])} timed out after {timeout_s:g}s")
    envelope = None
    for line in reversed((result.stdout or "").strip().splitlines()):
        try:
            envelope = json.loads(line)
            break
        except ValueError:
            continue
    if not isinstance(envelope, dict):
        raise AgentError(f"agent-desktop {args[0]} returned no JSON envelope: {(result.stdout or '')[:200]!r}")
    if envelope.get("ok") is not True:
        error = envelope.get("error") or {}
        raise AgentError(
            str(error.get("message") or envelope.get("error") or "agent-desktop call failed"),
            code=str(error.get("code") or ""),
            disposition=error.get("disposition"),
        )
    if result.returncode != 0:
        raise AgentError(f"agent-desktop {args[0]} exited {result.returncode} without an error envelope")
    return envelope


def envelope_pid(envelope: dict) -> int | None:
    found: list[int] = []

    def walk(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key in ("pid", "processId", "process_id") and isinstance(value, int) and value > 0:
                    found.append(value)
                walk(value)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(envelope)
    return found[0] if found else None


def _ax_nodes(node):
    if isinstance(node, dict):
        yield node
        for value in node.values():
            yield from _ax_nodes(value)
    elif isinstance(node, list):
        for item in node:
            yield from _ax_nodes(item)


def count_ax_nodes(envelope: dict) -> int:
    keys = ("role", "type", "name", "title", "ref", "@ref")
    return sum(1 for node in _ax_nodes(envelope) if any(k in node for k in keys))


def _norm_role(value: str) -> str:
    role = str(value or "").strip().lower()
    return role[2:] if role.startswith("ax") else role


def find_ax_ref(tree, *, role: str | None = None, name: str | None = None) -> str | None:
    for node in _ax_nodes(tree):
        node_role = node.get("role") or node.get("type")
        if role and _norm_role(node_role or "") != _norm_role(role):
            continue
        if name:
            candidates = [str(node.get(k) or "") for k in ("name", "title", "label")]
            if not any(c.casefold() == name.casefold() for c in candidates):
                continue
        for key in ("ref", "@ref", "ref_id", "id"):
            ref = node.get(key)
            if isinstance(ref, str) and ref.startswith("@"):
                return ref
    return None


def _native_id_value(node) -> object:
    native = node.get("native_id")
    return native.get("value") if isinstance(native, dict) else native


def find_ax_native_ref(tree, native_id: str) -> str | None:
    for node in _ax_nodes(tree):
        if _native_id_value(node) != native_id:
            continue
        for key in ("ref_id", "ref", "@ref", "id"):
            ref = node.get(key)
            if isinstance(ref, str) and ref.startswith("@"):
                return ref
    return None


def has_ax_native_id(tree, native_id: str) -> bool:
    return any(_native_id_value(node) == native_id for node in _ax_nodes(tree))


def has_ax_text(tree, prefix: str) -> bool:
    for node in _ax_nodes(tree):
        for key in ("name", "value", "title", "label"):
            value = node.get(key)
            if isinstance(value, str) and value.startswith(prefix):
                return True
    return False


def focus_app_window(app_name: str, title: str | None = None) -> str:
    deadline = time.monotonic() + 15
    last_error = None
    while True:
        try:
            envelope = _agent_desktop(["list-windows", "--app", app_name], timeout_s=15)
            windows = [
                window for window in envelope.get("data", [])
                if window.get("accessible", True)
                and (title is None or window.get("title") == title)
            ]
            windows.sort(key=lambda window: int(str(window.get("id", "w-0")).removeprefix("w-")))
            if windows:
                window_id = str(windows[-1]["id"])
                if os.environ.get("MAX_NSH_VERIFY_HEADED") == "1":
                    _agent_desktop(
                        ["focus-window", "--app", app_name, "--window-id", window_id],
                        timeout_s=20,
                        headed=True,
                    )
                return window_id
            last_error = AgentError(f"no accessible window for {app_name!r} with title {title!r}")
        except AgentError as err:
            last_error = err
        if time.monotonic() >= deadline:
            raise last_error
        time.sleep(0.2)


def find_window_id(app_name: str, title: str | None = None) -> str:
    envelope = _agent_desktop(["list-windows", "--app", app_name], timeout_s=15)
    windows = [
        window for window in envelope.get("data", [])
        if window.get("visible", True)
        and (title is None or window.get("title") == title)
    ]
    windows.sort(key=lambda window: int(str(window.get("id", "w-0")).removeprefix("w-")))
    if not windows:
        raise AgentError(f"no visible window for {app_name!r} with title {title!r}")
    return str(windows[-1]["id"])


def _poll_ax(app_name: str, timeout_s: float, matches, description: str) -> dict:
    deadline = time.monotonic() + timeout_s
    last_error = None
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            if last_error:
                raise AgentError(f"{description}: {last_error}")
            raise AgentError(f"timed out waiting for {description}")
        try:
            try:
                window_id = find_window_id(app_name)
            except AgentError as err:
                last_error = err
                envelope = None
                time.sleep(min(0.25, max(0, deadline - time.monotonic())))
                continue
            envelope = _agent_desktop(
                ["snapshot", "--app", app_name, "--window-id", window_id, "--compact", "--timeout-ms", "10000"],
                timeout_s=min(30, max(1, remaining + 1)),
            )
            last_error = None
        except AgentError as err:
            last_error = err
            envelope = None
        if envelope is not None and matches(envelope):
            return envelope
        time.sleep(min(0.25, max(0, deadline - time.monotonic())))


def wait_ax_native(app_name: str, native_id: str, *, need_ref: bool = False, timeout_s: float = 20) -> dict:
    return _poll_ax(
        app_name,
        timeout_s,
        lambda envelope: has_ax_native_id(envelope, native_id)
        and (not need_ref or find_ax_native_ref(envelope, native_id)),
        f"AX identifier {native_id}",
    )


def wait_ax_text(app_name: str, prefix: str, timeout_s: float = 20) -> dict:
    return _poll_ax(
        app_name,
        timeout_s,
        lambda envelope: has_ax_text(envelope, prefix),
        f"AX text {prefix!r}",
    )


def wait_ax_role_ref(app_name: str, role: str, name: str, timeout_s: float = 20) -> tuple[dict, str]:
    envelope = _poll_ax(
        app_name,
        timeout_s,
        lambda candidate: find_ax_ref(candidate, role=role, name=name),
        f"{role} named {name!r}",
    )
    ref = find_ax_ref(envelope, role=role, name=name)
    if not ref:
        raise AgentError(f"{role} named {name!r} has no actionable ref")
    return envelope, ref


def ax_bounds(ref: str) -> dict[str, float]:
    envelope = _agent_desktop(["get", ref, "--property", "bounds"], timeout_s=15)
    data = envelope.get("data") or {}
    if data.get("ref") != ref:
        raise AgentError(f"bounds came from {data.get('ref')}, not {ref}")
    value = data.get("value")
    if not isinstance(value, dict):
        raise AgentError(f"no bounds object for {ref}")
    keys = ("x", "y", "width", "height")
    try:
        bounds = {key: float(value[key]) for key in keys}
    except (KeyError, TypeError, ValueError) as err:
        raise AgentError(f"invalid numeric bounds for {ref}: {err}")
    if not all(math.isfinite(number) for number in bounds.values()):
        raise AgentError(f"non-finite bounds for {ref}")
    if bounds["width"] < 0 or bounds["height"] < 0:
        raise AgentError(f"negative size bounds for {ref}")
    return bounds


def click_ax_native(app_name: str, native_id: str) -> None:
    envelope = wait_ax_native(app_name, native_id, need_ref=True)
    ref = find_ax_native_ref(envelope, native_id)
    if not ref:
        raise AgentError(f"AX identifier {native_id} has no actionable ref")
    _agent_desktop(["click", ref], timeout_s=30)


def append_agent_log(paths: dict[str, Path], label: str, payload) -> None:
    entry = {"at": now_iso(), "label": label, "payload": payload}
    with paths["agentLog"].open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False, sort_keys=True) + "\n")



def _run_text(args: list[str], timeout_s: float = 10) -> str:
    try:
        result = subprocess.run(args, capture_output=True, text=True, timeout=timeout_s)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return result.stdout or ""


def ps_field(pid: int, field: str) -> str:
    out = _run_text(["ps", "-p", str(pid), "-o", f"{field}="])
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    return lines[0] if lines else ""


def ps_info(pid: int) -> dict:
    return {"lstart": ps_field(pid, "lstart"), "command": ps_field(pid, "command")}


def _command_matches_executable(command: str, executable: Path) -> bool:
    # The bundle executable name contains a space ("Max Reader"), so the
    # command line cannot be tokenized. Match the exact path as a prefix
    # followed by a space or end of command, in unresolved and resolved form.
    candidates = {str(Path(executable))}
    try:
        candidates.add(str(Path(executable).resolve()))
    except OSError:
        pass
    # macOS reports the same file under /var/... and /private/var/... (and
    # /tmp/... versus /private/tmp/...) depending on how it was launched.
    variants = set()
    for candidate in candidates:
        if candidate.startswith("/private/"):
            variants.add(candidate[len("/private"):])
        elif candidate.startswith(("/var/", "/tmp/")):
            variants.add("/private" + candidate)
    candidates |= variants
    return any(command == p or command.startswith(p + " ") for p in candidates)


def parse_ps_ax(text: str, executable: Path) -> list[int]:
    pids: list[int] = []
    for line in text.splitlines():
        parts = line.strip().split(None, 1)
        if len(parts) != 2:
            continue
        pid_text, command = parts
        if not pid_text.isdigit():
            continue
        if _command_matches_executable(command, executable):
            pids.append(int(pid_text))
    return pids


def find_pids_by_executable(executable: Path) -> list[int]:
    return parse_ps_ax(_run_text(["ps", "-axo", "pid=,command="]), executable)


def ps_env_text(pid: int) -> str:
    return _run_text(["ps", "eww", "-p", str(pid)])


def _env_value_present(text: str, key: str, value: str) -> bool:
    needle = f"{key}={value}"
    idx = text.find(needle)
    if idx < 0:
        return False
    after = text[idx + len(needle):]
    return after == "" or after[0].isspace()


def env_proves_paths(env_text: str, home: Path, data_dir: Path) -> bool:
    return _env_value_present(env_text, "HOME", str(home)) and _env_value_present(
        env_text, "MAX_READER_DATA_DIR", str(data_dir)
    )


def open_files(pid: int) -> list[str]:
    out = _run_text(["lsof", "-a", "-p", str(pid), "-Fn"])
    return [line[1:] for line in out.splitlines() if line.startswith("n")]


def verify_recorded_process(recorded: dict, current: dict) -> bool:
    pid = recorded.get("pid")
    return (
        isinstance(pid, int)
        and pid > 0
        and bool(current.get("lstart"))
        and current.get("lstart") == recorded.get("psLstart")
        and current.get("command") == recorded.get("psCommand")
    )


def pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    return True


def terminate_owned(recorded: dict, timeout_s: float = 5) -> list[dict]:
    checks: list[dict] = []
    pid = recorded.get("pid")
    if not isinstance(pid, int) or pid <= 0:
        checks.append({"label": "no recorded pid to signal", "ok": True})
        return checks
    current = ps_info(pid)
    if not current["lstart"]:
        checks.append({"label": f"recorded pid {pid} already exited", "ok": True})
        return checks
    if not verify_recorded_process(recorded, current):
        checks.append({"label": f"recorded pid {pid} identity changed; not signalled", "ok": False})
        return checks
    checks.append({"label": f"recorded pid {pid} identity verified before signalling", "ok": True})
    with _suppress(ProcessLookupError):
        os.kill(pid, signal.SIGTERM)
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline and pid_alive(pid):
        time.sleep(0.2)
    if pid_alive(pid):
        current = ps_info(pid)
        if verify_recorded_process(recorded, current):
            with _suppress(ProcessLookupError):
                os.kill(pid, signal.SIGKILL)
            deadline = time.monotonic() + timeout_s
            while time.monotonic() < deadline and pid_alive(pid):
                time.sleep(0.2)
    checks.append({"label": f"recorded pid {pid} exited", "ok": not pid_alive(pid)})
    return checks


class _suppress:
    def __init__(self, *exc):
        self.exc = exc

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return exc_type is not None and issubclass(exc_type, self.exc)



def checked_process(args: list[str], timeout_s: float, label: str):
    try:
        result = subprocess.run(
            args, capture_output=True, text=True, timeout=timeout_s
        )
    except (OSError, subprocess.TimeoutExpired) as err:
        raise CliError(f"{label} failed: {err}", EXIT_ENV)
    if result.returncode != 0:
        raise CliError(f"{label} exited {result.returncode}: {result.stderr}", EXIT_ENV)
    return result


def prepare_launch_bundle(paths: dict[str, Path], bundle: dict) -> dict:
    original_name = bundle.get("originalAppName") or bundle["appName"]
    suffix = digest_id(str(paths["runDir"]))[:12]
    launch_name = f"{original_name} Verify {suffix}"
    launch_id = f"{bundle.get('bundleId') or 'com.max.reader'}.verify.{suffix}"
    clone = paths["homeDir"] / ".verification-app" / f"{suffix}-{Path(bundle['bundle']).name}"
    if not clone.exists():
        clone.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copytree(bundle["bundle"], clone)
        except OSError as err:
            raise CliError(f"could not copy isolated launch bundle: {err}", EXIT_ENV)
        plist_path = clone / "Contents" / "Info.plist"
        with plist_path.open("rb") as handle:
            plist = plistlib.load(handle)
        plist["CFBundleIdentifier"] = launch_id
        plist["CFBundleName"] = launch_name
        plist["CFBundleDisplayName"] = launch_name
        plist["LSEnvironment"] = {
            "HOME": str(paths["homeDir"]),
            "MAX_READER_DATA_DIR": str(paths["dataDir"]),
        }
        with plist_path.open("wb") as handle:
            plistlib.dump(plist, handle)
        capabilities_path = clone / "Contents" / "Resources" / "nsh" / "capabilities.json"
        if capabilities_path.is_file():
            capabilities = read_json(capabilities_path)
            fs = capabilities.setdefault("fs", {})
            for permission in ("read", "write"):
                roots = fs.setdefault(permission, [])
                for root in (paths["dataDir"], paths["dataDir"] / "override-probe"):
                    if str(root) not in roots:
                        roots.append(str(root))
            write_json(capabilities_path, capabilities)
        checked_process(
            ["codesign", "--force", "--deep", "--sign", "-", str(clone)],
            60,
            "ad-hoc signing of isolated launch bundle",
        )
    bundle["originalAppName"] = original_name
    bundle["appName"] = launch_name
    bundle["launchBundle"] = str(clone)
    bundle["launchBundleId"] = launch_id
    return {
        "bundle": clone,
        "bundleId": launch_id,
        "appName": launch_name,
        "executable": clone / "Contents" / "MacOS" / Path(bundle["executable"]).name,
    }


def storage_path_proven(data_dir: Path, store_format: str) -> bool:
    if store_format == "json":
        return (data_dir / "generations").is_dir() and (data_dir / "blobs" / "tmp").is_dir()
    return database_file_present(data_dir)


def prove_data_dir_override(
    paths: dict[str, Path], bundle: dict, timeout_s: float, store_format: str = "sqlite"
) -> bool:
    alternate = dict(paths)
    alternate["runDir"] = paths["runDir"] / "override-probe"
    alternate["dataDir"] = paths["dataDir"] / "override-probe"
    alternate["evidenceDir"] = alternate["runDir"] / "evidence"
    identity = {
        key: bundle.get(key)
        for key in ("appName", "originalAppName", "launchBundle", "launchBundleId")
    }
    process = None
    try:
        process = launch_run(
            alternate, bundle, timeout_s=timeout_s, prove_override=False
        )
        if not storage_path_proven(alternate["dataDir"], store_format):
            append_agent_log(
                paths,
                "override-proof-failed",
                {
                    "dataDir": str(alternate["dataDir"]),
                    "dataDirExists": alternate["dataDir"].is_dir(),
                    "generationsExists": (alternate["dataDir"] / "generations").exists(),
                    "blobsTmpExists": (alternate["dataDir"] / "blobs" / "tmp").exists(),
                    "openFiles": open_files(process["pid"]),
                },
            )
            with _suppress(AgentError):
                capture_screenshot(paths, bundle["appName"], "override-probe-failure")
            raise CliError(
                "MAX_READER_DATA_DIR override did not create the alternate isolated database",
                EXIT_ENV,
            )
        return True
    finally:
        bundle.update(identity)
        if process is not None:
            checks = terminate_owned(process)
            if not all(check["ok"] for check in checks):
                raise CliError("override-probe process did not exit", EXIT_ENV)


def database_file_present(data_dir: Path) -> bool:
    try:
        return find_database(data_dir) is not None
    except FactsError as err:
        raise CliError(str(err), EXIT_ENV)


def launch_run(
    paths: dict[str, Path],
    bundle: dict,
    timeout_s: float = 30,
    prove_override: bool = False,
    store_format: str = "sqlite",
) -> dict:
    home = paths["homeDir"]
    data_dir = paths["dataDir"]
    home.mkdir(parents=True, exist_ok=True)
    launch = prepare_launch_bundle(paths, bundle)
    checked_process(
        ["/usr/bin/open", "-n", str(launch["bundle"])],
        15,
        "opening isolated launch bundle",
    )
    executable = Path(launch["executable"])
    pid = None
    deadline = time.monotonic() + timeout_s
    while pid is None and time.monotonic() < deadline:
        candidates = find_pids_by_executable(executable)
        if len(candidates) == 1:
            pid = candidates[0]
        elif len(candidates) > 1:
            raise CliError(
                f"multiple processes match bundle executable {executable}: {candidates}; refusing to pick one"
            )
        else:
            time.sleep(0.25)
    if pid is None:
        raise CliError(f"launched {bundle['bundle']} but no process matched its executable {executable}")
    info = ps_info(pid)
    executable_match = _command_matches_executable(info["command"], executable)
    env_text = ps_env_text(pid)
    env_proven = env_proves_paths(env_text, home, data_dir)
    files = open_files(pid)
    open_under_data = [name for name in files if _is_under(Path(name), data_dir)]
    database_present = storage_path_proven(data_dir, store_format)
    deadline = time.monotonic() + min(timeout_s, 15)
    while (
        not open_under_data
        and not database_present
        and time.monotonic() < deadline
        and pid_alive(pid)
    ):
        time.sleep(0.25)
        files = open_files(pid)
        open_under_data = [name for name in files if _is_under(Path(name), data_dir)]
        database_present = storage_path_proven(data_dir, store_format)
    record = {
        "pid": pid,
        "psLstart": info["lstart"],
        "psCommand": info["command"],
        "executableMatch": executable_match,
        "envProven": env_proven,
        "openFilesUnderDataDir": open_under_data,
        "dataDirDatabasePresent": database_present,
        "environmentOverrideProven": False,
        "launchedAt": now_iso(),
    }
    record["pathProven"] = bool(env_proven or open_under_data)
    if prove_override and not record["pathProven"]:
        try:
            record["environmentOverrideProven"] = prove_data_dir_override(
                paths, bundle, timeout_s, store_format
            )
            record["pathProven"] = record["environmentOverrideProven"]
        except Exception:
            terminate_owned(record)
            raise
    return record


def _is_under(path: Path, parent: Path) -> bool:
    try:
        resolved = path.resolve()
        base = parent.resolve()
    except OSError:
        return False
    return resolved == base or base in resolved.parents


def capture_ax(paths: dict[str, Path], app_name: str, label: str) -> dict:
    deadline = time.monotonic() + 15
    while True:
        try:
            envelope = _agent_desktop(
                ["snapshot", "--app", app_name, "--compact", "--timeout-ms", "10000"],
                timeout_s=30,
            )
            break
        except AgentError:
            if time.monotonic() >= deadline:
                raise
            time.sleep(0.25)
    out = paths["sliceDir"] / f"ax-{label}.json"
    write_json(out, envelope)
    return {
        "label": label,
        "path": str(out),
        "sha256": sha256_file(out),
        "bytes": out.stat().st_size,
        "nodes": count_ax_nodes(envelope),
    }


def screenshot_app(app_name: str, out: Path) -> dict:
    out.parent.mkdir(parents=True, exist_ok=True)
    last_error = None
    for attempt in range(3):
        try:
            window_id = focus_app_window(app_name)
            _agent_desktop(
                ["screenshot", str(out), "--app", app_name, "--window-id", window_id],
                timeout_s=30,
            )
            last_error = None
            break
        except AgentError as err:
            last_error = err
            if attempt < 2:
                time.sleep(0.5)
    if last_error is not None:
        raise last_error
    if not out.is_file() or out.stat().st_size == 0:
        raise AgentError(f"screenshot produced no file at {out}")
    return {"name": out.stem, "path": str(out), "sha256": sha256_file(out), "bytes": out.stat().st_size}


def capture_screenshot(paths: dict[str, Path], app_name: str, name: str) -> dict:
    return screenshot_app(app_name, paths["sliceDir"] / f"{name}.png")



def find_database(data_dir: Path) -> Path | None:
    if not data_dir.is_dir():
        return None
    for name in DB_NAMES:
        candidate = data_dir / name
        if candidate.is_file():
            return candidate
    found = sorted(
        p for p in data_dir.iterdir() if p.is_file() and p.suffix in DB_SUFFIXES
    )
    if len(found) > 1:
        raise FactsError(f"multiple database files under {data_dir}: {[p.name for p in found]}")
    return found[0] if found else None


def resolve_blob(data_dir: Path, blob_hash: str) -> Path | None:
    if not blob_hash:
        return None
    candidates = [
        data_dir / "blobs" / "sha256" / blob_hash[:2] / blob_hash[2:],
        data_dir / "blobs" / blob_hash,
        data_dir / blob_hash,
    ]
    for candidate in candidates:
        if candidate.is_file():
            return candidate
    shard = data_dir / "blobs" / "sha256" / blob_hash[:2]
    if shard.is_dir():
        for entry in sorted(shard.iterdir()):
            if entry.is_file() and entry.name == blob_hash[2:]:
                return entry
    return None


def _table_columns(connection, table: str) -> list[str]:
    return [row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')]


def _select(connection, table: str, columns: tuple[str, ...], where: str = "", order: str = "") -> list[dict]:
    available = _table_columns(connection, table)
    if not available:
        return []
    picked = [c for c in columns if c in available]
    missing = [c for c in columns if c not in available]
    if missing:
        raise FactsError(f"{table} is missing columns {missing}")
    query = f'SELECT {", ".join(picked)} FROM "{table}"'
    if where:
        query += f" WHERE {where}"
    if order:
        query += f" ORDER BY {order}"
    return [dict(zip(picked, row)) for row in connection.execute(query)]


def read_sqlite_facts(database: Path, data_dir: Path) -> dict:
    uri = "file:" + urllib.parse.quote(str(database)) + "?mode=ro"
    try:
        connection = sqlite3.connect(uri, uri=True, timeout=5)
    except sqlite3.Error as err:
        raise FactsError(f"cannot open {database} read-only: {err}")
    try:
        connection.execute("PRAGMA query_only=ON")
        integrity_rows = [r[0] for r in connection.execute("PRAGMA integrity_check")]
        fk_rows = connection.execute("PRAGMA foreign_key_check").fetchall()
        user_version = connection.execute("PRAGMA user_version").fetchone()[0]
        tables = sorted(
            r[0] for r in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")
        )
        missing = [t for t in REQUIRED_TABLES if t not in tables]
        items = _select(
            connection, "content_items",
            ("content_id", "canonical_url", "current_version_id", "content_type"),
            order="content_id",
        ) if "content_items" in tables else []
        versions = _select(
            connection, "content_versions",
            ("version_id", "content_id", "ordinal", "extraction_state", "normalized_hash",
             "normalized_size", "finalized_at_ms"),
            order="content_id, ordinal, version_id",
        ) if "content_versions" in tables else []
        blocks = _select(
            connection, "text_blocks",
            ("block_id", "version_id", "content_id", "block_index", "start_char", "end_char", "page", "kind"),
            order="version_id, start_char, end_char, block_index",
        ) if "text_blocks" in tables else []
        passages = _select(
            connection, "passages",
            ("resource_id", "content_id", "version_id", "block_id", "quote", "start_char", "end_char", "page"),
            order="version_id, block_id, start_char, resource_id",
        ) if "passages" in tables else []
        citations: list[dict] = []
        for table in CITATION_TABLES:
            if table in tables:
                for row in _select(
                    connection, table,
                    ("version_id", "block_id", "quote", "start_char", "end_char", "page"),
                    order="version_id, block_id, start_char",
                ):
                    citations.append({**row, "sourceTable": table})
    finally:
        connection.close()

    blob_texts: dict[str, str] = {}
    for version in versions:
        blob_hash = version.get("normalized_hash") or ""
        blob_path = resolve_blob(data_dir, blob_hash) if blob_hash else None
        blob_info = {"found": blob_path is not None, "sha256": None, "bytes": None}
        if blob_path is not None:
            raw = blob_path.read_bytes()
            blob_info = {"found": True, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)}
            try:
                blob_texts[version["version_id"]] = raw.decode("utf-8")
            except UnicodeDecodeError:
                blob_info["decodeError"] = True
        version["blob"] = blob_info
    return {
        "database": str(database),
        "userVersion": user_version,
        "integrity": integrity_rows[0] if len(integrity_rows) == 1 else integrity_rows,
        "foreignKeyViolations": len(fk_rows),
        "tables": tables,
        "missingTables": missing,
        "items": items,
        "versions": versions,
        "blocks": blocks,
        "passages": passages,
        "citations": citations,
        "blobTexts": blob_texts,
    }


def _read_json_facts_unchecked(data_dir: Path) -> dict:
    try:
        pointer = read_json(data_dir / "current.json")
        generation = pointer["generation"]
        if pointer.get("schemaVersion") != 1 or not isinstance(generation, int) or generation < 1:
            raise FactsError("invalid JSON generation pointer")
        state_path = data_dir / "generations" / str(generation).zfill(8) / "state.json"
        state = read_json(state_path)
    except (OSError, KeyError, ValueError) as err:
        raise FactsError(f"cannot read JSON generation: {err}")
    if state.get("schemaVersion") != 1 or state.get("generation") != generation:
        raise FactsError("JSON state does not match its generation pointer")
    collections = (
        "items", "versions", "blocks", "passages", "agentCitations",
        "readingEvents", "todayOverrides", "notes", "noteRevisions", "noteLinks",
    )
    if any(not isinstance(state.get(key), list) for key in collections):
        raise FactsError("JSON generation is missing a required collection")

    item_ids = {item.get("id") for item in state["items"]}
    version_items = {version.get("id"): version.get("contentId") for version in state["versions"]}
    block_versions = {block.get("id"): block.get("versionId") for block in state["blocks"]}
    if any(version.get("contentId") not in item_ids for version in state["versions"]):
        raise FactsError("version references an unknown content item")
    if any(block.get("versionId") not in version_items for block in state["blocks"]):
        raise FactsError("block references an unknown version")
    if any(block.get("contentId") != version_items.get(block.get("versionId")) for block in state["blocks"]):
        raise FactsError("block content does not match its version")
    anchors = [*state["passages"], *state["agentCitations"]]
    for anchor in anchors:
        if anchor.get("versionId") not in version_items:
            raise FactsError("citation references an unknown version")
        if anchor.get("blockId") not in block_versions:
            raise FactsError("citation references an unknown block")
        if block_versions.get(anchor.get("blockId")) != anchor.get("versionId"):
            raise FactsError("citation block does not belong to its version")

    versions = sorted(
        [
            {
                "version_id": version["id"],
                "content_id": version["contentId"],
                "ordinal": version["ordinal"],
                "extraction_state": version["state"],
                "normalized_hash": version["normalizedHash"],
                "normalized_size": version["normalizedSize"],
                "finalized_at_ms": version.get("finalizedAtMs"),
            }
            for version in state["versions"]
        ],
        key=lambda version: (version["content_id"], version["ordinal"], version["version_id"]),
    )
    blob_texts: dict[str, str] = {}
    for version in versions:
        blob_hash = version["normalized_hash"]
        blob_path = resolve_blob(data_dir, blob_hash) if blob_hash else None
        blob_info = {"found": blob_path is not None, "sha256": None, "bytes": None}
        if blob_path is not None:
            raw = blob_path.read_bytes()
            blob_info = {"found": True, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw)}
            try:
                blob_texts[version["version_id"]] = raw.decode("utf-8")
            except UnicodeDecodeError:
                blob_info["decodeError"] = True
        version["blob"] = blob_info
    for anchor in anchors:
        text = blob_texts.get(anchor.get("versionId"))
        if text is not None and text[anchor["startRune"]:anchor["endRune"]] != anchor["quote"]:
            raise FactsError("citation quote does not match its normalized rune range")

    return {
        "database": str(state_path),
        "storeKind": "json",
        "generation": generation,
        "userVersion": 1,
        "integrity": "ok",
        "foreignKeyViolations": 0,
        "tables": sorted(collections),
        "missingTables": [],
        "items": sorted(
            [
                {
                    "content_id": item["id"],
                    "canonical_url": item["canonicalUrl"],
                    "current_version_id": item["currentVersionId"],
                    "content_type": item["contentType"],
                }
                for item in state["items"]
            ],
            key=lambda item: item["content_id"],
        ),
        "versions": versions,
        "blocks": sorted(
            [
                {
                    "block_id": block["id"],
                    "version_id": block["versionId"],
                    "content_id": block["contentId"],
                    "block_index": block["ordinal"],
                    "start_char": block["startRune"],
                    "end_char": block["endRune"],
                    "page": block.get("page"),
                    "kind": block["kind"],
                }
                for block in state["blocks"]
            ],
            key=lambda block: (block["version_id"], block["start_char"], block["end_char"], block["block_index"]),
        ),
        "passages": sorted(
            [
                {
                    "resource_id": passage["resourceId"],
                    "content_id": passage["contentId"],
                    "version_id": passage["versionId"],
                    "block_id": passage["blockId"],
                    "quote": passage["quote"],
                    "start_char": passage["startRune"],
                    "end_char": passage["endRune"],
                    "page": passage.get("page"),
                }
                for passage in state["passages"]
            ],
            key=lambda passage: (passage["version_id"], passage["block_id"], passage["start_char"], passage["resource_id"]),
        ),
        "citations": sorted(
            [
                {
                    "sourceTable": "agentCitations",
                    "version_id": citation["versionId"],
                    "block_id": citation["blockId"],
                    "quote": citation["quote"],
                    "start_char": citation["startRune"],
                    "end_char": citation["endRune"],
                    "page": citation.get("page"),
                }
                for citation in state["agentCitations"]
            ],
            key=lambda citation: (citation["version_id"], citation["block_id"], citation["start_char"]),
        ),
        "blobTexts": blob_texts,
    }


def read_json_facts(data_dir: Path) -> dict:
    try:
        return _read_json_facts_unchecked(data_dir)
    except FactsError:
        raise
    except (KeyError, TypeError, AttributeError, ValueError, IndexError) as err:
        raise FactsError(f"invalid JSON generation: {err}")


def _text_fact(value) -> dict:
    text = value if isinstance(value, str) else "" if value is None else str(value)
    return {"sha256": sha256_text(text), "runes": len(text)}


def redact_facts(facts: dict | None, error: str | None = None) -> dict:
    if facts is None:
        return {"database": None, "error": error or "no database found", "counts": {}}
    return {
        "database": facts["database"],
        "userVersion": facts["userVersion"],
        "integrity": facts["integrity"],
        "foreignKeyViolations": facts["foreignKeyViolations"],
        "missingTables": facts["missingTables"],
        "counts": {
            "contentItems": len(facts["items"]),
            "contentVersions": len(facts["versions"]),
            "textBlocks": len(facts["blocks"]),
            "passages": len(facts["passages"]),
            "citations": len(facts["citations"]),
        },
        "items": [
            {
                "id": digest_id(item.get("content_id")),
                "contentType": item.get("content_type"),
                "canonicalUrl": _text_fact(item.get("canonical_url")),
                "currentVersionId": digest_id(item.get("current_version_id")),
            }
            for item in facts["items"]
        ],
        "versions": [
            {
                "id": digest_id(v.get("version_id")),
                "contentId": digest_id(v.get("content_id")),
                "ordinal": v.get("ordinal"),
                "state": v.get("extraction_state"),
                "finalized": bool(v.get("finalized_at_ms")),
                "normalizedHash": v.get("normalized_hash"),
                "normalizedSize": v.get("normalized_size"),
                "blobFound": bool((v.get("blob") or {}).get("found")),
                "blobSha256": (v.get("blob") or {}).get("sha256"),
                "blobBytes": (v.get("blob") or {}).get("bytes"),
            }
            for v in facts["versions"]
        ],
        "blocks": [
            {
                "id": digest_id(b.get("block_id")),
                "versionId": digest_id(b.get("version_id")),
                "index": b.get("block_index"),
                "kind": b.get("kind"),
                "page": b.get("page"),
                "startRune": b.get("start_char"),
                "endRune": b.get("end_char"),
            }
            for b in facts["blocks"]
        ],
        "passages": [
            {
                "id": digest_id(p.get("resource_id")),
                "versionId": digest_id(p.get("version_id")),
                "blockId": digest_id(p.get("block_id")),
                "startRune": p.get("start_char"),
                "endRune": p.get("end_char"),
                "page": p.get("page"),
                "quote": _text_fact(p.get("quote")),
            }
            for p in facts["passages"]
        ],
        "citations": [
            {
                "sourceTable": c.get("sourceTable"),
                "versionId": digest_id(c.get("version_id")),
                "blockId": digest_id(c.get("block_id")),
                "startRune": c.get("start_char"),
                "endRune": c.get("end_char"),
                "page": c.get("page"),
                "quote": _text_fact(c.get("quote")),
            }
            for c in facts["citations"]
        ],
    }


def facts_digest(redacted: dict) -> str:
    payload = {k: v for k, v in redacted.items() if k != "database"}
    return sha256_text(json.dumps(payload, sort_keys=True, ensure_ascii=False))



def _row(row_id: str, status: str, detail: str) -> dict:
    label = dict(ROWS)[row_id]
    return {"id": row_id, "label": label, "status": status, "detail": detail}


def _blob_slice(facts: dict, version_id, start, end) -> str | None:
    text = (facts.get("blobTexts") or {}).get(version_id)
    if text is None or not isinstance(start, int) or not isinstance(end, int):
        return None
    if start < 0 or end < start or end > len(text):
        return None
    return text[start:end]


def _version_succeeded(version: dict) -> bool:
    return (
        str(version.get("extraction_state") or "").casefold() in SUCCEEDED_STATES
        and version.get("finalized_at_ms") is not None
        and isinstance(version.get("ordinal"), int)
        and version["ordinal"] >= 1
    )


def _blob_verified(facts: dict, version: dict) -> bool:
    blob = version.get("blob") or {}
    return bool(blob.get("found")) and blob.get("sha256") == version.get("normalized_hash")


def evaluate_rows(*, launch: dict | None, facts: dict | None, reopen_facts: dict | None,
                  ui_actions_driven: dict[str, bool]) -> list[dict]:
    rows: list[dict] = []

    if launch is None:
        rows.append(_row("launch-isolated-data-dir", "BLOCKED", "app was not launched"))
    elif launch.get("status") in ("PASS", "FAIL", "BLOCKED") and "detail" in launch:
        rows.append(_row("launch-isolated-data-dir", launch["status"], launch["detail"]))
    elif launch.get("verified"):
        rows.append(_row(
            "launch-isolated-data-dir", "PASS",
            launch.get("detail") or "process verified at exact MAX_READER_DATA_DIR under scratch HOME",
        ))
    else:
        rows.append(_row(
            "launch-isolated-data-dir", "FAIL",
            launch.get("detail") or "launched process could not be proven at the exact data path",
        ))

    def not_driven(row_id: str) -> str | None:
        if ui_actions_driven.get(row_id):
            return None
        return "journey not driven: no measured UI evidence for this row"

    if facts is None:
        rows.append(_row("schema5-integrity", "BLOCKED", "no storage facts collected"))
    elif facts.get("error"):
        rows.append(_row("schema5-integrity", "BLOCKED", f"storage facts unavailable: {facts['error']}"))
    elif facts.get("missingTables"):
        rows.append(_row("schema5-integrity", "FAIL", f"missing tables {facts['missingTables']}"))
    elif facts.get("integrity") != "ok":
        rows.append(_row("schema5-integrity", "FAIL", f"integrity_check reported {facts.get('integrity')!r}"))
    elif facts.get("foreignKeyViolations"):
        rows.append(_row("schema5-integrity", "FAIL", f"{facts['foreignKeyViolations']} foreign key violations"))
    else:
        if facts.get("storeKind") == "json":
            detail = f"JSON integrity ok, relationships clean, generation={facts.get('generation')}"
        else:
            detail = f"integrity ok, foreign_key_check clean, user_version={facts.get('userVersion')}"
        rows.append(_row("schema5-integrity", "PASS", detail))

    succeeded = [v for v in (facts or {}).get("versions", []) if _version_succeeded(v)]
    succeeded_ids = {v.get("version_id") for v in succeeded}

    if not_driven("capture-immutable-version"):
        rows.append(_row("capture-immutable-version", "BLOCKED", not_driven("capture-immutable-version")))
    elif facts is None or facts.get("error"):
        rows.append(_row("capture-immutable-version", "BLOCKED", "no storage facts to evaluate capture against"))
    elif not facts["items"]:
        rows.append(_row("capture-immutable-version", "FAIL", "driven capture left no content item"))
    elif not succeeded:
        rows.append(_row("capture-immutable-version", "FAIL", "no finalized succeeded version row"))
    elif not any(_blob_verified(facts, v) for v in succeeded):
        rows.append(_row("capture-immutable-version", "BLOCKED", "normalized blob not resolvable for hash verification"))
    else:
        rows.append(_row(
            "capture-immutable-version", "PASS",
            f"{len(succeeded)} finalized succeeded version(s) with verified normalized blobs",
        ))

    blocks = [b for b in (facts or {}).get("blocks", []) if b.get("version_id") in succeeded_ids]
    overlap = None
    previous_end = None
    for block in sorted(blocks, key=lambda b: (b.get("start_char"), b.get("end_char"))):
        start, end = block.get("start_char"), block.get("end_char")
        if not isinstance(start, int) or not isinstance(end, int) or end < start:
            overlap = "block with inverted or non-integer span"
            break
        if previous_end is not None and start < previous_end:
            overlap = f"block starting at {start} overlaps previous block ending at {previous_end}"
            break
        previous_end = end
    if not_driven("reader-blocks"):
        rows.append(_row("reader-blocks", "BLOCKED", not_driven("reader-blocks")))
    elif facts is None or facts.get("error"):
        rows.append(_row("reader-blocks", "BLOCKED", "no storage facts to evaluate blocks against"))
    elif not blocks:
        rows.append(_row("reader-blocks", "FAIL", "no text blocks for the succeeded version"))
    elif overlap:
        rows.append(_row("reader-blocks", "FAIL", overlap))
    else:
        rows.append(_row("reader-blocks", "PASS", f"{len(blocks)} blocks with non-overlapping spans"))

    block_by_id = {b.get("block_id"): b for b in (facts or {}).get("blocks", [])}

    def passage_valid(passage: dict) -> bool:
        block = block_by_id.get(passage.get("block_id"))
        if block is None or passage.get("version_id") not in succeeded_ids:
            return False
        start, end = passage.get("start_char"), passage.get("end_char")
        if not isinstance(start, int) or not isinstance(end, int):
            return False
        if start < block.get("start_char", 0) or end > block.get("end_char", -1):
            return False
        return _blob_slice(facts, passage.get("version_id"), start, end) == passage.get("quote")

    passages = (facts or {}).get("passages", [])
    valid_passages = [p for p in passages if passage_valid(p)]
    if not_driven("saved-selection"):
        rows.append(_row("saved-selection", "BLOCKED", not_driven("saved-selection")))
    elif facts is None or facts.get("error"):
        rows.append(_row("saved-selection", "BLOCKED", "no storage facts to evaluate the selection against"))
    elif not passages:
        rows.append(_row("saved-selection", "FAIL", "driven selection left no passage row"))
    elif valid_passages:
        rows.append(_row("saved-selection", "PASS", f"{len(valid_passages)} passage(s) resolve inside their blocks"))
    elif any(_blob_slice(facts, p.get("version_id"), p.get("start_char"), p.get("end_char")) is None for p in passages):
        rows.append(_row("saved-selection", "BLOCKED", "normalized blob not resolvable; quote cannot be checked"))
    else:
        rows.append(_row("saved-selection", "FAIL", "no passage quote equals its version blob slice inside its block"))

    def citation_matches_passage(citation: dict, passage: dict) -> bool:
        return (
            citation.get("version_id") == passage.get("version_id")
            and citation.get("block_id") == passage.get("block_id")
            and citation.get("start_char") == passage.get("start_char")
            and citation.get("end_char") == passage.get("end_char")
            and citation.get("quote") == passage.get("quote")
        )

    citations = (facts or {}).get("citations", [])
    matched = [
        c for c in citations
        if any(citation_matches_passage(c, p) for p in valid_passages)
    ]
    if not_driven("citation-same-rune-range"):
        rows.append(_row("citation-same-rune-range", "BLOCKED", not_driven("citation-same-rune-range")))
    elif facts is None or facts.get("error"):
        rows.append(_row("citation-same-rune-range", "BLOCKED", "no storage facts to evaluate the citation against"))
    elif not valid_passages:
        rows.append(_row("citation-same-rune-range", "BLOCKED", "no valid saved selection for the citation to resolve to"))
    elif matched:
        rows.append(_row(
            "citation-same-rune-range", "PASS",
            f"{len(matched)} citation(s) match the saved selection version, block, rune range and quote",
        ))
    else:
        rows.append(_row("citation-same-rune-range", "FAIL", "no citation resolves to the saved selection range"))

    if reopen_facts is None:
        rows.append(_row("reopen-persistence", "BLOCKED", "app was not relaunched on the same data directory"))
    elif facts is None or facts.get("error") or reopen_facts.get("error"):
        rows.append(_row("reopen-persistence", "BLOCKED", "facts unavailable on one side of the reopen"))
    elif facts_digest(redact_facts(facts)) == facts_digest(redact_facts(reopen_facts)):
        detail = "redacted JSON facts identical across reopen" if facts.get("storeKind") == "json" else "redacted SQLite facts identical across reopen"
        rows.append(_row("reopen-persistence", "PASS", detail))
    else:
        rows.append(_row("reopen-persistence", "FAIL", "storage facts changed across reopen"))

    return rows


def verdict_of(rows: list[dict]) -> str:
    statuses = [r["status"] for r in rows]
    if "FAIL" in statuses:
        return "FAIL"
    if "BLOCKED" in statuses:
        return "BLOCKED"
    return "PASS"


def exit_code_for(verdict: str, evidence_valid: bool = True) -> int:
    if verdict == "PASS" and evidence_valid:
        return EXIT_PASS
    if verdict == "BLOCKED" and evidence_valid:
        return EXIT_ENV
    return EXIT_FAIL



def write_report(path: Path, payload: dict) -> None:
    lines = [
        "# NSH slice 1 verification",
        "",
        f"Verdict: {payload['verdict']}",
        f"Run: {payload['runId']}",
        "",
        "| Row | Status | Detail |",
        "| --- | --- | --- |",
    ]
    for row in payload["rows"]:
        detail = str(row["detail"]).replace("|", "\\|")
        lines.append(f"| {row['id']} | {row['status']} | {detail} |")
    lines += ["", "Unmeasured rows are BLOCKED. They never count as passes.", ""]
    path.write_text("\n".join(lines), encoding="utf-8")


def validate_evidence(run_dir: Path) -> dict:
    run_dir = Path(run_dir).resolve()
    paths = expected_paths(run_dir)
    problems: list[str] = []
    verdict = "BLOCKED"
    rows: list[dict] = []
    try:
        session = load_session(run_dir)
    except CliError as err:
        session = {}
        problems.append(str(err))
    evidence_path = paths["sliceDir"] / "evidence.json"
    report_path = paths["sliceDir"] / "report.md"
    if not evidence_path.is_file():
        problems.append(f"missing {evidence_path}")
    else:
        try:
            evidence = read_json(evidence_path)
        except (OSError, ValueError) as err:
            evidence = {}
            problems.append(f"unreadable evidence.json: {err}")
        rows = evidence.get("rows") or []
        if [r.get("id") for r in rows] != list(ROW_IDS):
            problems.append("evidence rows do not cover exactly the slice 1 row set in order")
        elif any(r.get("status") not in ("PASS", "FAIL", "BLOCKED") for r in rows):
            problems.append("evidence row has an unknown status")
        else:
            verdict = verdict_of(rows)
            if evidence.get("verdict") != verdict:
                problems.append(f"evidence verdict {evidence.get('verdict')!r} disagrees with rows ({verdict})")
            if evidence.get("ok") is not (verdict == "PASS"):
                problems.append("evidence ok flag disagrees with its rows")
        for shot in evidence.get("screenshots", []):
            shot_path = Path(shot.get("path") or "")
            if not shot_path.is_file():
                problems.append(f"missing screenshot {shot_path}")
            elif sha256_file(shot_path) != shot.get("sha256"):
                problems.append(f"screenshot changed {shot_path}")
        for name, artifact in (evidence.get("artifacts") or {}).items():
            artifact_path = Path(artifact.get("path") or "")
            if not artifact_path.is_file():
                problems.append(f"missing artifact {name} at {artifact_path}")
            elif artifact.get("sha256") and sha256_file(artifact_path) != artifact["sha256"]:
                problems.append(f"artifact {name} changed")
    if not report_path.is_file():
        problems.append(f"missing {report_path}")

    cleanup_path = paths["evidenceDir"] / "cleanup.json"
    if not cleanup_path.is_file():
        problems.append(f"missing cleanup record {cleanup_path}")
    else:
        try:
            cleanup = read_json(cleanup_path)
        except (OSError, ValueError) as err:
            cleanup = {}
            problems.append(f"unreadable cleanup record: {err}")
        checks = cleanup.get("checks")
        if not isinstance(checks, list) or not checks:
            problems.append("cleanup record has no checks")
        elif not all(isinstance(c, dict) and c.get("ok") for c in checks):
            failed = [c.get("label") for c in checks if not (isinstance(c, dict) and c.get("ok"))]
            problems.append(f"cleanup checks failed: {failed}")
        for key in ("dataDir", "homeDir"):
            recorded = cleanup.get(key)
            expected = paths["dataDir" if key == "dataDir" else "homeDir"]
            if not isinstance(recorded, str) or Path(recorded).resolve() != expected.resolve():
                problems.append(f"cleanup record {key} is not this run's {expected}")
        app_log = paths["appLog"]
        if not app_log.is_file():
            problems.append(f"missing app log {app_log}")
        elif sha256_file(app_log) != cleanup.get("logSha256"):
            problems.append("app log does not match cleanup logSha256")
    if paths["homeDir"].exists():
        problems.append(f"scratch home survived cleanup: {paths['homeDir']}")
    if session.get("state") != "cleaned":
        problems.append(f"session state is {session.get('state')!r}, not cleaned")
    return {
        "ok": not problems,
        "evidenceValid": not problems,
        "verdict": verdict,
        "runDir": str(run_dir),
        "evidenceDir": str(paths["evidenceDir"]),
        "rows": rows,
        "problems": problems,
    }



def cleanup_run(run_dir: Path) -> dict:
    paths = expected_paths(Path(run_dir).resolve())
    session = load_session(run_dir)
    paths["evidenceDir"].mkdir(parents=True, exist_ok=True)
    paths["sliceDir"].mkdir(parents=True, exist_ok=True)
    if session.get("state") == "cleaned" and not paths["homeDir"].exists():
        existing = paths["evidenceDir"] / "cleanup.json"
        payload = read_json(existing) if existing.is_file() else {
            "checks": [{"label": "already cleaned", "ok": True}],
            "dataDir": str(paths["dataDir"]),
            "homeDir": str(paths["homeDir"]),
            "logSha256": sha256_file(paths["appLog"]) if paths["appLog"].is_file() else None,
        }
        payload["alreadyCleaned"] = True
        return payload

    checks: list[dict] = [{"label": "session paths bound to this run", "ok": True}]
    recorded = {
        "pid": session.get("pid"),
        "psLstart": session.get("psLstart", ""),
        "psCommand": session.get("psCommand", ""),
    }
    checks.extend(terminate_owned(recorded))
    if not all(c["ok"] for c in checks):
        raise CliError(
            "cleanup refused: owned process identity did not verify; nothing signalled or removed",
            EXIT_ENV,
            checks=checks,
        )
    home = paths["homeDir"]
    if home.exists():
        if home.resolve().parent != paths["runDir"].resolve() or home.name != "home":
            raise CliError(f"refusing to remove unexpected home path {home}", EXIT_ENV)
        shutil.rmtree(home)
    checks.append({"label": "scratch home removed", "ok": not home.exists()})

    log_source = paths["agentLog"]
    if log_source.is_file():
        shutil.copyfile(log_source, paths["appLog"])
    else:
        paths["appLog"].write_text("", encoding="utf-8")
    checks.append({"label": "agent log copied to evidence/app.log", "ok": paths["appLog"].is_file()})
    payload = {
        "checks": checks,
        "dataDir": str(paths["dataDir"]),
        "homeDir": str(home),
        "logSha256": sha256_file(paths["appLog"]),
        "alreadyCleaned": False,
        "pid": session.get("pid"),
        "cleanedAt": now_iso(),
    }
    write_json(paths["evidenceDir"] / "cleanup.json", payload)
    session["state"] = "cleaned"
    session["cleanedAt"] = payload["cleanedAt"]
    save_session(paths, session)
    return payload




def _prepare_run(root: Path, run_id: str) -> tuple[dict[str, Path], dict]:
    paths = expected_paths(root / run_id)
    if paths["runDir"].exists():
        raise CliError(
            f"run directory already exists: {paths['runDir']}; cleanup it or pass a new --run-id",
            EXIT_USAGE,
        )
    paths["runDir"].mkdir(parents=True)
    paths["homeDir"].mkdir(parents=True)
    paths["sliceDir"].mkdir(parents=True)
    return paths, fresh_session(paths, run_id, None)


def _collect_facts(paths: dict[str, Path], store_format: str = "sqlite") -> dict | None:
    if store_format == "json":
        return read_json_facts(paths["dataDir"])
    database = find_database(paths["dataDir"])
    if database is None:
        return None
    return read_sqlite_facts(database, paths["dataDir"])


def _launch_row_from_process(process: dict, ax_present: bool, screenshot_present: bool = False) -> dict:
    missing = []
    if not process.get("executableMatch"):
        missing.append("process command does not match the bundle executable")
    if not process.get("pathProven"):
        missing.append("exact MAX_READER_DATA_DIR not proven from env, open files, or the isolated launch database")
    if not ax_present:
        missing.append("no accessibility snapshot from the launched app")
    if not screenshot_present:
        missing.append("no screenshot captured from the launched app")
    if missing:
        return {"status": "FAIL", "detail": "; ".join(missing)}
    return {
        "status": "PASS",
        "detail": (
            f"pid {process['pid']} verified against bundle executable; "
            f"envProven={process.get('envProven')}; data dir {process.get('dataDirProof') or 'proven'}"
        ),
    }


def _record_process(session: dict, paths: dict[str, Path], process: dict) -> None:
    session["pid"] = process["pid"]
    session["psLstart"] = process["psLstart"]
    session["psCommand"] = process["psCommand"]
    save_session(paths, session)


def command_launch(args) -> tuple[dict, int]:
    root = validate_root(Path(args.root))
    run_id = args.run_id or new_run_id()
    if not run_id_ok(run_id):
        raise CliError(f"invalid run id: {run_id!r}", EXIT_USAGE)
    try:
        bundle = resolve_bundle(Path(args.app))
    except BundleError as err:
        raise CliError(str(err), EXIT_USAGE)
    paths, session = _prepare_run(root, run_id)
    session["bundle"] = bundle
    save_session(paths, session)
    process = launch_run(
        paths,
        bundle,
        timeout_s=args.timeout_s,
        prove_override=True,
        store_format=args.store_format,
    )
    _record_process(session, paths, process)
    session["state"] = "running"
    save_session(paths, session)
    ax = capture_ax(paths, bundle["appName"], "00-launch")
    append_agent_log(paths, "launch", {"bundle": bundle["bundle"], "pid": process["pid"]})
    screenshots: list[dict] = []
    try:
        screenshots.append(capture_screenshot(paths, bundle["appName"], "00-launch"))
    except AgentError as err:
        append_agent_log(paths, "screenshot-error", {"error": str(err)})
    payload = {
        "ok": bool(process.get("pathProven") and process.get("executableMatch")),
        "runId": run_id,
        "runDir": str(paths["runDir"]),
        "homeDir": str(paths["homeDir"]),
        "dataDir": str(paths["dataDir"]),
        "pid": process["pid"],
        "process": process,
        "ax": ax,
        "screenshots": screenshots,
        "bundle": bundle,
    }
    return payload, EXIT_PASS if payload["ok"] else EXIT_FAIL


def command_doctor(args) -> tuple[dict, int]:
    run_dir = Path(args.run_dir)
    paths = expected_paths(run_dir.resolve())
    session = load_session(run_dir)
    checks: list[dict] = []

    def check(ok: bool, label: str, detail=None):
        entry = {"label": label, "ok": bool(ok)}
        if detail is not None:
            entry["detail"] = detail
        checks.append(entry)
        return bool(ok)

    check(session.get("state") == "running", "session state is running", session.get("state"))
    check(paths["dataDir"].is_dir(), "isolated data directory exists", str(paths["dataDir"]))
    recorded = {
        "pid": session.get("pid"),
        "psLstart": session.get("psLstart", ""),
        "psCommand": session.get("psCommand", ""),
    }
    pid = session.get("pid")
    current = ps_info(pid) if isinstance(pid, int) else {"lstart": "", "command": ""}
    check(verify_recorded_process(recorded, current), "recorded pid is still the launched process", pid)
    if isinstance(pid, int) and current["lstart"]:
        env_text = ps_env_text(pid)
        proven = env_proves_paths(env_text, paths["homeDir"], paths["dataDir"])
        under = [n for n in open_files(pid) if _is_under(Path(n), paths["dataDir"])]
        check(proven or bool(under), "exact data path proven from process env or open files",
              {"envProven": proven, "openFilesUnderDataDir": under})
        app_name = (session.get("bundle") or {}).get("appName") or DEFAULT_APP_NAME
        try:
            envelope = _agent_desktop(
                ["snapshot", "--app", app_name, "--compact", "--timeout-ms", "10000"], timeout_s=30
            )
            check(True, "accessibility snapshot answers", {"nodes": count_ax_nodes(envelope)})
        except AgentError as err:
            check(False, "accessibility snapshot answers", str(err))
    ok = all(c["ok"] for c in checks)
    payload = {"ok": ok, "runId": session.get("runId"), "runDir": str(paths["runDir"]), "checks": checks}
    return payload, EXIT_PASS if ok else EXIT_FAIL


def command_facts(args) -> tuple[dict, int]:
    run_dir = Path(args.run_dir).resolve()
    paths = expected_paths(run_dir)
    load_session(run_dir)
    try:
        facts = _collect_facts(paths, args.store_format)
        error = None
    except FactsError as err:
        facts, error = None, str(err)
    redacted = redact_facts(facts, error)
    out = paths["sliceDir"] / "sqlite-facts.json"
    write_json(out, redacted)
    payload = {
        "ok": facts is not None,
        "runDir": str(run_dir),
        "database": redacted.get("database"),
        "factsPath": str(out),
        "facts": redacted,
    }
    return payload, EXIT_PASS if payload["ok"] else EXIT_FAIL


def command_evidence(args) -> tuple[dict, int]:
    result = validate_evidence(Path(args.run_dir))
    return result, exit_code_for(result["verdict"], result["evidenceValid"])


def command_cleanup(args) -> tuple[dict, int]:
    result = cleanup_run(Path(args.run_dir))
    return {"ok": True, "cleaned": True, "cleanup": result}, EXIT_PASS


def command_cycle(args) -> tuple[dict, int]:
    root = validate_root(Path(args.root))
    run_id = args.run_id or new_run_id()
    if not run_id_ok(run_id):
        raise CliError(f"invalid run id: {run_id!r}", EXIT_USAGE)
    paths, session = _prepare_run(root, run_id)
    save_session(paths, session)

    bundle: dict | None = None
    launch_phase: dict | None = None
    default_tried: list[str] = []
    if args.app:
        try:
            bundle = resolve_bundle(Path(args.app))
        except BundleError as err:
            status = "BLOCKED" if err.kind == "missing" else "FAIL"
            launch_phase = {"status": status, "detail": str(err)}
    else:
        bundle, bundle_err, default_tried = pick_default_bundle()
        if bundle is None and bundle_err is not None:
            status = "BLOCKED" if bundle_err.kind == "missing" else "FAIL"
            launch_phase = {"status": status, "detail": str(bundle_err)}
        elif bundle is None:
            launch_phase = {
                "status": "BLOCKED",
                "detail": "no NSH .app supplied and none found at " + ", ".join(default_tried),
            }
    if bundle is not None:
        session["bundle"] = bundle
        save_session(paths, session)

    processes: list[dict] = []
    screenshots: list[dict] = []
    artifacts: dict[str, dict] = {}
    facts = None
    facts_error = None
    reopen_facts = None
    reopen_error = None
    ui_error = None
    ax_present = False
    process_for_row: dict | None = None

    if bundle is not None:
        try:
            status = _agent_desktop(["status"], timeout_s=15)
            append_agent_log(paths, "status", status)
            permissions = ((status.get("data") or {}).get("permissions") or {})
            ax_ok = (permissions.get("accessibility") or {}).get("state") == "granted"
            shot_ok = (permissions.get("screen_recording") or {}).get("state") == "granted"
            if not ax_ok or not shot_ok:
                launch_phase = {
                    "status": "BLOCKED",
                    "detail": f"agent-desktop permissions not ready: accessibility={permissions.get('accessibility')}, screen_recording={permissions.get('screen_recording')}",
                }
                raise _BlockedPhase()
        except _BlockedPhase:
            pass
        except AgentError as err:
            launch_phase = {"status": "BLOCKED", "detail": f"agent-desktop unavailable: {err}"}

    if bundle is not None and launch_phase is None:
        try:
            process = launch_run(
                paths,
                bundle,
                timeout_s=args.timeout_s,
                prove_override=True,
                store_format=args.store_format,
            )
            process["dataDirProof"] = str(paths["dataDir"])
            processes.append(process)
            _record_process(session, paths, process)
            session["state"] = "running"
            save_session(paths, session)
            process_for_row = process
            ax = capture_ax(paths, bundle["appName"], "00-launch")
            artifacts["axLaunch"] = ax
            ax_present = True
            append_agent_log(paths, "snapshot", {"label": "00-launch", "nodes": ax["nodes"]})
            try:
                shot = capture_screenshot(paths, bundle["appName"], "00-launch")
                screenshots.append(shot)
                append_agent_log(paths, "screenshot", {"name": shot["name"], "bytes": shot["bytes"]})
            except AgentError as err:
                append_agent_log(paths, "screenshot-error", {"error": str(err)})
        except (AgentError, CliError) as err:
            launch_phase = {"status": "FAIL", "detail": f"launch failed: {err}"}
            process_for_row = None

    if bundle is not None and launch_phase is None and process_for_row is not None:
        try:
            facts = _collect_facts(paths, args.store_format)
        except FactsError as err:
            facts_error = str(err)
            facts = {"error": facts_error}
        if args.drive_ui:
            try:
                ui_artifacts, ui_screenshots = drive_packaged_ui(
                    paths, bundle, args.fixture_url
                )
                artifacts.update(ui_artifacts)
                screenshots.extend(ui_screenshots)
            except (AgentError, CliError) as err:
                ui_error = str(err)
                append_agent_log(paths, "ui-error", {"error": ui_error})
                failure_shot = paths["sliceDir"] / "selection-failure.png"
                if failure_shot.is_file():
                    shot = {
                        "name": "selection-failure",
                        "path": str(failure_shot),
                        "sha256": sha256_file(failure_shot),
                        "bytes": failure_shot.stat().st_size,
                    }
                    screenshots.append(shot)
                    artifacts["selectionFailure"] = shot
            session = load_session(paths["runDir"])
            try:
                facts = _collect_facts(paths, args.store_format)
                facts_error = None
            except FactsError as err:
                facts_error = str(err)
                facts = {"error": facts_error}
        try:
            recorded = {
                "pid": session.get("pid"),
                "psLstart": session.get("psLstart", ""),
                "psCommand": session.get("psCommand", ""),
            }
            checks = terminate_owned(recorded)
            if not all(c["ok"] for c in checks):
                raise CliError("reopen refused: owned process identity did not verify")
            process2 = launch_run(
                paths,
                bundle,
                timeout_s=args.timeout_s,
                prove_override=True,
                store_format=args.store_format,
            )
            process2["dataDirProof"] = str(paths["dataDir"])
            processes.append(process2)
            _record_process(session, paths, process2)
            session["state"] = "running"
            save_session(paths, session)
            process_for_row = process2
            ax2 = capture_ax(paths, bundle["appName"], "01-reopen")
            artifacts["axReopen"] = ax2
            append_agent_log(paths, "snapshot", {"label": "01-reopen", "nodes": ax2["nodes"]})
            try:
                shot2 = capture_screenshot(paths, bundle["appName"], "01-reopen")
                screenshots.append(shot2)
            except AgentError as err:
                append_agent_log(paths, "screenshot-error", {"error": str(err)})
            try:
                reopen_facts = _collect_facts(paths, args.store_format)
            except FactsError as err:
                reopen_error = str(err)
                reopen_facts = {"error": reopen_error}
        except (AgentError, CliError) as err:
            reopen_error = str(err)

    if launch_phase is None:
        if process_for_row is not None:
            launch_phase = _launch_row_from_process(process_for_row, ax_present, bool(screenshots))
        else:
            launch_phase = {"status": "BLOCKED", "detail": "app was not launched"}

    ui_driven = session.get("uiRows") if isinstance(session.get("uiRows"), dict) else {}
    rows = evaluate_rows(
        launch=launch_phase,
        facts=facts,
        reopen_facts=reopen_facts,
        ui_actions_driven=ui_driven,
    )
    verdict = verdict_of(rows)

    redacted = redact_facts(facts if facts and not facts.get("error") else None,
                            (facts or {}).get("error") if facts else facts_error)
    facts_path = paths["sliceDir"] / "sqlite-facts.json"
    write_json(facts_path, redacted)
    artifacts["sqliteFacts"] = {
        "path": str(facts_path),
        "sha256": sha256_file(facts_path),
        "bytes": facts_path.stat().st_size,
    }
    evidence = {
        "schema": "nsh-slice1",
        "feature": "slice1",
        "ok": verdict == "PASS",
        "verdict": verdict,
        "runId": run_id,
        "runDir": str(paths["runDir"]),
        "homeDir": str(paths["homeDir"]),
        "dataDir": str(paths["dataDir"]),
        "gitHead": session.get("gitHead", ""),
        "bundle": bundle or {},
        "processes": processes,
        "reopenError": reopen_error,
        "uiError": ui_error,
        "uiActionsDriven": ui_driven,
        "rows": rows,
        "checks": rows,
        "screenshots": screenshots,
        "artifacts": artifacts,
        "createdAt": now_iso(),
    }
    write_json(paths["sliceDir"] / "evidence.json", evidence)
    write_report(paths["sliceDir"] / "report.md", evidence)
    for row in rows:
        print(f"{row['status']} {row['label']}", file=sys.stderr)

    cleanup = cleanup_run(paths["runDir"])
    validation = validate_evidence(paths["runDir"])
    payload = {
        "ok": verdict == "PASS" and validation["evidenceValid"],
        "verdict": verdict,
        "evidenceValid": validation["evidenceValid"],
        "problems": validation["problems"],
        "runId": run_id,
        "runDir": str(paths["runDir"]),
        "evidenceDir": str(paths["evidenceDir"]),
        "dataDir": str(paths["dataDir"]),
        "rows": rows,
        "screenshots": screenshots,
        "cleanup": cleanup,
    }
    return payload, exit_code_for(verdict, validation["evidenceValid"])


READER_CONTENT_WIDTH = 672.0
READER_TEXT_TOP_INSET = 32.0
READER_TEXT_SIDE_INSET = 40.0
READER_MIN_CONTENT_OFFSET = 45.0
READER_DRAG_DISTANCE = 240.0
READER_MIN_DRAG_DISTANCE = 60.0
READER_DRAG_DURATION_MS = 800
READER_DRAG_DROP_DELAY_MS = 500


def drive_packaged_ui(paths: dict[str, Path], bundle: dict, fixture_url: str) -> tuple[dict, list[dict]]:
    app_name = bundle["appName"]
    artifacts: dict[str, dict] = {}
    screenshots: list[dict] = []

    def record(row_id: str, detail: str) -> None:
        command_record_ui(
            argparse.Namespace(run_dir=str(paths["runDir"]), row_id=row_id, detail=detail)
        )
        append_agent_log(paths, "ui-row", {"rowId": row_id, "detail": detail})

    def select_reader_text() -> None:
        envelope = wait_ax_native(app_name, "reader-scroll", need_ref=True)
        surface = find_ax_native_ref(envelope, "reader-scroll")
        if not surface:
            raise AgentError("Reader scroll area has no actionable ref")
        _agent_desktop(["focus-window", "--app", app_name], timeout_s=15, headed=True)
        # Saving a selection can scroll the reader; return to the top so the
        # fixed top inset lands on the first line again.
        with _suppress(AgentError):
            _agent_desktop(["scroll", surface, "--direction", "up", "--amount", "80"], timeout_s=15)
        bounds = ax_bounds(surface)
        content_offset = max(
            READER_MIN_CONTENT_OFFSET,
            (bounds["width"] - READER_CONTENT_WIDTH) / 2 + READER_TEXT_SIDE_INSET,
        )
        start_x = bounds["x"] + content_offset
        y = bounds["y"] + READER_TEXT_TOP_INSET
        end_x = min(
            bounds["x"] + bounds["width"] - 20,
            start_x + READER_DRAG_DISTANCE,
        )
        if end_x - start_x < READER_MIN_DRAG_DISTANCE:
            raise AgentError(
                f"Reader area is too narrow for a text drag: {end_x - start_x} points"
            )
        append_agent_log(
            paths,
            "reader-drag",
            {"from": [start_x, y], "to": [end_x, y], "bounds": bounds},
        )
        # A physical drag only lands when this exact window is key and raised.
        _agent_desktop(["focus-window", "--app", app_name], timeout_s=30, headed=True)
        _agent_desktop(
            [
                "drag",
                "--from-xy", f"{start_x},{y}",
                "--to-xy", f"{end_x},{y}",
                "--duration", str(READER_DRAG_DURATION_MS),
                "--drop-delay", str(READER_DRAG_DROP_DELAY_MS),
                "--timeout-ms", "10000",
            ],
            timeout_s=30,
            headed=True,
        )
        try:
            wait_ax_native(app_name, "save-selection-button", need_ref=True)
        except AgentError:
            with _suppress(AgentError):
                capture_screenshot(paths, app_name, "selection-failure")
            raise

    click_ax_native(app_name, "capture-button")
    _, url_ref = wait_ax_role_ref(app_name, "textfield", "URL")
    _agent_desktop(["type", url_ref, fixture_url], timeout_s=30)
    click_ax_native(app_name, "capture-submit-button")
    try:
        wait_ax_text(app_name, "ALPHA marker", timeout_s=45)
    except AgentError:
        with _suppress(AgentError):
            artifacts["axCaptureFailure"] = capture_ax(paths, app_name, "capture-failure")
            screenshots.append(capture_screenshot(paths, app_name, "capture-failure"))
        raise
    record("capture-immutable-version", "Captured the loopback fixture and rendered its Reader")
    record("reader-blocks", "Reader text blocks are present after native capture")

    select_reader_text()
    artifacts["axSelection"] = capture_ax(paths, app_name, "selection")
    click_ax_native(app_name, "save-selection-button")
    wait_ax_native(app_name, "saved-selection-0")
    record("saved-selection", "Saved the native cross-block Reader selection")

    select_reader_text()
    click_ax_native(app_name, "save-agent-citation-button")
    wait_ax_native(app_name, "agent-citation-0")
    click_ax_native(app_name, "agent-citation-0")
    wait_ax_text(app_name, "Showing citation:")
    artifacts["axCitation"] = capture_ax(paths, app_name, "citation")
    shot = capture_screenshot(paths, app_name, "citation")
    screenshots.append(shot)
    record("citation-same-rune-range", "Activated the Agent citation and captured its highlighted Reader range")
    return artifacts, screenshots


class _BlockedPhase(Exception):
    pass


def command_record_ui(args) -> tuple[dict, int]:
    run_dir = validate_root(Path(args.run_dir))
    if args.row_id not in ROW_IDS:
        raise CliError(f"unknown slice 1 row id {args.row_id}", EXIT_USAGE)
    detail = args.detail.strip()
    if not detail:
        raise CliError("record-ui requires measured evidence detail", EXIT_USAGE)
    paths = expected_paths(run_dir)
    session = load_session(run_dir)
    rows = session.setdefault("uiRows", {})
    rows[args.row_id] = True
    evidence = session.setdefault("uiEvidence", {})
    evidence[args.row_id] = {"detail": detail, "recordedAt": now_iso()}
    save_session(paths, session)
    return {"ok": True, "rowId": args.row_id, "detail": detail}, 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="NSH slice 1 packaged-app verification driver")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("launch", help="launch the NSH .app in a fresh scratch home")
    p.add_argument("--app", required=True, help="path to the NSH .app bundle")
    p.add_argument("--root", default=str(DEFAULT_ROOT))
    p.add_argument("--run-id", default="")
    p.add_argument("--timeout-s", type=float, default=30)
    p.add_argument("--store-format", choices=("sqlite", "json"), default="sqlite")
    p.set_defaults(func=command_launch)

    p = sub.add_parser("doctor", help="read-only health check of a launched run")
    p.add_argument("--run-dir", required=True)
    p.set_defaults(func=command_doctor)

    p = sub.add_parser("facts", help="dump read-only storage facts for a run")
    p.add_argument("--run-dir", required=True)
    p.add_argument("--store-format", choices=("sqlite", "json"), default="sqlite")
    p.set_defaults(func=command_facts)

    p = sub.add_parser("cycle", help="launch, capture, reopen, record evidence, clean up")
    p.add_argument("--app", default="", help="path to the NSH .app bundle (default: build/nsh/Max Reader.app)")
    p.add_argument("--root", default=str(DEFAULT_ROOT))
    p.add_argument("--run-id", default="")
    p.add_argument("--timeout-s", type=float, default=30)
    p.add_argument("--store-format", choices=("sqlite", "json"), default="sqlite")
    p.add_argument("--drive-ui", action="store_true", help="drive the packaged capture, selection and citation journeys")
    p.add_argument("--fixture-url", default="http://127.0.0.1:8934/article")
    p.set_defaults(func=command_cycle)

    p = sub.add_parser("evidence", help="validate a cleaned run's evidence")
    p.add_argument("--run-dir", required=True)
    p.set_defaults(func=command_evidence)

    p = sub.add_parser("record-ui", help="record one completed UI journey row")
    p.add_argument("--run-dir", required=True)
    p.add_argument("--row-id", required=True, choices=ROW_IDS)
    p.add_argument("--detail", required=True)
    p.set_defaults(func=command_record_ui)

    p = sub.add_parser("cleanup", help="stop only this run's app and remove its scratch home")
    p.add_argument("--run-dir", required=True)
    p.set_defaults(func=command_cleanup)
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        payload, code = args.func(args)
    except CliError as err:
        payload = {"ok": False, "error": str(err), "code": err.code, **err.detail}
        print(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False))
        return err.code
    print(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=False))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
