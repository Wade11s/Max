#!/usr/bin/env python3
from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ARTICLE = b"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>NSH slice one fixture</title></head>
<body><main><article>
<h1>NSH slice one fixture</h1>
<p>ALPHA marker \xf0\x9f\x99\x82 beta \xe4\xb8\xad\xe6\x96\x87 gamma delta citation target OMEGA.</p>
<p>Second paragraph stays plain for pointer and keyboard selection. Its additional words make this a complete article fixture rather than a fragment, so extraction can exercise the normal quality gate while every sentence remains original generated test content.</p>
</article></main></body></html>
"""


class Handler(BaseHTTPRequestHandler):
    pdf_path: Path | None = None

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler name
        path = urlsplit(self.path).path
        if path == "/article" or (path.startswith("/article-") and path[9:].isdigit()):
            case = path[9:] if path != "/article" else parse_qs(urlsplit(self.path).query).get("case", [None])[0]
            body = ARTICLE if case is None else ARTICLE.replace(
                b"NSH slice one fixture", f"NSH slice one fixture case {case}".encode()
            )
            content_type = "text/html; charset=utf-8"
        elif path == "/fixture.pdf" and self.pdf_path:
            body, content_type = self.pdf_path.read_bytes(), "application/pdf"
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        return


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8934)
    parser.add_argument("--pdf", type=Path)
    args = parser.parse_args()
    Handler.pdf_path = args.pdf
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"http://127.0.0.1:{server.server_port}/article", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
