# Final acceptance

Code head `f5db3f150b1f9411e4404b06b97838474fe67daf`. One command ran every gate and wrote its logs under `.scratch/nsh-migration/runs/acceptance/20261214T105115Z/`：

```sh
tools/verify/acceptance.sh
```

Result: 17 PASS, 1 manual smoke, 0 FAIL.

| Gate | Result | Evidence |
| --- | --- | --- |
| `nsh check` | PASS | `logs/nsh-check.log` |
| `nsh build` | PASS | `logs/nsh-build.log` |
| Headless suite, 25 files | PASS | `logs/headless.log`; each file gets its own scratch HOME and data directory |
| Real macOS suite, 6 files | PASS | `logs/macos.log` |
| Python suites, 74 tests plus 41 driver tests | PASS | `logs/python.log` |
| Vendor check, 10 files | PASS | `logs/vendor.log`; `--bootstrap` creates the pinned source when absent |
| Offline migration, 9 libraries | PASS | `logs/offline.log`; backup, byte-identical double conversion, fail-closed tamper, 2->1 recovery |
| Corpus twice and six anomalies | PASS | `logs/corpus.log`; 50/50 checks, 20 items and 20 versions |
| `nsh package --target macos` | PASS | `package/Max Reader.app`, 56,261,877 bytes |
| Strict codesign | PASS | `logs/codesign.log` |
| Packaged 7 rows | PASS | `packaged/final/evidence/slice1/evidence.json` |
| Packaged evidence revalidation | PASS | `logs/packaged-evidence.log` |
| Packaged cleanup | PASS | `logs/packaged-cleanup.log` |
| Packaged visual and keyboard states | PASS | `logs/packaged-visual.log`; `docs/pstack/nsh-migration/evidence/ui/`, including the 960 by 600 minimum-window journey |
| Reduced-motion audit | PASS | `logs/motion.log`; Button and Dialog trace plus PID-isolated 60 fps frame audit |
| Native PDF picker | PASS | `logs/pdf-picker.log`; real NSOpenPanel selection and page-1 PDF block |
| Packaged performance | PASS | `perf.json` |
| `nsh run` | PASS (manual) | `docs/pstack/nsh-migration/evidence/nsh-run-smoke.log`; built and connected to the macOS host, then disconnected by `timeout` |

## Performance

`perf.json` measured three cold launches and three launches over the converted 1,000-item `legacy-perf-1000` store. Each sample used a new scratch HOME and bundle clone.

- Process start: 154.0, 183.8, and 200.8 ms for the empty store. 177.8, 195.3, and 189.1 ms for the 1,000-item store.
- First accessibility snapshot: 1,111.4 to 1,493.0 ms. The snapshot call is the limiter, so no legacy speed claim is made.
- Idle RSS: 137,568 to 142,240 KiB. The whole process is counted.
- Long library work: one 30-item page from 1,000 stored items, 1,000 versions, and 1,000 blocks. The measured work is the page, not the whole store.
- Bundle: 56,261,877 bytes, 53.65 MiB.

## Remaining limits

- A fresh checkout has no preserved schema-5 copies under `.scratch/`. `acceptance.sh` records an explicit SKIP for the offline proof in that case. The recorded run above used the nine preserved copies and passed.
- The operator's legacy library is empty. Read-only conversion succeeded with zero items, so a populated operator library remains untested.
- Live discovery is proven for both Pi and fx through `tools/verify/agent_discovery_live.sh`. The shipped fx Find connections button path remains unproven because its window repeatedly disappeared during UI verification. Pi succeeded through the shipped packaged UI. Live Chat cancellation is proven through `tools/verify/packaged_agent_live.py --mode cancel`. A packaged live Summary and a packaged streamed Chat answer are not claimed by this acceptance run.
- The 1,000-assignment Tag merge timing gate is not part of the current acceptance script. Correctness and undo behavior remain covered by core and macOS tests.
