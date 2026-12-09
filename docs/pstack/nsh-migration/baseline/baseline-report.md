# Legacy baseline report

## Identity

- Baseline commit: 2a3d31085c861cfb46695d2176994626cdccb66d on branch nsh-migration/autopilot-full.
- Worktree: this checkout only. Main, other worktrees, remotes, and real user data were not modified.
- Machine: Apple M2, 8 cores, 16 GiB RAM, macOS 27.2.0. Go 1.27.4, Bun 1.4.5, Python 3.15.2.
- Agent model pinned by every app launch: magpie/dgx-spark/Inkling-2-Mini.

## Repository checks

All commands ran from the repo root. Logs are numbered in scratch logs/.

| # | Command | Exit | Result |
| --- | --- | --- | --- |
| 01 | bun install --frozen-lockfile | 0 | 76 packages |
| 02 | gofmt -l . (fail if any) | 0 | clean |
| 03 | CGO_ENABLED=0 go vet ./... | 0 | clean |
| 04 | bun run typecheck | 0 | clean |
| 05 | bun run test:web | 0 | 16 files, 62 tests passed |
| 06 | bun run build:web | 0 | dist js 324.23 kB, css 49.03 kB |
| 07 | bun run generate | 0 | frontend/src/mygo.ts up to date, no drift |
| 08 | CGO_ENABLED=0 go test -count=1 ./... | 0 | all packages ok |
| 09 | CGO_ENABLED=1 go test -race -count=1 ./... | 0 | all packages ok |
| 12 | python3 -m unittest discover -s tools/corpus -t tools/corpus -v | 0 | 41 tests ok |
| 11 | python3 tools/corpus/collect.py --check-only | 0 | manifest valid (logged with offline run) |
| 11 | python3 tools/corpus/collect.py --offline --cache <scratch copy> | 0 | replay case restricted as expected |
| 14 | python3 tools/verify/reader_verify.py build | 0 | build/reader-e2e, 36546818 bytes, sha256 e69eccdf...863 |
| 15 | python3 tools/verify/selftest.py | 0 | 32 checks ok |
| 16 | python3 tools/verify/reader_verify.py package | 0 | debug bundle, 35295024 bytes, 33.66 MiB |
| 17 | python3 tools/package/verify_app.py --manifest build/package/asset-manifest.json | 0 | all checks ok |
| 17 | codesign --verify --deep --strict <bundle> | 0 | valid |

Package note: the asset manifest records gitDirty true. The only dirty paths are the parent run files under docs/pstack/nsh-migration/ (todo.md, decisions.tsv), which this role does not own. The bundle head is 2a3d310.

## Corpus provenance

- Source cache (read-only, never written): /Users/hwj/Desktop/SI/Max/.cache/corpus
- Lock SHA-256 before and after this run: cbe9ee6aa5ab362edb627c41c863ced86297048897436d0b49fc7cc46fe60703
- Lock fields: schema pi-reading-corpus/lock@1, manifestVersion 1.1.0, collectorVersion 1.1.0, generatedAt 2026-12-07T17:18:05Z, 20 items fetched, 6 cases passed.
- Current manifest in this worktree: version 1.2.0, sha256 b3279ec829eac1273670be7e06f6ea975551f50d4ea2d510ff77ff3e438e86e5.
- Item ID sets match exactly (20). The version difference is recorded, not hidden. CorpusPack checks fetched status and fixtures, so the run is valid against both.
- Isolated copy: .scratch/nsh-migration/baseline/corpus-cache (55 files, 1.6M). The driver used --corpus-cache pointing there. The main cache lock hash is unchanged.
- Collector live refetch was not rerun. The baseline uses the collected fixtures through the production fetch, parse, sanitize, and persistence path via the local corpus server.

## Real-app journeys

Primary driver: tools/verify/reader_verify.py. One feature per fresh isolated run under /private/tmp/max-reader-verify/runs/. Evidence was validated with the evidence command after cleanup on every run. Checks counts below are driver checks in evidence.json.

