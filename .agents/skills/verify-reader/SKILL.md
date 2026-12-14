---
name: verify-reader
description: Drive and prove behavior of the Max personal reader, the native NSH macOS app. Use when a change touches capture, reading controls, Today, Library views, notes, selections, Agent Summary and Chat, relations, tags, visuals, motion, or the PDF picker, or when a reader instance needs a launch, health check, packaged journey, screenshot evidence, or cleanup.
---

# Verify the personal reader (NSH)

Goal: prove the current native NSH app, not the deleted MyGo/React/Go app. Smallest change that meets it: this skill names only drivers and paths that exist today.

The app is a native NSH macOS app. `nsh/App.tsx` mounts a 1440x900 `Max Reader` window over `Shell` in `nsh/src/shell.tsx`. The store is the JSON generation store under the data directory (`current.json` pointing at `generations/<generation>/state.json`, with blobs below `blobs/sha256/`). The data directory defaults to `${homeDir}/Library/Application Support/Max Reader` (`nsh/nsh.json`) and can be pointed elsewhere with `MAX_READER_DATA_DIR`.

There is no MyGo automation socket and no app-ready DOM gate. Do not resurrect the deleted MyGo driver. The old files under `evidence/` in this skill directory are MyGo-era records. Preserve them unchanged and do not cite them as current proof.

Run commands from the repository root unless a command says `cd nsh`. Prerequisites on `PATH`: `nsh`, `bun`, `python3`, and `git`. The packaged drivers also need `agent-desktop` with Accessibility and Screen Recording permission granted. The motion audit also needs `swiftc`, `numpy`, and Pillow. Live Agent drivers need a signed-in `pi` or `fx`.

## Drivers

| Command | Use |
| --- | --- |
| `cd nsh && nsh check` | type and project check |
| `cd nsh && nsh build` | build the NSH app |
| `cd nsh && nsh package --target macos --out <dir>` | package `Max Reader.app` into `<dir>` |
| `tools/verify/run_nsh_tests.sh` | headless NSH suite, one isolated store per test file |
| `tools/verify/run_nsh_tests.sh --target macos` | real macOS host journeys in `nsh/.macos/` |
| `python3 tools/verify/nsh_slice1.py cycle ...` | packaged launch, capture, selection, citation, reopen, evidence, cleanup (7 rows) |
| `tools/verify/acceptance.sh [--skip-perf] [--app <path>]` | every acceptance gate in one rerunnable run |
| `python3 tools/verify/packaged_visual.py --app <path>` | packaged light/dark, narrow, keyboard, long-title screenshots |
| `python3 tools/verify/motion_audit.py` | reduced-motion trace and frame audit on real macOS |
| `python3 tools/verify/pdf_picker_live.py --app <path>` | real NSOpenPanel PDF import in the packaged app |
| `python3 tools/verify/corpus_acceptance.py` | 20-item corpus twice plus anomaly paths through ReaderService |
| `python3 tools/verify/perf_packaged.py --app <path> --samples 3 --out <path>` | packaged cold launch, RSS, and long-library page |
| `python3 tools/verify/packaged_agent_live.py --app <path> [--agent pi\|fx] [--mode discover\|cancel]` | one live Find connections task, or a live Chat send then cancel |
| `tools/verify/agent_discovery_live.sh <pi\|fx> [provider/model]` | live discovery through the packaged `Agent.live-entry.tsx` bundle |

`run_nsh_tests.sh --only <filter>` narrows the suite by filename. It starts the fixture server `tools/verify/slice1_fixture_server.py` on `127.0.0.1:8934`, serializes suites across worktrees with a port lock, and gives every test file a fresh scratch `HOME` whose `MAX_READER_DATA_DIR` is its granted data directory. Logs land under `.scratch/nsh-migration/runs/nsh-tests/<stamp>-<target>/`. Exit `1` means a test file failed, `2` means a bad argument, `3` means the fixture server or lock blocked the run.

`acceptance.sh` runs `nsh check`, `nsh build`, both test suites, the Python suites (`tools/corpus/test_collect.py`, the `tools/migration/test_*.py` files, and `tools/verify/test_nsh_slice1.py`), the vendor check, the offline migration proof, corpus acceptance, packaging, strict codesign, the packaged 7 rows with evidence and cleanup, packaged visuals, the motion audit, the native PDF picker, and packaged performance unless `--skip-perf` is given. Every step logs under `.scratch/nsh-migration/runs/acceptance/<stamp>/` with a `results.tsv`. A failing step never stops later independent steps. Exit `1` means any gate failed or blocked. `nsh run` stays a manual smoke line in the results. The last recorded full run is `docs/pstack/nsh-migration/evidence/acceptance.md`. Treat its gap list as dated. The current `acceptance.sh` includes motion and PDF picker gates that the recorded run predates. Trust a fresh `results.tsv` over that snapshot.

## Packaged slice 1 driver

`tools/verify/nsh_slice1.py` owns packaged runs. It clones the `.app` into the run's scratch `HOME`, rewrites the clone's bundle id and name, sets `HOME` and `MAX_READER_DATA_DIR` through `LSEnvironment`, adds the data directory to the clone's filesystem capabilities, and ad-hoc signs the clone. It refuses a legacy MyGo bundle (the `pdfium.wasm` beside `libSqlitecore.dylib` signature). Point `--app` at the NSH bundle. The default candidate is `nsh/.nsh/out/Max Reader.app`.

