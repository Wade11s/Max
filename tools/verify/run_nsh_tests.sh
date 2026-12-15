#!/usr/bin/env bash
# Run every NSH test file with the isolated store each file expects.
#
# The App test files assert that MAX_READER_DATA_DIR is a dedicated root, and
# the core files append random suffixes below it, so a single shared root makes
# parallel or sequential files delete each other's generation trees. Each file
# therefore gets a fresh scratch HOME whose granted data directory is the
# MAX_READER_DATA_DIR. The measured PDF fixture is generated with
# tools/verify/corpus_fixtures.py, the same generator the legacy verifier used.
#
# Usage:
#   tools/verify/run_nsh_tests.sh                 # headless suite
#   tools/verify/run_nsh_tests.sh --target macos  # real macOS host journeys
#   tools/verify/run_nsh_tests.sh --only core     # filename filter
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

TARGET=""
ONLY=""
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) TARGET="${2:-}"; shift 2 ;;
    --only) ONLY="${2:-}"; shift 2 ;;
    -h|--help)
      cat <<'USAGE'
Run every NSH test file with the isolated store each file expects.

Usage:
  tools/verify/run_nsh_tests.sh                 # headless suite
  tools/verify/run_nsh_tests.sh --target macos  # real macOS host journeys
  tools/verify/run_nsh_tests.sh --only core     # filename filter
USAGE
      exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BASE="$ROOT/.scratch/nsh-migration/runs/nsh-tests/$STAMP-${TARGET:-headless}"
LOG="$BASE/logs"
mkdir -p "$LOG"

python3 - "$BASE/fixture.pdf" "$BASE/article.html" <<'PY'
import sys
sys.path.insert(0, "tools/verify")
from corpus_fixtures import minimal_pdf
from slice1_fixture_server import ARTICLE
from pathlib import Path
Path(sys.argv[1]).write_bytes(minimal_pdf())
Path(sys.argv[2]).write_bytes(ARTICLE)
PY

mkdir -p "$ROOT/.scratch/nsh-migration/logs"

# App tests hardcode 127.0.0.1:8934. Serialize the fixture server across
# worktrees so two suites cannot race for the port and kill each other's
# server mid-journey. A lock older than its live owner is removed.
PORT_LOCK="${TMPDIR:-/tmp}/max-nsh-fixture-8934.lock"
LOCKED=0
for _ in $(seq 1 600); do
  if mkdir "$PORT_LOCK" 2>/dev/null; then
    printf '%s\n' "$$" >"$PORT_LOCK/pid"
    LOCKED=1
    break
  fi
  OWNER="$(cat "$PORT_LOCK/pid" 2>/dev/null || true)"
  if [ -n "$OWNER" ] && ! kill -0 "$OWNER" 2>/dev/null; then
    rm -rf "$PORT_LOCK"
    continue
  fi
  sleep 1
done
if [ "$LOCKED" -ne 1 ]; then
  echo "fixture port 8934 stayed locked for 10 minutes at $PORT_LOCK" >&2
  exit 3
fi
SERVER_PID=""
cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$PORT_LOCK"
}
trap cleanup EXIT

python3 tools/verify/slice1_fixture_server.py --port 8934 --pdf "$BASE/fixture.pdf" \
  >"$LOG/fixture-server.log" 2>&1 &
SERVER_PID=$!
READY=0
for _ in $(seq 1 100); do
  if curl -s "http://127.0.0.1:8934/article" | grep -q "NSH slice one fixture"; then READY=1; break; fi
  sleep 0.1
done
if [ "$READY" -ne 1 ]; then
  echo "fixture server did not answer on 8934; log $LOG/fixture-server.log" >&2
  exit 3
fi

if [ -n "$TARGET" ]; then
  FILES="$(find nsh -path 'nsh/.macos/*.test.tsx' -type f | sort)"
else
  FILES="$(find nsh -name '*.test.tsx' -not -path 'nsh/.macos/*' -type f | sort)"
fi

PASS=0
FAIL=0
FAILED_FILES=""
if [ -n "$ONLY" ]; then
  FILES="$(printf '%s\n' "$FILES" | grep "$ONLY" || true)"
fi

