# Personal Reader v1 final report

## Status

The confirmed macOS initial version is implemented, merged, and accepted as a local debug-packaged app. The package is not published. No installer, distribution signing, notarization, deployment, account system, sync service, server sidecar, or fallback model was added.

PR-09 merged as `d168d6f4470d720d80660312e8a2ed930cbcdfd4`. Merge-result Go, race, frontend, corpus, verification-selftest, and package checks passed.

## Delivered pull requests

| Phase | PR | Merge commit |
| --- | --- | --- |
| Independent corpus | #1 | `a27ad01` |
| Domain, blobs, and SQLite | #2 | `3b884d6` |
| Desktop capture | #4 | `fad4b6b` |
| Reading workflows, Notes, and human Tags | #5 | `d04be64` |
| Real-app verification skill | #6 | `333f197` |
| Local Pi Summary and Chat | #7 | `44ffd6e` |
| Relations and Agent Tags | #8 | `87b9c7d` |
| fx ACP v1 | #9 | `7ce54f3` |
| Packaged acceptance | #10 | `d168d6f` |

## Accepted behavior

- URL capture, HTML and PDF extraction, canonical deduplication, readable versions, and visible retryable failure states.
- Inbox, Today, Timeline, Library, Reader, reading and skim history after Reopen, Notes, selections, and human Tags with provenance.
- Agent Summary and Chat in Simplified Chinese by default, exact source citations, regeneration, Save to Note, cancellation, restart recovery, and durable task history.
- Directed, version-scoped, evidence-backed Relations with Pin and Dismiss; Agent Tag create, assign, merge, Undo, audit, and confirmed deletion proposals.
- Pi and fx through one application task contract, with provider `magpie` and model `dgx-spark/Inkling-2-Mini` recorded at request, task, and runtime layers.
- Light and dark system themes, keyboard flows, mixed-language text, empty first launch, and isolated verification cleanup.

## Real-artifact evidence

The full evidence index is [`evidence/pr-09-packaged-acceptance.md`](evidence/pr-09-packaged-acceptance.md). Its manifest covers 49 committed records and screenshots.

- Parent and independent packaged corpus runs each passed 116 checks. Each imported 20 items twice, retained five items per type without duplicates, exercised six anomaly paths, and verified Summary, Relation, themes, keyboard, and mixed-language Note behavior.
- Pi Summary/Chat passed 67 checks; fx passed 71. Both restart proofs passed 15 checks.
- Pi Relations/Tags passed 42 checks; fx passed 45.
- Capture, Reader controls, Today, Library, and Notes passed 13, 18, 14, 10, and 14 checks respectively against the final package.
- Five packaged cold launches had median 0.980 seconds and range 0.929–1.112 seconds. Every first launch was empty and cleaned successfully.
- The debug bundle is 35,228,208 bytes (33.6 MiB), below 250 MiB. Its SQLite and PDFium assets are hash-pinned, the full PDFium module is checked in the executable, and a fresh release build excludes automation.
- Final driver selftests passed 33 contracts. Frontend tests passed 32, corpus unit tests passed 41, and Go vet, tests, and race tests passed on the merge result.

Strict output validation remained intact. Model retries were recorded rather than accepted through weaker citation or Relation checks.

## Review and decision-trail audit

- Every feature PR received independent verification before merge. Failed or quota-limited reviews were not counted as approvals.
- PR-08 received backend, frontend, live fx, and deterministic timeout verification. PR-09 received package, live, comment, evidence, and final merge-gate reviews from providers independent of the implementation owner.
- The final gate passed at PR head `6a51f1a603675d488999652eb173b3813f6165ad`; CI passed on that head before merge.
- The merge result passed the repository checks again. No completed Rex delegate remains active, and no deployment or publication step was taken.
- The plan, requirements, architecture, spike report, evidence, and decision log are present under `docs/pstack/personal-reader-v1/`. All planned implementation and acceptance items are complete.

## Declared limits

- fx authentication failure is replay-tested only because the local fx installation is already signed in.
- Packaged corpus acceptance serves pinned collected content through a local fixture host. Production fetch, parse, sanitize, deduplication, and persistence paths are used; raw third-party fixtures are not redistributed.
- The packaged PDFium journey uses a generated one-page PDF when the earlier 100-page development fixture is absent. The bundled PDFium asset itself is hash-pinned.
- Small-model output is stochastic. Invalid citations and Relations can require another attempt; these failures remain visible and are not hidden by fallback models or relaxed validators.
- The app is ad hoc signed for local acceptance only.

## Reproduce

```sh
bun install --frozen-lockfile
python3 tools/package/build_app.py
python3 tools/package/verify_app.py
python3 tools/verify/reader_verify.py benchmark-launch \
  --app 'build/package/darwin-arm64/Max Reader.app' --samples 5
python3 tools/verify/reader_verify.py cycle \
  --app 'build/package/darwin-arm64/Max Reader.app' \
  --feature corpus-acceptance --agent pi --timeout 900
```

See `.agents/skills/verify-reader/SKILL.md` for the complete launch, drive, restart, evidence, and cleanup contract.
