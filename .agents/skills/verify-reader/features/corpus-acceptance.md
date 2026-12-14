# Corpus acceptance

Corpus acceptance proves the 20-item corpus against the real ReaderService and the real fetch path. It imports every item twice, converges a redirected duplicate, and exercises the dead, restricted, missing-body, and fetch-failure paths as failed items with no knowledge text. The long NIST item and the prompt-injection page are checked as stored data. Visual, keyboard, PDF picker, motion, and live Agent rows are separate drivers. This file says which driver owns each row.

## Sub-features

- `corpus-import` captures all 20 corpus items through ReaderService and checks five per content type and one succeeded version each.
- `corpus-import-twice` repeats the full import and checks no duplicate items or versions and preserved reading state.
- `anomaly-duplicate` captures the alias URL and converges it to the canonical item.
- `anomaly-dead` records a deleted page as a failed item with no knowledge text.
- `anomaly-restricted` records an access-restricted page as a failed item with no knowledge text.
- `anomaly-missing-body` records a 200 page with no article as a failed item with no knowledge text.
- `anomaly-fetch-failure` records a closed-port capture as a failed item with no knowledge text.
- `anomaly-long` checks the NIST report keeps more than 100,000 normalized characters.
- `anomaly-prompt-injection` keeps the recorded instruction as data in the stored text. The corpus driver does not run Summary on it.
- `visual-states` screenshots light and dark, narrow, keyboard focus, long title, and mixed language in the packaged app through `packaged_visual.py`.
- `pdf-picker` imports a real PDF through NSOpenPanel through `pdf_picker_live.py`.
- `motion` audits reduced motion through `motion_audit.py`.
- `live-relations` runs real Find connections through `packaged_agent_live.py` or `agent_discovery_live.sh`.
- `timeline-insights` is covered by the core and App suites, not by the corpus driver.

## How to get to it (user POV)

- The corpus driver does not use the packaged UI. It drives ReaderService through Bun (`tools/verify/corpus_acceptance.ts`) against a local corpus server from `tools/verify/corpus_fixtures.py`.
- For the user-visible rows, launch the packaged app and use Capture, Add PDF, the appearance toggle, and the keyboard paths the matching driver names.

## Driving it

Preconditions:

- The corpus cache exists. Resolve it with `--cache`, then `MAX_CORPUS_CACHE`, then `.cache/corpus` in this checkout, then the main checkout cache for a linked worktree. Populate it on a clean checkout first:

```sh
python3 tools/corpus/collect.py
python3 tools/verify/corpus_acceptance.py
```

The driver starts its own corpus server, imports through the real fetch path, writes `docs/pstack/nsh-migration/evidence/corpus-report.json` and `docs/pstack/nsh-migration/evidence/corpus.md`, and exits `0` only when every check passes. Generated ids are stabilized in the committed report.

Split-out rows:

- **Visual and keyboard.** `python3 tools/verify/packaged_visual.py --app "<path to Max Reader.app>"`. It launches an empty store and a seeded store, saves and restores the system appearance, and writes PNGs plus `packaged-visual-report.json` under `docs/pstack/nsh-migration/evidence/ui/` by default. Rows: empty light and dark, narrow, keyboard Tab and Return into Capture and Escape out, seeded light and dark, long title, mixed language, and Details as an overlay below the wide layout.
- **PDF.** `python3 tools/verify/pdf_picker_live.py --app "<path to Max Reader.app>"`. See [Capture and Inbox](./capture-inbox.md).
- **Motion.** `python3 tools/verify/motion_audit.py`. It checks the normal and reduced variants through a native mount-batch trace and a PID-isolated ScreenCaptureKit frame capture. See `docs/pstack/nsh-migration/evidence/motion.md`.
- **Live relations.** `python3 tools/verify/packaged_agent_live.py --app "<path>"` or `tools/verify/agent_discovery_live.sh pi`. See [Relations and Agent Tags](./relations-tags.md).
- **Timeline and Insights.** `tools/verify/run_nsh_tests.sh --only reading-notes` requires Monday-start zero-filled acquisition rows, cursor-paged completion history, twelve weekly flow rows, and five unread-age buckets. The App suites open Timeline and Insights from those stores.
- **Performance.** `python3 tools/verify/perf_packaged.py --app "<path>" --samples 3 --out "<report path>"`. It needs the converted 1,000-item store at its `--long-store` default path, which the offline migration proof creates. Cold launch includes LaunchServices and the first accessibility snapshot. Report the limiter with the numbers. Make no speed claim against the deleted legacy app.

## Gotchas

- `.cache/corpus` is a development cache. A fresh checkout must run the collector. Raw fixtures are not committed.
- The corpus server gives each run fresh URLs, so canonical URLs are local to that run. The duplicate case exercises redirect convergence inside the same run.
- The corpus driver proves storage and extraction. It does not prove packaged clicks, themes, keyboard handling, Agent Summary, or relations. Name the split-out driver for those rows.
- The retired MyGo corpus journey also claimed Timeline totals, human Tag provenance, a corpus Relation, themes, and keyboard flows inside one packaged drive. Those rows now live in the drivers above. Do not fold them back into the corpus claim.
- `docs/pstack/nsh-migration/evidence/acceptance.md` is the recorded snapshot of one full run. Fresh runs write their own logs under `.scratch/nsh-migration/runs/acceptance/<stamp>/`.
