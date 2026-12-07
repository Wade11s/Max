# PR-05 verification

Goal: deliver a project-local verify-reader skill and the smallest reusable real-app driver, so a cold agent can launch, doctor, drive, capture evidence, and clean up the real macOS Reader from written instructions alone.

Code head for the runs below: `f22b9c6b99d956b468b1e2a61c4a5878e9b83d9c`. This report is a later commit and changes no code.

Machine: macOS 27.2.1 (26B131), arm64, 8 cores. Load at the end of the run: 9.10, 9.41, 9.43. The machine was busy throughout, so the seconds below are wall-clock values on a loaded machine, not a quiet-machine best case.

## Cold start

The commands are the ones in `.agents/skills/verify-reader/SKILL.md`, run from the repository root.

| Step | Command | Result |
| --- | --- | --- |
| Build | `python3 tools/verify/reader_verify.py build` | `ok: true`, 3.278 s, `build/reader-e2e`, 34,518,386 bytes, SHA-256 `6a1b9e8be836a4af...` |
| Launch | `launch --run-id verify-055646-417` | `ok: true`, 1.959 s, pid 17206, run `/private/tmp/max-reader-verify/runs/verify-055646-417` |
| Doctor | `doctor --run-dir ...` | `ok: true`, 13 of 13 checks |
| Drive | `drive --run-dir ... --feature capture-inbox` | `ok: true`, 13 of 13 checks, 4 screenshots, 2.607 s |
| Cleanup | `cleanup --run-dir ...` | `ok: true`, 4 of 4 checks, 0.207 s |
| Evidence | `evidence --run-dir ...` | `ok: true`, `cleaned: true`, `problems: []` |

Doctor proved the session was running, the data directory was under the run directory, the app SHA matched, the pid, `ps` start time, and command matched the launched process, the socket was owned by that pid, the pid had `data/reader.db` open, the socket answered, the window was titled `Reader`, and `dataset.appReady` was `true`.

Drive exercised the real capture dialog with Auto type inference, extracted the fixture blog, rendered the Inbox row, recaptured the same URL, captured a 403 page and required `restricted`, and read the side effects from SQLite:

```text
content_items=2 content_versions=2 reading_events=1 notes=0 passages=0
```

After cleanup:

```text
no app process
socket gone
data gone
```

The proof survived teardown at `/private/tmp/max-reader-verify/runs/verify-055646-417/evidence`:

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `capture-inbox/01-empty-inbox.png` | 229270 | `805d602fafd64a48...` |
| `capture-inbox/02-capture-dialog.png` | 272324 | `eb69e49784a6368d...` |
| `capture-inbox/03-inbox-row.png` | 248668 | `3138c9876a7a610e...` |
| `capture-inbox/04-restricted-reader.png` | 371385 | `d04f5d8730148a48...` |
| `capture-inbox/evidence.json` | 4251 | recorded by `report.md` |
| `capture-inbox/report.md` | 2217 | read by a person |
| `cleanup.json` | 1192 | cleanup facts |
| `app.log` | 160 | `a388f68ba0c3ee1c...` |

Each screenshot is 2640 by 1696 pixels. `evidence` re-hashed every recorded PNG after cleanup and checked that the data directory and socket were gone.

## Five cycles without rebuilding

The app was built once at `f22b9c6`, then five `cycle` runs each launched, doctored, drove one feature, cleaned up, and checked evidence. No build ran inside the loop. The app SHA and mtime were identical before and after the loop.

| Cycle | Feature | Launch s | Doctor s | Drive s | Cleanup s | Evidence s | Total s | Checks | Shots |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `capture-inbox` | 0.929 | 0.157 | 2.659 | 0.337 | 0.020 | 4.082 | 13 | 4 |
| 2 | `reader-controls` | 1.031 | 0.162 | 1.245 | 0.353 | 0.004 | 2.791 | 18 | 3 |
| 3 | `today-queue` | 1.052 | 0.178 | 1.409 | 0.434 | 0.008 | 3.073 | 14 | 2 |
| 4 | `library-views` | 0.974 | 0.174 | 1.421 | 0.468 | 0.012 | 3.037 | 10 | 2 |
| 5 | `notes-selections` | 1.290 | 0.184 | 1.216 | 0.496 | 0.010 | 3.186 | 14 | 2 |

