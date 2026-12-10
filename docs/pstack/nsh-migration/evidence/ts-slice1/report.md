# Pure TypeScript slice 1 evidence

## Goal

Prove capture, immutable versions, Reader blocks, saved selections, matching Agent citations, and reopen persistence with no application Rust, Go, MyGo, React WebView, or Node sidecar.

## Implementation

The production API is TypeScript in `nsh/src/core` and `nsh/src/api/reader-core.ts`. `nsh/nsh.json` has no crate dependency and `nsh.lock` has an empty package list. Durable state uses copy-on-write JSON generations and content-addressed blobs. Legacy SQLite is handled only by the offline converter.

## Verified results

- Vendor generator: 7 tests PASS and `prepare_ts_vendors.py --check` PASS.
- Pure TS core: 12 tests PASS.
- Pure TS service: 6 tests PASS, including the required `readingCommand(open)` transition.
- Offline converter: 6 tests PASS. A parent rerun produced byte-identical Notes output.
- Offline compatibility: all 9 preserved libraries validate and open through the real TypeScript store. This includes failed versions with empty hashes and a non-anchor content NoteLink. Parent log: `.scratch/nsh-migration/logs/ts-parent-nine-validation-clean.log`.
- Python driver, comparator, offline converter, and vendor suites: 70 tests PASS. Log: `.scratch/nsh-migration/logs/ts-slice1-final-python.log`.
- Real macOS Slice 1: 5/5 journeys PASS: pointer selection, keyboard cross-block selection, citation highlight/reveal, dialog focus, and responsive accessibility. Logs are `.scratch/nsh-migration/logs/ts-macos-{pointer-3,keyboard-1,citation-1,dialog-1,layout-1}.log`.
- Packaged JSON mode: 7/7 rows PASS for launch, generation integrity, immutable capture, Reader blocks, selection, matching citation, and reopen, at the final code head. Evidence: `.scratch/nsh-migration/runs/ts-packaged/ts-slice1-final-4`. Log: `.scratch/nsh-migration/logs/ts-final-packaged-cycle-4.log`.
- Packaged artifact: `.scratch/nsh-migration/runs/ts-slice1-final-package/Max Reader.app`, 56,005,392 bytes (53.41 MiB), strict codesign PASS.
- Core corrections: 14 new tests cover dangling and corrupt pointers, recoverable and unrecoverable generations, retention, single-flight open, validator strictness, redirect cap, body timeout, and oversize rejection. Parent logs: `ts-core-fix-parent-*.log`.
- Repository checks: Go vet, Go test, frontend typecheck, 62 frontend tests, 73 Python tests, `nsh check`, and `git diff --check` all pass at this head.
- Independent reviews: two first-round reviews returned ISSUES, a correction round fixed every accepted finding, and a fresh final review returned PASS. Records are in `docs/pstack/nsh-migration/review/`.

## Explicit limits

- `fs/promises` exposes no fsync. Commits are rename-only, `OpenReport.durability` says `"rename-only"`, and the app makes no power-loss durability claim. Recovery keeps the current and previous generations.
- Every commit rewrites the complete state. The measured fixture costs were 35 to 39 ms for the 1.7 MB perf library and 153 ms for the 6.6 MB corpus library. Large-library incremental storage is an open gate.
- Live fetch redirect behavior is only proven against typed fake responses, because the headless host has no network stack. The packaged capture path uses the real loopback URL and passes.
- The stored-selection row uses a real pointer drag in the packaged app. Physical Cmd+A and a plain click did not produce a native selection there, so keyboard selection is proven in the NSH real-macOS test suite, not by the packaged driver.


## Review and remaining work

The first packaged implementation used an isolated app copy with a unique ID, display name, `LSEnvironment`, and only the two scratch storage roots added to its capability file. The source package and production manifest are unchanged. The final launch proof uses a same-HOME alternate data directory and succeeds with `environmentOverrideProven=true`.

The remaining APIs explicitly fail closed with `not_implemented`: reading commands other than `open`, Today mutations and snapshots, Timeline, Insights, and Notes. They are the next verifiable unit. The older `App.test.tsx` native-module stand-ins have not been migrated to the TS service, so the full legacy headless suite is not claimed as passing. Real macOS and packaged behavior above are the acceptance evidence for this slice.

No legacy runtime is deleted. No real user database is used.