| Journey | Run ids | Checks | Result |
| --- | --- | --- | --- |
| capture-inbox | bl-capture-inbox, bl2-capture, bl-mem | 13/13 each | PASS |
| reader-controls | bl-reader-controls, bl2-reader | 18/18 each | PASS |
| today-queue | bl-today-queue, bl2-today | 14/14 each | PASS |
| library-views | bl-library-views, bl2-library | 10/10 each | PASS |
| notes-selections | bl-notes-selections, bl2-notes | 14/14 each | PASS |
| agent-summary-chat (pi) | bl-agent-pi (78/78), bl2-agent-pi (74/74) | PASS, plus restart 15/15 on both |
| agent-summary-chat (fx) | bl-agent-fx, bl-agent-fx2 | 8/9 each, then timeout | FAIL at baseline, see Failures |
| relations-tags (pi) | bl-relations-pi (42/42), bl2-relations-pi (42/42) | PASS |
| relations-tags (fx) | bl-relations-fx | 45/45 | PASS |
| relations-tags-perf | bl-relations-perf | 4/4 | PASS (timing inconclusive, below) |
| corpus-acceptance (packaged app) | bl-corpus-1 | 127/127 | PASS |

Corpus run scope, all measured in one drive: empty first launch, 20-item import (5 per type, one succeeded version each, long report over 100000 normalized bytes), human tag create/assign/rename with alias, Today without Agent, read then skimmed history after reopen, second full import with no duplicate items, versions, or assignments, alias redirect, dead link not_found, restricted, missing_body, prompt-injection case stored as data with a cited Chinese Summary, timeline and insights totals, charts with data tables, PDFium import, corpus relation with both-side citations, light and dark theme with system restore, Command-N and Enter keyboard paths, mixed-language note without horizontal overflow. Final counts: 25 content_items, 25 content_versions, 2 agent_tasks, 1 summary, 2 relations. The 25th item is the driver-generated PDF smoke import because the 100-page fixture path default was absent in this worktree (see Unmeasured).

Restart proof: agent-summary-chat leaves a running task. restart stopped the app mid-task, relaunched on the same data dir, and verified the task row as failed/interrupted with no result resource, same runtime provider and model, no new summary, chat, or task rows, and panel text Interrupted when Max quit. Both pi runs passed.

Cancel and streaming proof (pi drive): a running chat streamed decoded text with no envelope syntax, screenshot 06-running.png recorded it, cancel left the user question with no assistant reply and no summary. Passing checks are enumerated in the run evidence.

## Failures and gaps

1. fx Summary and Chat selection fails deterministically. Two fresh cycle runs (bl-agent-fx, bl-agent-fx2) both timed out at "fx selected for Summary and Chat" after setting the two visible selects. Persisted settings afterwards held only agent.default.summarize=fx; no chat default row, no task rows. The fx relations journey passes because it selects only the relations default. The migration must treat fx Summary/Chat through the settings UI as unproven at baseline, not as a working path to copy blindly. Root cause was not isolated beyond this evidence; no product code was changed.
2. Legacy scripts/reader-e2e/drive.py --workflow-only --perf-count 1000 fails at baseline. First attempt with a deep --out path failed on AF_UNIX path length and left an orphan app holding the single-instance lock; that pid was killed by its recorded pid after lsof and sample evidence. The rerun from a short /tmp path reached the scenario and failed with missing [data-action='progress-50'] in the workflow scenario; downstream restart checks then failed as a consequence. The same behaviors pass through reader_verify.py journeys. Treat the legacy harness scenario as a broken baseline harness, and gate migration on reader_verify.py plus the perf section that did complete.
3. Package manifest gitDirty true from parent-owned untracked run files (see above). Not a bundle defect.
4. Corpus lock manifestVersion 1.1.0 differs from the worktree manifest 1.2.0. Item sets and hashes validate. Recorded so later corpus comparisons can pin which manifest they used.

## Performance

Decision rule used: a number is a comparable baseline only with at least 5 samples, errors counted, work confirmed, and machine load recorded. Parent observation at 19:48 was load average 16.32 on 8 cores. Load stayed above cores for most of the session (external apps, not this run). Numbers under load are labeled INCONCLUSIVE for comparison and must be rerun quiet before NSH gates use them.