Subcommands: `launch`, `doctor`, `facts`, `cycle`, `evidence`, `record-ui`, `cleanup`. Run `--help` on any of them for flags. `cycle` is the normal packaged path:

```sh
mkdir -p .scratch/nsh-migration/runs/manual
python3 tools/verify/nsh_slice1.py cycle --app "<path to Max Reader.app>" \
  --store-format json --drive-ui \
  --fixture-url "http://127.0.0.1:8934/article" \
  --root .scratch/nsh-migration/runs/manual --run-id final
```

`--drive-ui` clicks the real Capture control, submits the fixture URL, drags over Reader text, saves the selection, saves an Agent citation, and activates it. Without `--drive-ui` the capture, blocks, selection, and citation rows stay `BLOCKED`. Unmeasured rows never count as passes. The child fixture server on port `8934` must be serving `tools/verify/slice1_fixture_server.py` first. `acceptance.sh` starts one for its packaged step.

The 7 rows are `launch-isolated-data-dir`, `schema5-integrity`, `capture-immutable-version`, `reader-blocks`, `saved-selection`, `citation-same-rune-range`, and `reopen-persistence`. `cycle` launches once, drives, terminates the owned pid, launches again on the same data directory, compares redacted store facts across the reopen, writes evidence, cleans up, and revalidates.

Exit codes: `0` pass, `1` check failed, `2` usage, `3` environment or blocked. `doctor` is read-only: it checks session state, data directory, recorded pid identity (`ps` start time and command), exact data path from process env or open files, and that an accessibility snapshot answers. Do not drive on a failed doctor. Cleanup and launch a fresh run.

Evidence lands in `<runDir>/evidence/slice1/`: `evidence.json` (rows, screenshots with SHA-256, artifacts, redacted store facts), `report.md`, AX snapshots, and PNGs. Cleanup stops only the recorded pid after identity checks, removes the scratch `HOME`, copies the agent log to `evidence/app.log`, and writes `evidence/cleanup.json`. It never kills by process name. Revalidate after cleanup:

```sh
python3 tools/verify/nsh_slice1.py evidence --run-dir "<runDir>"
python3 tools/verify/nsh_slice1.py cleanup --run-dir "<runDir>"
```

Run roots must stay under `.scratch/` or the system temp area. Never point a driver at real user data.

## Feature map

Read the matching file in `features/` before driving that feature, and extend that file when a new user path appears. The map tells you which driver covers which path and which paths stay manual.

| Feature | File | Real coverage today |
| --- | --- | --- |
| `capture-inbox` | `features/capture-inbox.md` | `nsh/App.test.tsx`, `nsh/src/core/service.test.tsx`, packaged slice 1 cycle, `pdf_picker_live.py` |
| `reader-controls` | `features/reader-controls.md` | `nsh/App.test.tsx`, `nsh/.macos/App.macos.test.tsx`, `nsh/src/core/reading-notes.test.tsx` |
| `today-queue` | `features/today-queue.md` | `nsh/App.test.tsx`, `nsh/.macos/App.macos.test.tsx`, `nsh/src/core/reading-notes.test.tsx` |
| `library-views` | `features/library-views.md` | `nsh/.macos/App.saved-views.macos.test.tsx`, `nsh/src/core/saved-views.test.tsx` |
| `notes-selections` | `features/notes-selections.md` | `nsh/App.test.tsx`, `nsh/.macos/App.macos.test.tsx`, packaged slice 1 cycle |
| `corpus-acceptance` | `features/corpus-acceptance.md` | `python3 tools/verify/corpus_acceptance.py`, plus the split-out visual, PDF, motion, and live Agent drivers |
| `agent-summary-chat` | `features/agent-summary-chat.md` | `nsh/App.agent.test.tsx`, `nsh/src/agent/*.test.tsx`, `nsh/src/core/agent-tasks.test.tsx`, `packaged_agent_live.py --mode cancel` |
| `relations-tags` | `features/relations-tags.md` | `nsh/App.tags-relations.test.tsx`, `nsh/.macos/App.tags-relations.macos.test.tsx`, `packaged_agent_live.py`, `agent_discovery_live.sh` |

## Proof standards

- Exercise the user path. Click the real control by its `testID` or accessibility name, submit the real form, and let the app service do the work. The packaged drivers drive the accessibility tree through `agent-desktop`, not a test endpoint.
- Name the driver honestly. Headless tests that use `FakeTransport` (`nsh/src/agent/fake-transport.ts`) prove storage, citation ranges, and cancellation semantics. They do not prove a live provider answered. Live claims need `packaged_agent_live.py` or `agent_discovery_live.sh` with its report.
- Capture the action and the result. A screenshot of the final screen alone is not proof that the control did anything.
- Verify side effects in the store. Read the generation `state.json` or the redacted facts in `evidence.json`. Do not weaken a check because seed data was missing.
- Prefer stable handles. Use `testID` values such as `capture-button`, `capture-pdf-button`, `reader-scroll`, and `save-selection-button`, plus accessibility names, before coordinates. The slice 1 driver uses one measured Reader drag. Do not copy its coordinates into new checks.
- Keep runs isolated. One feature per fresh scratch run. Clean up between runs. The app path is proven from the launched process environment or its open files, never assumed.

## Manual smoke

`cd nsh && nsh run` opens the window against the real `HOME` data directory. Use it only as a manual smoke test on a machine where that data directory is expendable or already the working library. It is not an isolated verification run.