| Phase | Median s | Range s |
| --- | --- | --- |
| Launch | 1.031 | 0.929 to 1.290 |
| Doctor | 0.174 | 0.157 to 0.184 |
| Drive | 1.409 | 1.216 to 2.659 |
| Cleanup | 0.434 | 0.337 to 0.496 |
| Full cycle | 3.073 | 2.791 to 4.082 |

The limit is 60 s per cycle. The median is 3.073 s, so the limit is not close. The limiter is app startup plus the fixture extraction round trip; the drive spends most of its time waiting for the real app, not in the driver.

After every cycle: zero `build/reader-e2e` processes, zero sockets, zero data directories. All five sessions ended `cleaned`. The five evidence directories retained their screenshots, `report.md`, `app.log`, and `cleanup.json`. The fixture port recorded in each run was closed after the drive.

Run roots: `/private/tmp/pr05-final-cycles/runs/run-215659-e1a7`, `run-215703-7213`, `run-215707-89e1`, `run-215710-a2e3`, `run-215714-fa0a`.

## Helper contracts

`python3 tools/verify/selftest.py` passed 12 of 12 checks:

- Unknown feature, missing session, timeout outside 1 to 900, and an over-budget socket path each exit 2.
- An unresponsive socket is cut off by `--timeout 2` in 2.27 s instead of hanging.
- Cleanup refuses a socket owned by a foreign process, leaves the socket in place, and leaves the owner alive.
- Cleanup refuses a live pid that is not the recorded command and leaves that process alive.
- A SIGKILLed app leaves a stale socket and data directory. Cleanup removes both, keeps `app.log` and `cleanup.json`, and exits 0.
- A second cleanup reports `alreadyCleaned: true`.

One extra manual check: `doctor` on a live run left the `session.json` hash unchanged (`20fa52e6...` before and after). A launch timeout forced with `cycle --app /tmp/fake-reader-verify --timeout 1` left no app process, socket, or data directory; cleanup ran through the failed launch.

## Repository checks

All commands were run at `f22b9c6` from the worktree.

| Check | Command | Result |
| --- | --- | --- |
| Format | `gofmt -l .` | no files |
| Vet | `CGO_ENABLED=0 go vet ./...` and `go vet -tags e2e ./...` | pass |
| Unit and integration | `CGO_ENABLED=0 go test -count=1 ./...` | pass |
| Race | `CGO_ENABLED=1 go test -race -count=1 ./...` | pass |
| Typecheck | `bun run typecheck` | pass |
| Frontend tests | `bun run test:web` | 21 pass in 5 files |
| Frontend build | `bun run build:web` | pass |
| Generated drift | `bun run generate && git diff --exit-code -- frontend/src/mygo.ts` | no drift |
| Python compile | `python3 -m py_compile tools/verify/*.py` | pass |
| Product diff | `git diff --stat` | empty |

The change adds only verification files. No product code, `docs/pstack`, corpus, or existing script changed.

## Gaps

- The native PDF file picker is not driven. PDF extraction remains covered by `scripts/reader-e2e/drive.py --pdf <path>` and `ReaderService.ImportPDFPath`.
- Tags, tag merges, relations, the acquisition and completion timelines, restart persistence, and the 1,000-item refresh performance run stay with the deeper `drive.py` harness.
- Concurrent launches are not scripted. The app takes a single-instance lock, so the skill says one run at a time and cleanup between runs.
- This proof was run on macOS on arm64 only. The driver uses `lsof`, `ps`, and Unix sockets, so Linux is plausible and Windows is not covered.
- The committed report is the durable evidence. The `/private/tmp` run directories are machine-local and survive cleanup, but a fresh checkout must recreate them by running the skill.
