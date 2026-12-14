# NSH migration baseline

Goal: migrate Max from Go plus MyGo plus React WebView to native NSH while preserving product behavior, data reliability, and visual language. This folder holds the auditable baseline at commit 2a3d31085c861cfb46695d2176994626cdccb66d, plus the plan inputs that the baseline evidence supports. It adds no product code.

Verdict: ISSUES. The legacy app passes its repository checks and most real-app journeys at this commit. Three baseline gaps stay open: the fx Summary and Chat journey fails deterministically before any task runs, the older scripts/reader-e2e workflow scenario fails, and performance numbers collected under load are inconclusive for cross-implementation comparison. Details in baseline-report.md.

## Files

- baseline-report.md: identity, exact commands, journey results, failures, performance with limiter evidence, package and memory facts, screenshot and accessibility evidence, corpus provenance.
- matrix.md: behavior equivalence matrix. Every row is measured, failed at baseline, or explicitly unmeasured with a reason.
- migration-plan-inputs.md: evidence-based order and gates for the NSH phases. It uses only this baseline plus the requirements, architecture, and DESIGN.md already in the repo.
- scripts/run-checks.sh: repository checks composed from the commands that produced the logs.
- scripts/preserve-journey.sh: launch, doctor, drive, preserve DB, cleanup, evidence for one feature. This script ran the preserved-DB journeys.
- scripts/preserve-db.py: consistent DB copy via the SQLite backup API, blob copy, SHA-256 manifest.
- scripts/dump-sqlite.py: read-only normalized full-database dump (schema, sorted rows, counts, integrity).

## Where raw evidence lives

Raw logs, run evidence, screenshots, preserved databases, and normalized dumps stay out of git, under .scratch/nsh-migration/baseline/ in this worktree:

- logs/: numbered logs 01 to 62 with exit codes.
- runs/: copied evidence folders per run id.
- dbs/: preserved reader.db copies with blobs/, preserve-manifest.json, and normalized/ dumps.

License guard: raw corpus text, preserved DB copies that contain it, and original PDFs are never committed. The corpus manifest marks 13 items not-allowed and 1 unclear for redistribution. Committed files here carry only scripts, counts, hashes, names, and summaries. No screenshot is committed.

## Reproduce

```sh
bun install --frozen-lockfile
python3 tools/verify/reader_verify.py build
python3 tools/verify/reader_verify.py package
# one journey, preserving its DB before cleanup:
./docs/pstack/nsh-migration/baseline/scripts/preserve-journey.sh capture-inbox bl-repro 99-bl-repro
# corpus acceptance needs the collected cache; see baseline-report.md for the
# --corpus-cache argument and the read-only copy step.
```

Performance reruns need an idle machine. Record uptime before and after, use at least 5 samples, and label any run made under concurrent builds inconclusive.
