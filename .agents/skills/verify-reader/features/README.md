# Reader verification map

This directory is the maintained source for proving user-facing behavior of the Max personal reader. Read this index before driving the app, then open the matching feature file. The app is a macOS MyGo desktop app, so the harness is the MyGo automation socket, not a browser URL.

## Baseline preconditions

- Work from the repository root.
- On a fresh checkout, run `bun install --frozen-lockfile` once.
- Build once with `python3 tools/verify/reader_verify.py build`. The frontend build is part of it.
- Start one disposable run:

  ```sh
  RUN_ID=verify-$(date +%H%M%S)-$RANDOM
  RUN_DIR=$(python3 tools/verify/reader_verify.py launch --run-id "$RUN_ID" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runDir"])')
  ```

- The run uses `<runDir>/data` as an empty data directory and `<runDir>/automation.sock` as the automation socket.
- `python3 tools/verify/reader_verify.py doctor --run-dir "$RUN_DIR"` reports `ok: true`.
- One app instance at a time. Cleanup the previous run before launching another.
- Never drive a run that launch did not create. Never kill by process name.

## Driving conventions

- One feature per fresh run. The driver refuses a run whose `content_items` table is not empty.
- Run the feature's `drive` command from its file. Do not substitute a different entry point and call the feature covered.
- The driver starts a local fixture server on `127.0.0.1` for each drive. Its base URL changes every run, so never hard-code a fixture URL in a new check.
- Use `data-action`, `data-item-id`, `data-block-id`, `aria-label`, and visible button text as handles. CSS position and tab order are not stable handles.
- Treat commands and selectors as literal. Read the feature file before adding a step.
- After a failed drive, run `cleanup` before the next attempt so no app, socket, or data directory is stranded.

## Proof and skip reporting

- Proof requires the user action and the resulting state. A screenshot of the end state alone does not show what changed.
- Every drive records screenshots, checks, and read-only SQLite facts in `<runDir>/evidence/<feature>/evidence.json` and `report.md`.
- `python3 tools/verify/reader_verify.py evidence --run-dir "$RUN_DIR"` must return `ok: true` after cleanup. Evidence survives cleanup by design.
- A skipped entry point is reported as skipped. The feature files say which paths the scripted journey covers and which need a manual pass.
- A failure caused by missing seed or fixture data is a real failure. Put the reason in the feature file's Gotchas and do not weaken the check.

## Feature entry contract

Each feature file starts with an H1 and one paragraph, then uses exactly these four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with reader_verify.py` starts with `Preconditions:` and pairs user actions with exact commands, handles, and observable results.
4. `Gotchas` lists traps that can waste or invalidate a run.

## Features

- [Capture and Inbox](./capture-inbox.md) covers the capture dialog, extraction outcomes, and duplicate canonical URLs.
- [Reader controls](./reader-controls.md) covers opening, progress, finishing, reopening, archiving, and undo.
- [Today queue](./today-queue.md) covers Continue and Shortlist sources, manual order, hide and restore, and the weekly review.
- [Library views](./library-views.md) covers filters, saved views, pinning, applying, and deleting a view.
- [Notes and selections](./notes-selections.md) covers notes, passages, highlights, notes from a selection, and source links.
- [Corpus acceptance](./corpus-acceptance.md) covers the packaged app's empty first launch, the 20-item corpus imported twice, six anomaly paths, reading history, Today without an Agent, Timeline counts, human Tag provenance, PDFium, a corpus Relation, themes, keyboard flows, and mixed-language text.
- [Agent Summary and Chat](./agent-summary-chat.md) covers provider disclosure, Chinese Summary and Chat with citations, regeneration, cancellation, fail-closed Agent defaults, and restart recovery.
- [Relations and Agent Tags](./relations-tags.md) covers directed evidence-backed relations, Pin and Dismiss, later versions, recommendation separation, Agent Tag create/assign/merge, merge Undo, confirmed deletion, and the 1,000-assignment merge budget.

## Deeper coverage

`scripts/reader-e2e/drive.py` still owns the long scenario and restart proofs. It covers tags, tag merges, relations, the acquisition and completion timelines, daily plan recovery, seeded 1,000-item performance, PDF extraction, and restart persistence. Run it after the feature map pass when a change touches those paths.

```sh
python3 scripts/reader-e2e/drive.py --app build/reader-e2e --out /tmp/reader-e2e-workflow --workflow-only --perf-count 1000
```
