#!/usr/bin/env python3
"""Drive the real macOS Reader window and record evidence.

The app is built with `-tags e2e` so MyGo exposes its automation socket. This
script never talks to the page's internals beyond the same typed Go methods the
React views call.
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import http.server
import json
import os
import platform
import shutil
import socket
import statistics
import subprocess
import sys
import threading
import time
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = Path(__file__).resolve().parent / "fixtures"
PDF_PHRASES = [
    "GPT-4 Technical Report",
    "We report the development of GPT-4",
    "OpenAI",
]
BLOG_PHRASE = "Capture should be boring"
LIVE_URLS = [
    ("Blog", "https://www.inkandswitch.com/essay/local-first/", "blog", "Local-first software"),
    ("X Post", "https://x.com/martinkl/status/1587518056615608326", "x_post", ""),
    ("Tech Report", "https://www.w3.org/TR/annotation-model/", "tech_report", "Web Annotation"),
    ("Paper", "https://arxiv.org/pdf/1806.10254", "paper", ""),
]
EXPECTED_TYPES = [
    ("blog.html", "", "blog"),
    ("xpost.html", "x_post", "x_post"),
    ("report.html", "tech_report", "tech_report"),
    ("paper.html", "paper", "paper"),
]


class Failure(RuntimeError):
    pass


class Automation:
    def __init__(self, path: Path, timeout: float = 25.0):
        deadline = time.time() + timeout
        last: Exception | None = None
        while time.time() < deadline:
            try:
                self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                self.sock.settimeout(30)
                self.sock.connect(str(path))
                self.reader = self.sock.makefile("rwb")
                self.seq = 0
                return
            except OSError as err:
                last = err
                time.sleep(0.1)
        raise Failure(f"could not connect to {path}: {last}")

    def call(self, method: str, params: dict | None = None) -> dict:
        self.seq += 1
        request = {"id": self.seq, "method": method}
        if params is not None:
            request["params"] = params
        self.reader.write((json.dumps(request) + "\n").encode())
        self.reader.flush()
        line = self.reader.readline()
        if not line:
            raise Failure(f"{method}: socket closed")
        answer = json.loads(line)
        if "error" in answer:
            raise Failure(f"{method}: {answer['error']}")
        return answer["result"]

    def close(self) -> None:
        with contextlib.suppress(Exception):
            self.sock.close()


class AppRun:
    def __init__(self, app: Path, data_dir: Path, out_dir: Path, label: str):
        self.app = app
        self.data_dir = data_dir
        self.out_dir = out_dir
        self.label = label
        self.socket_path = out_dir / f"{label}.sock"
        self.log_path = out_dir / f"{label}.log"
        self.proc: subprocess.Popen[bytes] | None = None
        self.auto: Automation | None = None
        self.window = 1

    def __enter__(self) -> "AppRun":
        self.data_dir.mkdir(parents=True, exist_ok=True)
        with contextlib.suppress(FileNotFoundError):
            self.socket_path.unlink()
        self.log = self.log_path.open("wb")
        env = os.environ.copy()
        env["MYGO_AUTOMATION"] = str(self.socket_path)
        env["MAX_READER_DATA_DIR"] = str(self.data_dir)
        self.proc = subprocess.Popen(
            [str(self.app)],
            cwd=str(ROOT),
            env=env,
            stdout=self.log,
            stderr=subprocess.STDOUT,
        )
        self.auto = Automation(self.socket_path)
        deadline = time.time() + 20
        while time.time() < deadline:
            windows = self.auto.call("windows")["windows"]
            if windows:
                page = next((w for w in windows if w["kind"] == "page"), None)
                if page:
                    self.window = page["id"]
                    break
            time.sleep(0.1)
        else:
            raise Failure(f"{self.label}: no page window")
        self.auto.call("idle", {"window": self.window, "timeout": 10000})
        self.wait("document.documentElement.dataset.appReady", lambda v: v == "true", 20, "app ready")
        return self

    def __exit__(self, *_exc) -> None:
        self.close()

    def close(self) -> None:
        if self.auto is not None:
            with contextlib.suppress(Exception):
                self.eval("window.mygo.window.close(); 'closing'")
            self.auto.close()
        if self.proc is not None:
            for _ in range(60):
                if self.proc.poll() is not None:
                    break
                time.sleep(0.1)
            if self.proc.poll() is None:
                self.proc.terminate()
                for _ in range(30):
                    if self.proc.poll() is not None:
                        break
                    time.sleep(0.1)
            if self.proc.poll() is None:
                self.proc.kill()
            self.proc.wait(timeout=5)
        with contextlib.suppress(Exception):
            self.log.close()
        with contextlib.suppress(FileNotFoundError):
            self.socket_path.unlink()

    def eval(self, script: str):
        assert self.auto is not None
        result = self.auto.call("eval", {"window": self.window, "script": script})
        return result.get("value")

    def wait(self, script: str, predicate, timeout: float, label: str):
        deadline = time.time() + timeout
        last = None
        while time.time() < deadline:
            try:
                value = self.eval(script)
            except Failure as err:
                last = err
                time.sleep(0.05)
                continue
            if predicate(value):
                return value
            time.sleep(0.05)
        raise Failure(f"{label}: timed out waiting for {script} (last={last!r})")

    def goto(self, route: str) -> None:
        self.eval(f"location.hash = {json.dumps(route)}; location.hash")
        self.auto.call("idle", {"window": self.window, "timeout": 5000})

    def body(self) -> str:
        return str(self.eval("document.body.innerText"))

    def click(self, selector: str) -> None:
        self.eval(
            f"(function(){{ const el=document.querySelector({json.dumps(selector)});"
            f" if (!el) throw new Error('missing ' + {json.dumps(selector)}); el.click(); return true; }})()"
        )

    def set_input(self, selector: str, value: str) -> None:
        self.eval(
            "(function(){"
            f" const el=document.querySelector({json.dumps(selector)});"
            " if (!el) throw new Error('missing input');"
            " const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
            f" setter.call(el, {json.dumps(value)});"
            " el.dispatchEvent(new Event('input',{bubbles:true}));"
            " return el.value;"
            "})()"
        )

    def set_select(self, selector: str, value: str) -> None:
        self.eval(
            "(function(){"
            f" const el=document.querySelector({json.dumps(selector)});"
            " if (!el) throw new Error('missing select');"
            " const setter=Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype,'value').set;"
            f" setter.call(el, {json.dumps(value)});"
            " el.dispatchEvent(new Event('change',{bubbles:true}));"
            " return el.value;"
            "})()"
        )

    def go(self, method: str, *args, timeout: float = 60.0):
        script = (
            "window.__maxCall = null;"
            f"window.mygo.call({json.dumps(method)}, ...{json.dumps(list(args))}).then("
            "function(v){ window.__maxCall={ok:true,value:v}; },"
            "function(e){ window.__maxCall={ok:false,error:String((e&&e.message)||e)}; }"
            "); 'started'"
        )
        self.eval(script)
        raw = self.wait(
            "JSON.stringify(window.__maxCall)",
            lambda v: v not in (None, "null"),
            timeout,
            method,
        )
        result = json.loads(raw)
        if not result["ok"]:
            raise Failure(f"{method}: {result['error']}")
        return result["value"]

    def shot(self, path: Path) -> dict:
        assert self.auto is not None
        capture = self.auto.call("capture", {"window": self.window})
        data = base64.b64decode(capture["png"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return {
            "path": str(path),
            "bytes": len(data),
            "width": capture["width"],
            "height": capture["height"],
            "magic": data[:8].hex(),
        }

    def log_text(self) -> str:
        with contextlib.suppress(FileNotFoundError):
            return self.log_path.read_text(errors="replace")
        return ""


class FixtureServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self):
        handler = self.handler()
        super().__init__(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"

    @staticmethod
    def handler():
        class Handler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, directory=str(FIXTURES), **kwargs)

            def do_GET(self):
                path = urllib.parse.urlsplit(self.path).path
                if path == "/restricted":
                    body = (
                        b"<!doctype html><html><body><h1>Premium Access</h1>"
                        b"<p>require Premium Access</p></body></html>"
                    )
                    self.send_response(403)
                    self.send_header("Content-Type", "text/html")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if path == "/missing":
                    body = (
                        b"<!doctype html><html><body><h1>Example Domain</h1>"
                        b"<p>This domain is for examples. It has no article body.</p></body></html>"
                    )
                    self.send_response(200)
                    self.send_header("Content-Type", "text/html")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                    return
                if path == "/redirect-blog":
                    self.send_response(302)
                    self.send_header("Location", "/blog.html")
                    self.end_headers()
                    return
                super().do_GET()

            def log_message(self, *_args):
                return

        return Handler

    def close(self) -> None:
        self.shutdown()
        self.server_close()


def capture_url_via_ui(run: AppRun, url: str, content_type: str) -> None:
    run.click(".capture-button")
    run.wait("!!document.querySelector('.capture-dialog[open]')", lambda v: v is True, 5, "capture dialog")
    run.set_input(".capture-dialog .field input", url)
    run.set_select(".capture-dialog .field select", content_type)
    run.eval("document.querySelector('.capture-form').requestSubmit(); true")
    run.wait(
        "!document.querySelector('.capture-dialog[open]')",
        lambda v: v is True,
        10,
        "capture submit",
    )


def find_item(run: AppRun, expected_url: str) -> dict:
    page = run.go("ReaderService.ListInbox", "")
    for item in page["items"]:
        if item["canonicalUrl"] == expected_url:
            return item
    raise Failure(f"captured item {expected_url} not found in Inbox: {page['items']}")


def wait_extraction(run: AppRun, item_id: str, timeout: float = 120.0) -> tuple[dict, float]:
    started = time.perf_counter()
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        item = run.go("ReaderService.GetItem", item_id)
        last = item
        if item["extractionState"] != "pending":
            return item, time.perf_counter() - started
        time.sleep(0.1)
    raise Failure(f"extraction stayed pending for {last}")


def scenario(app: Path, out_dir: Path, server: FixtureServer) -> dict:
    result: dict = {"items": [], "checks": [], "screenshots": [], "errors": []}
    data_dir = out_dir / "data-scenario"
    with AppRun(app, data_dir, out_dir, "scenario") as run:
        result["screenshots"].append(run.shot(out_dir / "01-empty-inbox.png"))

        for fixture, requested_type, expected_type in EXPECTED_TYPES:
            url = f"{server.base}/{fixture}"
            started = time.perf_counter()
            try:
                capture_url_via_ui(run, url, requested_type)
                item = find_item(run, url)
                final, extraction_seconds = wait_extraction(run, item["id"])
                result["items"].append(
                    {
                        "fixture": fixture,
                        "url": url,
                        "requestedType": requested_type,
                        "type": final["type"],
                        "title": final["title"],
                        "state": final["extractionState"],
                        "version": final["versionOrdinal"],
                        "extractionSeconds": round(extraction_seconds, 3),
                        "totalSeconds": round(time.perf_counter() - started, 3),
                    }
                )
                check(result, final["type"] == expected_type, f"{fixture} inferred {final['type']}")
                check(result, final["extractionState"] == "succeeded", f"{fixture} extracted")
                check(result, bool(final["title"]), f"{fixture} has a title")
            except Exception as err:
                result["errors"].append(f"{fixture}: {err}")
                check(result, False, f"{fixture} captured")

        blog_url = f"{server.base}/blog.html"
        before = run.go("ReaderService.ListLibrary", "", "", "")
        capture_url_via_ui(run, blog_url, "")
        run.wait(
            "document.body.innerText.includes('Already in your library')",
            lambda v: v is True,
            8,
            "duplicate toast",
        )
        after = run.go("ReaderService.ListLibrary", "", "", "")
        check(result, len(before["items"]) == len(after["items"]), "repeat capture adds no item")

        run.go("ReaderService.CaptureURL", f"{server.base}/redirect-blog", "")
        redirected = run.go("ReaderService.ListInbox", "")
        check(
            result,
            any(item["canonicalUrl"] == blog_url for item in redirected["items"]),
            "redirect resolves to one canonical item",
        )

        restricted_url = f"{server.base}/restricted"
        capture_url_via_ui(run, restricted_url, "")
        restricted = find_item(run, restricted_url)
        restricted, _ = wait_extraction(run, restricted["id"], 30)
        result["restricted"] = restricted
        check(result, restricted["extractionState"] == "failed", "restricted capture failed honestly")
        check(result, restricted["failureCode"] == "restricted", "restricted has a stable code")
        knowledge = run.go("ReaderService.ReadItem", restricted["id"], "")
        check(result, len(knowledge["blocks"]) == 0, "restricted item exposes no knowledge")

        missing_url = f"{server.base}/missing"
        capture_url_via_ui(run, missing_url, "")
        missing = find_item(run, missing_url)
        missing, _ = wait_extraction(run, missing["id"], 30)
        result["missing"] = missing
        check(result, missing["extractionState"] == "failed", "missing body failed")
        check(result, missing["failureCode"] == "missing_body", "missing body has a stable code")

        run.goto("#/inbox")
        run.wait(
            "document.querySelectorAll('.reading-row').length",
            lambda v: v == 6,
            10,
            "inbox rows",
        )
        result["screenshots"].append(run.shot(out_dir / "02-inbox.png"))

        run.goto("#/library")
        run.wait(
            "document.querySelectorAll('.item-card').length",
            lambda v: v == 6,
            10,
            "library cards",
        )
        result["screenshots"].append(run.shot(out_dir / "03-library.png"))

        run.goto(f"#/item/{restricted['id']}")
        run.wait(
            "document.body.innerText.includes('Extraction failed')",
            lambda v: v is True,
            10,
            "failure reader",
        )
        result["screenshots"].append(run.shot(out_dir / "04-reader-failure.png"))

        blog = next(item for item in run.go("ReaderService.ListInbox", "")["items"] if item["canonicalUrl"] == blog_url)
        run.goto(f"#/item/{blog['id']}")
        run.wait(
            "!!document.querySelector('.reading-column')",
            lambda v: v is True,
            10,
            "reader column",
        )
        text = str(run.eval("document.querySelector('.reading-column').innerText"))
        check(result, BLOG_PHRASE in text, "Reader renders normalized body text")
        result["screenshots"].append(run.shot(out_dir / "05-reader.png"))

        run.click(".capture-button")
        run.wait("!!document.querySelector('.capture-dialog[open]')", lambda v: v is True, 5, "dialog")
        result["screenshots"].append(run.shot(out_dir / "06-capture-dialog.png"))
        run.eval("document.querySelector('.capture-dialog').close(); true")

        result["log"] = run.log_text()
    result["dataDir"] = str(data_dir)
    return result


def startup_cleanup(app: Path, out_dir: Path, data_dir: Path) -> dict:
    blob_dir = data_dir / "blobs"
    stale = blob_dir / "tmp" / "stale.partial"
    stale.parent.mkdir(parents=True, exist_ok=True)
    stale.write_text("stale")
    orphan_hash = "aa" + "b" * 62
    orphan = blob_dir / "sha256" / orphan_hash[:2] / orphan_hash[2:]
    orphan.parent.mkdir(parents=True, exist_ok=True)
    orphan.write_text("orphan")
    with AppRun(app, data_dir, out_dir, "restart") as run:
        log = run.log_text()
        line = next((line for line in log.splitlines() if "reader: ready" in line), "")
        return {
            "log": log,
            "ready": line,
            "staleRemoved": not stale.exists(),
            "orphanRemoved": not orphan.exists(),
            "items": len(run.go("ReaderService.ListLibrary", "", "", "")["items"]),
        }


def cold_launch(app: Path, out_dir: Path, count: int) -> dict:
    samples = []
    errors = []
    for index in range(1, count + 1):
        data_dir = out_dir / f"data-cold-{index}"
        started = time.perf_counter()
        try:
            with AppRun(app, data_dir, out_dir, f"cold-{index}") as run:
                run.goto("#/library")
                run.wait(
                    "document.querySelector('.empty-state') && document.body.innerText.includes('Nothing in the Library yet')",
                    lambda v: v is True,
                    10,
                    "empty library",
                )
                elapsed = time.perf_counter() - started
                samples.append(round(elapsed, 3))
                if index == 1:
                    run.shot(out_dir / "07-empty-library.png")
        except Exception as err:
            errors.append(f"launch {index}: {err}")
    median = round(statistics.median(samples), 3) if samples else None
    return {
        "samples": samples,
        "median": median,
        "min": min(samples) if samples else None,
        "max": max(samples) if samples else None,
        "errors": errors,
        "limitSeconds": 5,
        "pass": bool(samples) and not errors and median is not None and median <= 5,
    }


def extract_pdf(app: Path, out_dir: Path, pdf: Path, count: int) -> dict:
    samples = []
    errors = []
    phrase_runs = []
    for index in range(1, count + 1):
        data_dir = out_dir / f"data-pdf-{index}"
        try:
            with AppRun(app, data_dir, out_dir, f"pdf-{index}") as run:
                started = time.perf_counter()
                result = run.go("ReaderService.ImportPDFPath", str(pdf), "paper")
                item_id = result["item"]["id"]
                item, _ = wait_extraction(run, item_id, 180)
                elapsed = time.perf_counter() - started
                samples.append(round(elapsed, 3))
                if item["extractionState"] != "succeeded":
                    errors.append(
                        f"pdf {index}: {item['extractionState']} {item.get('failureCode')} {item.get('failureMessage')}"
                    )
                    continue
                text, pages, cursor = "", 0, ""
                while True:
                    page = run.go("ReaderService.ReadItem", item_id, cursor)
                    text += "\n".join(block["text"] for block in page["blocks"])
                    pages += 1
                    if not page["hasMore"] or pages >= 20:
                        break
                    cursor = page["nextCursor"]
                missing = [phrase for phrase in PDF_PHRASES if phrase not in text]
                phrase_runs.append({"run": index, "missing": missing, "pagesRead": pages})
                if missing:
                    errors.append(f"pdf {index}: missing phrases {missing}")
                if index == 1:
                    run.goto(f"#/item/{item_id}")
                    run.wait("!!document.querySelector('.reading-column')", lambda v: v is True, 20, "pdf reader")
                    run.shot(out_dir / "08-pdf-reader.png")
        except Exception as err:
            errors.append(f"pdf {index}: {err}")
    median = round(statistics.median(samples), 3) if samples else None
    return {
        "pdf": str(pdf),
        "bytes": pdf.stat().st_size if pdf.exists() else None,
        "samples": samples,
        "median": median,
        "min": min(samples) if samples else None,
        "max": max(samples) if samples else None,
        "errors": errors,
        "phrases": PDF_PHRASES,
        "phraseRuns": phrase_runs,
        "limitSeconds": 60,
        "pass": bool(samples) and not errors and median is not None and median <= 60 and len(samples) == count,
    }


def live_capture(app: Path, out_dir: Path) -> dict:
    result: dict = {"items": [], "checks": [], "errors": []}
    data_dir = out_dir / "data-live"
    try:
        with AppRun(app, data_dir, out_dir, "live") as run:
            for label, url, expected_type, phrase in LIVE_URLS:
                started = time.perf_counter()
                try:
                    captured = run.go("ReaderService.CaptureURL", url, "", timeout=90)
                    item_id = captured["item"]["id"]
                    item, _ = wait_extraction(run, item_id, 180)
                    text = ""
                    if item["extractionState"] == "succeeded":
                        page = run.go("ReaderService.ReadItem", item_id, "")
                        text = "\n".join(block["text"] for block in page["blocks"])
                    result["items"].append(
                        {
                            "label": label,
                            "url": url,
                            "type": item["type"],
                            "state": item["extractionState"],
                            "failureCode": item.get("failureCode"),
                            "title": item["title"],
                            "canonicalUrl": item["canonicalUrl"],
                            "seconds": round(time.perf_counter() - started, 3),
                            "textSample": text[:200],
                        }
                    )
                    check(result, item["type"] == expected_type, f"live {label} type")
                    check(result, item["extractionState"] == "succeeded", f"live {label} extracted")
                    if phrase:
                        check(result, phrase in text, f"live {label} phrase")
                    if label == "Paper":
                        check(result, len(text) > 5000, "live Paper has full paper text")
                except Exception as err:
                    result["errors"].append(f"{label}: {err}")
                    check(result, False, f"live {label} captured")
            duplicate = run.go(
                "ReaderService.CaptureURL",
                "https://inkandswitch.com/essay/local-first/",
                "",
                timeout=30,
            )
            check(result, duplicate["duplicate"] is True, "live duplicate by canonical URL")
            run.goto("#/library")
            run.wait(
                "document.querySelectorAll('.item-card').length",
                lambda v: v == len(LIVE_URLS),
                15,
                "live library",
            )
            result["screenshot"] = run.shot(out_dir / "10-live-library.png")
    except Exception as err:
        result["errors"].append(str(err))
    return result


def isolated_data(app: Path, out_dir: Path) -> dict:
    data_dir = out_dir / "data-isolated"
    with AppRun(app, data_dir, out_dir, "isolated") as run:
        page = run.go("ReaderService.ListLibrary", "", "", "")
        run.goto("#/library")
        run.wait("!!document.querySelector('.empty-state')", lambda v: v is True, 10, "isolated empty")
        shot = run.shot(out_dir / "09-isolated-library.png")
        return {"items": len(page["items"]), "screenshot": shot, "dataDir": str(data_dir)}


def check(result: dict, ok: bool, label: str) -> None:
    result["checks"].append({"ok": bool(ok), "label": label})
    print(("PASS " if ok else "FAIL ") + label)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--pdf", default="")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--live", action="store_true", help="also capture real public sources")
    args = parser.parse_args()

    app = Path(args.app).resolve()
    out_dir = Path(args.out).resolve()
    if out_dir.exists():
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True)
    pdf = Path(args.pdf).resolve() if args.pdf else None

    server = FixtureServer()
    summary: dict = {
        "startedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "machine": {
            "platform": platform.platform(),
            "machine": platform.machine(),
            "python": platform.python_version(),
            "load": list(os.getloadavg()),
        },
        "app": str(app),
        "appBytes": app.stat().st_size,
        "gitHead": subprocess.run(
            ["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True
        ).stdout.strip(),
    }
    try:
        summary["scenario"] = scenario(app, out_dir, server)
        summary["startup"] = startup_cleanup(
            app, out_dir, Path(summary["scenario"]["dataDir"])
        )
        check(
            summary["scenario"],
            summary["scenario"]["restricted"].get("failureCode") == "restricted",
            "scenario restricted code",
        )
        check(
            summary["scenario"],
            len(summary["scenario"]["checks"]) > 0
            and all(entry["ok"] for entry in summary["scenario"]["checks"]),
            "scenario checks",
        )
        check(
            summary["scenario"],
            summary["startup"]["staleRemoved"],
            "startup removed a stale temporary blob",
        )
        check(
            summary["scenario"],
            summary["startup"]["orphanRemoved"],
            "startup removed an unreferenced blob",
        )
        summary["isolation"] = isolated_data(app, out_dir)
        check(summary["scenario"], summary["isolation"]["items"] == 0, "new data directory is empty")
        if args.live:
            summary["live"] = live_capture(app, out_dir)
            check(
                summary["scenario"],
                all(entry["ok"] for entry in summary["live"]["checks"]),
                "live captures",
            )
        summary["coldLaunch"] = cold_launch(app, out_dir, args.runs)
        if pdf and pdf.exists():
            summary["pdfExtraction"] = extract_pdf(app, out_dir, pdf, args.runs)
        else:
            summary["pdfExtraction"] = {
                "error": f"PDF fixture missing: {pdf}",
                "pass": False,
            }
    finally:
        server.close()

    required = ["scenario", "startup", "isolation"]
    scenario_ok = all(
        entry["ok"] for entry in summary.get("scenario", {}).get("checks", [])
    )
    startup_ok = summary.get("startup", {}).get("staleRemoved") and summary.get(
        "startup", {}
    ).get("orphanRemoved")
    isolation_ok = summary.get("isolation", {}).get("items") == 0
    cold_ok = summary.get("coldLaunch", {}).get("pass", False)
    pdf_ok = summary.get("pdfExtraction", {}).get("pass", False)
    live_ok = True
    if "live" in summary:
        live_ok = bool(summary["live"]["checks"]) and all(
            entry["ok"] for entry in summary["live"]["checks"]
        )
    summary["pass"] = bool(
        scenario_ok and startup_ok and isolation_ok and cold_ok and pdf_ok and live_ok
    )

    (out_dir / "summary.json").write_text(json.dumps(summary, indent=2))
    write_markdown(out_dir / "SUMMARY.md", summary)
    print(json.dumps({"pass": summary["pass"], "out": str(out_dir)}, indent=2))
    return 0 if summary["pass"] else 1


def write_markdown(path: Path, summary: dict) -> None:
    lines = ["# Reader desktop evidence", ""]
    lines.append(f"- Started: {summary['startedAt']}")
    lines.append(f"- Machine: {summary['machine']['platform']} ({summary['machine']['machine']})")
    lines.append(f"- Go head: `{summary['gitHead']}`")
    lines.append(f"- Load at start: {summary['machine']['load']}")
    lines.append(f"- Overall: {'PASS' if summary.get('pass') else 'FAIL'}")
    lines.append("")
    lines.append("## Capture and reader")
    lines.append("")
    lines.append("| Fixture | Type | State | Version | Extraction s | Title |")
    lines.append("| --- | --- | --- | --- | --- | --- |")
    for item in summary.get("scenario", {}).get("items", []):
        lines.append(
            f"| {item['fixture']} | {item['type']} | {item['state']} | {item['version']} | "
            f"{item['extractionSeconds']} | {item['title']} |"
        )
    lines.append("")
    lines.append("## Checks")
    lines.append("")
    for entry in summary.get("scenario", {}).get("checks", []):
        lines.append(f"- {'PASS' if entry['ok'] else 'FAIL'} {entry['label']}")
    lines.append("")
    lines.append("## Cold launch to empty Library")
    lines.append("")
    cold = summary.get("coldLaunch", {})
    lines.append(f"- Samples: {cold.get('samples')}")
    lines.append(f"- Median: {cold.get('median')} s (limit {cold.get('limitSeconds')} s)")
    lines.append(f"- Errors: {cold.get('errors')}")
    lines.append(f"- PASS: {cold.get('pass')}")
    lines.append("")
    lines.append("## 100-page PDF extraction")
    lines.append("")
    pdf = summary.get("pdfExtraction", {})
    lines.append(f"- PDF: `{pdf.get('pdf')}` ({pdf.get('bytes')} bytes)")
    lines.append(f"- Samples: {pdf.get('samples')}")
    lines.append(f"- Median: {pdf.get('median')} s (limit {pdf.get('limitSeconds')} s)")
    lines.append(f"- Phrase runs: {pdf.get('phraseRuns')}")
    lines.append(f"- Errors: {pdf.get('errors')}")
    lines.append(f"- PASS: {pdf.get('pass')}")
    lines.append("")
    lines.append("## Startup cleanup")
    lines.append("")
    startup = summary.get("startup", {})
    lines.append(f"- Ready line: `{startup.get('ready')}`")
    lines.append(f"- Stale temporary removed: {startup.get('staleRemoved')}")
    lines.append(f"- Unreferenced blob removed: {startup.get('orphanRemoved')}")
    lines.append(f"- Items after restart: {startup.get('items')}")
    lines.append("")
    if "live" in summary:
        lines.append("## Live public captures")
        lines.append("")
        lines.append("| Source | Type | State | Canonical URL | Seconds | Title |")
        lines.append("| --- | --- | --- | --- | --- | --- |")
        for item in summary["live"]["items"]:
            lines.append(
                f"| {item['label']} | {item['type']} | {item['state']} | {item['canonicalUrl']} | "
                f"{item['seconds']} | {item['title']} |"
            )
        lines.append("")
        lines.append("Live checks:")
        for entry in summary["live"]["checks"]:
            lines.append(f"- {'PASS' if entry['ok'] else 'FAIL'} {entry['label']}")
        lines.append("")
    lines.append("## Screenshots")
    lines.append("")
    for shot in summary.get("scenario", {}).get("screenshots", []):
        lines.append(f"- `{shot['path']}` ({shot['width']}x{shot['height']}, {shot['bytes']} bytes)")
    iso = summary.get("isolation", {}).get("screenshot")
    if iso:
        lines.append(f"- `{iso['path']}` ({iso['width']}x{iso['height']}, {iso['bytes']} bytes)")
    path.write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Failure as err:
        print(f"FAIL {err}", file=sys.stderr)
        sys.exit(2)
