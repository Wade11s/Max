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
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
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

python3 tools/verify/slice1_fixture_server.py --port 8934 --pdf "$BASE/fixture.pdf" \
  >"$LOG/fixture-server.log" 2>&1 &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
  wait "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT
for _ in $(seq 1 100); do
  if curl -s -o /dev/null "http://127.0.0.1:8934/article"; then break; fi
  sleep 0.1
done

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

echo "run dir: $BASE"
echo "files: $((PASS + FAIL)) passed: $PASS failed: $FAIL"
if [ "$FAIL" -ne 0 ]; then
  echo "failed:$FAILED_FILES"
  exit 1
fi
