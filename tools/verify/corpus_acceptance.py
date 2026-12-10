"""Corpus acceptance for the native NSH reader.

Starts the corpus fixture pack and server from
``tools/verify/corpus_fixtures.py``, then drives the real
ReaderService through Bun (``tools/verify/corpus_acceptance.ts``)
with the real fetch path. The TypeScript driver imports all twenty
corpus items twice, proves their reading state survives, converges a
redirect duplicate, exercises the dead, restricted, missing-body,
and fetch-failure paths as failed items with no knowledge text,
checks the long NIST item keeps over 100000 characters, and proves
the prompt-injection text is stored and quoted as data.

Writes a JSON report and a short evidence page:

    python3 tools/verify/corpus_acceptance.py

The corpus cache is resolved from ``--cache``, then
``MAX_CORPUS_CACHE``, then ``.cache/corpus`` in this checkout, then
the main checkout cache when this checkout is a linked worktree.
Run ``python3 tools/corpus/collect.py`` first on a clean checkout.
"""

from __future__ import annotations

import argparse
import json
import re
import os
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools" / "verify"))

from corpus_fixtures import CorpusPack, CorpusServer  # noqa: E402

EVIDENCE_DIR = ROOT / "docs" / "pstack" / "nsh-migration" / "evidence"
COMMAND = "python3 tools/verify/corpus_acceptance.py"


def resolve_cache(explicit: Path | None) -> Path:
    candidates: list[Path] = []
    if explicit is not None:
        candidates.append(explicit)
    env = os.environ.get("MAX_CORPUS_CACHE")
    if env:
        candidates.append(Path(env))
    candidates.append(ROOT / ".cache" / "corpus")
    candidates.append(ROOT.parent.parent / ".cache" / "corpus")
    for candidate in candidates:
        if (candidate / "corpus.lock.json").is_file():
            return candidate.resolve()
    raise SystemExit(
        "corpus cache not found; searched "
        + ", ".join(str(c) for c in candidates)
        + "; run python3 tools/corpus/collect.py first"
    )


def closed_port_url() -> str:
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return f"http://127.0.0.1:{port}/unreachable"


def _rel(path: Path) -> str:
    try:
        return str(path.relative_to(ROOT))
    except ValueError:
        return str(path)


ID_PATTERN = re.compile(r"\b(ci|cv|tb|ps|hl|nt|nr|nl|tg|ta|rl|rc|rd|tk|sm|cm|cc|sv|ev)_[a-z0-9]{20,}\b")


def stable_ids(value):
    """Generated IDs differ on every run; the committed evidence must not."""
    if isinstance(value, str):
        return ID_PATTERN.sub(r"\1_<id>", value)
    if isinstance(value, list):
        return [stable_ids(item) for item in value]
    if isinstance(value, dict):
        return {key: stable_ids(item) for key, item in value.items()}
    return value


def write_evidence(report: dict, report_path: Path, evidence_path: Path) -> str:
    lines = [
        "# Corpus acceptance (NSH migration)",
        "",
        "Real ReaderService, real fetch path, local corpus fixture server.",
        "Twenty items imported twice without duplicates; dead, restricted,",
        "missing-body and fetch-failure captures leave failed items with no",
        "knowledge text; the long NIST item keeps over 100000 characters;",
        "the prompt-injection page stores and quotes its text as data.",
        "",
        "## Command",
        "",
        "```sh",
        COMMAND,
        "```",
        "",
        "## Output",
        "",
        "```text",
    ]
    for entry in report["checks"]:
        status = "PASS" if entry["ok"] else "FAIL"
        detail = f" {entry['detail']}" if entry.get("detail") else ""
        lines.append(f"{status} {entry['name']}{detail}")
    facts = report["facts"]
    lines.append(
        f"corpus_acceptance: {facts['passed']}/{facts['total']} checks passed"
    )
    lines += [
        "```",
        "",
        f"Result: {'PASS' if report['ok'] else 'FAIL'} "
        f"({facts['passed']} passed, {facts['failed']} failed).",
        f"JSON report: `{_rel(report_path)}`.",
        "",
    ]
    text = "\n".join(lines)
    evidence_path.write_text(text)
    return text


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=None)
    parser.add_argument(
        "--report",
        type=Path,
        default=EVIDENCE_DIR / "corpus-report.json",
    )
    parser.add_argument(
        "--evidence",
        type=Path,
        default=EVIDENCE_DIR / "corpus.md",
    )
    args = parser.parse_args()

    bun = shutil.which("bun")
    if bun is None:
        print("error: bun not found on PATH", file=sys.stderr)
        return 1

    cache = resolve_cache(args.cache)
    pack = CorpusPack(ROOT, cache)
    server = CorpusServer(pack)
    data_dir = Path(tempfile.mkdtemp(prefix="max-corpus-acceptance-"))
    tmp_report = data_dir / "report.json"
    job = {
        "dataDir": str(data_dir / "data"),
        "items": [
            {
                "id": item["id"],
                "url": server.item_url(item["id"]),
                "contentType": item["type"],
            }
            for item in pack.items
        ],
        "duplicateUrl": server.case_url("duplicate"),
        "deadUrl": server.case_url("dead"),
        "restrictedUrl": server.case_url("restricted"),
        "missingUrl": server.case_url("missing"),
        "injectionUrl": server.case_url("injection"),
        "fetchFailureUrl": closed_port_url(),
        "nistItemId": "report-nist-ai-600-1",
        "firstItemId": pack.items[0]["id"],
    }
    job_path = data_dir / "job.json"
    job_path.write_text(json.dumps(job))
    try:
        proc = subprocess.run(
            [bun, "run", str(ROOT / "tools/verify/corpus_acceptance.ts"),
             str(job_path), str(tmp_report)],
            cwd=ROOT,
            capture_output=True,
            text=True,
            timeout=900,
        )
    finally:
        server.close()
    output = proc.stdout.strip()
    if output:
        print(output)
    if proc.stderr.strip():
        print(proc.stderr.strip()[-2000:], file=sys.stderr)

    if proc.returncode != 0 or not tmp_report.is_file():
        print("corpus_acceptance: driver failed", file=sys.stderr)
        shutil.rmtree(data_dir, ignore_errors=True)
        return 1

    report = stable_ids(json.loads(tmp_report.read_text()))
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    text = write_evidence(report, args.report, args.evidence)
    print(f"evidence: {_rel(args.evidence)}")
    print(f"json report: {_rel(args.report)}")
    shutil.rmtree(data_dir, ignore_errors=True)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
