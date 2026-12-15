#!/usr/bin/env bash
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
EVIDENCE="$ROOT/docs/pstack/ui-final-replica/evidence"
LOGS="$EVIDENCE/logs"
RESULTS="$EVIDENCE/results.tsv"
mkdir -p "$LOGS" "$EVIDENCE/native"
printf 'status\tcheck\tlog\n' >"$RESULTS"
FAILED=0

run_step() {
  local name="$1"
  shift
  local log="$LOGS/$name.log"
  printf '$' >"$log"
  printf ' %q' "$@" >>"$log"
  printf '\n\n' >>"$log"
  echo "RUN $name"
  if "$@" >>"$log" 2>&1; then
    printf 'PASS\t%s\t%s\n' "$name" "${log#$ROOT/}" >>"$RESULTS"
    echo "PASS $name"
  else
    local code=$?
    printf 'FAIL\t%s\t%s\n' "$name" "${log#$ROOT/}" >>"$RESULTS"
    echo "FAIL $name ($code). See ${log#$ROOT/}"
    FAILED=1
  fi
}

run_step nsh-check bash -c 'cd "$1/nsh" && nsh check' _ "$ROOT"
run_step nsh-build bash -c 'cd "$1/nsh" && nsh build' _ "$ROOT"

run_step app-test tools/verify/run_nsh_tests.sh --only App.test
run_step app-agent tools/verify/run_nsh_tests.sh --only App.agent
run_step app-discovery tools/verify/run_nsh_tests.sh --only App.discovery
run_step app-tags-relations tools/verify/run_nsh_tests.sh --only App.tags-relations
run_step query-reading-notes tools/verify/run_nsh_tests.sh --only reading-notes
run_step query-service tools/verify/run_nsh_tests.sh --only service.test

run_step macos-app-visual tools/verify/run_nsh_tests.sh --target macos --only App.visual
run_step macos-app-journeys tools/verify/run_nsh_tests.sh --target macos --only App.macos
run_step macos-tags-relations tools/verify/run_nsh_tests.sh --target macos --only App.tags-relations
run_step macos-final-frames tools/verify/run_nsh_tests.sh --target macos --only App.final-replica
run_step ui-parity-metrics python3 tools/verify/ui_parity_measure.py docs/pstack/ui-final-replica/evidence/native/today-light-1440x900.png

cat "$RESULTS"
echo "Evidence: ${EVIDENCE#$ROOT/}"
exit "$FAILED"
