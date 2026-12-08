# PR-09 packaged acceptance evidence

Result: PASS for the local debug package and the initial-version acceptance predicate. The package is not published.

PR: [#10](https://github.com/Wade11s/Max/pull/10). App package head `df7e8dca5b1f43cd774e1405104c5e086a38ddfa` (`gitDirty: false`). Verification driver head `71d18e1` for the final fx Relation retry; no product code changed after the package head.

## Package

| Field | Value |
| --- | --- |
| Path | `build/package/darwin-arm64/Max Reader.app` |
| Bundle bytes | 35,228,189 (33.6 MiB) |
| Bundle limit | 250 MiB |
| Executable SHA-256 | `25811322bcb0168064402796352352dea382652690a294688d3638749ee64787` |
| Identifier / version | `com.max.reader` / `0.1.0` |
| Build tags | `e2e` |
| Automation | linked in the debug executable; absent from a fresh release build |
| Manifest | [`package/asset-manifest.json`](pr-09/package/asset-manifest.json) |

Package checks: 15 in `tools/package/build_app.py` and 31 in `tools/package/verify_app.py`, all pass, including a fresh release build with zero `mygo/plugins/automation` symbols and `codesign --verify --deep --strict`.

| Asset | Bytes | SHA-256 | Source |
| --- | --- | --- | --- |
| `Contents/Resources/libSqlitecore.dylib` | 1,970,160 | `6834cd1cf7f48647276144ad5afb669edcd0c6c4ad169eebbc24a1cd1624abdb` | MyGo 0.11.1 published darwin-arm64 SQLite module |
| `Contents/Resources/pdfium.wasm` | 6,000,059 | `f418f31e8d51cbc3619730ceb536ff45edcfd1548c57406c56af3b752d42dada` | go-pdfium 1.21.6 `internal/pdfium_wasm/pdfium.wasm`; the same bytes are linked into the executable |
| `Contents/Resources/third-party/THIRD_PARTY_NOTICES.md` | 3,577 | `1460f34e26fbc898ae21e2dd2872961e6a741d17435de44b0ba0380cb37ebf1e` | shipped notice index |

The bundle ships verbatim license texts for MyGo, SQLite, readeck readability, PDFium, wazero, the ACP Go SDK, go-pdfium, purego, cascadia, go-shiori/dom, chardet, uuid, dateparse, go-commons-pool, x/net, x/sys, x/text, React, and React DOM in `Contents/Resources/third-party/licenses/`.

## Packaged cold launches

Five fresh data directories, each launched to `dataset.appReady`, checked empty, then cleaned. Limit: median 10 seconds.

| Sample | Seconds | Empty first launch | Cleanup |
| --- | --- | --- | --- |
| 1 | 1.417 | yes | yes |
| 2 | 1.094 | yes | yes |
| 3 | 0.834 | yes | yes |
| 4 | 0.814 | yes | yes |
| 5 | 0.737 | yes | yes |

Median 0.834 s, range 0.737 to 1.417 s, zero errors. Raw record: [`package/launch-samples.json`](pr-09/package/launch-samples.json). These are local debug-launch records, not a speedup claim.

## Acceptance runs

Every drive used the packaged executable SHA `25811322...`. Each run cleaned up and passed `evidence` with `ok: true, cleaned: true` and no problems.

| Run | Feature | Agent | Checks | Seconds | Record |
| --- | --- | --- | --- | --- | --- |
| Corpus | `corpus-acceptance` | Pi | 115 | 104.0 | [`corpus/evidence.json`](pr-09/corpus/evidence.json) |
| Agent | `agent-summary-chat` | Pi | 67 | 132.9 | [`agent-pi/evidence.json`](pr-09/agent-pi/evidence.json) |
| Restart | `restart` after Pi drive | Pi | 15 | 3.0 | [`agent-pi/restart.json`](pr-09/agent-pi/restart.json) |
| Agent | `agent-summary-chat` | fx | 71 | 135.9 | [`agent-fx/evidence.json`](pr-09/agent-fx/evidence.json) |
| Restart | `restart` after fx drive | fx | 15 | 3.1 | [`agent-fx/restart.json`](pr-09/agent-fx/restart.json) |
| Relations | `relations-tags` | Pi | 42 | 80.9 | [`relations-pi/evidence.json`](pr-09/relations-pi/evidence.json) |
| Relations | `relations-tags` | fx | 45 | 176.8 | [`relations-fx/evidence.json`](pr-09/relations-fx/evidence.json) |

The five earlier mapped features also pass against the same bundle: `capture-inbox` 13 checks, `reader-controls` 18, `today-queue` 14, `library-views` 10, `notes-selections` 14. See [`checks/feature-cycles.json`](pr-09/checks/feature-cycles.json).

## Corpus and anomaly predicate

- 20 items imported: Blog 5, X Post 5, Tech Report 5, Paper 5. All succeeded and kept their type.
- Import one: 3.38 s. Import two: 1.18 s. After the second import: 20 items, 20 versions, no duplicate assignment; the open item still `reading`.
- Six anomaly paths ran: alias redirect resolved to the canonical item, dead link `not_found`, restricted `restricted`, missing body `missing_body`, long report more than 100,000 normalized bytes, and the recorded NCSC prompt-injection blog stored as readable data.
- Failed extractions expose zero blocks and cannot start a Summary.
- The corpus and anomalies leave 24 items. A separate PDFium import adds one, for 25 final items.
- The prompt-injection item produced a Chinese Summary with exact citations, no answer envelope, and remained `unread`. A quoted instruction appears only inside a citation.
- Reading: Finish read, Reopen, Finish skimmed, Reopen left seven reading events; weekly review kept one finished and one skimmed.
- Today before any Agent task: one `continue` and one `shortlist`, zero recommendations, zero Agent tasks.
- Timeline acquisition saved 24 with the matching remaining total. Completion history kept both `read` and `skimmed` for the reopened item.
- Human Tag: UI create, UI assignment, UI rename. Origin `human`, stable ID, alias retained. The assignment survived the second import and later Agent tasks.
- Themes: light body `rgb(247, 248, 248)`, dark body `rgb(1, 1, 2)`, system setting restored.
- Keyboard: Command-N opened capture; Enter on a focused Library card opened Reader; Escape closed the Tag Manager.
- Mixed language: a Chinese and English note rendered with horizontal overflow at most 1 px.
- Corpus Relation: directed from the X post, scoped to both versions, origin `agent`, status `suggested`, both-side citations exact, task 68.0 s inside the 240 s budget. One attempt succeeded.

## Agent predicate

Both adapters used provider `magpie` and model `dgx-spark/Inkling-2-Mini` in the request, the stored task, and the runtime identity.

- Pi: Chinese Summary and Chat, every claim and reply cited, every citation opened its exact source slice, Regenerate produced a new version, Save to Note kept identity, cancellation wrote no artifact, six Summary samples created valid versions. 67 checks.
- fx: the same journey through the same visible controls, no bootstrap text in any artifact, no permissions or tools granted, 71 checks.
- Restart after each drive: the running task became `failed` with `interrupted`, kept its runtime model, carried no result resource, added no Summary, Chat, or task rows, and the detail panel showed the interrupted reason. 15 checks each.
- Relations: Pi and fx both created directed, version-scoped, evidence-backed relations; Pin, Dismiss, later-version suggestion, merge Undo, confirmed deletion, and recommendation separation passed. fx samples: 68 s and 103 s. The later-version first attempt succeeded in the final fx run.
- No duplicate artifacts were created after cancellation or restart.

## Repository checks

| Check | Result |
| --- | --- |
| `gofmt -l .` | empty |
| `CGO_ENABLED=0 go vet ./...` | pass |
| `CGO_ENABLED=0 go test -count=1 ./...` | pass |
| `CGO_ENABLED=1 go test -race -count=1 ./...` | pass |
| `bun run typecheck` | pass |
| `bun run test:web` | 32 tests, 7 files, pass |
| `bun run build:web` | pass |
| `bun run generate` | no client drift |
| `python3 tools/corpus/collect.py --check-only` | 20 items, 3 clusters, 20 relations, 6 cases |
| `python3 tools/corpus/collect.py --offline` | replay case pass, 5 live cases not run offline |
| `python3 tools/verify/selftest.py` | 32 contracts, exit 0 |
| `python3 tools/package/verify_app.py` | 31 checks, exit 0 |

Logs: [`checks/`](pr-09/checks/).

## Evidence files

File sizes, hashes, and the complete copied set are in [`pr-09/manifest.json`](pr-09/manifest.json).

- [`corpus/`](pr-09/corpus/): corpus run record, report, and screenshots for empty first launch, 20-card Library, Today without Agent, injection Summary, corpus Relation, dark theme, and mixed-language Reader.
- [`agent-pi/`](pr-09/agent-pi/): Pi Summary, Chat, cancellation, and restart record.
- [`agent-fx/`](pr-09/agent-fx/): fx Summary, Chat, and restart record.
- [`relations-pi/`](pr-09/relations-pi/) and [`relations-fx/`](pr-09/relations-fx/): relation, citation, merge audit, deletion proposal, and recommendation records.
- [`package/`](pr-09/package/): asset manifest, package verification, and five launch samples.
- [`checks/`](pr-09/checks/): Go, frontend, corpus, selftest, and feature-cycle logs.

## Remaining gaps

- No distribution signing, notarization, installer, or publication. The app is ad hoc signed for local launch only.
- The corpus is served from a local fixture host because raw fixtures are not redistributable and live collection is quota-limited. Fetch, parse, sanitize, dedup, and persistence are the production paths.
- The PDFium check imports a generated one-page PDF because the PR-03 100-page fixture is outside this worktree. The bundle asset is hash-pinned to go-pdfium.
- Relation output validation is stochastic. A model can quote a candidate passage outside the supplied blocks, or propose deleting an unknown Tag. The driver records attempts and retries; no validator was weakened. The final corpus run succeeded on its first pair, and the final fx later-version run succeeded on its first attempt.
- One intermediate Pi agent drive timed out waiting for its fifth Summary sample and was rerun at the same app SHA; the recorded final Pi run passed 67 checks. One intermediate fx relations drive failed the later-version output validation and was rerun; the recorded final fx run passed 45 checks.
- The fx auth-failure path is still replayed only, because this machine is already signed in.
