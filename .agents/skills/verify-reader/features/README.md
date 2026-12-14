# Reader verification map

This directory is the maintained source for proving user-facing behavior of the Max personal reader. Read this index before driving the app, then open the matching feature file. The app is the native NSH macOS app (`nsh/App.tsx`, `nsh/src/shell.tsx`). There is no browser URL and no automation socket. Verification runs through the NSH test suites and the packaged drivers under `tools/verify/`.

## Baseline preconditions

- Work from the repository root. `nsh`, `bun`, `python3`, and `git` are on `PATH`.
- Fast path, headless suite from an isolated store per test file:

  ```sh
  tools/verify/run_nsh_tests.sh
  tools/verify/run_nsh_tests.sh --only App.agent
  ```

- Real macOS host journeys:

  ```sh
  tools/verify/run_nsh_tests.sh --target macos
  ```

- Packaged path. Package once, then run the slice 1 cycle (see the skill file for the full command). The cycle clones the bundle into a scratch `HOME` under `.scratch/nsh-migration/runs/` and proves the exact `MAX_READER_DATA_DIR` from the launched process.
- One packaged run at a time per driver run directory. Clean up with the driver's own `cleanup` command. Never kill by process name and never point a driver at real user data.
- The packaged drivers need `agent-desktop` with Accessibility and Screen Recording permission. `nsh_slice1.py cycle` reports `BLOCKED` when those permissions are not ready.

## Driving conventions

- One feature per fresh run or test file. `run_nsh_tests.sh` already isolates each file in its own scratch `HOME`.
- Run the command named in the feature file. Do not substitute a different entry point and call the feature covered.
- Fixture URLs are local and fixed by the driver that starts the server. `run_nsh_tests.sh` serves `tools/verify/slice1_fixture_server.py` on `127.0.0.1:8934`. Corpus acceptance serves its own pack. Never reuse a URL from one run as proof in another.
- Use `testID` values and accessibility names as handles. Coordinates are a last resort and belong to the one measured drag in `nsh_slice1.py`.
- Label the evidence honestly. `FakeTransport` tests prove app behavior with a test double. Only the live drivers prove a real provider ran.

## Proof and skip reporting

- Proof requires the user action and the resulting state, in the UI or in the generation store.
- Packaged slice 1 evidence lands in `<runDir>/evidence/slice1/evidence.json` and `report.md`. Revalidate after cleanup with the driver's `evidence` command and require `ok: true`.
- Acceptance runs write `results.tsv` and per-gate logs under `.scratch/nsh-migration/runs/acceptance/<stamp>/`.
- A skipped or `BLOCKED` entry point is reported as skipped. The feature files say which paths a driver covers and which need a manual pass.
- A failure caused by missing seed or fixture data is a real failure. Put the reason in the feature file's Gotchas and do not weaken the check.

## Feature entry contract

Each feature file starts with an H1 and one paragraph, then uses exactly these four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it` starts with `Preconditions:` and pairs user actions with exact commands, handles, and observable results.
4. `Gotchas` lists traps that can waste or invalidate a run.

## Features

- [Capture and Inbox](./capture-inbox.md) covers the capture dialog, extraction outcomes, duplicate canonical URLs, and the native PDF picker.
- [Reader controls](./reader-controls.md) covers opening, progress, finishing, reopening, shortlisting, planning, archiving, and undo paths in the test suites.
- [Today queue](./today-queue.md) covers Continue and Shortlist sources, manual order, hide and restore, recommendations, and the stale threshold.
- [Library views](./library-views.md) covers filters, the bounded list, and saved view save, apply, pin, and delete on the real macOS host.
- [Notes and selections](./notes-selections.md) covers pointer and keyboard selection, passages, Agent citations, and notes create, link, and edit.
- [Corpus acceptance](./corpus-acceptance.md) covers the 20-item corpus imported twice, the anomaly paths, and the split-out visual, PDF, motion, and live Agent gates.
- [Agent Summary and Chat](./agent-summary-chat.md) covers provider disclosure, stored Summary and Chat with exact citations, cancellation, fail-closed adapters, and restart reconciliation.
- [Relations and Agent Tags](./relations-tags.md) covers directed evidence-backed relations, Pin and Dismiss, recommendations, Agent Tag operations, and confirmed deletion, headless and live.

## Full acceptance

`tools/verify/acceptance.sh` is the deep pass. It runs both test suites, the Python suites, vendor and offline migration checks, corpus acceptance, packaging and codesign, the packaged 7 rows, packaged visuals, motion, the PDF picker, and packaged performance. Run it when a change touches capture, the store, visuals, motion, or Agent live paths. The recorded result of the last full run is in `docs/pstack/nsh-migration/evidence/acceptance.md`, with current evidence under `docs/pstack/nsh-migration/evidence/`.
