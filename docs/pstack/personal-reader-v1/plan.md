# Personal reader initial-version implementation plan

Status: ready for execution. Both architecture verification rounds and the independent corpus acceptance are complete.

## What changes

This plan builds a local macOS reading app with an English MyGo and React UI, a Go domain core, SQLite persistence, local content files, human and Agent tagging, local Pi Summary and Chat, explained Relations, and fx over ACP v1.

The implementation follows `requirements.md`, `architecture.md`, and `DESIGN.md`. The independently collected corpus and the target model `magpie/dgx-spark/Inkling-2-Mini` are acceptance dependencies.

## Exit predicate

The run is complete when a local debug-packaged macOS app passes the full corpus acceptance with:

- Twenty primary items and six deterministic anomaly cases.
- Repeated import without duplicates.
- Reading, skim, Archive, Timeline, Today, Notes, and Tag behavior.
- Reversible Agent Tag creation and merge, plus confirmed deletion.
- Exact citations and directed explained Relations.
- Pi and fx using the exact target provider and model.
- Cancellation and restart without duplicate artifacts.
- Repository format, lint, unit, integration, and UI verification checks.
- Independent cross-provider review and current-head evidence for every merged PR.

The run excludes deployment, installer publication, multi-document synthesis, Wiki, sync, and non-macOS release verification.

## Repository bootstrap

`BOOT-000` establishes the initial `main` commit. The repository currently has no commits, so the first PR needs a base.

Bootstrap contains only:

- `.gitignore` and a minimal `README.md`.
- `DESIGN.md`.
- The confirmed files under `docs/pstack/personal-reader-v1/` and `docs/pstack/personal-reader-architecture/`.

Bootstrap adds no application behavior. A normal push to an empty remote `main` is allowed after GitHub authentication and connectivity recover. No force-push is allowed. If the remote is not empty, stop bootstrap and reconcile the remote history before opening PRs.

Planned PR IDs below are stable plan identifiers. Replace them with GitHub PR numbers when the owner opens each PR.

## Dependency graph

```text
BOOT-000
├── PR-01 corpus
└── PR-02 domain and store
      └── PR-03 desktop capture (also waits for PR-01)
            └── PR-04 reading workflows
                  └── PR-05 verification skill
                        └── PR-06 Pi Agent
                              └── PR-07 Relations and Agent tags
                                    └── PR-08 fx ACP v1
                                          └── PR-09 packaged acceptance
```

PR-01 and PR-02 can have different owners in parallel. Every later PR depends on the preceding verified and merged PR. Each owner branches from current `main`. Do not stack feature branches.

Only the parent writes `docs/pstack/personal-reader-v1/todo.md` and `decisions.tsv`. Delegates write their scoped source and evidence files.

## Shared merge gate

Every PR must pass the repository format, lint, unit, and integration commands. Before review, run `no-comments`. Open the PR early enough for CI, but request final verdicts only at a code-ready head.

Two fresh verifiers who did not write the code must review each PR. Use at least two different real providers. One lane audits the diff and reruns repository checks. One lane drives the real artifact through the project verification skill or the named driver. Both must return evidence at the exact head SHA.

Merge only when CI is green, findings are resolved or disproved, and the verdicts cover the current patch. Re-check trunk before merging. Re-run checks on the merge result when trunk changed a caller, dependency, shared file, or CI definition. The operator's grant covers only these planned PRs.

Performance budgets below are regression guards, not speedup claims. Record the first valid measurement as the baseline. Later PRs compare against the preceding trunk measurement. Run five samples for timing checks, record the median and range, count errors, and confirm that the expected work occurred. Record machine load and the limiter for any reported regression.

## PR-01 independent corpus

**Change.** Add the reproducible corpus manifest, collector, anomaly replays, and corpus CI.

**Dependencies.** BOOT-000.

**Files.**

- `corpus/**`
- `tools/corpus/**`
- `.github/workflows/corpus.yml`

**Observable result.** Twenty public items, five per content type, three topic clusters, evidence-backed directed Relations including required contradictions, and six deterministic anomaly cases. Raw text remains in `.cache/corpus` unless redistribution is allowed.

**Unit checks.** Validate schema, IDs, URLs, relation targets, relation types, cluster coverage, and license records. Test that only an explicit TinyFish quota error triggers `firecrawl-local`, non-quota errors do not, and provider metadata is recorded.

**Live checks.** Run three full collections. The final two runs must produce identical case verdicts and leave lock and fixture bytes unchanged. Run the recorded restricted response without depending on a live remote restriction. When TinyFish quota is exhausted, prove the real local `firecrawl-local` fallback fetches the required sources and records its provider identity.

**Performance check.** Measure five `--check-only` runs. Fail if median validation exceeds 2 seconds or any run errors. Fail if committed redistributable fixture bytes exceed 5 MiB. Record the first measurement as the baseline.

## PR-02 domain, blobs, and SQLite

