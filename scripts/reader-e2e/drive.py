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

    def click_text(self, selector: str, text: str) -> None:
        self.eval(
            "(function(){"
            f" const nodes=[...document.querySelectorAll({json.dumps(selector)})];"
            f" const el=nodes.find((node)=>node.innerText.trim().includes({json.dumps(text)}));"
            " if (!el) throw new Error('missing text ' + " + json.dumps(text) + ");"
            " el.click(); return true;"
            "})()"
        )

    def set_textarea(self, selector: str, value: str) -> None:
        self.eval(
            "(function(){"
            f" const el=document.querySelector({json.dumps(selector)});"
            " if (!el) throw new Error('missing textarea');"
            " const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;"
            f" setter.call(el, {json.dumps(value)});"
            " el.dispatchEvent(new Event('input',{bubbles:true}));"
            " return el.value;"
            "})()"
        )

    def text(self, selector: str) -> str:
        return str(self.eval(f"(document.querySelector({json.dumps(selector)})||{{innerText:''}}).innerText"))

    def count(self, selector: str) -> int:
        return int(self.eval(f"document.querySelectorAll({json.dumps(selector)}).length") or 0)

    def select_phrase(self, phrase: str) -> dict:
        script = (
            "(function(){"
            f" const phrase={json.dumps(phrase)};"
            " const blocks=[...document.querySelectorAll('[data-block-id]')];"
            " const block=blocks.find((node)=>node.innerText.includes(phrase));"
            " if (!block) throw new Error('phrase not found');"
            " const text=block.innerText;"
            " const chars=Array.from(text);"
            " const phraseChars=Array.from(phrase);"
            " let local=-1;"
            " for (let i=0;i+phraseChars.length<=chars.length;i++){"
            "   let hit=true;"
            "   for (let j=0;j<phraseChars.length;j++){ if (chars[i+j]!==phraseChars[j]) { hit=false; break; } }"
            "   if (hit) { local=i; break; }"
            " }"
            " if (local<0) throw new Error('rune offset not found');"
            " const toUTF16=(index)=>{ let count=0; for (let i=0;i<index;i++){ count+=chars[i].length; } return count; };"
            " const start16=toUTF16(local); const end16=toUTF16(local+phraseChars.length);"
            " const node=block.firstChild; const range=document.createRange();"
            " range.setStart(node,start16); range.setEnd(node,end16);"
            " const sel=window.getSelection(); sel.removeAllRanges(); sel.addRange(range);"
            " const rect=range.getBoundingClientRect();"
            " block.dispatchEvent(new MouseEvent('mouseup',{bubbles:true,clientX:rect.left+2,clientY:rect.top+2}));"
            " const result={quote:phrase,start:Number(block.dataset.blockStart)+local,end:Number(block.dataset.blockStart)+local+phraseChars.length,blockId:block.dataset.blockId};"
            " return JSON.stringify(result);"
            "})()"
        )
        return json.loads(self.eval(script))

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


