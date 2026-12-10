# Final comments review

Verdict: ISSUES

Head: `009802810fc945ecb101a68f243be1304ee5ed42` (`0098028`)
Range reviewed: `2a3d310..0098028`, scoped to `nsh/src`, `nsh/App*.test.tsx`, `nsh/.macos`, `tools/verify`, `tools/migration`, and `docs/pstack/nsh-migration/*.md`. Historical baseline and evidence prose was ignored unless a shipped doc now states something false.

Method: census of 118 `//` and `#` comment blocks across 84 scoped code files at head, Python docstring extraction, and scans for TODO/FIXME-style markers, TypeScript and lint suppressions, `any`, and skipped tests. Doc claims were spot-traced to code and tests, tool CLIs were run with `--help`, and test and vendor counts were recounted. This review edited no code. The only file written is this report.

## MUST KILL

- nsh/App.test.tsx:702 — `test.skip` named BLOCKED with no concrete reason or issue link at the skip site, suppressing the Notes stale-revision editor journey.
- nsh/App.test.tsx:803 — `test.skip` named BLOCKED with no concrete reason at the skip site, while `recommendations: []` at nsh/src/core/service.ts:1484 means this recommendation-opening journey can never pass as written.
- docs/pstack/nsh-migration/ts-reading-notes-api.md:55 — claims `staleDays` is always 30 because the JSON state has no settings row, but service.ts:1490-1503 reads and writes the `review.stale_days` setting.
- docs/pstack/nsh-migration/ts-reading-notes-api.md:81 — repeats the false claim that `review.staleDays` always returns 30, contradicted by setStaleDays and its test at nsh/src/core/saved-views.test.tsx:203.
- nsh/src/api/reader-core.ts:477 — claims adapters live in `../agent` until the runner unit wires them, but the runner is wired below at reader-core.ts:531 and reader-core.ts:574.
- docs/pstack/nsh-migration/evidence/acceptance.md:18 — states the macOS suite is 4 files and 16 journeys, but the four files at this head register 22 `test()` journeys (12 + 1 + 3 + 6).
- nsh/src/core/types.ts:1078 — seven-line comment annotates only the three optional failure fields at types.ts:1085-1087, so the comment is longer than the code it explains and should become a discriminated outcome shape.

## IMPORTANT

### History narration in code comments

- nsh/src/agent/output.ts:1 — opens with port history instead of stating only the envelope contract.
- nsh/src/agent/output.ts:123 — justifies trailing-data rejection by the deleted strict Go decoder.
- nsh/src/agent/prompts.ts:1 — opens with port history instead of stating only the prompt contract.
- nsh/src/agent/runner.ts:116 — justifies external-stop semantics by the legacy attempt outcome.
- nsh/src/agent/spawn-transport.ts:6 — compares the env selection with the deleted legacy Go transport.
- nsh/src/core/structured-clone.ts:2 — says the code was ported unchanged from a probe that is not in this repo.
- nsh/src/core/test-fixtures.ts:119 — says the PDF is built like the mode-probe generator, which is not in this repo.

### Stale temporal boilerplate

- nsh/src/api/reader-core.ts:234 — says Tag types live in core until the shell boundary gains matching shapes, but nsh/src/api/types.ts:238-241 now re-exports them.
- nsh/src/api/reader-core.ts:307 — repeats the same stale until-the-shell-boundary boilerplate for Relation types.
- nsh/src/api/reader-core.ts:356 — repeats the same stale until-the-shell-boundary boilerplate for Agent task types.

### Restating comments and duplicated boilerplate

- nsh/.macos/App.visual.macos.test.tsx:212 — section label restates the header-role assertions below it.
- nsh/.macos/App.visual.macos.test.tsx:219 — section label restates the navigation-name assertions below it.
- nsh/.macos/App.visual.macos.test.tsx:226 — one-word label restates the Capture assertion below it.
- nsh/.macos/App.visual.macos.test.tsx:228 — label restates the selected-row assertion below it.
- nsh/.macos/App.visual.macos.test.tsx:230 — label restates the disabled-state assertion below it.
- nsh/.macos/App.visual.macos.test.tsx:232 — label restates the detail-anchor assertions below it.
- tools/verify/corpus_acceptance.ts:60 — phase label restates the first-import loop below it.
- tools/verify/corpus_acceptance.ts:84 — phase label duplicates the second-import check name at corpus_acceptance.ts:101.
- tools/verify/corpus_acceptance.ts:123 — label duplicates the redirect-convergence check name at corpus_acceptance.ts:126.
- nsh/src/core/types.ts:464 — boundary-DTO boilerplate restates the type aliases below it.
- nsh/src/core/types.ts:610 — repeats the identical boundary-DTO boilerplate from types.ts:464.
- nsh/src/core/types.ts:775 — repeats the boundary-DTO boilerplate a third time in shorter form.
- nsh/src/core/store.ts:636 — nine-line essay restates the relation-validation code that follows it.
- nsh/src/core/store.ts:891 — eight-line essay restates the agent-task validation code that follows it.
- nsh/src/core/service.ts:682 — catch comment restates the fallthrough to the return below it.
- nsh/src/agent/runner.ts:411 — restates the streamTaskText contract already stated at service.ts:3378 and adds legacy history.
- nsh/src/agent/fx.ts:185 — identical cleanup comment repeated verbatim at fx.ts:197.

