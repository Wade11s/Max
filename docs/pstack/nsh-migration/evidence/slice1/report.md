# Slice 1 verification report

## Verdict

The first production vertical slice is implemented and locally verified. It is not a complete migration.

The verified path captures an article into schema 5, finalizes immutable versions and text blocks, saves a selection and an Agent citation, and activates the citation at the same rune range. Rust owns durable state and quote derivation. TSX owns presentation state only.

## Measured results

| Area | Result | Evidence |
| --- | --- | --- |
| Legacy repository checks | PASS | `logs/01-diff-check.log` through `logs/06-frontend-test.log` |
| Rust checks and tests | PASS | `logs/10-cargo-fmt.log` through `logs/12-cargo-test.log` |
| Schema generation and boundary | PASS | `logs/13-boundary.log` |
| NSH check and build | PASS | `logs/14-nsh-check.log`, `logs/15-nsh-build.log` |
| Headless NSH | 33 tests pass | `logs/16-nsh-test.log`, `logs/nsh-layout-test.log` |
| Real macOS | 5 journeys pass | `logs/17-macos.log`, `macos/` |
| Verifier helpers | 29 tests pass | `logs/07-python-verifier.log` |
| SQLite comparator | 18 tests pass | `logs/08-python-comparator.log` |
| Preserved databases | 9 open with schema 5, integrity ok, clean foreign keys, unchanged bytes | `legacy/open.jsonl`, `legacy/unchanged.json` |
| Local package | Ad hoc signed `.app`, 55 MB, strict codesign verification | `package-checks.txt` |
| Packaged citation and dialog | PASS with native AX and screenshots | `packaged/` |
| Packaged pointer and keyboard selection | BLOCKED by the desktop's physical-input policy | `packaged/key-select-all.json`; real macOS target passed instead |

## Packaged process and data evidence

The packaged binary was launched directly from this worktree, not from a same-named legacy bundle. `HOME` and `MAX_READER_DATA_DIR` were isolated. The process and application files were cleaned after evidence capture.

`packaged/sqlite-facts.json` records one item, one finalized version, two text blocks, and one citation at runes 35..50 for `citation target`. `packaged/ax-launch.json` exposes native roles and names. `packaged/citation.png` shows the exact range highlighted. `packaged/ax-dialog.json` and `click-cancel.json` record the dialog journey.

The bundle contains the native executable, NSH bundle metadata and QuickJS bytecode. It contains no Go binary, MyGo helper, React WebView, Node sidecar, `pdfium.wasm`, or `libSqlitecore.dylib`. The package is a local debug artifact, not a release.

## Not verified in this slice

- The full 20-item corpus and all six anomaly paths.
- Real packaged Pi/fx Summary, Chat, Relations and cancellation.
- Legacy-to-NSH normalized SQLite comparison after identical operations.
- A native PDF picker, the 100-page PDF and a live public URL.
- Full route, theme, keyboard, VoiceOver, reduced-motion and performance acceptance.
- Legacy deletion. No legacy runtime was removed.

The pointer and keyboard paths passed on the real macOS development host. The separate packaged desktop blocked physical keyboard input, so those rows remain blocked rather than inferred.
