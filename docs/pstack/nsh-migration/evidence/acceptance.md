# Final acceptance

Code head `e2c81eb` (post review fixes and fix verification). One command ran
every gate and wrote its logs under
`.scratch/nsh-migration/runs/acceptance/20261210T194920Z/`:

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
| `nsh package --target macos` | PASS | `package/Max Reader.app`, 56,233,153 bytes (53.63 MiB) |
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

- Process start: 186, 190 and 237 ms. The 3.5-3.6 s "cold launch" figure is the
  first accessibility snapshot, not app readiness; the snapshot tool is the
  limiter. Legacy process-to-window was 0.861 s, so this is not a like-for-like
  comparison and no speed claim is made.
- Idle RSS: 122-132 MB on the empty store and 137-141 MB on the 1,000-item
  store. Legacy idle was 125,952 KiB; the medians are comparable.
- Long library work: one 30-item page from 1,000 stored items, 1,000 versions
  and 1,000 blocks. The measured work is the page, not the whole store.
- Bundle: 53.63 MiB versus the legacy 33.66 MiB. The increase is the NSH host,
  PDF.js/Readability and the QuickJS bytecode.

## Gaps carried in the handoff

- Live Find connections with a real provider is unverified. Deterministic
  parser, runner, storage and UI tests pass; the test hosts cannot spawn the
  provider and the packaged capture modal did not submit under automation.
- Agent reading recommendations are preserved by the converter and validator,
  but the Today UI still returns an empty `recommendations` list.
- Packaged UI cancellation and the real NSOpenPanel pick were not driven.
- A succeeded item has no refetch action, so a changed source produces a new
  version only through a failed retry.
- App-wide keyboard shortcuts and per-frame motion suppression are not measured.
- The operator's real library was never opened. All migration evidence uses
  preserved copies; a real library import is a separate read-only operator step.