| Measurement | Samples | Median | Range | Load evidence | Verdict |
| --- | --- | --- | --- | --- | --- |
| Packaged cold launch to empty first launch (benchmark-launch, 5 fresh dirs) | 5 | 0.861 s | 0.831 to 0.995 s | before 6.70/8.44/9.32, after 6.96/8.47/9.32 on 8 cores | Harness budget pass (<10 s). Comparable baseline INCONCLUSIVE: 5 and 15 minute load above cores. Limiter candidates: process spawn, WebView ready, SQLite migrate on empty dir. |
| Legacy perf, 1000 seeded items, Today refresh | 5 | 0.036 s | 0.031 to 0.064 s | start load [6.37, 7.94, 9.03] | Budget pass (<2 s) and counts verified (145 Today entries, 435 minutes). INCONCLUSIVE for comparison under load. First sample is the max in each series (warmup). |
| Legacy perf, Timeline refresh | 5 | 0.027 s | 0.026 to 0.065 s | same run | Budget pass. INCONCLUSIVE for comparison. |
| Legacy perf, Library first page | 5 | 0.011 s | 0.009 to 0.017 s | same run | Budget pass. INCONCLUSIVE for comparison. |
| Tag merge plus undo, 1000 assignments (relations-tags-perf) | 5 | 0.120 s | 0.115 to 0.121 s | start 8.16/10.54/10.59, end 8.46/10.57/10.60 | Budget pass (<2 s), counts restored after undo. INCONCLUSIVE for comparison: load above cores throughout. |
| Pi Summary, 5 regenerate samples per run, 2 runs | 5 + 5 | first-result medians 6.742 s and 8.946 s; total medians 13.0 s and 14.0 s | see logs 24 and 46 | agent-pi run started before load checks, load 9.95/11.93/10.99 at drive end; bl2 start 10.01/9.63/9.84 | INCONCLUSIVE as a timing baseline. Limiter is the remote model provider, not local code. All 10 samples produced valid citations; task cap 120 s never hit. |
| fx relations, 2 live tasks | 2 | first-result 139.193 s and 168.170 s | n/a | start 8.35/10.51/10.58, end 7.60/8.67/9.69 | INCONCLUSIVE. Provider-bound. Both succeeded inside the 240 s cap with the exact target model. |
| Corpus import timings inside corpus drive | 1 each | first 3.21 s, second 1.16 s, summary 22 s, relation 49 s | single drive | load 7.42/8.54/9.61 at launch, 16.07/10.05/10.01 after drive | Single-run observations only. Not a baseline. |

Errors in every perf run above: zero failed samples, and outputs were count-verified (Today 145, Timeline saved 155, Library filter 30, assignment counts restored). The work happened inside the timed region per the driver assertions.

## Memory and package size

- Memory (single launch sample, bl-mem): ps RSS 125952 KiB at idle empty (1 s after launch), physical footprint 38.8M (peak 39.0M) from vmmap. After capture-inbox drive: RSS 163392 KiB. One run, one sample each. Treat as an order-of-magnitude baseline only.
- Package: bundle 35295024 bytes (33.66 MiB), executable 27235376 bytes, libSqlitecore.dylib 1970160 bytes, pdfium.wasm 6000059 bytes, 6 notice files plus index. Source builds: build/reader-e2e 36546818 bytes, frontend/dist 372K total. Harness limit 250 MiB passes with large margin.

## Screenshots, themes, widths, accessibility

