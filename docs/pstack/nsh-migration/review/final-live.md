# Final live verification

Verdict: ISSUES

HEAD: `009802810fc945ecb101a68f243be1304ee5ed42`

Goal: independently re-prove the final NSH migration head on the real macOS host and in a freshly packaged app. The smallest change was to rerun the requested verifiers, inspect their artifacts, and write this report.

## Result

| Check | Result | Evidence |
|---|---|---|
| macOS NSH suite | PASS | 4 test files passed, 0 failed |
| Fresh macOS package | PASS | `nsh package` built `Max Reader.app` |
| Package signature | PASS | `codesign --verify --deep --strict` exited 0 |
| Slice 1 cycle on JSON store | PASS | All 7 rows PASS; verdict PASS |
| Evidence and cleanup | PASS | `evidenceValid: true`, `cleaned: true` |
| Light and dark screenshots | PASS | Pixel AE 3.71982e+06; different hashes |
| Long title wrap | ISSUE | `packaged-long-title.png` is byte-identical to the empty light screenshot and shows no seeded item |
| Narrow Details overlay | PASS with caveat | `packaged-narrow-details.png` shows `Close details` and a real details pane, but no seeded article details |
| Keyboard focus ring | PASS | `capture-button` is focused in AX; the focus screenshot differs from pre-focus and I saw the ring in the crop |
| System appearance restored | PASS | Dark before and Dark after |
| Leftover `Max Reader Verify` processes | PASS | Final process check printed nothing and exited 0 |

## Issues

### Seeded visual state did not reach the screenshots

`packaged_visual.py` exited 0 and wrote `"ok": true`, but the seeded screenshots show the empty library.

- `packaged-empty-light.png`, `packaged-seeded-light.png`, and `packaged-long-title.png` have the same SHA-256: `406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2`.
- Pixel AE between `packaged-seeded-light.png` and `packaged-long-title.png` is 0.
- OCR of `packaged-long-title.png` shows `No items yet. Capture a URL`. It has no `NSH slice one fixture` and no `long synthetic`.
- The generated accessibility report has 0 fixture values and 0 long-title values in every snapshot group.
- The seeded data directory on disk did contain 3 items, including the long-title item. The state file reports `generation: 5`, 3 items, 3 versions, and these titles: `NSH slice one fixture`, `NSH slice one fixture case 2`, and the long synthetic title.

The retry path in `tools/verify/packaged_visual.py` runs once when the seeded AX tree lacks `NSH slice one fixture`. It does not fail after that retry if the fixture is still absent. That let this run report success while the long title, seeded reader, and seeded Details panes were never shown on screen. Root cause of the empty visible store is not established by this run.

### Initial app-name guess

I first ran `codesign` against `Max Reader Verify.app`, which does not exist in the package output. The fresh package contains `Max Reader.app`. I reran the signature check on the real bundle and it passed. The isolated launch clones are named `Max Reader Verify <suffix>`, so the requested process-name check still applies to `Max Reader Verify`.

## Screenshots opened

I opened these produced PNGs directly:

- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-empty-light.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-empty-dark.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-empty-narrow.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-focus.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-capture.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png`
- `/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-seeded-dark.png`

I also opened two crops made outside the checkout to inspect the focus ring:

- `/private/tmp/max-nsh-final-live-state/focus-crop.png`
- `/private/tmp/max-nsh-final-live-state/focus-diff-crop.png`

## Scope note

I did not edit product code, tests, configs, or another hand-written report. The requested verifiers regenerated artifacts under `docs/pstack/nsh-migration/evidence/ui/` and `accessibility.json`, as their commands do. The only hand-written checkout file is this report.

## Command transcript

The full command transcript is below. Helper bodies are printed first so every logged command is reproducible. The final two entries were started together; the process check produced no output with exit 0, and `lsof` produced no output with exit 1.

### Helper scripts

### runlog.sh

```bash
#!/bin/bash
# Print and log one command, then log combined stdout and stderr with its exit code.
set -u
LOG="$1"
shift
{
  printf '$'
  printf ' %q' "$@"
  printf '\n'
} | tee -a "$LOG"
START=$(date +%s)
set +e
"$@" 2>&1 | tee -a "$LOG"
CODE=${PIPESTATUS[0]}
set -e
END=$(date +%s)
printf '[exit %s; %ss]\n' "$CODE" "$((END - START))" | tee -a "$LOG"
exit "$CODE"
```

### pscheck.sh

```bash
#!/bin/bash
ps -axo pid,ppid,comm,args | awk '/Max Reader Verify/ && !/awk/ {print}'
exit 0
```

### package.sh

```bash
#!/bin/bash
set -euo pipefail
cd /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/nsh
nsh package --target macos --out ../.scratch/nsh-migration/runs/verify-live/package
```

### make_fixture.sh

```bash
#!/bin/bash
set -euo pipefail
cd /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot
python3 -c 'import sys, hashlib; sys.path.insert(0, "tools/verify"); from corpus_fixtures import minimal_pdf; from pathlib import Path; p = Path(".scratch/nsh-migration/runs/verify-live-input/fixture.pdf"); p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(minimal_pdf()); print(f"{p} bytes={p.stat().st_size} sha256={hashlib.sha256(p.read_bytes()).hexdigest()}")'
```

### start_fixture.sh

```bash
#!/bin/bash
set -euo pipefail
cd /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot
PDF=.scratch/nsh-migration/runs/verify-live-input/fixture.pdf
LOG=.scratch/nsh-migration/review-live/fixture-8939.log
PIDFILE=/private/tmp/max-nsh-final-live-state/fixture-8939.pid
python3 tools/verify/slice1_fixture_server.py --port 8939 --pdf "$PDF" >"$LOG" 2>&1 &
echo $! >"$PIDFILE"
for _ in $(seq 1 100); do
  if curl -sf http://127.0.0.1:8939/article | grep -q "NSH slice one fixture"; then
    echo "ready pid=$(cat "$PIDFILE")"
    exit 0
  fi
  sleep 0.1
done
echo "fixture server 8939 did not become ready; log: $LOG" >&2
exit 3
```

### stop_fixture.sh

```bash
#!/bin/bash
set -euo pipefail
PIDFILE=/private/tmp/max-nsh-final-live-state/fixture-8939.pid
PID=$(cat "$PIDFILE")
kill "$PID" 2>/dev/null || true
for _ in $(seq 1 100); do
  if ! kill -0 "$PID" 2>/dev/null; then
    echo "stopped pid=$PID"
    exit 0
  fi
  sleep 0.1
done
echo "fixture server pid=$PID still running" >&2
exit 1
```

### appearance.sh

```bash
#!/bin/bash
if value=$(defaults read -g AppleInterfaceStyle 2>/dev/null); then
  printf '%s\n' "$value"
else
  printf 'Light\n'
fi
```

### png_state.sh

```bash
#!/bin/bash
set -euo pipefail
cd /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot
python3 - <<'PY'
from pathlib import Path
import hashlib
out = Path("docs/pstack/nsh-migration/evidence/ui")
names = (
    "packaged-empty-light.png",
    "packaged-empty-dark.png",
    "packaged-empty-narrow.png",
    "packaged-keyboard-focus.png",
    "packaged-keyboard-capture.png",
    "packaged-seeded-light.png",
    "packaged-long-title.png",
    "packaged-narrow-details.png",
    "packaged-seeded-dark.png",
)
for name in names:
    path = out / name
    if path.is_file():
        raw = path.read_bytes()
        print(f"{path} bytes={len(raw)} sha256={hashlib.sha256(raw).hexdigest()}")
    else:
        print(f"{path} MISSING")
PY
```

### ocr_all.sh

```bash
#!/bin/bash
set -euo pipefail
DIR=/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui
OUT=/private/tmp/max-nsh-final-live-state/ocr
mkdir -p "$OUT"
for name in \
  packaged-empty-light.png \
  packaged-empty-dark.png \
  packaged-empty-narrow.png \
  packaged-keyboard-focus.png \
  packaged-keyboard-capture.png \
  packaged-seeded-light.png \
  packaged-long-title.png \
  packaged-narrow-details.png \
  packaged-seeded-dark.png; do
  lit parse "$DIR/$name" --format text -o "$OUT/${name%.png}.txt"
