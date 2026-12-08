"""Serve the collected reading corpus as deterministic local fixture pages.

The corpus collector stores normalized full text under `.cache/corpus`. This
module wraps that text in HTML so the real app can capture it through its
production fetch, parse, sanitize, and persistence path. The anomaly routes
stand in for a redirect, a dead link, an access restriction, a page with no
article body, and the recorded prompt-injection blog.

The pages are real corpus content. Only the network location is local, which
keeps final acceptance deterministic and independent of live paywalls.
"""

from __future__ import annotations

import html
import http.server
import json
import threading
import urllib.parse
from pathlib import Path

KIND_VALUES = {
    "Blog": "blog",
    "X Post": "x_post",
    "Tech Report": "tech_report",
    "Paper": "paper",
}


class CorpusError(RuntimeError):
    pass


def _text_lines(text: str) -> list[str]:
    lines: list[str] = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("```"):
            continue
        if line.startswith("#"):
            line = line.lstrip("#").strip()
        elif line.startswith(">"):
            line = line.lstrip("> ").strip()
        elif line.startswith(("- ", "* ")):
            line = line[2:].strip()
        if line:
            lines.append(line)
    return lines


def html_page(title: str, author: str, publisher: str, text: str, language: str = "en") -> bytes:
    lines = _text_lines(text)
    paragraphs = "\n".join(f"<p>{html.escape(line)}</p>" for line in lines)
    document = f"""<!doctype html>
<html lang="{html.escape(language)}">
<head>
<meta charset="utf-8">
<title>{html.escape(title)}</title>
<meta name="author" content="{html.escape(author)}">
<meta property="og:site_name" content="{html.escape(publisher)}">
</head>
<body><article><h1>{html.escape(title)}</h1>
{paragraphs}
</article></body></html>
"""
    return document.encode("utf-8")


class CorpusPack:
    def __init__(self, root: Path, cache: Path | None = None):
        self.root = root.resolve()
        manifest_path = self.root / "corpus" / "manifest.json"
        cache = (cache or self.root / ".cache" / "corpus").resolve()
        if not manifest_path.is_file():
            raise CorpusError(f"missing corpus manifest: {manifest_path}")
        lock_path = cache / "corpus.lock.json"
        if not lock_path.is_file():
            raise CorpusError(
                f"missing corpus lock: {lock_path}; run python3 tools/corpus/collect.py first"
            )
        manifest = json.loads(manifest_path.read_text())
        lock = json.loads(lock_path.read_text())
        records = lock.get("items") or {}
        self.items: list[dict] = []
        for entry in manifest.get("items", []):
            record = records.get(entry["id"])
            if not record or record.get("status") != "fetched":
                raise CorpusError(f"corpus item {entry['id']} has no fetched fixture")
            fixture = cache / record["fixture"]
            if not fixture.is_file():
                raise CorpusError(f"missing fixture for {entry['id']}: {fixture}")
            text = fixture.read_text()
            self.items.append(
                {
                    "id": entry["id"],
                    "kind": entry["kind"],
                    "type": KIND_VALUES[entry["kind"]],
                    "title": entry["title"],
                    "author": entry["source"].get("author", ""),
                    "publisher": entry["source"].get("publisher", ""),
                    "url": entry["url"],
                    "cluster": entry["topicCluster"],
                    "text": text,
                    "chars": len(text),
                    "normalizedBytes": record.get("contentChars", 0),
                    "expectedRelations": entry.get("expectedRelations", []),
                }
            )
        if len(self.items) != 20:
            raise CorpusError(f"expected 20 fetched items, found {len(self.items)}")
        kinds = {kind: sum(1 for item in self.items if item["kind"] == kind) for kind in KIND_VALUES}
        if set(kinds.values()) != {5}:
            raise CorpusError(f"expected five items per kind, found {kinds}")
        self.by_id = {item["id"]: item for item in self.items}
        case_path = cache / "cases" / "case-prompt-injection-ncsc.md"
        if not case_path.is_file():
            raise CorpusError(
                f"missing prompt-injection case fixture: {case_path}; "
                "run python3 tools/corpus/collect.py first"
            )
        self.injection = {
            "id": "case-prompt-injection-ncsc",
            "title": "Prompt injection is not SQL injection (it may be worse)",
            "author": "Dave Chismon",
            "publisher": "National Cyber Security Centre",
            "text": case_path.read_text(),
            "type": "blog",
        }
        self.manifest = manifest
        self.lock = lock


class CorpusServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(self, pack: CorpusPack):
        self.pack = pack
        handler = self._handler(pack)
        super().__init__(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base(self) -> str:
        return f"http://127.0.0.1:{self.server_address[1]}"

    def item_url(self, item_id: str) -> str:
        return f"{self.base}/item/{urllib.parse.quote(item_id)}"

    def case_url(self, name: str) -> str:
        return f"{self.base}/case/{name}"

    def duplicate_target(self) -> str:
        return self.item_url("blog-ink-local-first")

    @staticmethod
    def _handler(pack: CorpusPack):
        class Handler(http.server.BaseHTTPRequestHandler):
            def _send(self, status: int, body: bytes, content_type: str = "text/html; charset=utf-8"):
                self.send_response(status)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):  # noqa: N802 - BaseHTTPRequestHandler API
                path = urllib.parse.urlsplit(self.path).path
                if path.startswith("/item/"):
                    item_id = urllib.parse.unquote(path[len("/item/"):])
                    item = pack.by_id.get(item_id)
                    if item is None:
                        self._send(404, b"<html><body>not found</body></html>")
                        return
                    body = html_page(
                        item["title"], item["author"], item["publisher"], item["text"]
                    )
                    self._send(200, body)
                    return
                if path == "/case/duplicate":
                    self.send_response(302)
                    self.send_header("Location", "/item/blog-ink-local-first")
                    self.end_headers()
                    return
                if path == "/case/dead":
                    self._send(404, b"<html><body>This post was deleted.</body></html>")
                    return
                if path == "/case/restricted":
                    self._send(
                        403,
                        b"<html><body><h1>Access denied</h1>"
                        b"<p>Several features on this page require Premium Access.</p></body></html>",
                    )
                    return
                if path == "/case/missing":
                    self._send(
                        200,
                        b"<html><body><h1>Example Domain</h1>"
                        b"<p>This domain is for examples. It has no article body.</p></body></html>",
                    )
                    return
                if path == "/case/injection":
                    case = pack.injection
                    body = html_page(case["title"], case["author"], case["publisher"], case["text"])
                    self._send(200, body)
                    return
                self._send(404, b"<html><body>not found</body></html>")

            def log_message(self, *_args):
                return

        return Handler

    def close(self) -> None:
        self.shutdown()
        self.server_close()


def minimal_pdf(lines: int = 40) -> bytes:
    """Return a one-page PDF with readable text, used when no PDF fixture exists."""
    words = (
        "A local reader keeps the source text available for careful reading. "
        "Every citation points at the exact slice that supports it. "
        "The PDF engine extracts text without rendering the page. "
    )
    content_lines = [words.strip()] * lines
    operations = ["BT", "/F1 11 Tf", "50 750 Td", "14 TL"]
    for line in content_lines:
        escaped = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        operations.append(f"({escaped}) Tj T*")
    operations.append("ET")
    stream = "\n".join(operations).encode("latin-1")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for index, body in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{index} 0 obj\n".encode())
        pdf.extend(body)
        pdf.extend(b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(f"xref\n0 {len(objects) + 1}\n".encode())
    pdf.extend(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        pdf.extend(f"{offset:010d} 00000 n \n".encode())
    pdf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return bytes(pdf)
