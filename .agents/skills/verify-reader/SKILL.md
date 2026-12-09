---
name: verify-reader
description: Drive and prove behavior of the Max personal reader, the real macOS MyGo desktop app. Use when a change touches capture, reading controls, Today, Library views, notes, selections, or Agent Summary and Chat, or when a reader instance needs a launch, health check, scripted journey, restart proof, screenshot evidence, or cleanup.
---

# Verify the personal reader

The surface is the macOS desktop app built from `cmd/reader` with MyGo, React, and Go. The app has no HTTP server to probe. Its test surface is the MyGo automation socket, enabled by building with `-tags e2e` and setting `MYGO_AUTOMATION`. The driver at `tools/verify/reader_verify.py` owns the session lifecycle and reuses the socket client, fixture server, and UI helpers from `scripts/reader-e2e/drive.py`.

Run every command from the repository root. Paths below are relative to it. The driver needs `python3` 3.9 or newer, `lsof`, `ps`, and `git` on `PATH`. `build` also needs Go and Bun, and a fresh checkout needs `bun install --frozen-lockfile` once.

## Launch

Build once, then launch one run directory per verification run. Two app shapes are supported. The source `e2e` build at `build/reader-e2e` is the fast daily path. The packaged `Max Reader.app` is the acceptance path for PR-09.

```sh
python3 tools/verify/reader_verify.py build
RUN_ID=verify-$(date +%H%M%S)-$RANDOM
RUN_DIR=$(python3 tools/verify/reader_verify.py launch --run-id "$RUN_ID" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runDir"])')
echo "$RUN_DIR"
```

For the packaged app, build the debug bundle first and launch the `.app` path. `launch` resolves `Contents/MacOS/<CFBundleExecutable>` itself; never point it at the inner binary by hand.

```sh
python3 tools/verify/reader_verify.py package
RUN_DIR=$(python3 tools/verify/reader_verify.py launch \
  --app "build/package/darwin-arm64/Max Reader.app" --run-id "$RUN_ID" \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["runDir"])')
```

`package` runs `tools/package/build_app.py`: it builds the frontend, compiles `-tags e2e`, runs `mygo build -debug`, swaps in the automation executable, copies `pdfium.wasm`, ships `third_party/` notices, signs ad hoc, and writes `build/package/asset-manifest.json`. It publishes nothing. `tools/package/verify_app.py` rechecks the manifest, bundle assets, notices, the e2e tag, and a fresh release build without the automation plugin.

`build` runs `bun run build:web`, then `CGO_ENABLED=1 go build -tags e2e -o build/reader-e2e ./cmd/reader`. The frontend step is required. Without `frontend/dist/index.html` the window opens blank, `dataset.appReady` never becomes `true`, and launch times out. `--skip-frontend` reuses an existing build.

`launch` creates `<root>/runs/<run-id>/data` as an empty data directory, writes `session.json`, starts the app with `MYGO_AUTOMATION=<run-dir>/automation.sock` and `MAX_READER_DATA_DIR=<run-dir>/data`, then waits for a page window and `document.documentElement.dataset.appReady === "true"`. The database and migrations are created on that first ready. It also sets `MAX_READER_AGENT_MODEL=magpie/dgx-spark/Inkling-2-Mini` and records it as `agentModel`, so an Agent run cannot pass on a default model. A bundle launch also records the bundle identity, byte count, and SHA-256 of `libSqlitecore.dylib`, `pdfium.wasm`, and the notice index.

The default root is `/tmp/max-reader-verify`, which resolves to `/private/tmp/max-reader-verify` on macOS. The short path keeps the Unix socket under the 104-byte limit. Override it with `--root` or `MAX_READER_VERIFY_ROOT`. A socket path over 100 bytes is rejected before anything starts.

One app instance at a time. The app takes a single-instance lock, so a second launch can quit before its socket appears. Run cleanup between runs.

Teardown is always `cleanup` (below). Do not close the window yourself and do not leave the run for the next person.

## Doctor

Run this first whenever anything looks off, and before every drive.

```sh
python3 tools/verify/reader_verify.py doctor --run-dir "$RUN_DIR"
```

Doctor is read-only. It does not rewrite `session.json` or the evidence directory. It checks all of these.

- The session state is `running`.
- The data directory exists and is inside the run directory.
- The app binary still matches the SHA-256 recorded at launch.
- The recorded `agentModel` is `magpie/dgx-spark/Inkling-2-Mini`.
- The recorded pid is alive, and its `ps` start time and command still match the launched process.
- The automation socket exists, is a socket, and is held by the recorded pid according to `lsof -U`.
- The recorded pid has this run's `data/reader.db` open.
- For a bundle launch, the bundle, executable path, identifier, version, SQLite library, PDFium module, and notice index still match the hashes `launch` recorded.
- The socket answers, the page window is titled `Reader`, and `dataset.appReady` is `true`.

Exit `0` means healthy, `1` means a check failed (a doctor timeout is a failed check), `2` means the arguments or session are unusable, `3` means the launch environment or socket ownership prevented safe work. A failed check prints the exact reason in JSON.