**Change.** Add pure domain records and transitions, the content-addressed blob store, MyGo SQLite migrations, bounded reads, and fixed-batch writes.

**Dependencies.** BOOT-000.

**Files.**

- `go.mod`, `go.sum`
- `internal/domain/**`
- `internal/store/**`
- `internal/blob/**`
- `internal/testutil/**`
- `.github/workflows/go.yml`

**Observable result.** A real SQLite database preserves domain invariants, reading history, directed Relations, Tag merge undo, task uniqueness, and restart recovery without a UI.

**Unit checks.** Re-run the nine SQLite behavior checks on MyGo `v0.11.1`. Test Open, Finish, Reopen, immutable ReadingEvent history, TodayOverride, saved Passages, directed version-scoped Relations, Tag merge roles, confirmed deletion, task idempotency, and blob atomicity. Run race and crash-point tests.

**Live checks.** Exercise the store through its public Go API against a temporary file. Kill and reopen during extraction and task states. Prove that current state and history survive without duplicates.

**Performance check.** Seed 1,000 items. Measure five paged reads of 100 items. Fail if median exceeds 250 milliseconds, errors occur, a query omits its bound, or results are incorrect. Record the baseline for later UI and Agent PRs.

## PR-03 desktop shell and capture

**Change.** Add the MyGo and React desktop shell, typed IPC, URL and PDF capture, extraction, Inbox, Library, Reader, and local persistence.

**Dependencies.** PR-01 and PR-02.

**Files.**

- `cmd/reader/**`
- `internal/ingest/**`
- `internal/app/capture.go`
- `internal/ipc/**`
- `frontend/**`
- `package.json`, `bun.lock`, TypeScript, Vite, and MyGo config files
- `automation_e2e.go`
- Development launch scripts

**Observable result.** A user can launch the real macOS app, capture a URL and PDF, inspect extraction state, open Reader, and find one canonical item in Inbox and Library.

**Unit checks.** Test URL canonicalization, aliases, hashes, parser boundaries, sanitization, extraction quality, DTO validation, and frontend formatting. Regenerate the MyGo client and fail on drift.

**Live checks.** Drive the real Webview through MyGo automation. Capture representative Blog, X Post, Tech Report, and Paper items. Repeat capture. Exercise restricted, missing-body, and long-PDF cases. Test large PDF transfer and use chunking only if the direct Bind call fails.

**Performance check.** Measure five cold launches to a usable empty Library. Fail if median exceeds 5 seconds. Measure the 100-page PDF extraction five times with local bytes. Fail if median exceeds 60 seconds, extraction errors, or required phrases disappear. Record both baselines.

## PR-04 reading workflows, Notes, and human Tags

**Change.** Add Today, Timeline, Weekly Review, reading transitions, Shortlist, Archive, saved views, Markdown Notes, Highlights, saved Passages, and human Tag management.

**Dependencies.** PR-03.

**Files.**

- Reading, Tag, Note, and view files under `internal/domain/`, `internal/store/`, and `internal/app/`
- Related IPC services
- Today, Timeline, Notes, Reader, and Tag frontend files

**Observable result.** A user can complete the reading loop without an Agent, retain history after Reopen, edit Notes, and organize Resources with Tags.

**Unit checks.** Cover every transition, skim behavior, Archive independence, Today reorder and hide, weekly counts, saved filters, Note revisions, selection anchors, human rename, and delete confirmation.

**Live checks.** Drive capture, Open, progress, Finish read, Finish skim, Reopen, Archive Undo, Today reorder and removal, Timeline history, saved views, text selection, Note editing, and Tag operations in the real app.

**Performance check.** Seed 1,000 items. Measure five Today, Timeline, and filtered Library refreshes. Fail if any median exceeds 2 seconds, results are wrong, or the main document gains horizontal overflow at the target viewport. Compare with PR-02's store baseline and name the limiting layer if it regresses.

## PR-05 project verification skill

**Change.** Generate the project-local `verify-reader` skill and the smallest reusable real-app driver.

**Dependencies.** PR-04.

**Files.**

- `.agents/skills/verify-reader/**`
- `tools/verify/**`
- Verification documentation and evidence paths

**Observable result.** A cold agent can launch, doctor, drive, capture evidence, and clean up the real app using only the generated skill.

**Unit checks.** Validate driver argument parsing, socket ownership, timeout handling, process cleanup, and evidence schemas.

**Live checks.** Execute the generated skill end to end against an empty data directory and one mapped feature. Prove launch readiness, user-path interaction, visible state, persisted side effects, screenshot evidence, cleanup, and evidence survival.

**Performance check.** Measure five launch, doctor, drive, and cleanup cycles without rebuilding. Fail if median exceeds 60 seconds or any process, socket, or data directory leaks. Record the baseline.

## PR-06 local Pi Agent

**Change.** Add persistent Agent tasks, context packing, structured output, citations, Pi RPC, Summary, and item Chat.

