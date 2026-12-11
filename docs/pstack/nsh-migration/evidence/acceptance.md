# Final acceptance

Code head `d213895` (live agents, refetch, recommendations and shortcuts). One
command ran every gate and wrote its logs under
`.scratch/nsh-migration/runs/acceptance/20261211T033146Z/`:

```bash
tools/verify/acceptance.sh
```

Result: 15 PASS, 1 manual smoke, 0 FAIL.

| Gate | Result | Evidence |
| --- | --- | --- |
| `nsh check` | PASS | `logs/nsh-check.log` |
| `nsh build` | PASS | `logs/nsh-build.log` |
| Headless suite, 22 files | PASS | `logs/headless.log`; each file gets its own scratch HOME/data dir |
| Real macOS suite, 4 files / 22 journeys | PASS | `logs/macos.log` |
| Python suites, 74 tests | PASS | `logs/python.log`; corpus collector also passes |
| Vendor check, 10 files | PASS | `logs/vendor.log` |
| Offline migration, 9 libraries | PASS | `logs/offline.log`; backup, byte-identical double conversion, fail-closed tamper, 2->1 recovery |
| Corpus twice and six anomalies | PASS | `logs/corpus.log`; 50/50 checks, 20 items/20 versions, NIST 160,142 chars |
| `nsh package --target macos` | PASS | `package/Max Reader.app`, 56,236,749 bytes (53.63 MiB) |
| Strict codesign | PASS | `logs/codesign.log` |
| Packaged 7 rows | PASS | `packaged/final/evidence/slice1/evidence.json`; `environmentOverrideProven` |
| Packaged evidence revalidation | PASS | `logs/packaged-evidence.log` |
| Packaged cleanup | PASS | `logs/packaged-cleanup.log` |
| Packaged visual and keyboard states | PASS | `docs/pstack/nsh-migration/evidence/ui/packaged-*.png` |
| Packaged performance | PASS | `perf.json` |
| `nsh run` | PASS (manual) | built and connected to the macOS host, then disconnected by `timeout` |

## Performance

`perf.json` measured three cold launches and three launches over the converted
1,000-item `legacy-perf-1000` store, each in a new scratch HOME and bundle clone.

- Process start: 154, 169 and 171 ms. The 3.1-3.9 s "cold launch" figure is the
  first accessibility snapshot, not app readiness; the snapshot tool is the
  limiter. Legacy process-to-window was 0.861 s, so this is not a like-for-like
  comparison and no speed claim is made.
- Idle RSS: 132-135 MB on the empty store and 128-135 MB on the 1,000-item
  store. Legacy idle was 125,952 KiB; the medians are comparable.
- Long library work: one 30-item page from 1,000 stored items, 1,000 versions
  and 1,000 blocks. The measured work is the page, not the whole store.
- Bundle: 53.63 MiB versus the legacy 33.66 MiB. The increase is the NSH host,
  PDF.js/Readability and the QuickJS bytecode.

## Gaps carried in the handoff

- The app has no search command or Tag focus shortcut. Capture, Shortlist,
  Archive and Agent shortcuts are covered.
- The real NSOpenPanel pick was not driven. The headless picker path passes.
- Motion is a reduced-motion navigation pass, not a per-frame suppression audit.
- Agent binary paths are allowlisted as the operator's absolute Pi and fx paths.
- Relation discovery is relation-only. Recommendations and tag operations from
  the legacy envelope are not implemented.
- One pending Tag delete proposal from the preserved data has no representation
  in the new store. Resolved proposals survive in the tag audit rows.
- The operator's legacy library is empty, so a populated operator library
  remains untested.
