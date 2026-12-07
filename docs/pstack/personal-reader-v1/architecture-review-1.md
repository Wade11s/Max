# Architecture verification round 1

The independent Grok verifier returned ISSUES on the first synthesized architecture. It performed a document review only.

## Blockers

1. Reopen cleared the only current completion fields. The architecture lacked an immutable ReadingEvent record for completion history and weekly review.
2. Agent tagging had policy but no legal execution channel. Pi and fx had no tools, while structured output allowed only Summary, Relation, and Chat artifacts.
3. Today order and removal had no persisted owner or record shape.

## Follow-ups

The review also flagged:

- Missing `unread` to `reading` transition and explicit skim command.
- Missing saved-passage creation and text-selection commands.
- Missing statements for English UI, four content types, reading estimates, weekly review, Timeline counts, filters, saved views, pinned tags, Reader regions, keyboard actions, and citation navigation.
- Missing Note source links, human Tag rename, assignment metadata, default Agent per task kind, and explicit retry with another Agent.
- A conflict between resource-scoped Relation uniqueness and version-scoped dismissal.
- Missing exact Pi and fx target-model selection mechanisms and credential non-exposure.
- Missing paywall prohibition, deterministic corpus composition, normal first-launch exclusion, and several acceptance checks.

## Parent response

The parent edited `architecture.md` to add:

- Append-only ReadingEvent history and explicit Open, Finish, and Reopen behavior.
- Persisted TodayOverride and ReadingRecommendation records owned by Go.
- Structured `tag_operations` with provenance and deletion proposals that need later user confirmation.
- Save Passage and all text-selection commands.
- A product views and presentation section.
- Version-scoped directed Relation uniqueness and dismissal.
- Exact Pi `--model magpie/dgx-spark/Inkling-2-Mini` selection and fx environment overrides with ACP readback.
- Credential non-exposure, paywall prohibition, and expanded deterministic acceptance coverage.

Round 2 must verify these changes and the full requirements, not assume that the response is correct.