- Screenshot inventory (scratch runs/, hashes in evidence.json per run): capture 4, reader 3, today 2, library 2, notes 2, agent pi 10 plus restart 2, relations pi 8, relations fx 8, corpus 14, legacy workflow 3. All captured at 2640x1760 physical pixels (1320x880 CSS at 2x).
- Themes: corpus checks measured light surface oklch(0.965 0.004 265 / 0.62) and dark oklch(0.169 0.004 265 / 0.6), restored the original system theme (Dark), screenshots 10-theme-light.png and 11-theme-dark.png. Screenshots stay in scratch per the license guard.
- Widths: DESIGN.md breakpoints are 1120, 860, and 760 px in frontend/src/styles.css (read, not resized). The corpus drive verified the narrow detail entry has role dialog when toggled, and Insights grid is 2 columns with no-detail at the default window. No driver resizes the window, so sub-1120 layouts have no pixel-proven screenshot at baseline. This is an explicit unmeasured row in matrix.md.
- Accessibility evidence measured: Escape returns focus to the Ask Agent entry; Escape closes the Tag Manager dialog; sidebar toggle aria-expanded true and persisted; both Insights charts role img with accessible names stating the same totals as the service, each with an equivalent data table (17 rows total); Command-N opens capture; Enter on a focused Library card opens Reader; mixed-language note renders with 0 px horizontal overflow; chart hover/keyboard pick and live region are covered by frontend DOM tests in log 05, not by the real-app drive.

## Preserved databases

Copied before cleanup with scripts/preserve-db.py, then dumped with scripts/dump-sqlite.py. All dumps: integrity ok, foreign_key_check empty, schema migrations [1,2,3,4,5], 39 tables including FTS5 shadow tables. Full normalized rows are in each normalized/tables.json in scratch. Journeys: raws stay local under .scratch/nsh-migration/baseline/dbs/.

| Journey | DB bytes | DB SHA-256 (backup copy) | Blobs | Total rows | content_items |
| --- | --- | --- | --- | --- | --- |
| capture-inbox:bl2-capture | 491520 | fa9b80354b2c4c84540d7b4c4b1b31defbc363941c8b49f40544a99b8288916b | 2 | 101 | 2 |
| reader-controls:bl2-reader | 491520 | 22e5cbfa4cfbaf7bfc70b8a8f39c4d868b67ca5a0c4bff8555f716530c1f641e | 2 | 102 | 1 |
| today-queue:bl2-today | 507904 | db8a672a66e9d202a3b81eb60588f3bb65758fb3d44568cc2ca71aef72010964 | 4 | 155 | 2 |
| library-views:bl2-library | 507904 | 035d71c14633dc3d6dfe132cc5b13d72b29bed531a43f3e1163d3642921f9d60 | 4 | 150 | 2 |
| notes-selections:bl2-notes | 491520 | 90619c851261454c0a17de6fae4cf4184525e443e23bd34a0ee0c5877f2c6977 | 2 | 111 | 1 |
| relations-tags:bl2-relations-pi | 536576 | b831f10fc7e29bec196c15e4285ec839f756eb7c57a7ce90bc87cc947d605eb4 | 8 | 409 | 5 |
| agent-summary-chat:bl2-agent-pi-after-restart | 507904 | 9c24dd2bb293f3c8faecd8acc7294dfb6b0352b63e8edd8a37199feb494c6fdb | 2 | 224 | 1 |
| corpus-acceptance:bl-corpus-1 | 11145216 | 5109c325ab6997f7b1ca3afbda4f6f12e5a33c46d2407bca5e874376bb06f469 | 45 | 82261 | 25 |
| legacy-perf-1000 | 6885376 | 882be21519990d17d339479cea06906c7facb7d96934e52322f631b50cf2f63c | 2 | 15467 | 1000 |

Corpus DB key counts from the normalized dump: content_versions 25, text_blocks 20429, search_chunks 20435, resources 27, tags 3, tag_assignments 4, tag_audit 8, notes 1, reading_events 9, agent_tasks 2, summaries 1, relations 2, relation_citations 4. Source DB file hash differed from the backup copy hash (SQLite backup rewrites header counters); preserve-manifest.json records both.

Schema facts for migration: user_version 0, encoding UTF-8, journal_mode delete. Version authority is the schema_migrations table (versions 1 to 5), not user_version.

## Unmeasured rows

See matrix.md. Headlines: fx Summary/Chat fails at baseline; sub-1120px screenshot proof does not exist; the native PDF picker cannot be driven by the automation socket (the driver calls ReaderService.ImportPDFPath, the same method the dialog uses, and the default 100-page fixture was absent so a generated 1-page PDF was imported); live public capture and live corpus refetch were not run; pinyin IME composition and the AgentPanel Copy/Regenerate buttons are covered by DOM tests only; no timing in this report is a quiet-machine comparable baseline.