**Dependencies.** PR-05.

**Files.**

- `internal/agent/**` except `internal/agent/acp/**`
- Agent task files in `internal/domain/`, `internal/store/`, `internal/app/`, and `internal/ipc/`
- Agent frontend panel and task views

**Observable result.** Pi produces Chinese Summary and Chat with exact source citations inside the shared task UI. Tasks cancel, fail, regenerate, and restart without duplicate artifacts.

**Unit checks.** Replay Pi frames, test first-response deadlines, `agent_settled`, unsupported dispositions, output parsing, citation location, task reuse, cancellation, and recovery.

**Live checks.** Use `--model magpie/dgx-spark/Inkling-2-Mini`. Verify `get_state` and assistant metadata. Run Summary and Chat twice through `verify-reader`. Open every citation. Cancel mid-stream and relaunch during a task. Confirm no tool events, hidden credentials, or default-model fallback.

**Performance check.** Fail any Summary or Chat acceptance task that exceeds 120 seconds. Record first-result and total times for five identical requests, but do not claim a model speed comparison. Confirm all five produce valid citations.

## PR-07 Relations and Agent Tags

**Change.** Add relation discovery, directed version-scoped suggestions, evidence, Pin and Dismiss, ReadingRecommendations, and structured Agent Tag operations.

**Dependencies.** PR-06.

**Files.**

- Relation, recommendation, and Agent output files in `internal/domain/`, `internal/store/`, `internal/app/`, `internal/agent/`, and `internal/ipc/`
- Related, Recommendation, Tag audit, and Undo frontend files

**Observable result.** Unread items show explainable connections to prior reading. Agent Tag creation and merge are immediate, auditable, and reversible. Deletion still needs user confirmation.

**Unit checks.** Test candidate limits, invented targets, directed uniqueness, version dismissal, contradictory evidence, visible suggestions, recommendation separation, tag operation validation, merge undo, and prompt-injection refusal.

**Live checks.** Run relation discovery with the target model. Inspect citations in both directions. Pin and Dismiss. Verify that later versions can suggest again. Create and merge Tags through Agent output, repeat the merge, undo it, and confirm a deletion proposal.

**Performance check.** Seed 1,000 assignments. Measure five Tag merges and undos. Fail if median exceeds 2 seconds or counts differ after undo. Fail a Relation task that exceeds 240 seconds. Record errors and invalid proposals in every sample.

## PR-08 fx through ACP v1

**Change.** Add the fx ACP v1 adapter behind the existing Runner contract without changing the frontend task flow.

**Dependencies.** PR-07.

**Files.**

- `internal/agent/acp/**`
- Shared adapter tests and `go.mod` or `go.sum`
- ACP evidence and documentation

**Observable result.** The same Summary, Chat, Relation, and Tag task requests run through fx with no adapter-specific UI branch.

**Unit checks.** Replay ACP frames, bootstrap chunks, settlement, cancellation, capability refusal, auth failure, and provider or model mismatch. Pin `coder/acp-go-sdk` `v0.20.0`.

**Live checks.** Launch fx with `FX_PROVIDER=magpie` and `FX_MODEL=dgx-spark/Inkling-2-Mini`. Verify session options and `session/set_config_option` responses. Run each initial task kind through the same UI used for Pi. Confirm bootstrap text never enters an artifact, no permissions are granted, and no process remains.

**Performance check.** Fail any fx Summary or Chat acceptance task that exceeds 120 seconds or any Relation task that exceeds 240 seconds. Record five valid samples per Summary path without comparing Pi and fx speed.

## PR-09 packaged acceptance

**Change.** Package the local debug app with required native assets and complete the final corpus and cross-model acceptance.

**Dependencies.** PR-08.

**Files.**

- Packaging and third-party notice files
- `tools/verify/**` and verification skill updates
- Final evidence under `docs/pstack/personal-reader-v1/evidence/`

**Observable result.** A local debug-packaged `.app` launches with SQLite and PDFium assets and passes the complete initial-version predicate.

**Unit checks.** Verify asset manifests, license notices, package paths, isolated launch configuration, and release exclusion of automation outside the debug verification build.

**Live checks.** Launch the packaged app. Run the full 20-item corpus twice, all anomaly replays, reading and Tag history, citations, Relations, Pi, fx, cancellation, restart, themes, keyboard flows, and normal empty first launch. Capture evidence at the final head.

**Performance check.** Measure five packaged cold launches. Fail if median exceeds 10 seconds. Fail if the app bundle exceeds 250 MiB. Record the final sizes, timings, errors, and asset checks. Do not publish the package.

## Final review and handoff

After PR-09, the parent audits all PR verdicts, heads, merge states, and evidence. It audits `decisions.tsv` against the session transcript and requests the required different-provider trail review. Unresolved gaps remain explicit. The run stops only when the exit predicate holds or a genuine external blocker prevents further progress.