Do not retry a drive on a failed doctor. Cleanup and launch a fresh run. A changed app SHA means the binary was rebuilt under the running process. A dead pid means the app quit. A foreign socket owner means this run directory is not yours to drive.

## Drive

One feature per fresh run. Each drive refuses unless `content_items` is empty, then runs doctor, then starts a local fixture server on `127.0.0.1` with an ephemeral port. The freshness refusal is a usage error: it exits `2` before any evidence is written, so the same run can be retried once its data directory is fresh. A drive that ran and failed a check writes its evidence and exits `1`. A drive that cannot reach the app at all exits with the environment code instead of a plain `1`.

```sh
python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature reader-controls
python3 tools/verify/reader_verify.py drive --run-dir "$RUN_DIR" --feature agent-summary-chat --agent fx
```

`--agent fx` changes the visible Agent settings before the first Summary or relation task, so the same controls run through `fx` over ACP v1. The default is `pi`.

The mapped features are below. Read the matching file in `features/` before driving it, and extend that file when a new user path appears.

| Feature | File | Covers |
| --- | --- | --- |
| `capture-inbox` | `features/capture-inbox.md` | capture dialog, Auto type inference, extraction success and failure, duplicate URL |
| `reader-controls` | `features/reader-controls.md` | open, progress, finish read or skimmed, reopen, archive and undo |
| `today-queue` | `features/today-queue.md` | Continue and Shortlist sources, manual order, hide and restore, stale threshold |
| `library-views` | `features/library-views.md` | type filter, saved view save/apply/pin/delete |
| `notes-selections` | `features/notes-selections.md` | note creation, passages, highlights, note from selection, open cited passage |
| `corpus-acceptance` | `features/corpus-acceptance.md` | empty first launch, 20-item corpus twice, six anomaly paths, reading history, Today without Agent, Timeline counts, Insights totals, chart names and data tables, human Tag provenance, PDFium, corpus relation, themes, keyboard, mixed-language |
| `agent-summary-chat` | `features/agent-summary-chat.md` | provider disclosure, Chinese Summary and Chat, exact citations, regenerate, save to Note, Chat coverage label, streaming answer, cancel, fail-closed defaults |
| `relations-tags` | `features/relations-tags.md` | relation discovery with the target model, both-side citations, Pin and Dismiss, later-version suggestions, recommendation separation, Agent Tag create/merge/undo, confirmed deletion |
| `relations-tags-perf` | `features/relations-tags.md` | 1,000 Tag assignments, five merge and undo samples, median under 2 seconds |

Each drive writes JSON to stdout and prints `PASS`/`FAIL` lines to stderr. Use the JSON for the verdict. The `checks` array is the record, and `screenshots` lists the PNGs with sizes and hashes.

Drive a feature that the map lists through its own file. Do not claim an entry point is verified when the journey used another one. The map tells you which paths the driver covers and which remain manual.

## Evidence

Every drive writes to `<runDir>/evidence/<feature>/`:

- `evidence.json` records the app and git identity, fixture base URL, every check, every screenshot path and SHA-256, and read-only SQLite facts. For a bundle launch it also records the bundle identity and asset hashes.
- `report.md` is the human summary of the same run.
- `NN-name.png` are window captures taken by the automation socket.

Cleanup copies the app log to `<runDir>/evidence/app.log` and writes `<runDir>/evidence/cleanup.json`. Both survive the teardown because they live outside the data directory. `evidence` also rechecks the bundle assets recorded at launch.

Proof standards for this app:

- Exercise the user path. Click the real control, submit the real form, and let the real Go service do the work. Do not call a setter or a test-only endpoint to stand in for the action.
- Capture the action and the result. A screenshot of the final screen alone is not proof that the control did anything.
- Verify side effects independently. The driver reads `data/reader.db` with Python's SQLite module in `mode=ro` and records item, note, passage, highlight, saved view, Today override, setting, and reading event counts alongside the visible state.
- Mocks are limited to the fixture server that stands in for public web pages. Capture still runs the production fetch, parse, sanitize, and persistence path. Extraction failure fixtures return a real 403 or a page with no article body.
- Prefer stable handles. Use `data-action`, `data-item-id`, `data-block-id`, `aria-label`, and visible button text before CSS position.

Validate evidence after cleanup and require `ok: true`.

```sh
python3 tools/verify/reader_verify.py evidence --run-dir "$RUN_DIR"
```

This checks that every recorded screenshot still matches its hash, that each feature has its report, that a cleanup record exists, that the copied app log matches it, that the record's own checks all passed, that the record names this run's own `data` directory and `automation.sock`, and that both are gone. A missing or unreadable `cleanup.json` is a problem, and so is a surviving data directory or socket. `ok` is never true without a valid cleanup record, and `cleaned` is false whenever any of these problems exists. A cleanup that eats the proof fails here. It validates artifacts and each feature's recorded `ok`; the drive's own `ok` remains the primary behavior verdict.

## Restart

