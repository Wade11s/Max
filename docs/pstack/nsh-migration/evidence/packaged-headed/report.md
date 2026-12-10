# Packaged headed verification

## Goal

Verify the real packaged capture, immutable version, Reader blocks, saved selection, matching Agent citation, and reopen behavior with the operator-approved desktop interaction policy.

## Result

The final run passed all seven rows:

```text
PASS Launch in scratch HOME at exact MAX_READER_DATA_DIR
PASS Schema 5 database opens read-only, integrity and foreign keys clean
PASS Capture finalizes one immutable version
PASS Reader blocks cover the version without overlap
PASS One saved selection stores its rune range and quote
PASS One citation resolves to the same rune range as the selection
PASS Close and reopen render the same facts from SQLite
```

Evidence root: `.scratch/nsh-migration/runs/headed-package/slice2-review-fix-2`. The run includes launch and reopen screenshots, a citation screenshot, AX snapshots, redacted SQLite facts, process identity, and successful cleanup. The app was the locally built Slice 2 comparison package. This verification does not select a production mode.

## Driver behavior

- `MAX_NSH_VERIFY_HEADED=1` permits physical input only for operations that pass `headed=True`. AX clicks, text insertion, snapshots, and reads remain semantic operations.
- The driver creates an isolated app copy for each run. Only the copy receives a unique bundle ID, display name, and `LSEnvironment`, followed by ad-hoc signing. The source package and its executable are unchanged.
- `/usr/bin/open -n` opens the isolated copy by its exact path. This prevents LaunchServices from opening an older package with the same bundle ID.
- The launch row accepts process environment, open-file, or a measured environment-override proof. For the last form, an auxiliary app launch uses the same `HOME` and a different `MAX_READER_DATA_DIR`. A database at the alternate path proves that the override, not only `HOME`, selects storage. Both recorded processes have `environmentOverrideProven=true`.
- The UI driver uses AX identifiers and role selectors. It computes the Reader drag start from the actual scroll-area bounds and centered content width. A screenshot proved that the first drag succeeded before an AX-only toolbar wait was corrected.
- Every UI row is recorded immediately after its measured action. Missing actions remain `BLOCKED`.

The driver has 35 tests. The driver and comparator suites have 53 tests together. Final helper log: `.scratch/nsh-migration/logs/review-final-python.log`. Independent review found evidence weakening and crash paths. The final code replaces the weak proof, maps subprocess failures to cleanup-safe errors, unifies bounded AX polling, validates bounds, and adds regression coverage. A fresh reviewer returned PASS with no MUST KILL flags. Low-risk follow-up work is tracked in todo item 52: finite bounds, narrow-window drag guards, post-PID database-error cleanup, shared capture polling, and more drive-failure unit tests.