### Tool help text and stale references

- tools/verify/acceptance.sh:25 — `--help` prints lines 2-14, so it emits the `set` and `ROOT=` code lines after the usage header that ends at line 11.
- tools/verify/run_nsh_tests.sh:26 — `--help` prints lines 2-16, so it emits the `set -euo pipefail` line after the usage header that ends at line 14.
- tools/migration/compare_sqlite.py:25 — docstring points readers to internal/app/agent.go, which was deleted in the one-wave legacy deletion.

### Stale shipped docs

- docs/pstack/nsh-migration/mode-probe-contract.md:5 — states pure TSX is excluded, superseded by the pure-TSX decision with no superseded banner in this file.
- docs/pstack/nsh-migration/slice1-api.md:3 — describes a production Rust-validated native module that no longer exists, with no superseded banner.
- docs/pstack/nsh-migration/slice2-api.md:3 — states durable transitions remain in Rust, superseded by the pure TypeScript core with no banner.
- docs/pstack/nsh-migration/slice3-notes-api.md:3 — describes SQLite transactions for Notes, superseded by the JSON generation store with no banner.
- docs/pstack/nsh-migration/production-plan.md:7 — states legacy deletion is not authorized, but the deletion already landed per todo.md:100.
- docs/pstack/nsh-migration/production-plan.md:9 — states fixture results do not close corpus or packaged acceptance, which the final acceptance run has since closed.
- docs/pstack/nsh-migration/ts-only-gate.md:47 — states full corpus and packaged acceptance remain open, contradicted by evidence/acceptance.md at this head.
- docs/pstack/nsh-migration/ts-production-plan.md:79 — states existing Rust source remains untouched until replacement passes, but that source was deleted after acceptance.
- docs/pstack/nsh-migration/todo.md:14 — step 12 stays unchecked although item 94 at todo.md:96 records the UI finishing lane done.
- docs/pstack/nsh-migration/todo.md:16 — step 14 stays unchecked and still lists cargo checks although item 95 at todo.md:97 records final acceptance done.

## Checked and clean

- No TODO, FIXME, XXX, or HACK comment markers were found in scoped code. The only marker hits were historical todo.md log prose.
- No `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck`, or `eslint-disable` exists in `nsh/` TypeScript, and no TypeScript `any` type was found. `unknown` is used at host and JSON boundaries with runtime guards.
- The only other lint suppressions are concrete and justified: E402 path-bootstrap imports at tools/verify/corpus_acceptance.py:39, tools/verify/packaged_visual.py:23, and tools/verify/perf_packaged.py:25; BLE001 at tools/verify/packaged_visual.py:262, which still records the failure and exits 1; and N802 at tools/verify/slice1_fixture_server.py:22 for the stdlib handler name.
- The `eslint-disable` string at tools/migration/prepare_ts_vendors.py:139 is vendor text being patched out at lines 138-145, not an active suppression in shipped code.
- Test `as never` casts are labelled invalid-input cases at nsh/src/core/relations.test.tsx:330 and nsh/src/core/tags.test.tsx:117, not silent suppressions.
- Apart from the two MUST KILL skips above, no `.todo`, `xit`, `xdescribe`, or Python test skips were found in scope.
- External-constraint and persisted-contract comments were kept where traced true, including the QuickJS digest rationale at nsh/src/core/hash.ts:1, the NSH env constraint at nsh/src/agent/spawn-transport.ts:4, the legacy saved-view foreign-key rationale at nsh/src/core/store.ts:1398, and the sentinel-shape contracts at nsh/src/core/types.ts:373 and nsh/src/core/types.ts:564. The shell, views, and UI files have no comments in the census.
- Numeric doc claims spot-checked true: 22 headless test files, 10 vendor files, 74 Python tests excluding the 41-test corpus collector (115 by loader count including it), and the corpus report at 50 of 50 checks.
- Tool docstring flags match actual `--help` output for compare_sqlite.py, prepare_ts_vendors.py, corpus_acceptance.py, and legacy_sqlite_to_json.py.
- equivalence-matrix.md:6 recording final code head `5bd851d` is accurate for code, because `5bd851d..0098028` changes only docs and evidence images (13 files) and no code.