A drive proves one session. `restart` proves recovery on the same data directory. Run it after a drive that leaves a running Agent task, which `agent-summary-chat` does on purpose.

```sh
python3 tools/verify/reader_verify.py restart --run-dir "$RUN_DIR"
```

It records the running task and its runtime model identity, closes the owned process through its own socket, relaunches the app on the same `data` directory, and checks the task row. The task must be `failed` with `interrupted`, carry no result resource, keep `runtime_provider` and `runtime_model`, and add no Summary, Chat, or task rows. The detail panel must say `Interrupted when Max quit`, not `Failed`. Evidence goes to `<runDir>/evidence/restart/`. The session's pid and socket ownership move to the relaunched process, so `cleanup` still owns only this run. A run that was already restarted, or has no running task, is refused with exit `2`.

## Cleanup

```sh
python3 tools/verify/reader_verify.py cleanup --run-dir "$RUN_DIR"
```

Cleanup converges the run to a closed state:

- It binds the session to this run before it touches anything. The recorded data directory, socket, and log must be exactly `<runDir>/data`, `<runDir>/automation.sock`, and `<runDir>/automation.log`. A session that names any other path is refused with exit `3`, and nothing is signalled, unlinked, or deleted. A sentinel directory outside the run always survives.
- It verifies the socket has no owner other than the recorded pid before touching anything.
- It verifies the pid is still the process launch recorded, using pid, `ps` start time, and `ps` command. A reused pid is never signalled.
- It closes the window through the automation socket, waits for exit, then uses SIGTERM and SIGKILL only on that recorded pid.
- It removes the socket only when no live process owns it, removes the data directory, copies the log to evidence, and marks the session `cleaned`.
- A second call is a no-op with `alreadyCleaned: true`.

Never use `killall`, `pkill`, or a process-name match. A run that was killed with SIGKILL leaves a socket file and data directory behind. Cleanup detects the dead pid, sees no live socket owner, removes both, and keeps the log and evidence. If a live process that launch did not start owns the socket path, cleanup exits `3` and leaves the socket alone.

The data directory is deliberately removed. Read any post-run database fact before cleanup, or use the facts already recorded in `evidence.json`.

## Helpers

`tools/verify/reader_verify.py` is executable and its commands are literal.

| Command | Use |
| --- | --- |
| `build [--out PATH] [--skip-frontend]` | build the e2e app and frontend once |
| `package [--out DIR] [--skip-frontend]` | build the debug `.app` with assets, notices, and an asset manifest |
| `launch [--app PATH] [--root DIR] [--run-id ID]` | start an isolated run; `--app` accepts a plain executable or a `.app` bundle |
| `doctor --run-dir DIR` | read-only health and ownership check |
| `drive --run-dir DIR --feature NAME` | run one mapped feature and write evidence |
| `restart --run-dir DIR` | stop mid-task, relaunch, and prove interrupted recovery |
| `evidence --run-dir DIR` | verify evidence hashes and that scratch is gone |
| `cleanup --run-dir DIR` | close the owned app and remove scratch, keep evidence |
| `cycle --feature NAME` | launch, doctor, drive, cleanup, and evidence in one call |
| `benchmark-launch --app BUNDLE --samples 5` | measure packaged cold launches and empty first launch |

`cycle` is the fast proof for one feature and prints each phase with its seconds. `--timeout` bounds the drive; `cycle` caps launch at 45 seconds and uses 15 seconds for doctor and 30 seconds for cleanup. It still cleans up after a failed phase, then exits with that phase's own code: a missing app path gives `2`, a launch environment or ownership failure gives `3`, and a completed run with a failed check gives `1`. All commands print JSON on stdout. Exit codes are `0` pass, `1` check failed, `2` usage, `3` environment or ownership.

`benchmark-launch` needs a `.app` path, launches five fresh data directories, records each ready time, verifies the first launch is empty, cleans each run, and fails when the median exceeds 10 seconds or the bundle exceeds 250 MiB.

Check the helper contracts before trusting a failed run. `tools/verify/selftest.py` is executable and needs only a built app.

```sh
python3 tools/verify/selftest.py
```

It checks argument rejection, the socket timeout, refusal to touch a foreign socket, refusal to signal a reused pid, refusal to delete a data directory outside the run, cleanup after SIGKILL, cleanup idempotence, that the crash log and cleanup record survive, that evidence fails without a cleanup record or with scratch left behind, that a non-fresh drive exits `2` and writes nothing, that `cycle` keeps the `2` and `3` codes of a failed phase, and that `launch` honours `--app` and refuses a missing app with exit `2`. Exit `0` means every contract held.

The deeper legacy harness still owns long scenario and restart proofs.

```sh
python3 scripts/reader-e2e/drive.py --app build/reader-e2e --out /tmp/reader-e2e-workflow --workflow-only --perf-count 1000
```

That run covers tags, relations, the timeline, review, restart persistence, and refresh performance. Use the verify-reader driver for the daily launch, doctor, mapped feature, evidence, and cleanup loop.