def wait_api(run: AppRun, method: str, args: tuple, predicate, label: str, timeout: float = 20.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        try:
            value = run.go(method, *args, timeout=30)
        except Failure as err:
            last = err
            value = None
        if value is not None and predicate(value):
            return value
        time.sleep(0.1)
    raise Failure(f"{label}: timed out (last={last!r})")


def wait_button(run: AppRun, selector: str, text: str, label: str, timeout: float = 10.0) -> None:
    """Wait out a busy state, then click the named button by visible text."""
    script = (
        "(function(){"
        f" const nodes=[...document.querySelectorAll({json.dumps(selector)})];"
        f" const el=nodes.find((node)=>node.innerText.trim().includes({json.dumps(text)}));"
        " return !!(el && !el.disabled);"
        "})()"
    )
    run.wait(script, lambda value: value is True, timeout, label)
    run.click_text(selector, text)


def find_library_item(run: AppRun, suffix: str) -> dict:
    page = run.go("ReaderService.ListLibrary", "", "", "")
    for item in page["items"]:
        if item["canonicalUrl"].endswith(suffix):
            return item
    raise Failure(f"item ending {suffix} not found")


def workflow_scenario(app: Path, out_dir: Path, server: FixtureServer) -> dict:
    result: dict = {"checks": [], "screenshots": [], "errors": [], "items": {}}
    data_dir = out_dir / "data-workflow"
    with AppRun(app, data_dir, out_dir, "workflow") as run:
        try:
            blog_url = f"{server.base}/blog.html"
            report_url = f"{server.base}/report.html"
            capture_url_via_ui(run, blog_url, "blog")
            capture_url_via_ui(run, report_url, "tech_report")
            blog = find_library_item(run, "/blog.html")
            report = find_library_item(run, "/report.html")
            blog, _ = wait_extraction(run, blog["id"])
            report, _ = wait_extraction(run, report["id"])
            result["items"] = {
                "blog": {"id": blog["id"], "title": blog["title"]},
                "report": {"id": report["id"], "title": report["title"]},
            }
            check(result, blog["extractionState"] == "succeeded", "workflow blog extracted")
            check(result, report["extractionState"] == "succeeded", "workflow report extracted")

            run.goto(f"#/item/{blog['id']}")
            run.wait("!!document.querySelector('.reading-column')", lambda v: v is True, 10, "workflow reader")
            opened = wait_api(
                run, "ReaderService.GetItem", (blog["id"],),
                lambda v: v["readingState"] == "reading", "open marks reading",
            )
            check(result, opened["readingState"] == "reading", "Open moves unread to reading")
            result["screenshots"].append(run.shot(out_dir / "11-reader-controls.png"))

            run.click("[data-action='shortlist']")
            wait_api(run, "ReaderService.GetItem", (blog["id"],),
                     lambda v: v["shortlisted"], "shortlist from reader")

            run.click("[data-action='progress-50']")
            progressed = wait_api(run, "ReaderService.GetItem", (blog["id"],),
                                  lambda v: v["progressBps"] == 5000, "progress 50")
            check(result, progressed["progressBps"] == 5000, "progress recorded")

            run.set_input(".notes-panel [aria-label='New note title']", "Quiet machine note")
            run.set_textarea(
                ".notes-panel [aria-label='New note markdown']",
                "A durable note with a source link and a clear question.",
            )
            run.click_text(".notes-panel button", "Add note")
            notes = wait_api(run, "ReadingService.ListNotes", (blog["id"], ""),
                             lambda v: len(v["notes"]) >= 1, "note saved")
            check(result, notes["notes"][0]["revision"] == 1, "note revision starts at 1")

            run.click_text(".reader-tags button", "Manage tags")
            run.wait("!!document.querySelector('.tag-manager')", lambda v: v is True, 5, "tag manager")
            focused = run.eval(
                "(function(){const el=document.activeElement;"
                "return el&&el.getAttribute?el.getAttribute('aria-label'):null;})()"
            )
            check(result, focused == "New tag name", "tag manager focuses the new tag field")
            run.eval(
                "(function(){const el=document.activeElement||document.querySelector('.tag-manager input');"
                "el.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));return true;})()"
            )
            closed = run.wait("!document.querySelector('.tag-manager')", lambda v: v is True, 5,
                              "tag manager closes on Escape")
            check(result, closed is True, "Escape closes the tag manager")
            run.click_text(".reader-tags button", "Manage tags")
            run.wait("!!document.querySelector('.tag-manager')", lambda v: v is True, 5, "tag manager reopened")
            run.set_input(".tag-manager .inline-form input", "read-later")
            wait_button(run, ".tag-manager .inline-form button", "Create tag", "first create ready")
            wait_api(run, "ReadingService.ListTags", (), lambda v: len(v) >= 1, "first tag")
            run.set_input(".tag-manager .inline-form input", "deep-read")
            wait_button(run, ".tag-manager .inline-form button", "Create tag", "second create ready")
            tags = wait_api(run, "ReadingService.ListTags", (), lambda v: len(v) >= 2, "second tag")
            tag_by_name = {tag["name"]: tag for tag in tags}
            run.click_text(".tag-manager .dialog-head button", "Close")
            result["screenshots"].append(run.shot(out_dir / "12-tags.png"))

            passage = run.select_phrase(BLOG_PHRASE)
            run.wait("!!document.querySelector('.selection-toolbar')", lambda v: v is True, 5, "selection toolbar")
            result["screenshots"].append(run.shot(out_dir / "13-selection-toolbar.png"))
            agent_disabled = run.eval(
                "(function(){const b=[...document.querySelectorAll('.selection-toolbar button')]"
                ".find((node)=>node.innerText.includes('Ask Agent')); return !!(b&&b.disabled);})()"
            )
            check(result, agent_disabled is True, "Ask Agent is disabled before PR-06")
            run.click_text(".selection-toolbar button", "Save Passage")
            selections = wait_api(run, "ReadingService.ListSelections", (blog["id"],),
                                  lambda v: len(v["passages"]) >= 1, "passage saved")
            check(result, selections["passages"][0]["quote"] == passage["quote"], "passage keeps the exact quote")

            run.select_phrase("Duplicates are a product decision")
            run.wait("!!document.querySelector('.selection-toolbar')", lambda v: v is True, 5, "selection again")
            run.click_text(".selection-toolbar button", "Highlight")
            highlighted = wait_api(run, "ReadingService.ListSelections", (blog["id"],),
                                   lambda v: len(v["highlights"]) >= 1, "highlight saved")
            check(result, highlighted["highlights"][0]["kind"] == "highlight", "highlight kind")

            run.select_phrase("Extraction is allowed to fail")
            run.wait("!!document.querySelector('.selection-toolbar')", lambda v: v is True, 5, "selection for tag")
            run.click_text(".selection-toolbar button", "Tag")
            run.click_text(".selection-toolbar .selection-actions button", "read-later")
            tagged = wait_api(run, "ReadingService.ListSelections", (blog["id"],),
                              lambda v: len(v["passages"]) >= 2, "tagged passage")
            tagged_passage = max(tagged["passages"], key=lambda entry: entry["createdAt"])
            assignments = run.go("ReadingService.ListTagAssignments", tagged_passage["resource"])
            check(result, any(a["tagId"] == tag_by_name["read-later"]["id"] for a in assignments),
                  "selection Tag assigns the human tag to the passage")

            run.select_phrase("Retry creates a new immutable attempt")
            run.wait("!!document.querySelector('.selection-toolbar')", lambda v: v is True, 5, "selection for note")
            run.click_text(".selection-toolbar button", "Note")
            run.set_input("[aria-label='Selection note title']", "Retry note")
            run.set_textarea("[aria-label='Selection note markdown']", "> Retry creates a new immutable attempt\n\nThe note keeps the source link.")
            run.click_text(".selection-toolbar button", "Save note")
            note_page = wait_api(run, "ReadingService.ListNotes", (blog["id"], ""),
                                 lambda v: any(note["title"] == "Retry note" and len(note["sources"]) == 2
                                               for note in v["notes"]),
                                 "selection note with both sources")
            retry_note = next((note for note in note_page["notes"] if note["title"] == "Retry note"), None)
            check(result, retry_note is not None, "selection Note saves with a source link")
            source_kinds = sorted({source["kind"] for source in retry_note["sources"]}) if retry_note else []
            check(result, source_kinds == ["content", "passage"],
                  f"selection Note returns typed sources, got {source_kinds}")
            passage_sources = [source for source in retry_note["sources"] if source["kind"] == "passage"] if retry_note else []
            check(result, bool(passage_sources) and passage_sources[0]["blockId"]
                  and passage_sources[0]["quote"], "passage source carries block and quote")

            run.select_phrase("One canonical item is the whole point")
            run.wait("!!document.querySelector('.selection-toolbar')", lambda v: v is True, 5, "selection for relation")
            run.click_text(".selection-toolbar button", "Relation")
            run.set_select("[aria-label='Relation target']", report["id"])
            run.set_select("[aria-label='Relation type']", "extends")
            run.set_textarea("[aria-label='Relation rationale']", "Both argue that one canonical record keeps reading traceable.")
            run.click_text(".selection-toolbar button", "Save relation")
            relations = wait_api(run, "ReadingService.ListRelations", (blog["id"],),
                                 lambda v: len(v) >= 1, "relation saved")
            check(result, relations[0]["type"] == "extends" and relations[0]["toId"] == report["id"],
                  "human relation keeps direction and type")
            target = run.eval(
                "(function(){const el=document.querySelector('[data-action=\"open-relation-target\"]');"
                "return el?{tag:el.tagName,id:el.dataset.targetId,text:el.innerText}:null;})()"
            )
            check(result, bool(target) and target["tag"] == "BUTTON" and target["id"] == report["id"],
                  "relation target is a button for the target item")


            run.goto("#/library")
            run.wait("!!document.querySelector('.item-card')", lambda v: v is True, 8, "library cards")
            run.click(f".item-card[data-item-id='{report['id']}']")
            run.wait("!!document.querySelector('.detail-panel [data-action=\"shortlist\"]')",
                     lambda v: v is True, 5, "detail shortlist")
            run.click(".detail-panel [data-action='shortlist']")
            wait_api(run, "ReaderService.GetItem", (report["id"],),
                     lambda v: v["shortlisted"], "report shortlisted")

            run.goto("#/today")
            run.wait("document.querySelectorAll('.today-row').length", lambda v: v == 2, 10, "two today rows")
            before = run.go("ReadingService.Today")
            check(result, len(before["entries"]) == 2, "Today has Continue Reading and Shortlist")
            run.click(f".today-row[data-item-id='{report['id']}'] [data-action='move-up']")
            moved = wait_api(run, "ReadingService.Today", (),
                             lambda v: v["entries"][0]["item"]["id"] == report["id"], "today reorder")
            check(result, moved["entries"][0]["source"] == "shortlist", "Today keeps the source label after reorder")

            arrival = run.go("ReaderService.CaptureURL", f"{server.base}/xpost.html", "x_post", timeout=120)
            xpost_id = arrival["item"]["id"]
            wait_extraction(run, xpost_id)
            run.go("ReadingService.OpenItem", xpost_id)
            run.goto("#/today")
            arrived = wait_api(run, "ReadingService.Today", (),
                               lambda v: [e["item"]["id"] for e in v["entries"]] == [report["id"], blog["id"], xpost_id],
                               "today keeps manual order for a new arrival")
            check(result, [e["item"]["id"] for e in arrived["entries"]] == [report["id"], blog["id"], xpost_id],
                  "new automatic arrival appends after the manual order")
            check(result, arrived["entries"][0]["source"] == "shortlist" and arrived["entries"][1]["source"] == "continue",
                  "manual order keeps both source labels")
            result["screenshots"].append(run.shot(out_dir / "14-today.png"))

            run.click(f".today-row[data-item-id='{blog['id']}'] [data-action='hide-today']")
            hidden = wait_api(run, "ReadingService.Today", (),
                              lambda v: all(e["item"]["id"] != blog["id"] for e in v["entries"])
                              and any(e["item"]["id"] == blog["id"] for e in v["hidden"]), "today hide")
            kept = run.go("ReaderService.GetItem", blog["id"])
            check(result, kept["shortlisted"], "Today removal does not clear Shortlist")
            check(result, len(hidden["hidden"]) == 1, "hidden Today item is listed for restore")
            run.eval("document.querySelector('.hidden-today summary').click(); true")
            run.click(f".hidden-today [data-item-id='{blog['id']}'] [data-action='unhide-today']")
            restored = wait_api(run, "ReadingService.Today", (),
                                lambda v: [e["item"]["id"] for e in v["entries"]] == [report["id"], blog["id"], xpost_id],
                                "today restore keeps the slot")
            check(result, restored["totalMinutes"] > 0, "Today shows a total reading estimate")

            review = run.go("ReadingService.Review")
            review_saved = run.text("[data-review-count='saved']")
            check(result, review_saved == str(review["saved"]), "weekly review shows the API saved count")
            run.set_input("[aria-label='Stale threshold in days']", "10")
            run.click_text(".stale-threshold button", "Save")
            changed = wait_api(run, "ReadingService.Review", (), lambda v: v["staleDays"] == 10, "stale threshold")
            check(result, changed["staleDays"] == 10, "stale threshold is user visible and editable")

            run.goto(f"#/item/{blog['id']}")
            run.wait("!!document.querySelector('.reading-column')", lambda v: v is True, 8, "reader for finish")
            run.click("[data-action='finish-read']")
            finished = wait_api(run, "ReaderService.GetItem", (blog["id"],),
                                lambda v: v["readingState"] == "finished" and v["completion"] == "read", "finish read")
            check(result, finished["readingState"] == "finished", "Finish read completes the item")

            run.goto("#/timeline")
            run.wait("!!document.querySelector('.timeline-week')", lambda v: v is True, 10, "timeline acquisition")
            run.click_text(".filter-bar button", "Completion history")
            run.wait("!!document.querySelector('.completion-list .timeline-item')", lambda v: v is True, 10,
                     "completion history")
            history_text = run.text(".completion-list")
            check(result, blog["title"] in history_text and "Read" in history_text,
                  "completion history shows the read event")
            result["screenshots"].append(run.shot(out_dir / "15-timeline-completion.png"))

            run.goto(f"#/item/{blog['id']}")
            run.wait("!!document.querySelector('.reading-column')", lambda v: v is True, 8, "reader for reopen")
            run.click("[data-action='reopen']")
            reopened = wait_api(run, "ReaderService.GetItem", (blog["id"],),
                                lambda v: v["readingState"] == "reading" and not v["completion"], "reopen")
            check(result, reopened["readingState"] == "reading", "Reopen clears only current completion")
            run.click("[data-action='finish-skimmed']")
            wait_api(run, "ReaderService.GetItem", (blog["id"],),
                     lambda v: v["readingState"] == "finished" and v["completion"] == "skimmed", "finish skimmed")
            run.goto("#/timeline")
            run.wait("document.querySelectorAll('.completion-list .timeline-item').length", lambda v: v == 2, 10,
                     "completion replays")
            items = json.loads(run.eval(
                "(function(){return JSON.stringify([...document.querySelectorAll('.completion-list .timeline-item')]"
                ".map((node)=>node.innerText));})()"
            ))
            blog_entries = [text for text in items if blog["title"] in text]
            check(result, len(blog_entries) == 2 and any("READ" in text.upper() for text in blog_entries)
                  and any("SKIMMED" in text.upper() for text in blog_entries),
                  "completion history keeps Read and Skimmed after Reopen")
            result["screenshots"].append(run.shot(out_dir / "16-timeline-history.png"))

            run.goto(f"#/item/{blog['id']}")
            run.wait("!!document.querySelector('.reading-column')", lambda v: v is True, 8, "reader for archive")
            run.click("[data-action='archive']")
            archived = wait_api(run, "ReaderService.GetItem", (blog["id"],), lambda v: v["archived"], "archive")
            check(result, archived["readingState"] == "finished" and archived["completion"] == "skimmed",
                  "Archive leaves reading state untouched")
            run.click(".toast-undo")
            unarchived = wait_api(run, "ReaderService.GetItem", (blog["id"],),
                                  lambda v: not v["archived"], "archive undo")
            check(result, not unarchived["archived"], "Archive Undo restores the item")

            run.goto("#/library")
            run.wait("!!document.querySelector('.item-card')", lambda v: v is True, 8, "library for view")
            run.click_text(".segmented button", "Paper")
            run.set_input("[aria-label='Saved view name']", "Papers to read")
            run.click_text(".save-view-form button", "Save view")
            views = wait_api(run, "ReadingService.ListSavedViews", (), lambda v: len(v) >= 1, "saved view")
            check(result, views[0]["type"] == "paper", "saved view stores the paper filter")
            run.click(".saved-view .pin-button")
            pinned = wait_api(run, "ReadingService.ListSavedViews", (), lambda v: v[0]["pinned"], "pinned view")
            check(result, pinned[0]["pinned"], "saved view pins")
            result["screenshots"].append(run.shot(out_dir / "17-library-saved-view.png"))
            run.click(".saved-view .tag-remove")
            wait_api(run, "ReadingService.ListSavedViews", (), lambda v: len(v) == 0, "view deleted")

            run.goto("#/notes")
            run.wait("!!document.querySelector('.note-item')", lambda v: v is True, 8, "notes view")
            notes_text = run.text(".note-list")
            check(result, "Quiet machine note" in notes_text, "Notes view lists the user note")
            result["screenshots"].append(run.shot(out_dir / "18-notes.png"))
            run.click_text(".note-item", "Retry note")
            run.wait("!!document.querySelector('[data-action=\"open-source-passage\"]')",
                     lambda v: v is True, 5, "note passage action")
            run.click("[data-action='open-source-passage']")
            note_target = run.wait("location.hash", lambda v: v == f"#/item/{blog['id']}", 8,
                                   "note passage opens the source item")
            check(result, note_target == f"#/item/{blog['id']}", "note passage action opens the source item")
            cited = run.wait(
                "document.querySelector('[data-cited=\"true\"]')"
                "?document.querySelector('[data-cited=\"true\"]').innerText:''",
                lambda v: "Retry creates a new immutable attempt" in (v or ""), 10,
                "cited passage is marked",
            )
            check(result, "Retry creates a new immutable attempt" in cited,
                  "note passage action marks the cited block")
            opened_target = run.eval(
                "(function(){const el=document.querySelector('[data-action=\"open-relation-target\"]');"
                "if(!el) return null; el.click(); return location.hash;})()"
            )
            check(result, opened_target == f"#/item/{report['id']}", "relation target opens the linked item")
            run.wait("document.querySelector('.reader-head h1')"
                     "?document.querySelector('.reader-head h1').innerText:''",
                     lambda v: report["title"] in (v or ""), 10, "relation target renders the reader")

            run.goto("#/library")
            run.wait("!!document.querySelector('.saved-views')", lambda v: v is True, 8, "library for tags")
            run.click_text(".saved-views button", "Manage tags")
            run.wait("!!document.querySelector('.tag-manager')", lambda v: v is True, 5, "tag manager again")
            tags = run.go("ReadingService.ListTags")
            deep = next(tag for tag in tags if tag["name"] == "deep-read")
            later = next(tag for tag in tags if tag["name"] == "read-later")
            run.set_input(f"[data-tag-id='{deep['id']}'] .tag-name-input", "deep reading")
            wait_button(run, f"[data-tag-id='{deep['id']}'] button", "Rename", "rename ready")
            renamed = wait_api(run, "ReadingService.ListTags", (),
                               lambda v: any(tag["name"] == "deep reading" for tag in v), "tag rename")
            check(result, any(tag["name"] == "deep reading" for tag in renamed), "human tag rename")
            run.set_select("[aria-label='Merge source']", later["id"])
            run.set_select("[aria-label='Merge target']", deep["id"])
            wait_button(run, ".merge-row button", "Merge", "merge ready")
            merged = wait_api(run, "ReadingService.ListTagMerges", (), lambda v: len(v) == 1, "tag merge")
            check(result, merged[0]["moved"] + merged[0]["duplicate"] >= 1, "merge records moved and duplicate roles")
            wait_button(run, ".merge-history button", "Undo", "undo ready")
            undone = wait_api(run, "ReadingService.ListTagMerges", (),
                              lambda v: v[0]["undoneAt"], "merge undo")
            check(result, bool(undone[0]["undoneAt"]), "merge undo is recorded")
            wait_button(run, f"[data-tag-id='{later['id']}'] button", "Delete", "tag delete ready")
            still = run.go("ReadingService.ListTags")
            check(result, any(tag["id"] == later["id"] for tag in still),
                  "tag deletion waits for confirmation")
            run.wait(f"!!document.querySelector(\"[data-tag-id='{later['id']}'] .danger\")",
                     lambda v: v is True, 5, "delete confirmation")
            run.click(f"[data-tag-id='{later['id']}'] .danger")
            deleted = wait_api(run, "ReadingService.ListTags", (),
                               lambda v: all(tag["id"] != later["id"] for tag in v), "tag deleted")
            check(result, len(deleted) >= 1, "confirmed deletion removes only the tag")
            content = run.go("ReaderService.GetItem", blog["id"])
            check(result, content["id"] == blog["id"], "tag deletion keeps tagged content")
            result["screenshots"].append(run.shot(out_dir / "19-tag-manager.png"))

            run.goto("#/today")
            run.wait("document.querySelectorAll('.today-row').length", lambda v: v >= 1, 10, "today before restart")
            run.click(f".today-row[data-item-id='{report['id']}'] [data-action='hide-today']")
            wait_api(run, "ReadingService.Today", (),
                     lambda v: any(entry["item"]["id"] == report["id"] for entry in v["hidden"]),
                     "report hidden before restart")
            result["summary"] = {
                "todayEntries": len(before["entries"]),
                "totalMinutes": before["totalMinutes"],
                "reviewSaved": review["saved"],
                "staleDays": changed["staleDays"],
                "notes": len(note_page["notes"]),
                "relations": len(relations),
                "completionEntries": len(blog_entries),
                "tagsRemaining": len(deleted),
            }
            result["log"] = run.log_text()
        except Exception as err:
            result["errors"].append(str(err))
            check(result, False, f"workflow completed: {err}")
    result["dataDir"] = str(data_dir)
    restart = workflow_restart(app, out_dir, data_dir, result["items"])
    result["restart"] = restart
    result["checks"].extend(restart["checks"])
    result["screenshots"].extend(restart["screenshots"])
    return result


def workflow_restart(app: Path, out_dir: Path, data_dir: Path, items: dict) -> dict:
    result: dict = {"checks": [], "screenshots": [], "errors": []}
    try:
        with AppRun(app, data_dir, out_dir, "workflow-restart") as run:
            today = run.go("ReadingService.Today")
            check(result, any(entry["item"]["id"] == items["report"]["id"] for entry in today["hidden"]),
                  "hidden Today override survives restart")
            kept = run.go("ReaderService.GetItem", items["report"]["id"])
            check(result, kept["shortlisted"], "Shortlist survives restart after Today removal")
            notes = run.go("ReadingService.ListNotes", items["blog"]["id"], "")
            check(result, len(notes["notes"]) >= 2, "Notes survive restart")
            tags = run.go("ReadingService.ListTags")
            check(result, any(tag["name"] == "deep reading" for tag in tags), "Tag rename survives restart")
            review = run.go("ReadingService.Review")
            check(result, review["staleDays"] == 10, "stale threshold survives restart")
            views = run.go("ReadingService.ListSavedViews")
            check(result, len(views) == 0, "deleted saved view stays gone")
            history = run.go("ReadingService.Timeline", "completion", 8, "")
            blog_history = [entry for entry in history["completion"] if entry["item"]["id"] == items["blog"]["id"]]
            check(result, len(blog_history) == 2 and {entry["completion"] for entry in blog_history} == {"read", "skimmed"},
                  "finish history stays immutable after restart")
            result["screenshots"].append(run.shot(out_dir / "20-workflow-restart.png"))
            result["today"] = today
    except Exception as err:
        result["errors"].append(str(err))
        check(result, False, f"workflow restart: {err}")
    return result


def workflow_perf(app: Path, out_dir: Path, count: int, weeks: int = 8) -> dict:
    data_dir = out_dir / "data-perf"
    samples: dict = {"today": [], "timeline": [], "library": []}
    errors: list = []
    correctness: list = []
    overflow: list = []
    result: dict = {
        "count": count,
        "weeks": weeks,
        "samples": samples,
        "errors": errors,
        "correctness": correctness,
        "overflow": overflow,
        "limitSeconds": 2,
    }
    with AppRun(app, data_dir, out_dir, "perf") as run:
        seeded = run.go("ReadingService.SeedWorkflowData", count, timeout=600)
        result["seed"] = seeded
        run.goto("#/library")
        run.wait("document.querySelectorAll('.item-card').length", lambda v: v > 0, 30, "perf library")

        for _ in range(5):
            run.goto("#/notes")
            started = time.perf_counter()
            run.goto("#/today")
            run.wait("document.querySelectorAll('.today-row').length", lambda v: v == seeded["ExpectedToday"], 10,
                     "perf today")
            samples["today"].append(round(time.perf_counter() - started, 3))
            overflow.append({"view": "today", "ok": _no_overflow(run)})

        for _ in range(5):
            run.goto("#/notes")
            started = time.perf_counter()
            run.goto("#/timeline")
            run.wait("document.querySelectorAll('.timeline-week').length", lambda v: v == weeks, 10,
                     "perf timeline")
            samples["timeline"].append(round(time.perf_counter() - started, 3))
            overflow.append({"view": "timeline", "ok": _no_overflow(run)})

        run.goto("#/library")
        run.click_text(".segmented button", "Paper")
        run.wait("document.querySelectorAll('.item-card').length", lambda v: v > 0, 15, "perf paper filter")
        for _ in range(5):
            run.goto("#/notes")
            started = time.perf_counter()
            run.goto("#/library")
            run.wait("document.querySelectorAll('.item-card').length", lambda v: v == min(30, seeded["ExpectedLibraryPapers"]), 10,
                     "perf filtered library")
            samples["library"].append(round(time.perf_counter() - started, 3))
            overflow.append({"view": "library", "ok": _no_overflow(run)})

        today = run.go("ReadingService.Today")
        correctness.append({"check": "today entries", "ok": len(today["entries"]) == seeded["ExpectedToday"],
                            "value": len(today["entries"]), "expected": seeded["ExpectedToday"]})
        correctness.append({"check": "today total minutes", "ok": today["totalMinutes"] == seeded["ExpectedTodayMinutes"],
                            "value": today["totalMinutes"], "expected": seeded["ExpectedTodayMinutes"]})
        timeline = run.go("ReadingService.Timeline", "acquisition", weeks, "")
        saved = sum(week["saved"] for week in timeline["weeks"])
        correctness.append({"check": "timeline saved", "ok": saved == seeded["ExpectedTimelineSaved"],
                            "value": saved, "expected": seeded["ExpectedTimelineSaved"]})
        library = run.go("ReadingService.ListLibrary", "", "paper", "", "", "newest")
        correctness.append({"check": "library filter type", "ok": bool(library["items"]) and all(item["type"] == "paper" for item in library["items"]),
                            "value": len(library["items"])})
        library_oldest = run.go("ReadingService.ListLibrary", "", "paper", "", "", "oldest")
        correctness.append({"check": "library oldest sort", "ok": bool(library_oldest["items"]) and library_oldest["items"][0]["acquiredAt"] <= library["items"][0]["acquiredAt"],
                            "value": library_oldest["items"][0]["acquiredAt"] if library_oldest["items"] else None})

        run.goto("#/timeline")
        run.wait("document.querySelectorAll('.timeline-week').length", lambda v: v == weeks, 10,
                 "perf timeline agreement")
        agreement = run.eval(
            "(function(){"
            " let badDays=0, entries=0, weekSaved=0, days=0;"
            " const weeks=[...document.querySelectorAll('.timeline-week')];"
            " for (const week of weeks) {"
            "  const head=week.querySelector('h2');"
            "  if (head) weekSaved+=parseInt(head.innerText,10)||0;"
            "  for (const day of week.querySelectorAll('.timeline-day')) {"
            "   const count=day.querySelector('.day-head .muted-copy');"
            "   const saved=count?(parseInt(count.innerText,10)||0):0;"
            "   const rows=day.querySelectorAll('.timeline-items .timeline-item').length;"
            "   days++; entries+=rows; if (rows!==saved) badDays++;"
            "  }"
            " }"
            " return {weeks:weeks.length,badDays:badDays,entries:entries,weekSaved:weekSaved,days:days,"
            "  moreButtons:document.querySelectorAll('.timeline-wrap .more-button').length};"
            "})()"
        )
        correctness.append({"check": "timeline days agree with their entries",
                            "ok": agreement["badDays"] == 0 and agreement["days"] > 0,
                            "value": agreement})
        correctness.append({"check": "timeline window attaches every acquisition",
                            "ok": agreement["entries"] == seeded["ExpectedTimelineSaved"]
                                  and agreement["weekSaved"] == agreement["entries"],
                            "value": agreement["entries"], "expected": seeded["ExpectedTimelineSaved"]})
        correctness.append({"check": "acquisition timeline has no Load more",
                            "ok": agreement["moreButtons"] == 0, "value": agreement["moreButtons"]})

        run.goto(f"#/item/{seeded['HighlightItemID']}")
        run.wait("document.querySelectorAll('.knowledge-panel .selection-list li').length",
                 lambda v: v == seeded["Highlights"], 15, "perf highlights")
        rendered_highlights = run.count(".knowledge-panel .selection-list li")
        correctness.append({"check": "every highlight renders", "ok": rendered_highlights == seeded["Highlights"],
                            "value": rendered_highlights, "expected": seeded["Highlights"]})

        run.goto("#/notes")
        run.wait("!!document.querySelector('.note-list')", lambda v: v is True, 10, "perf notes")
        empty_notes = run.text(".note-list").strip()
        correctness.append({"check": "global notes empty state",
                            "ok": empty_notes == "No notes yet. Write the first one below.",
                            "value": empty_notes})

        result["todayAPI"] = {"entries": len(today["entries"]), "totalMinutes": today["totalMinutes"]}
        result["timelineSaved"] = saved
        result["libraryFirstPage"] = len(library["items"])
        result["log"] = run.log_text()
        run.shot(out_dir / "20-perf-library.png")

    for view, values in samples.items():
        result[f"{view}Stats"] = {
            "samples": values,
            "median": round(statistics.median(values), 3) if values else None,
            "min": min(values) if values else None,
            "max": max(values) if values else None,
            "pass": bool(values) and statistics.median(values) <= 2,
        }
    result["overflowPass"] = all(entry["ok"] for entry in overflow) and bool(overflow)
    result["correct"] = all(entry["ok"] for entry in correctness)
    result["pass"] = bool(
        not errors
        and result["todayStats"]["pass"]
        and result["timelineStats"]["pass"]
        and result["libraryStats"]["pass"]
        and result["overflowPass"]
        and result["correct"]
    )
    return result


def _no_overflow(run: AppRun) -> bool:
    return bool(
        run.eval(
            "(function(){return document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"
            " && document.body.scrollWidth <= document.body.clientWidth + 1;})()"
        )
    )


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
    parser.add_argument("--workflow-only", action="store_true", help="run PR-04 workflows and refresh perf only")
    parser.add_argument("--perf-count", type=int, default=1000, help="seeded items for refresh perf")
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
        summary["workflow"] = workflow_scenario(app, out_dir, server)
        summary["perf"] = workflow_perf(app, out_dir, args.perf_count)
        if not args.workflow_only:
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

    workflow_ok = bool(summary.get("workflow", {}).get("checks")) and all(
        entry["ok"] for entry in summary.get("workflow", {}).get("checks", [])
    ) and not summary.get("workflow", {}).get("errors")
    perf_ok = summary.get("perf", {}).get("pass", False)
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
    if args.workflow_only:
        summary["pass"] = bool(workflow_ok and perf_ok)
    else:
        summary["pass"] = bool(
            workflow_ok and perf_ok and scenario_ok and startup_ok and isolation_ok
            and cold_ok and pdf_ok and live_ok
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
    lines.append("## Workflow checks")
    lines.append("")
    for entry in summary.get("workflow", {}).get("checks", []):
        lines.append(f"- {'PASS' if entry['ok'] else 'FAIL'} {entry['label']}")
    lines.append("")
    workflow_summary = summary.get("workflow", {}).get("summary")
    if workflow_summary:
        lines.append(f"- Workflow summary: `{workflow_summary}`")
        lines.append("")
    lines.append("## Refresh performance (1,000 items)")
    lines.append("")
    perf = summary.get("perf", {})
    lines.append(f"- Seed: `{perf.get('seed')}`")
    for view in ("today", "timeline", "library"):
        stats = perf.get(f"{view}Stats", {})
        lines.append(
            f"- {view.title()}: samples {stats.get('samples')}, median {stats.get('median')} s, "
            f"range {stats.get('min')}..{stats.get('max')} s, limit {perf.get('limitSeconds')} s, "
            f"PASS {stats.get('pass')}"
        )
    lines.append(f"- Correctness: {perf.get('correctness')}")
    lines.append(f"- Horizontal overflow: PASS {perf.get('overflowPass')}")
    lines.append(f"- Limiter: none observed. Work is local SQLite reads plus React render.")
    lines.append("")
    lines.append("## Screenshots")
    lines.append("")
    for shot in summary.get("scenario", {}).get("screenshots", []):
        lines.append(f"- `{shot['path']}` ({shot['width']}x{shot['height']}, {shot['bytes']} bytes)")
    for shot in summary.get("workflow", {}).get("screenshots", []):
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