for FILE in $FILES; do
  REL="${FILE#nsh/}"
  SLUG="$(printf '%s' "$REL" | tr '/.' '--')"
  HOME_DIR="$BASE/$SLUG/home"
  DATA_DIR="$HOME_DIR/Library/Application Support/Max Reader"
  mkdir -p "$DATA_DIR"
  cp "$BASE/fixture.pdf" "$DATA_DIR/fixture.pdf"
  cp "$BASE/article.html" "$DATA_DIR/fixture.html"

  # Each file gets a fresh HOME, which would otherwise re-clone every nshm
  # dependency from the network into it. MAX_NSH_SHARE_CACHE=1 points that HOME at
  # this machine's package cache, so a flaky or offline network cannot fail an
  # unrelated test and the per-file homes stay small.
  if [ "${MAX_NSH_SHARE_CACHE:-}" = "1" ]; then
    mkdir -p "$HOME_DIR/.nsh"
    ln -sfn "$HOME/.nsh/nshms" "$HOME_DIR/.nsh/nshms"
  fi

  if [ -n "$TARGET" ]; then
    set +e
    ( cd nsh && HOME="$HOME_DIR" MAX_READER_DATA_DIR="$DATA_DIR" \
      MAX_PDF_FIXTURE="$DATA_DIR/fixture.pdf" MAX_READER_FIXTURE_URL="http://127.0.0.1:8934/article" \
      nsh test "$REL" --target macos ) >"$LOG/$SLUG.log" 2>&1
    CODE=$?
    set -e
  else
    set +e
    ( cd nsh && HOME="$HOME_DIR" MAX_READER_DATA_DIR="$DATA_DIR" \
      MAX_PDF_FIXTURE="$DATA_DIR/fixture.pdf" MAX_READER_FIXTURE_URL="http://127.0.0.1:8934/article" \
      nsh test "$REL" -j 1 ) >"$LOG/$SLUG.log" 2>&1
    CODE=$?
    set -e
  fi

  if [ -f "$DATA_DIR/visual-accessibility.json" ]; then
    mkdir -p "$ROOT/docs/pstack/nsh-migration/evidence/ui"
    cp "$DATA_DIR/visual-accessibility.json" \
      "$ROOT/docs/pstack/nsh-migration/evidence/ui/accessibility.json"
  fi

  SUMMARY="$(grep -E '^(error|ok) [0-9]+ tests:' "$LOG/$SLUG.log" | tail -1 || true)"
  if [ "$CODE" -eq 0 ]; then
    PASS=$((PASS + 1))
    printf 'PASS %-52s %s\n' "$REL" "$SUMMARY"
  else
    FAIL=$((FAIL + 1))
    FAILED_FILES="$FAILED_FILES $REL"
    printf 'FAIL %-52s %s\n' "$REL" "$SUMMARY"
  fi
done

# Every invocation creates a fresh timestamped run tree, and hundreds of them
# accumulate over time. Keep the newest MAX_NSH_KEEP_RUNS runs (default 3); set it
# to 0 to keep everything. The run just written is always the newest.
KEEP="${MAX_NSH_KEEP_RUNS:-3}"
if [ "$KEEP" -gt 0 ]; then
  ls -1dt "$ROOT/.scratch/nsh-migration/runs/nsh-tests"/*/ 2>/dev/null \
    | tail -n +"$((KEEP + 1))" | while read -r old; do rm -rf "$old"; done
fi

# Every test file also rebuilds the nshm component library into a fresh rlib of
# about 320 MB, and the cargo fork cannot dedupe those outputs. Prune the copies
# older than an hour, so a suite cannot grow ~/.cargo/targets without bound while
# anything a build in flight could still reference stays untouched. Opt out with
# MAX_NSH_PRUNE_NSHM=0.
if [ "${MAX_NSH_PRUNE_NSHM:-1}" = "1" ]; then
  for dir in "$HOME"/.cargo/targets/*/debug/build/nsh-longbridge; do
    [ -d "$dir" ] || continue
    find "$dir" -mindepth 1 -maxdepth 1 -type d -mmin +60 -exec rm -rf {} + 2>/dev/null || true
  done
fi

echo "run dir: $BASE"
echo "files: $((PASS + FAIL)) passed: $PASS failed: $FAIL"
if [ "$FAIL" -ne 0 ]; then
  echo "failed:$FAILED_FILES"
  exit 1
fi