done
```

### pixel_compare.sh

```bash
#!/bin/bash
set -u
DIR=/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui
compare() {
  local label="$1" a="$2" b="$3"
  printf '%s AE=' "$label"
  magick compare -metric AE "$DIR/$a" "$DIR/$b" null: 2>&1 || true
  printf '\n'
}
compare 'empty-light-vs-empty-dark' packaged-empty-light.png packaged-empty-dark.png
compare 'empty-light-vs-seeded-light' packaged-empty-light.png packaged-seeded-light.png
compare 'seeded-light-vs-long-title' packaged-seeded-light.png packaged-long-title.png
compare 'empty-narrow-vs-keyboard-focus' packaged-empty-narrow.png packaged-keyboard-focus.png
compare 'seeded-light-vs-narrow-details' packaged-seeded-light.png packaged-narrow-details.png
```

### Logged commands and output

```text
$ git rev-parse HEAD
009802810fc945ecb101a68f243be1304ee5ed42
[exit 0; 0s]
$ git status --short
?? docs/pstack/nsh-acceptance-swarm/
?? docs/pstack/nsh-migration/review/final-comments.md
[exit 0; 0s]
$ bash -c ps\ -axo\ pid\,ppid\,comm\,args\ \|\ awk\ \'/Max\ Reader\ Verify/\ \&\&\ \!/awk/\ \{print\}\;\ exit\ 0
bash: -c: line 1: unexpected EOF while looking for matching `''
[exit 2; 0s]
$ defaults read -g AppleInterfaceStyle
Dark
[exit 0; 0s]
$ bash -c if\ \[\ -e\ .scratch/nsh-migration/runs/verify-live/package\ \]\;\ then\ echo\ exists\;\ else\ echo\ absent\;\ fi
absent
[exit 0; 0s]
$ bash -c if\ \[\ -e\ .scratch/nsh-migration/runs/verify-live\ \]\;\ then\ echo\ exists\;\ else\ echo\ absent\;\ fi
absent
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/pscheck.sh
[exit 0; 0s]
$ tools/verify/run_nsh_tests.sh --target macos
PASS .macos/App.macos.test.tsx                            
PASS .macos/App.saved-views.macos.test.tsx                
PASS .macos/App.tags-relations.macos.test.tsx             
PASS .macos/App.visual.macos.test.tsx                     
run dir: /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/nsh-tests/20261210T191455Z-macos
files: 4 passed: 4 failed: 0
[exit 0; 117s]
$ bash /private/tmp/max-nsh-final-live-state/package.sh
✓ built App.tsx (2.4 MB js, 3.2 MB bytecode, 732ms)
✓ packaged ../.scratch/nsh-migration/runs/verify-live/package/Max Reader.app (360ms)
[exit 0; 1s]
$ codesign --verify --deep --strict /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max\ Reader\ Verify.app
/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max Reader Verify.app: No such file or directory
[exit 1; 0s]
$ codesign --verify --deep --strict /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max\ Reader.app
[exit 0; 0s]
$ python3 -c import\ plistlib\;\ p=plistlib.load\(open\(\"/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max\ Reader.app/Contents/Info.plist\"\,\"rb\"\)\)\;\ print\(\{k:p.get\(k\)\ for\ k\ in\ \(\"CFBundleName\"\,\"CFBundleExecutable\"\,\"CFBundleIdentifier\"\)\}\)
{'CFBundleName': 'Max Reader', 'CFBundleExecutable': 'MaxReader', 'CFBundleIdentifier': 'com.max.reader'}
[exit 0; 0s]
$ lsof -nP -iTCP:8939 -sTCP:LISTEN
[exit 1; 0s]
$ bash /private/tmp/max-nsh-final-live-state/make_fixture.sh
.scratch/nsh-migration/runs/verify-live-input/fixture.pdf bytes=8258 sha256=3b1a87870ff151842d235ee4aa6ca87ba4c94bfff9845d1a1be22a4b3809b84d
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/start_fixture.sh
ready pid=74602
[exit 0; 0s]
$ env MAX_NSH_VERIFY_HEADED=1 python3 tools/verify/nsh_slice1.py cycle --app /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max\ Reader.app --store-format json --drive-ui --fixture-url http://127.0.0.1:8939/article --root .scratch/nsh-migration/runs/verify-live --run-id verify-live
PASS Launch in scratch HOME at exact MAX_READER_DATA_DIR
PASS Generation store opens with integrity and relationship checks
PASS Capture finalizes one immutable version
PASS Reader blocks cover the version without overlap
PASS One saved selection stores its rune range and quote
PASS One citation resolves to the same rune range as the selection
PASS Close and reopen render the same facts from the generation store
{
  "cleanup": {
    "alreadyCleaned": false,
    "checks": [
      {
        "label": "session paths bound to this run",
        "ok": true
      },
      {
        "label": "recorded pid 99739 identity verified before signalling",
        "ok": true
      },
      {
        "label": "recorded pid 99739 exited",
        "ok": true
      },
      {
        "label": "scratch home removed",
        "ok": true
      },
      {
        "label": "agent log copied to evidence/app.log",
        "ok": true
      }
    ],
    "cleanedAt": "2026-12-10T19:18:13.160995+00:00",
    "dataDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home/Library/Application Support/Max Reader",
    "homeDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home",
    "logSha256": "07ff8531e3ed9be702dd6c2f63ec74118abef907dde0872178858f69a077073f",
    "pid": 99739
  },
  "dataDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home/Library/Application Support/Max Reader",
  "evidenceDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/evidence",
  "evidenceValid": true,
  "ok": true,
  "problems": [],
  "rows": [
    {
      "detail": "pid 99739 verified against bundle executable; envProven=False; data dir /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home/Library/Application Support/Max Reader",
      "id": "launch-isolated-data-dir",
      "label": "Launch in scratch HOME at exact MAX_READER_DATA_DIR",
      "status": "PASS"
    },
    {
      "detail": "JSON integrity ok, relationships clean, generation=3",
      "id": "schema5-integrity",
      "label": "Generation store opens with integrity and relationship checks",
      "status": "PASS"
    },
    {
      "detail": "1 finalized succeeded version(s) with verified normalized blobs",
      "id": "capture-immutable-version",
      "label": "Capture finalizes one immutable version",
      "status": "PASS"
    },
    {
      "detail": "2 blocks with non-overlapping spans",
      "id": "reader-blocks",
      "label": "Reader blocks cover the version without overlap",
      "status": "PASS"
    },
    {
      "detail": "1 passage(s) resolve inside their blocks",
      "id": "saved-selection",
      "label": "One saved selection stores its rune range and quote",
      "status": "PASS"
    },
    {
      "detail": "1 citation(s) match the saved selection version, block, rune range and quote",
      "id": "citation-same-rune-range",
      "label": "One citation resolves to the same rune range as the selection",
      "status": "PASS"
    },
    {
      "detail": "redacted JSON facts identical across reopen",
      "id": "reopen-persistence",
      "label": "Close and reopen render the same facts from the generation store",
      "status": "PASS"
    }
  ],
  "runDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live",
  "runId": "verify-live",
  "screenshots": [
    {
      "bytes": 749706,
      "name": "00-launch",
      "path": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/evidence/slice1/00-launch.png",
      "sha256": "a9e213e09c6eae294dde4194924b640224088c2c56c8ab73b2d609d931b15a42"
    },
    {
      "bytes": 1024971,
      "name": "citation",
      "path": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/evidence/slice1/citation.png",
      "sha256": "b0b7c99a7e8ac6e4ad322221f8d819eee4ed228f48bbb7fd8476d127885667ac"
    },
    {
      "bytes": 993710,
      "name": "01-reopen",
      "path": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/evidence/slice1/01-reopen.png",
      "sha256": "f24b4333e5cdb3676129e4e6fa1c700d11107b9fdd4ac25136a9e870ddfdb05c"
    }
  ],
  "verdict": "PASS"
}
[exit 0; 51s]
$ python3 tools/verify/nsh_slice1.py evidence --run-dir /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live
{
  "evidenceDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/evidence",
  "evidenceValid": true,
  "ok": true,
  "problems": [],
  "rows": [
    {
      "detail": "pid 99739 verified against bundle executable; envProven=False; data dir /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home/Library/Application Support/Max Reader",
      "id": "launch-isolated-data-dir",
      "label": "Launch in scratch HOME at exact MAX_READER_DATA_DIR",
      "status": "PASS"
    },
    {
      "detail": "JSON integrity ok, relationships clean, generation=3",
      "id": "schema5-integrity",
      "label": "Generation store opens with integrity and relationship checks",
      "status": "PASS"
    },
    {
      "detail": "1 finalized succeeded version(s) with verified normalized blobs",
      "id": "capture-immutable-version",
      "label": "Capture finalizes one immutable version",
      "status": "PASS"
    },
    {
      "detail": "2 blocks with non-overlapping spans",
      "id": "reader-blocks",
      "label": "Reader blocks cover the version without overlap",
      "status": "PASS"
    },
    {
      "detail": "1 passage(s) resolve inside their blocks",
      "id": "saved-selection",
      "label": "One saved selection stores its rune range and quote",
      "status": "PASS"
    },
    {
      "detail": "1 citation(s) match the saved selection version, block, rune range and quote",
      "id": "citation-same-rune-range",
      "label": "One citation resolves to the same rune range as the selection",
      "status": "PASS"
    },
    {
      "detail": "redacted JSON facts identical across reopen",
      "id": "reopen-persistence",
      "label": "Close and reopen render the same facts from the generation store",
      "status": "PASS"
    }
  ],
  "runDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live",
  "verdict": "PASS"
}
[exit 0; 0s]
$ python3 tools/verify/nsh_slice1.py cleanup --run-dir /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live
{
  "cleaned": true,
  "cleanup": {
    "alreadyCleaned": true,
    "checks": [
      {
        "label": "session paths bound to this run",
        "ok": true
      },
      {
        "label": "recorded pid 99739 identity verified before signalling",
        "ok": true
      },
      {
        "label": "recorded pid 99739 exited",
        "ok": true
      },
      {
        "label": "scratch home removed",
        "ok": true
      },
      {
        "label": "agent log copied to evidence/app.log",
        "ok": true
      }
    ],
    "cleanedAt": "2026-12-10T19:18:13.160995+00:00",
    "dataDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home/Library/Application Support/Max Reader",
    "homeDir": "/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/verify-live/home",
    "logSha256": "07ff8531e3ed9be702dd6c2f63ec74118abef907dde0872178858f69a077073f",
    "pid": 99739
  },
  "ok": true
}
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/stop_fixture.sh
stopped pid=74602
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/pscheck.sh
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/appearance.sh
Dark
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/png_state.sh
docs/pstack/nsh-migration/evidence/ui/packaged-empty-light.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-empty-dark.png bytes=799058 sha256=95a6f7baa35e23ea53daf34d53ea604ba1e1d13ba7348f98848a6313bc62447a
docs/pstack/nsh-migration/evidence/ui/packaged-empty-narrow.png bytes=669577 sha256=aef3d46965f10a8d3e0b74b05d598cab5943c698a057b2d26fc8d549cd7d1f42
docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-focus.png bytes=674511 sha256=251a4adafcf24d4953a4751c05fe54ab5a2091253778ac54da1f4d4a602e03f5
docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-capture.png bytes=704166 sha256=1714712cafcfebb7117ba29b9362470e2e2a4db5790defc596ddae4cebe377b6
docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png bytes=667528 sha256=583d4725f926d9dc13c906622e7985813b0e69a44ca8a4cf323a23e7cffadc80
docs/pstack/nsh-migration/evidence/ui/packaged-seeded-dark.png bytes=786692 sha256=b6ebed632f645cfe9966fd87e61eb548e1255de37eecf2d2e59c815c7317d385
[exit 0; 0s]
$ python3 tools/verify/packaged_visual.py --app /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/verify-live/package/Max\ Reader.app
{
  "ok": true,
  "appearanceBefore": "dark",
  "shots": [
    "packaged-empty-light.png",
    "packaged-empty-dark.png",
    "packaged-empty-narrow.png",
    "packaged-keyboard-focus.png",
    "packaged-keyboard-capture.png",
    "packaged-seeded-light.png",
    "packaged-long-title.png",
    "packaged-narrow-details.png",
    "packaged-seeded-dark.png"
  ]
}
evidence: /Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui
[exit 0; 90s]
$ bash /private/tmp/max-nsh-final-live-state/appearance.sh
Dark
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/png_state.sh
docs/pstack/nsh-migration/evidence/ui/packaged-empty-light.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-empty-dark.png bytes=799058 sha256=95a6f7baa35e23ea53daf34d53ea604ba1e1d13ba7348f98848a6313bc62447a
docs/pstack/nsh-migration/evidence/ui/packaged-empty-narrow.png bytes=669577 sha256=aef3d46965f10a8d3e0b74b05d598cab5943c698a057b2d26fc8d549cd7d1f42
docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-focus.png bytes=674511 sha256=251a4adafcf24d4953a4751c05fe54ab5a2091253778ac54da1f4d4a602e03f5
docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-capture.png bytes=704166 sha256=1714712cafcfebb7117ba29b9362470e2e2a4db5790defc596ddae4cebe377b6
docs/pstack/nsh-migration/evidence/ui/packaged-seeded-light.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-long-title.png bytes=708903 sha256=406bfed2bd84e94500b68d6a234fec14b71b8bd724caa203bbceea29cedf50d2
docs/pstack/nsh-migration/evidence/ui/packaged-narrow-details.png bytes=667528 sha256=583d4725f926d9dc13c906622e7985813b0e69a44ca8a4cf323a23e7cffadc80
docs/pstack/nsh-migration/evidence/ui/packaged-seeded-dark.png bytes=786692 sha256=b6ebed632f645cfe9966fd87e61eb548e1255de37eecf2d2e59c815c7317d385
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/ocr_all.sh
[liteparse] extract: 18.6ms (1 pages)
[liteparse] ocr: 798.2ms
[liteparse] project: 4.7ms
[liteparse] total: 821.5ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-empty-light.txt
[liteparse] extract: 4.5ms (1 pages)
[liteparse] ocr: 1171.6ms
[liteparse] project: 0.4ms
[liteparse] total: 1176.5ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-empty-dark.txt
[liteparse] extract: 4.0ms (1 pages)
[liteparse] ocr: 977.6ms
[liteparse] project: 0.4ms
[liteparse] total: 982.0ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-empty-narrow.txt
[liteparse] extract: 4.0ms (1 pages)
[liteparse] ocr: 985.8ms
[liteparse] project: 0.4ms
[liteparse] total: 990.2ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-keyboard-focus.txt
[liteparse] extract: 4.5ms (1 pages)
[liteparse] ocr: 1139.3ms
[liteparse] project: 0.4ms
[liteparse] total: 1144.2ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-keyboard-capture.txt
[liteparse] extract: 5.5ms (1 pages)
[liteparse] ocr: 752.1ms
[liteparse] project: 0.4ms
[liteparse] total: 758.0ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-seeded-light.txt
[liteparse] extract: 5.2ms (1 pages)
[liteparse] ocr: 751.1ms
[liteparse] project: 0.4ms
[liteparse] total: 756.8ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-long-title.txt
[liteparse] extract: 4.4ms (1 pages)
[liteparse] ocr: 677.2ms
[liteparse] project: 0.4ms
[liteparse] total: 682.0ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-narrow-details.txt
[liteparse] extract: 4.7ms (1 pages)
[liteparse] ocr: 1128.2ms
[liteparse] project: 0.4ms
[liteparse] total: 1133.3ms
[liteparse] wrote output to /private/tmp/max-nsh-final-live-state/ocr/packaged-seeded-dark.txt
[exit 0; 9s]
$ bash -c for\ f\ in\ /private/tmp/max-nsh-final-live-state/ocr/\*.txt\;\ do\ echo\ ===\ \$\(basename\ \"\$f\"\)\ ===\;\ grep\ -n\ -i\ -E\ \"NSH\ slice\ one\|long\ synthetic\|Details\|Capture\ a\ URL\|No\ items\ yet\|Select\ an\ item\"\ \"\$f\"\ \|\ head\ -20\;\ done
=== packaged-empty-dark.txt ===
9:       Capture                                                                                  Select an item to see its details.
29:No items yet. Capture a URL
=== packaged-empty-light.txt ===
6:   Max        Type: All types  State: All states  Tag: All tags    Newest first  Clear filters     Details
10:                                                                                                   Select an item to see its details.
26:   No items yet. Capture a URL
=== packaged-empty-narrow.txt ===
14:           Reader        Details
29:No items yet. Capture a URL
=== packaged-keyboard-capture.txt ===
14:           Reader        Details
26:                                Capture a URL
29:No items yet. Capture a URL     URL
=== packaged-keyboard-focus.txt ===
14:           Reader        Details
28:No items yet. Capture a URL
=== packaged-long-title.txt ===
6:   Max        Type: All types  State: All states  Tag: All tags    Newest first  Clear filters     Details
10:                                                                                                   Select an item to see its details.
26:   No items yet. Capture a URL
=== packaged-narrow-details.txt ===
5:™ Max        Type: All types  State: All states  Tag: All tags    Newe    Close details
9:        Select     an     item to     see     its     details.
27:No items yet. Capture a URL
=== packaged-seeded-dark.txt ===
9:       Capture                                                                                  Select an item to see its details.
29:No items yet. Capture a URL
=== packaged-seeded-light.txt ===
6:   Max        Type: All types  State: All states  Tag: All tags    Newest first  Clear filters     Details
10:                                                                                                   Select an item to see its details.
26:   No items yet. Capture a URL
[exit 0; 0s]
$ bash /private/tmp/max-nsh-final-live-state/pixel_compare.sh
empty-light-vs-empty-dark AE=3.71982e+06 (0.578936)
empty-light-vs-seeded-light AE=0 (0)
seeded-light-vs-long-title AE=0 (0)
empty-narrow-vs-keyboard-focus AE=1564.34 (0.000347525)
seeded-light-vs-narrow-details AE=323181 (0.0717961)
[exit 0; 3s]
$ python3 -c import\ json\;\ p=\"docs/pstack/nsh-migration/evidence/ui/packaged-visual-report.json\"\;\ d=json.load\(open\(p\)\)\;\ print\(\{k:\ \{\"nodes\":\ len\(v\)\,\ \"fixtureValues\":\ sum\(\"NSH\ slice\ one\ fixture\"\ in\ str\(n.get\(\"value\"\)\ or\ \"\"\)\ for\ n\ in\ v\)\,\ \"longTitleValues\":\ sum\(\"long\ synthetic\"\ in\ str\(n.get\(\"value\"\)\ or\ \"\"\)\ for\ n\ in\ v\)\,\ \"focused\":\ \[n.get\(\"nativeId\"\)\ for\ n\ in\ v\ if\ \"focused\"\ in\ \(n.get\(\"states\"\)\ or\ \[\]\)\]\}\ for\ k\,v\ in\ d\[\"ax\"\].items\(\)\}\)
{'dialog': {'nodes': 47, 'fixtureValues': 0, 'longTitleValues': 0, 'focused': [None]}, 'empty': {'nodes': 39, 'fixtureValues': 0, 'longTitleValues': 0, 'focused': ['capture-button']}, 'seeded': {'nodes': 40, 'fixtureValues': 0, 'longTitleValues': 0, 'focused': [None]}}
[exit 0; 0s]
$ bash -c magick\ \'/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-focus.png\'\ -crop\ 900x600+0+0\ +repage\ \'/private/tmp/max-nsh-final-live-state/focus-crop.png\'\ \&\&\ magick\ compare\ -highlight-color\ red\ -lowlight-color\ none\ \'/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-empty-narrow.png\'\ \'/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/docs/pstack/nsh-migration/evidence/ui/packaged-keyboard-focus.png\'\ -crop\ 900x600+0+0\ +repage\ \'/private/tmp/max-nsh-final-live-state/focus-diff-crop.png\'
2545.35 (0.0388396)[exit 1; 1s]
$ bash /private/tmp/max-nsh-final-live-state/pscheck.sh
$ lsof -nP -iTCP:8939 -sTCP:LISTEN
[exit 1; 0s]
[exit 0; 0s]
$ python3 -c import\ json\,pathlib\;\ p=pathlib.Path\(\"/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/packaged-visual/data-packaged-seeded-retry-20261211T031834/current.json\"\)\;\ d=json.loads\(p.read_text\(\)\)\;\ g=d\[\"generation\"\]\;\ s=pathlib.Path\(\"/Users/hwj/Desktop/SI/Max/.worktrees/nsh-migration-autopilot/.scratch/nsh-migration/runs/packaged-visual/data-packaged-seeded-retry-20261211T031834/generations\"\)/f\"\{g:08d\}\"/\"state.json\"\;\ x=json.loads\(s.read_text\(\)\)\;\ print\(\"pointer\"\,\ d\)\;\ print\(\"items\"\,\ len\(x.get\(\"items\"\,\[\]\)\)\)\;\ print\(\"versions\"\,\ len\(x.get\(\"versions\"\,\[\]\)\)\)\;\ print\(\"titles\"\,\ \[i.get\(\"title\"\)\ for\ i\ in\ x.get\(\"items\"\,\[\]\)\]\)
pointer {'schemaVersion': 1, 'generation': 5}
items 3
versions 3
titles ['NSH slice one fixture', 'NSH slice one fixture case 2', 'A deliberately long synthetic article title that keeps wrapping across several lines in the narrow library list, the reader head, and the Details pane while its controls stay on screen and readable']
[exit 0; 0s]
```
