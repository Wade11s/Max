# Saved views/settings and Agent review record

Independent reviewer: Rex `c5e83d`, using `open-code-review-delegate` with manual fallback because Git/OCR cannot read the main repository config (`EPERM`). The reviewer read 34 scoped files and reran focused suites. Final verdict: **PASS**, no blocking findings.

## Findings corrected

1. Packaged Agent launch used ungranted `process.env.HOME`; replaced with granted `os.homedir()` while retaining explicit verification overrides.
2. `agentBusy` could remain set after switching items; all exit paths now clear it.
3. `review.stale_days` was converted but not applied; Today now validates 1–365 and falls back to 30.
4. Library truncation at 30 items remains an explicit deferred pagination gap.
5. Legacy elapsed `first_result_ms` was converted as zero; it now maps to `startedAtMs + first_result_ms` when positive.
6. fx used the live data directory or `/tmp`; it now uses a validated per-task attempt directory.
7. An orphaned saved-view Tag rendered as “All tags”; it now renders an explicit unavailable value.
8. Malformed fx task ids could reach recursive cleanup; ids are validated before path construction and creation failure never deletes.
9. Agent streamed text/errors could carry across items; selection now clears and reloads Agent state, including the explicit Reader-open path.
10. fx child cwd differed from the ACP session cwd; both now use the attempt directory.
11. Interrupted attempt directories could survive a crash; reconciliation cleans them best-effort.
12. Chat idempotency-key ownership is documented: callers include question and selection coordinates.

## Final evidence

- `nsh check`: pass.
- Agent suites: 62 passed.
- Core/API suites: 76 passed.
- Headless App: 14 passed, original two BLOCKED skips retained.
- Agent UI: 4 passed.
- Tags/Relations headless: 3 passed.
- Real macOS: original 12/12, saved views 1/1, Tags/Relations 3/3.
- Python migration/vendor/verification/comparator: 74 passed; vendor check 10 files.
- Nine preserved libraries: 9/9 validate and open; first-result and settings counts match SQLite.
- Real packaged Pi Summary/Chat and restart: passed on isolated scratch; citation screenshot and store validation recorded.
- Real packaged fx Summary/Chat: passed with citations.
- Real packaged Pi/fx cancellation: cancelled, user turn only, no result, no active process, empty attempt cleanup.
- Current JSON packaged driver: 7/7 PASS at `runs/ts-packaged/ts-agent-final-4`.
- Go vet/test, frontend typecheck and 62 frontend tests: pass.

## Excluded evidence

The copied-bundle run that inherited the default HOME is rejected and documented in `agent-live-launch-isolation.md`. It is not counted toward any acceptance row. No default-store content was used for the final evidence.

## Remaining non-blocking work

Library pagination, packaged UI cancellation, packaged Relations discovery, native PDF picker, complete corpus/anomaly acceptance, final accessibility/theme/performance evidence, and legacy deletion remain open.
